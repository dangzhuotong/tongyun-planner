//! 外部白噪音独立窗。
//!
//! YouTube / B 站跑在单独的 WebView 环境里。主窗口、挂件和这个小窗仍共用一条
//! 系统界面线程：页面白屏或还在跳转时，如果在这条线程上同步 `destroy()`，
//! WebView2 的 `Close()` 会一直不返回，右上角关闭、主窗口和桌面挂件就一起失去响应。
//!
//! 关闭顺序因此固定为：先在界面线程之外结束隔离目录里的网页进程，并确认它已经退出，
//! 再回到界面线程隐藏，最后才销毁窗口。进程还在时只隐藏、不销毁，避免 `Close()`
//! 停在界面线程上，把主窗口和挂件一起卡住。结束进程本身也不放在界面线程上。

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager};

pub(crate) const LABEL: &str = "external-player";
const SHELL_LABEL: &str = "external-player-shell";
const PAGE_LABEL: &str = "external-player-page";
const DATA_DIR_NAME: &str = "external-player-webview";
const HEADER_LOGICAL: f64 = 36.0;
const HANG_MISSES_BEFORE_RELEASE: u32 = 2;
const OPEN_ABORT_MS: u128 = 8_000;

static PLAYER_URL: Mutex<Option<String>> = Mutex::new(None);
static PLAYER_DATA_DIR: Mutex<Option<PathBuf>> = Mutex::new(None);
static SILENT_PLAYER_GENS: Mutex<Option<std::collections::HashSet<u64>>> = Mutex::new(None);
static PLAYER_GEN: AtomicU64 = AtomicU64::new(0);
static APPLY_TICKET: AtomicU64 = AtomicU64::new(0);
static RELEASE_TOKEN: AtomicU64 = AtomicU64::new(0);
static PLAYER_OPEN: AtomicBool = AtomicBool::new(false);
static PLAYER_READY: AtomicBool = AtomicBool::new(false);
static SUPPRESS_CLOSE: AtomicBool = AtomicBool::new(false);
static CLOSE_NOTIFIED: AtomicBool = AtomicBool::new(false);
static PENDING_URL: Mutex<Option<String>> = Mutex::new(None);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PlayerPlan {
    ShowExisting,
    AlreadyClosed,
    Replace,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ReleaseReason {
    /// 用户点了关闭，或明确停下外部音源。销毁后要通知主窗口。
    User,
    /// 换一条链接。销毁是内部动作，不能当成用户关掉了播放。
    Replace,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ReleaseStep {
    Terminate,
    Hide,
    MarkSilent,
    Destroy,
}

pub(crate) fn release_steps(reason: ReleaseReason) -> &'static [ReleaseStep] {
    match reason {
        // 不标记静默，窗口销毁回调才会通知主窗口停止播放状态。
        ReleaseReason::User => &[
            ReleaseStep::Terminate,
            ReleaseStep::Hide,
            ReleaseStep::Destroy,
        ],
        ReleaseReason::Replace => &[
            ReleaseStep::Terminate,
            ReleaseStep::Hide,
            ReleaseStep::MarkSilent,
            ReleaseStep::Destroy,
        ],
    }
}

/// 结束进程在界面线程之外做完。回到界面线程后：隔离进程已经退出才销毁。
/// 还没退出时只隐藏，避免 `destroy()` 停住整条界面线程。
pub(crate) fn ui_steps_after_kill(
    reason: ReleaseReason,
    isolated_clear: bool,
) -> &'static [ReleaseStep] {
    if !isolated_clear {
        return &[ReleaseStep::Hide];
    }
    match reason {
        ReleaseReason::User => &[ReleaseStep::Hide, ReleaseStep::Destroy],
        ReleaseReason::Replace => &[
            ReleaseStep::Hide,
            ReleaseStep::MarkSilent,
            ReleaseStep::Destroy,
        ],
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct IsolateSweep {
    #[allow(dead_code)]
    pub matched: usize,
    pub remaining: usize,
}

pub(crate) fn isolated_destroy_is_safe(sweep: IsolateSweep) -> bool {
    sweep.remaining == 0
}

pub(crate) fn plan_player_update(
    current: &Option<String>,
    desired: &Option<String>,
    window_alive: bool,
) -> PlayerPlan {
    if current == desired {
        if desired.is_some() {
            if window_alive {
                PlayerPlan::ShowExisting
            } else {
                PlayerPlan::Replace
            }
        } else if window_alive {
            PlayerPlan::Replace
        } else {
            PlayerPlan::AlreadyClosed
        }
    } else {
        PlayerPlan::Replace
    }
}

pub(crate) fn should_apply_ticket(ticket: u64, latest: u64) -> bool {
    ticket != 0 && ticket == latest
}

pub(crate) fn ui_hang_should_release(consecutive_misses: u32, player_ready: bool) -> bool {
    player_ready && consecutive_misses >= HANG_MISSES_BEFORE_RELEASE
}

pub(crate) fn opening_should_abort(elapsed_ms: u128, player_ready: bool) -> bool {
    !player_ready && elapsed_ms >= OPEN_ABORT_MS
}

pub(crate) fn destroyed_should_emit(
    silent: bool,
    event_generation: u64,
    current_generation: u64,
) -> bool {
    !silent && event_generation != 0 && event_generation == current_generation
}

/// 播放页跳转与旧窗口相同：只看协议，放行 `https` 和 `about`。
/// 不放行 `http`（包括 localhost / 127.0.0.1），也不放行 `tauri` / `asset` / `blob`。
/// 壳页面是另一个 webview，不走这里。打开音源仍由 `external_player_url_allowed` 限制为嵌入页。
pub(crate) fn player_navigation_allowed(scheme: &str, _host: Option<&str>) -> bool {
    matches!(scheme, "https" | "about")
}

/// 不用系统装饰，避免和 36px 应用标题栏各有一颗关闭按钮。
pub(crate) fn player_uses_native_decorations() -> bool {
    false
}

/// 只允许已经解析好的 YouTube / B 站嵌入页。主窗口不再内嵌这些页面。
pub(crate) fn external_player_url_allowed(raw: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(raw) else {
        return false;
    };
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    if url.port().is_some() || url.fragment().is_some() {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    match host {
        "www.youtube-nocookie.com" | "www.youtube.com" => {
            let mut parts = url.path().split('/').filter(|part| !part.is_empty());
            let Some("embed") = parts.next() else {
                return false;
            };
            let Some(id) = parts.next() else {
                return false;
            };
            parts.next().is_none()
                && id.len() == 11
                && id
                    .chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
        }
        "player.bilibili.com" => url.path() == "/player.html",
        _ => false,
    }
}

pub(crate) fn command_uses_player_dir(command_line: &str, data_dir: &str) -> bool {
    let dir = normalize_dir(data_dir);
    if !dir.ends_with(&format!("/{DATA_DIR_NAME}")) && dir != DATA_DIR_NAME {
        return false;
    }
    let cmd = normalize_path(command_line);
    let Some(index) = cmd.find(&dir) else {
        return false;
    };
    match cmd.as_bytes().get(index + dir.len()).copied() {
        None | Some(b' ' | b'"' | b'\'' | b'/') => true,
        Some(_) => false,
    }
}

pub(crate) fn player_pids_from_commands(
    own_pid: u32,
    data_dir: &str,
    processes: &[(u32, &str)],
) -> Vec<u32> {
    processes
        .iter()
        .filter_map(|(pid, command)| {
            if *pid == 0 || *pid == own_pid {
                return None;
            }
            command_uses_player_dir(command, data_dir).then_some(*pid)
        })
        .collect()
}

pub(crate) fn player_pids_from_details(
    own_pid: u32,
    data_dir: &str,
    processes: &[(u32, &str, &str)],
) -> Vec<u32> {
    let commands: Vec<(u32, &str)> = processes
        .iter()
        .map(|(pid, command, _)| (*pid, *command))
        .collect();
    let mut pids = player_pids_from_commands(own_pid, data_dir, &commands);
    for (pid, _command, extra) in processes {
        if *pid == 0 || *pid == own_pid || extra.is_empty() || pids.contains(pid) {
            continue;
        }
        if command_uses_player_dir(extra, data_dir) {
            pids.push(*pid);
        }
    }
    pids
}

trait PlayerRelease {
    fn terminate(&mut self);
    fn hide(&mut self);
    fn mark_silent(&mut self);
    fn destroy(&mut self);
}

#[cfg_attr(not(test), allow(dead_code))]
fn perform_release(reason: ReleaseReason, host: &mut impl PlayerRelease) {
    for step in release_steps(reason) {
        match step {
            ReleaseStep::Terminate => host.terminate(),
            ReleaseStep::Hide => host.hide(),
            ReleaseStep::MarkSilent => host.mark_silent(),
            ReleaseStep::Destroy => host.destroy(),
        }
    }
}

struct TauriHost<'a> {
    app: &'a AppHandle,
    generation: u64,
}

impl PlayerRelease for TauriHost<'_> {
    #[cfg_attr(not(test), allow(dead_code))]
    fn terminate(&mut self) {
        terminate_isolated_processes();
    }

    fn hide(&mut self) {
        if let Some(window) = self.app.get_window(LABEL) {
            let _ = window.hide();
        }
    }

    fn mark_silent(&mut self) {
        if self.generation == 0 {
            return;
        }
        if let Ok(mut guard) = SILENT_PLAYER_GENS.lock() {
            guard
                .get_or_insert_with(std::collections::HashSet::new)
                .insert(self.generation);
        }
    }

    fn destroy(&mut self) {
        SUPPRESS_CLOSE.store(true, Ordering::SeqCst);
        if let Some(window) = self.app.get_window(LABEL) {
            let _ = window.destroy();
        }
        SUPPRESS_CLOSE.store(false, Ordering::SeqCst);
        if self.app.get_window(LABEL).is_none() {
            PLAYER_OPEN.store(false, Ordering::SeqCst);
            PLAYER_READY.store(false, Ordering::SeqCst);
        }
    }
}

fn defer_to_main(app: AppHandle, work: impl FnOnce(&AppHandle) + Send + 'static) {
    thread::spawn(move || {
        let app_for_work = app.clone();
        let _ = app.run_on_main_thread(move || work(&app_for_work));
    });
}

fn read_url() -> Option<String> {
    PLAYER_URL.lock().ok().and_then(|guard| guard.clone())
}

fn store_url(url: Option<String>) {
    if let Ok(mut guard) = PLAYER_URL.lock() {
        *guard = url;
    }
}

fn store_pending(url: Option<String>) {
    if let Ok(mut guard) = PENDING_URL.lock() {
        *guard = url;
    }
}

fn take_pending() -> Option<String> {
    PENDING_URL.lock().ok().and_then(|mut guard| guard.take())
}

fn next_release_token() -> u64 {
    RELEASE_TOKEN
        .fetch_add(1, Ordering::SeqCst)
        .saturating_add(1)
}

fn release_is_current(token: u64, generation: u64) -> bool {
    token != 0
        && RELEASE_TOKEN.load(Ordering::SeqCst) == token
        && PLAYER_GEN.load(Ordering::SeqCst) == generation
}

fn note_hidden_without_destroy(app: &AppHandle, generation: u64) {
    if generation != 0 {
        if let Ok(mut guard) = SILENT_PLAYER_GENS.lock() {
            guard
                .get_or_insert_with(std::collections::HashSet::new)
                .insert(generation);
        }
    }
    store_url(None);
    // 主窗口收到一次即可。重复关闭不能再发，否则前端会把「关掉」再送回来。
    if CLOSE_NOTIFIED.swap(true, Ordering::SeqCst) {
        return;
    }
    let _ = app.emit_to("main", "external-player-closed", ());
}

fn finish_release_on_ui(
    app: &AppHandle,
    generation: u64,
    reason: ReleaseReason,
    isolated_clear: bool,
) -> bool {
    if isolated_clear {
        let full = release_steps(reason);
        debug_assert_eq!(full.first().copied(), Some(ReleaseStep::Terminate));
        debug_assert_eq!(&full[1..], ui_steps_after_kill(reason, true));
    }
    let mut host = TauriHost { app, generation };
    for step in ui_steps_after_kill(reason, isolated_clear) {
        match step {
            ReleaseStep::Terminate => {}
            ReleaseStep::Hide => host.hide(),
            ReleaseStep::MarkSilent => host.mark_silent(),
            ReleaseStep::Destroy => host.destroy(),
        }
    }
    isolated_clear
}

fn spawn_release(
    app: AppHandle,
    generation: u64,
    reason: ReleaseReason,
    token: u64,
    after: impl FnOnce(&AppHandle, bool) + Send + 'static,
) {
    thread::spawn(move || {
        let clear = isolated_destroy_is_safe(sweep_isolated_processes());
        let app_for_ui = app.clone();
        let _ = app.run_on_main_thread(move || {
            if !release_is_current(token, generation) {
                return;
            }
            let destroyed = finish_release_on_ui(&app_for_ui, generation, reason, clear);
            after(&app_for_ui, destroyed);
        });
        if !clear {
            retry_destroy(app, generation, reason, token);
        }
    });
}

fn retry_destroy(app: AppHandle, generation: u64, reason: ReleaseReason, token: u64) {
    thread::spawn(move || {
        for _ in 0..16 {
            thread::sleep(Duration::from_millis(400));
            if !release_is_current(token, generation) {
                return;
            }
            if !isolated_destroy_is_safe(sweep_isolated_processes()) {
                continue;
            }
            let app_for_ui = app.clone();
            let _ = app.run_on_main_thread(move || {
                if !release_is_current(token, generation) {
                    return;
                }
                let _ = finish_release_on_ui(&app_for_ui, generation, reason, true);
                if reason == ReleaseReason::Replace {
                    open_pending(&app_for_ui);
                }
            });
            return;
        }
        let app_for_ui = app.clone();
        let _ = app.run_on_main_thread(move || {
            if !release_is_current(token, generation) {
                return;
            }
            let _ = crate::diagnostic::append_log(
                &app_for_ui,
                "external player stayed hidden; isolated webview process was still alive",
            );
            if reason == ReleaseReason::Replace {
                store_pending(None);
                note_hidden_without_destroy(&app_for_ui, generation);
            }
        });
    });
}

fn open_pending(app: &AppHandle) {
    let Some(url) = take_pending() else {
        return;
    };
    match open_player(app, &url) {
        Ok(()) => store_url(Some(url)),
        Err(error) => {
            let _ = crate::diagnostic::append_log(app, &format!("external player {error}"));
        }
    }
}

fn schedule_failed_open(app: &AppHandle, generation: u64) {
    let token = next_release_token();
    spawn_release(
        app.clone(),
        generation,
        ReleaseReason::User,
        token,
        move |app, destroyed| {
            if !release_is_current(token, generation) {
                return;
            }
            store_url(None);
            if !destroyed {
                note_hidden_without_destroy(app, generation);
            }
        },
    );
}

pub(crate) fn request_user_close(app: &AppHandle) {
    if SUPPRESS_CLOSE.load(Ordering::SeqCst) {
        return;
    }
    let generation = PLAYER_GEN.load(Ordering::SeqCst);
    if generation == 0 {
        return;
    }
    if !PLAYER_OPEN.load(Ordering::SeqCst) && app.get_window(LABEL).is_none() {
        return;
    }
    // 让已经排队、但还没执行的打开请求失效，避免关掉之后又被旧任务拉起来。
    let _ = APPLY_TICKET.fetch_add(1, Ordering::SeqCst);
    store_pending(None);
    let token = next_release_token();
    let app = app.clone();
    spawn_release(
        app,
        generation,
        ReleaseReason::User,
        token,
        move |app, destroyed| {
            if !release_is_current(token, generation) {
                return;
            }
            store_url(None);
            if !destroyed {
                note_hidden_without_destroy(app, generation);
            }
        },
    );
}

#[tauri::command]
pub(crate) fn set_external_player(app: AppHandle, url: Option<String>) -> Result<(), String> {
    let desired = match url {
        Some(raw) => {
            let trimmed = raw.trim().to_string();
            if !external_player_url_allowed(&trimmed) {
                return Err("E_PLAYER_URL".to_string());
            }
            Some(trimmed)
        }
        None => None,
    };
    let ticket = APPLY_TICKET
        .fetch_add(1, Ordering::SeqCst)
        .saturating_add(1);
    defer_to_main(app, move |app| {
        if !should_apply_ticket(ticket, APPLY_TICKET.load(Ordering::SeqCst)) {
            return;
        }
        if let Err(error) = apply_player(app, desired) {
            let _ = crate::diagnostic::append_log(app, &format!("external player {error}"));
        }
    });
    Ok(())
}

fn apply_player(app: &AppHandle, desired: Option<String>) -> Result<(), String> {
    let current = read_url();
    let alive = app.get_window(LABEL).is_some();
    match plan_player_update(&current, &desired, alive) {
        PlayerPlan::AlreadyClosed => Ok(()),
        PlayerPlan::ShowExisting => {
            if let Some(window) = app.get_window(LABEL) {
                let _ = window.unminimize();
                let _ = window.show();
            }
            Ok(())
        }
        PlayerPlan::Replace => {
            let ticket = APPLY_TICKET.load(Ordering::SeqCst);
            if !alive {
                store_url(None);
                if let Some(url) = desired {
                    open_player(app, &url)?;
                    store_url(Some(url));
                }
                return Ok(());
            }
            let generation = PLAYER_GEN.load(Ordering::SeqCst);
            let reason = if desired.is_none() {
                ReleaseReason::User
            } else {
                ReleaseReason::Replace
            };
            store_pending(None);
            let token = next_release_token();
            let app = app.clone();
            spawn_release(app, generation, reason, token, move |app, destroyed| {
                if !should_apply_ticket(ticket, APPLY_TICKET.load(Ordering::SeqCst))
                    || !release_is_current(token, generation)
                {
                    return;
                }
                store_url(None);
                if destroyed {
                    if let Some(url) = desired {
                        if let Err(error) = open_player(app, &url) {
                            let _ = crate::diagnostic::append_log(
                                app,
                                &format!("external player {error}"),
                            );
                        } else {
                            store_url(Some(url));
                        }
                    }
                } else if let Some(url) = desired {
                    store_pending(Some(url));
                } else {
                    note_hidden_without_destroy(app, generation);
                }
            });
            Ok(())
        }
    }
}

fn open_player(app: &AppHandle, target: &str) -> Result<(), String> {
    if app.get_window(LABEL).is_some() {
        return Err("E_PLAYER_BUSY".to_string());
    }
    CLOSE_NOTIFIED.store(false, Ordering::SeqCst);
    let data_dir = player_data_dir(app)?;
    if let Ok(mut guard) = PLAYER_DATA_DIR.lock() {
        *guard = Some(data_dir.clone());
    }
    let generation = PLAYER_GEN.load(Ordering::SeqCst).saturating_add(1);
    PLAYER_GEN.store(generation, Ordering::SeqCst);
    PLAYER_OPEN.store(true, Ordering::SeqCst);
    PLAYER_READY.store(false, Ordering::SeqCst);
    arm_watchdog(app.clone(), generation, data_dir.clone());

    let parsed = target.parse().map_err(|_| "E_PLAYER_URL".to_string())?;
    let window = tauri::window::WindowBuilder::new(app, LABEL)
        .title("外部白噪音")
        .inner_size(420.0, 316.0)
        .min_inner_size(320.0, 180.0)
        .resizable(true)
        .decorations(player_uses_native_decorations())
        .always_on_top(true)
        .focused(false)
        .background_color(tauri::utils::config::Color(0xF6, 0xF5, 0xF0, 0xFF))
        .build()
        .map_err(|error| {
            PLAYER_OPEN.store(false, Ordering::SeqCst);
            error.to_string()
        })?;

    if let Err(error) = window.add_child(
        tauri::webview::WebviewBuilder::new(
            SHELL_LABEL,
            tauri::WebviewUrl::App("external-player.html".into()),
        ),
        tauri::LogicalPosition::new(0.0, 0.0),
        tauri::LogicalSize::new(420.0, HEADER_LOGICAL),
    ) {
        schedule_failed_open(app, generation);
        return Err(error.to_string());
    }
    if let Err(error) = window.add_child(
        tauri::webview::WebviewBuilder::new(PAGE_LABEL, tauri::WebviewUrl::External(parsed))
            .data_directory(data_dir)
            .user_agent(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            )
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
            .on_navigation(|url| player_navigation_allowed(url.scheme(), url.host_str())),
        tauri::LogicalPosition::new(0.0, HEADER_LOGICAL),
        tauri::LogicalSize::new(420.0, 280.0),
    ) {
        schedule_failed_open(app, generation);
        return Err(error.to_string());
    }
    place_noise_page(&window);

    let app_handle = app.clone();
    window.on_window_event(move |event| match event {
        tauri::WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            request_user_close(&app_handle);
        }
        tauri::WindowEvent::Resized(_) => {
            if let Some(window) = app_handle.get_window(LABEL) {
                place_noise_page(&window);
            }
        }
        tauri::WindowEvent::Destroyed => {
            let silent = SILENT_PLAYER_GENS
                .lock()
                .ok()
                .and_then(|mut guard| guard.as_mut().map(|gens| gens.remove(&generation)))
                .unwrap_or(false);
            if !destroyed_should_emit(silent, generation, PLAYER_GEN.load(Ordering::SeqCst)) {
                return;
            }
            store_url(None);
            PLAYER_OPEN.store(false, Ordering::SeqCst);
            PLAYER_READY.store(false, Ordering::SeqCst);
            let _ = app_handle.emit_to("main", "external-player-closed", ());
        }
        _ => {}
    });
    PLAYER_READY.store(true, Ordering::SeqCst);
    Ok(())
}

fn place_noise_page(window: &tauri::Window) {
    let Ok(size) = window.inner_size() else {
        return;
    };
    let scale = window.scale_factor().unwrap_or(1.0);
    let header = ((HEADER_LOGICAL * scale).round() as u32).min(size.height);
    for webview in window.webviews() {
        if webview.label() == SHELL_LABEL {
            let _ = webview.set_position(tauri::PhysicalPosition::new(0, 0));
            let _ = webview.set_size(tauri::PhysicalSize::new(size.width, header));
        } else if webview.label() == PAGE_LABEL {
            let _ = webview.set_position(tauri::PhysicalPosition::new(0, header));
            let _ = webview.set_size(tauri::PhysicalSize::new(
                size.width,
                size.height.saturating_sub(header),
            ));
        }
    }
}

fn player_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join(DATA_DIR_NAME);
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir)
}

fn arm_watchdog(app: AppHandle, generation: u64, data_dir: PathBuf) {
    thread::spawn(move || {
        let started = Instant::now();
        let mut misses = 0u32;
        loop {
            if !PLAYER_OPEN.load(Ordering::SeqCst)
                || PLAYER_GEN.load(Ordering::SeqCst) != generation
            {
                return;
            }
            let ready = PLAYER_READY.load(Ordering::SeqCst);
            if opening_should_abort(started.elapsed().as_millis(), ready) {
                // 只结束隔离网页进程，让卡住的创建调用返回。窗口是否还在，仍由打开流程自己收尾。
                terminate_dir(&data_dir);
                let app2 = app.clone();
                let _ = app.run_on_main_thread(move || {
                    let _ = crate::diagnostic::append_log(
                        &app2,
                        "external player open stalled; released isolated webview",
                    );
                });
                thread::sleep(Duration::from_secs(2));
                continue;
            }
            if ready && !ui_responds(&app, Duration::from_millis(500)) {
                misses = misses.saturating_add(1);
                if ui_hang_should_release(misses, true) {
                    // 先在这条后台线程结束隔离进程，再按「确认退出后才销毁」收尾。
                    terminate_dir(&data_dir);
                    let token = next_release_token();
                    let app2 = app.clone();
                    spawn_release(
                        app2,
                        generation,
                        ReleaseReason::User,
                        token,
                        move |app, destroyed| {
                            if !release_is_current(token, generation) {
                                return;
                            }
                            let _ = crate::diagnostic::append_log(
                                app,
                                "external player ui unresponsive; released isolated webview",
                            );
                            store_url(None);
                            if !destroyed {
                                note_hidden_without_destroy(app, generation);
                            }
                        },
                    );
                    return;
                }
            } else if ready {
                misses = 0;
            }
            thread::sleep(Duration::from_millis(300));
        }
    });
}

fn ui_responds(app: &AppHandle, timeout: Duration) -> bool {
    let flag = std::sync::Arc::new(AtomicBool::new(false));
    let flagged = flag.clone();
    if app
        .run_on_main_thread(move || {
            flagged.store(true, Ordering::SeqCst);
        })
        .is_err()
    {
        return true;
    }
    let started = Instant::now();
    while started.elapsed() < timeout {
        if flag.load(Ordering::SeqCst) {
            return true;
        }
        thread::sleep(Duration::from_millis(20));
    }
    false
}

#[cfg_attr(not(test), allow(dead_code))]
fn terminate_isolated_processes() {
    let Some(dir) = PLAYER_DATA_DIR.lock().ok().and_then(|guard| guard.clone()) else {
        return;
    };
    terminate_dir(&dir);
}

fn sweep_isolated_processes() -> IsolateSweep {
    let Some(dir) = PLAYER_DATA_DIR.lock().ok().and_then(|guard| guard.clone()) else {
        return IsolateSweep {
            matched: 0,
            remaining: 0,
        };
    };
    let (pids, host_unreadable) = processes_for_dir(&dir);
    let matched = pids.len();
    for pid in &pids {
        terminate_pid(*pid);
    }
    let remaining = if unseen_host_blocks_destroy(matched, host_unreadable) {
        1
    } else if pids.is_empty() {
        0
    } else {
        remaining_after_wait(&pids, Duration::from_millis(800))
    };
    IsolateSweep { matched, remaining }
}

fn terminate_dir(dir: &Path) {
    let (pids, _) = processes_for_dir(dir);
    for pid in pids {
        terminate_pid(pid);
    }
}

fn processes_for_dir(dir: &Path) -> (Vec<u32>, bool) {
    let dir_text = dir.to_string_lossy();
    let processes = webview_processes();
    let host_unreadable = processes
        .iter()
        .any(|item| item.host && item.command.trim().is_empty() && item.extra.is_empty());
    let borrowed: Vec<(u32, &str, &str)> = processes
        .iter()
        .map(|item| (item.pid, item.command.as_str(), item.extra.as_str()))
        .collect();
    (
        player_pids_from_details(std::process::id(), &dir_text, &borrowed),
        host_unreadable,
    )
}

struct ListedProcess {
    pid: u32,
    command: String,
    extra: String,
    host: bool,
}

fn webview_processes() -> Vec<ListedProcess> {
    let mut system = sysinfo::System::new();
    system.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::All,
        true,
        sysinfo::ProcessRefreshKind::nothing().with_cmd(sysinfo::UpdateKind::Always),
    );
    system
        .processes()
        .iter()
        .map(|(pid, process)| {
            let command = process
                .cmd()
                .iter()
                .map(|part| part.to_string_lossy())
                .collect::<Vec<_>>()
                .join(" ");
            let mut label = process.name().to_string_lossy().into_owned();
            if let Some(exe) = process.exe() {
                label.push(' ');
                label.push_str(&exe.to_string_lossy());
            }
            let extra = if looks_like_webview_process(&label) {
                linux_process_extra(pid.as_u32())
            } else {
                String::new()
            };
            ListedProcess {
                pid: pid.as_u32(),
                command,
                extra,
                host: webview_host_process(&label),
            }
        })
        .collect()
}

fn looks_like_webview_process(label: &str) -> bool {
    let label = label.to_ascii_lowercase();
    label.contains("webview") || label.contains("webkit") || label.contains("msedge")
}

fn webview_host_process(label: &str) -> bool {
    let label = label.to_ascii_lowercase();
    label.contains("msedgewebview2")
        || label.contains("webkitwebprocess")
        || label.contains("webkitnetworkprocess")
        || label.contains("com.apple.webkit")
}

pub(crate) fn unseen_host_blocks_destroy(matched: usize, host_unreadable: bool) -> bool {
    matched == 0 && host_unreadable
}

#[cfg(target_os = "linux")]
fn linux_process_extra(pid: u32) -> String {
    let mut parts = Vec::new();
    if let Ok(bytes) = std::fs::read(format!("/proc/{pid}/environ")) {
        parts.push(String::from_utf8_lossy(&bytes).replace('\0', " "));
    }
    if let Ok(text) = std::fs::read_to_string(format!("/proc/{pid}/maps")) {
        parts.push(text);
    }
    parts.join("\n")
}

#[cfg(not(target_os = "linux"))]
fn linux_process_extra(_pid: u32) -> String {
    String::new()
}

fn remaining_after_wait(pids: &[u32], timeout: Duration) -> usize {
    let started = Instant::now();
    loop {
        let alive = count_alive(pids);
        if alive == 0 || started.elapsed() >= timeout {
            return alive;
        }
        thread::sleep(Duration::from_millis(40));
    }
}

fn count_alive(pids: &[u32]) -> usize {
    let mut system = sysinfo::System::new();
    let wanted: Vec<sysinfo::Pid> = pids.iter().copied().map(sysinfo::Pid::from_u32).collect();
    system.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::Some(&wanted),
        true,
        sysinfo::ProcessRefreshKind::nothing(),
    );
    pids.iter()
        .filter(|pid| {
            system
                .process(sysinfo::Pid::from_u32(**pid))
                .is_some_and(|process| {
                    !matches!(
                        process.status(),
                        sysinfo::ProcessStatus::Zombie | sysinfo::ProcessStatus::Dead
                    )
                })
        })
        .count()
}

fn terminate_pid(pid: u32) {
    let mut command = if cfg!(windows) {
        let mut command = std::process::Command::new("taskkill");
        command.args(["/PID", &pid.to_string(), "/F", "/T"]);
        command
    } else {
        let mut command = std::process::Command::new("kill");
        command.args(["-9", &pid.to_string()]);
        command
    };
    let mut child = match command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(child) => child,
        Err(_) => return,
    };
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return,
            Ok(None) if started.elapsed() < Duration::from_millis(800) => {
                thread::sleep(Duration::from_millis(20));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return;
            }
        }
    }
}

fn normalize_path(value: &str) -> String {
    value.replace('\\', "/").to_ascii_lowercase()
}

fn normalize_dir(value: &str) -> String {
    let mut dir = normalize_path(value.trim());
    while dir.ends_with('/') {
        dir.pop();
    }
    dir
}

#[cfg(test)]
mod tests {
    use super::*;

    struct RecordingHost {
        steps: Vec<&'static str>,
    }

    impl PlayerRelease for RecordingHost {
        fn terminate(&mut self) {
            self.steps.push("terminate");
        }
        fn hide(&mut self) {
            self.steps.push("hide");
        }
        fn mark_silent(&mut self) {
            self.steps.push("mark-silent");
        }
        fn destroy(&mut self) {
            self.steps.push("destroy");
        }
    }

    #[test]
    fn failed_kill_hides_without_destroying_on_the_ui_thread() {
        assert_eq!(
            ui_steps_after_kill(ReleaseReason::User, false),
            &[ReleaseStep::Hide]
        );
        assert_eq!(
            ui_steps_after_kill(ReleaseReason::User, true),
            &[ReleaseStep::Hide, ReleaseStep::Destroy]
        );
        assert_eq!(
            ui_steps_after_kill(ReleaseReason::Replace, false),
            &[ReleaseStep::Hide]
        );
        assert_eq!(
            ui_steps_after_kill(ReleaseReason::Replace, true),
            &[
                ReleaseStep::Hide,
                ReleaseStep::MarkSilent,
                ReleaseStep::Destroy
            ]
        );
        assert!(!isolated_destroy_is_safe(IsolateSweep {
            matched: 2,
            remaining: 1
        }));
        assert!(isolated_destroy_is_safe(IsolateSweep {
            matched: 1,
            remaining: 0
        }));
        assert!(isolated_destroy_is_safe(IsolateSweep {
            matched: 0,
            remaining: 0
        }));
        assert!(unseen_host_blocks_destroy(0, true));
        assert!(!unseen_host_blocks_destroy(1, true));
        assert!(!unseen_host_blocks_destroy(0, false));
    }

    #[test]
    fn process_text_outside_the_command_line_still_identifies_the_isolated_directory() {
        let dir = "/tmp/external-player-webview";
        assert_eq!(
            player_pids_from_details(
                1,
                dir,
                &[(
                    2,
                    "WebKitNetworkProcess",
                    "7f00 r--p /tmp/external-player-webview/cache/cookies"
                )]
            ),
            vec![2]
        );
        assert!(
            player_pids_from_details(1, dir, &[(2, "WebKitNetworkProcess", "/tmp/other")])
                .is_empty()
        );
        assert!(player_pids_from_details(2, dir, &[(2, "WebKitNetworkProcess", dir)]).is_empty());
    }

    #[test]
    fn user_close_kills_the_isolated_page_before_destroy() {
        let mut host = RecordingHost { steps: Vec::new() };
        perform_release(ReleaseReason::User, &mut host);
        assert_eq!(host.steps, ["terminate", "hide", "destroy"]);
    }

    #[test]
    fn switching_source_stays_silent_so_playback_is_not_reset() {
        let mut host = RecordingHost { steps: Vec::new() };
        perform_release(ReleaseReason::Replace, &mut host);
        assert_eq!(host.steps, ["terminate", "hide", "mark-silent", "destroy"]);
    }

    #[test]
    fn destroyed_event_notifies_main_only_for_the_live_user_close() {
        assert!(destroyed_should_emit(false, 4, 4));
        assert!(!destroyed_should_emit(true, 4, 4));
        assert!(!destroyed_should_emit(false, 4, 5));
        assert!(!destroyed_should_emit(false, 0, 0));
    }

    #[test]
    fn same_url_reuses_a_live_window_and_close_removes_a_leftover() {
        let url =
            Some("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&autoplay=1".to_string());
        assert_eq!(
            plan_player_update(&url, &url, true),
            PlayerPlan::ShowExisting
        );
        assert_eq!(plan_player_update(&url, &url, false), PlayerPlan::Replace);
        assert_eq!(
            plan_player_update(&None, &None, false),
            PlayerPlan::AlreadyClosed
        );
        assert_eq!(plan_player_update(&None, &None, true), PlayerPlan::Replace);
        assert_eq!(plan_player_update(&url, &None, true), PlayerPlan::Replace);
    }

    #[test]
    fn only_the_latest_player_request_is_applied() {
        assert!(!should_apply_ticket(1, 2));
        assert!(should_apply_ticket(2, 2));
        assert!(!should_apply_ticket(0, 0));
    }

    #[test]
    fn hung_ui_releases_only_after_repeated_misses() {
        assert!(!ui_hang_should_release(1, true));
        assert!(ui_hang_should_release(2, true));
        assert!(!ui_hang_should_release(2, false));
        assert!(!opening_should_abort(7_999, false));
        assert!(opening_should_abort(8_000, false));
        assert!(!opening_should_abort(9_000, true));
    }

    #[test]
    fn process_kill_matches_only_the_isolated_player_directory() {
        let dir = r"C:\Users\a\AppData\Roaming\com.tongyunplanner.app\external-player-webview";
        let player = r#""msedgewebview2.exe" --user-data-dir=C:\Users\a\AppData\Roaming\com.tongyunplanner.app\external-player-webview"#;
        let main = r#""msedgewebview2.exe" --user-data-dir=C:\Users\a\AppData\Roaming\com.tongyunplanner.app\EBWebView"#;
        let sibling = r#""msedgewebview2.exe" --user-data-dir=C:\Users\a\AppData\Roaming\com.tongyunplanner.app\external-player-webview-other"#;
        assert!(command_uses_player_dir(player, dir));
        assert!(command_uses_player_dir(
            r#"msedgewebview2.exe --user-data-dir=/tmp/external-player-webview/Default"#,
            "/tmp/external-player-webview/"
        ));
        assert!(!command_uses_player_dir(main, dir));
        assert!(!command_uses_player_dir(sibling, dir));
        assert!(!command_uses_player_dir("tongyun-planner.exe", dir));
        assert!(!command_uses_player_dir(player, ""));
        assert_eq!(
            player_pids_from_commands(
                10,
                dir,
                &[(10, player), (11, main), (12, player), (0, player)]
            ),
            vec![12]
        );
    }

    #[test]
    fn external_player_only_allows_known_embed_pages() {
        assert!(external_player_url_allowed(
            "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&autoplay=1"
        ));
        assert!(external_player_url_allowed(
            "https://player.bilibili.com/player.html?bvid=BV1GJ411x7h7&autoplay=1"
        ));
        assert!(!external_player_url_allowed(
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
        ));
        assert!(!external_player_url_allowed(
            "https://evil.example/embed/dQw4w9WgXcQ"
        ));
        assert!(!external_player_url_allowed("file:///tmp/player.html"));
        assert!(!external_player_url_allowed(
            "https://user:pass@www.youtube.com/embed/dQw4w9WgXcQ"
        ));
        assert!(!external_player_url_allowed("http://127.0.0.1/"));
        assert!(!external_player_url_allowed("http://localhost/"));
        assert!(!player_uses_native_decorations());
    }

    #[test]
    fn playback_navigation_matches_the_old_https_or_about_rule() {
        assert!(player_navigation_allowed(
            "https",
            Some("www.youtube-nocookie.com")
        ));
        assert!(player_navigation_allowed(
            "https",
            Some("player.bilibili.com")
        ));
        assert!(player_navigation_allowed("https", Some("evil.example")));
        assert!(player_navigation_allowed("about", None));
        assert!(!player_navigation_allowed("http", Some("localhost")));
        assert!(!player_navigation_allowed("http", Some("127.0.0.1")));
        assert!(!player_navigation_allowed("http", Some("www.youtube.com")));
        assert!(!player_navigation_allowed("tauri", Some("localhost")));
        assert!(!player_navigation_allowed("asset", None));
        assert!(!player_navigation_allowed("blob", None));
        assert!(!player_navigation_allowed("file", None));
        assert!(!player_navigation_allowed("javascript", None));
    }
}
