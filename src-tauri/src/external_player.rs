//! 外部音源只在同一可执行文件的播放器模式中加载。它有自己的系统事件循环，
//! 不启动手帐、托盘、数据库或 Tauri IPC。主进程不持有、也不销毁第三方 WebView。
#[cfg(windows)]
use std::borrow::Cow;
use std::io::{self, Read, Write};
use std::path::PathBuf;
use std::process::{self, Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{
    atomic::{AtomicU8, Ordering},
    Arc,
};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use wry::http::{header::REFERER, HeaderMap, HeaderValue};

const PLAYER_FLAG: &str = "--external-noise-player";
// 管道首行传启动参数，后续单字节 0..=100 是百分比音量，255 唤起窗口。
const SHOW: u8 = 255;
const PLAYER_DIR: &str = "external-player-webview";

#[derive(Serialize, Deserialize)]
struct Launch {
    volume: u8,
    url: String,
    identifier: String,
    data_dir: PathBuf,
}

struct Request {
    id: u64,
    url: Option<String>,
}

pub(crate) struct Player {
    requests: Sender<Request>,
    volume: Arc<AtomicU8>,
}

#[tauri::command]
pub(crate) fn set_external_player_volume(
    window: tauri::WebviewWindow,
    player: tauri::State<'_, Player>,
    volume: f64,
) -> Result<(), &'static str> {
    if window.label() != "main" || !volume.is_finite() {
        return Err("E_PLAYER_VOLUME");
    }
    player.volume.store(
        (volume.clamp(0., 1.) * 100.).round() as u8,
        Ordering::Relaxed,
    );
    Ok(())
}

/// 只有主界面能选音源。命令只校验、入队，绝不在界面线程上等待进程。
#[tauri::command]
pub(crate) fn set_external_player(
    window: tauri::WebviewWindow,
    player: tauri::State<'_, Player>,
    request_id: u64,
    url: Option<String>,
) -> Result<(), &'static str> {
    if window.label() != "main" {
        return Err("E_PLAYER_CALLER");
    }
    let url = url.map(|value| value.trim().to_owned());
    if url.as_deref().is_some_and(|s| embed_provider(s).is_none()) {
        return Err("E_PLAYER_URL");
    }
    player
        .requests
        .send(Request {
            id: request_id,
            url,
        })
        .map_err(|_| "E_PLAYER_OFFLINE")
}

pub(crate) fn install(app: &AppHandle) -> io::Result<()> {
    let (tx, rx) = mpsc::channel();
    let handle = app.clone();
    let volume = Arc::new(AtomicU8::new(35));
    let desired_volume = volume.clone();
    thread::Builder::new()
        .name("external-player".into())
        .spawn(move || {
            supervise(
                rx,
                &desired_volume,
                |url, volume| {
                    let dir = handle
                        .path()
                        .app_data_dir()
                        .map_err(io::Error::other)?
                        .join(PLAYER_DIR);
                    std::fs::create_dir_all(&dir)?;
                    launch(
                        Command::new(std::env::current_exe()?).arg(PLAYER_FLAG),
                        &Launch {
                            volume,
                            url: url.into(),
                            identifier: handle.config().identifier.clone(),
                            data_dir: dir,
                        },
                    )
                },
                |id, error| {
                    if let Some(ref error) = error {
                        let _ = crate::diagnostic::append_log(
                            &handle,
                            &format!("external player: {error}"),
                        );
                    }
                    let _ = handle.emit_to(
                        "main",
                        "external-player-closed",
                        serde_json::json!({ "requestId": id, "failed": error.is_some() }),
                    );
                },
            );
        })?;
    app.manage(Player {
        requests: tx,
        volume,
    });
    Ok(())
}

fn launch(command: &mut Command, config: &Launch) -> io::Result<Child> {
    // 通过匿名管道传音源，不在命令行暴露用户保存的 URL。写端随父进程退出而关闭。
    let mut message = serde_json::to_vec(config)?;
    message.push(b'\n');
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW，调试版也不弹控制台。
    }
    let mut child = command.spawn()?;
    if let Err(error) = child.stdin.as_mut().unwrap().write_all(&message) {
        let _ = stop(&mut child);
        return Err(error);
    }
    Ok(child)
}

/// 只回收自己创建的子进程。正常关闭由管道 EOF 触发，不等网页卸载；
/// 初始化或系统事件循环卡住时仍能用这个 Child 的句柄结束它。
fn stop(child: &mut Child) -> io::Result<()> {
    drop(child.stdin.take());
    let start = Instant::now();
    while child.try_wait()?.is_none() {
        if start.elapsed() >= Duration::from_millis(300) {
            child.kill()?;
            child.wait()?;
            break;
        }
        thread::sleep(Duration::from_millis(10));
    }
    Ok(())
}

struct Playing {
    volume: u8,
    id: u64,
    url: String,
    child: Child,
}

fn newest(first: Request, requests: &Receiver<Request>) -> Request {
    requests.try_iter().fold(
        first,
        |current, next| {
            if next.id > current.id {
                next
            } else {
                current
            }
        },
    )
}

/// 唯一拥有子进程的线程。先回收再切换；只有自然关闭或异常退出才回传当前请求号。
fn supervise(
    rx: Receiver<Request>,
    volume: &AtomicU8,
    mut spawn: impl FnMut(&str, u8) -> io::Result<Child>,
    mut closed: impl FnMut(u64, Option<String>),
) {
    let mut active: Option<Playing> = None;
    let mut latest_id = 0;
    loop {
        let received = if active.is_some() {
            rx.recv_timeout(Duration::from_millis(100))
        } else {
            rx.recv().map_err(|_| RecvTimeoutError::Disconnected)
        };
        let mut request = match received {
            Ok(request) => request,
            Err(RecvTimeoutError::Disconnected) => {
                if let Some(mut old) = active {
                    let _ = stop(&mut old.child);
                }
                return;
            }
            Err(RecvTimeoutError::Timeout) => {
                let current = active.as_mut().unwrap();
                let error = match current.child.try_wait() {
                    Ok(None) => {
                        // 只转发滑块最新值，不让调音量抢占关闭请求或重新启动播放器。
                        let desired = volume.load(Ordering::Relaxed);
                        if current.volume != desired
                            && current
                                .child
                                .stdin
                                .as_mut()
                                .is_some_and(|pipe| pipe.write_all(&[desired]).is_ok())
                        {
                            current.volume = desired;
                        }
                        continue;
                    }
                    Ok(Some(status)) => match status.code() {
                        Some(0) => None,
                        Some(1) => Some("window or WebView creation failed".into()),
                        Some(2) => Some("player event loop unresponsive".into()),
                        Some(3) => Some("initial navigation timed out".into()),
                        _ => Some(format!("exit {status}")),
                    },
                    Err(error) => {
                        let _ = stop(&mut current.child);
                        Some(error.to_string())
                    }
                };
                closed(current.id, error);
                active = None;
                continue;
            }
        };
        // 快速切换时跳过尚未执行的中间请求。
        request = newest(request, &rx);
        if request.id <= latest_id {
            continue;
        }
        latest_id = request.id;
        if let Some(mut old) = active.take() {
            if request.url.as_ref() == Some(&old.url)
                && matches!(old.child.try_wait(), Ok(None))
                && old
                    .child
                    .stdin
                    .as_mut()
                    .is_some_and(|pipe| pipe.write_all(&[SHOW]).is_ok())
            {
                old.id = request.id;
                active = Some(old);
                continue;
            }
            if let Err(error) = stop(&mut old.child) {
                closed(request.id, Some(error.to_string()));
                active = Some(old);
                continue;
            }
            request = newest(request, &rx);
            latest_id = request.id;
        }
        if let Some(url) = request.url {
            let volume = volume.load(Ordering::Relaxed);
            match spawn(&url, volume) {
                Ok(child) => {
                    active = Some(Playing {
                        volume,
                        id: request.id,
                        url,
                        child,
                    })
                }
                Err(error) => closed(request.id, Some(error.to_string())),
            }
        }
    }
}

#[derive(PartialEq, Eq)]
enum Provider {
    YouTube,
    Bilibili,
}

fn embed_provider(raw: &str) -> Option<Provider> {
    let url = reqwest::Url::parse(raw).ok()?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    match url.host_str()? {
        "www.youtube-nocookie.com" | "www.youtube.com" => {
            let id = url.path().strip_prefix("/embed/")?;
            (id.len() == 11
                && id
                    .bytes()
                    .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, b'-' | b'_')))
            .then_some(Provider::YouTube)
        }
        "player.bilibili.com" if url.path() == "/player.html" => Some(Provider::Bilibili),
        _ => None,
    }
}

fn player_navigation_allowed(raw: &str) -> bool {
    reqwest::Url::parse(raw).is_ok_and(|url| {
        matches!(url.scheme(), "https" | "about") || is_youtube_wrapper_url(url.as_str())
    })
}

/// Windows 上承载 YouTube 嵌入页的本地包装页所用的自定义协议。
/// WebView2 会把它映射成 https://planner-noise.localhost/，包装页本身因此是合法的 HTTPS 来源。
#[cfg(windows)]
fn not_found() -> wry::http::Response<Cow<'static, [u8]>> {
    wry::http::Response::builder()
        .status(404)
        .body(Cow::<[u8]>::Borrowed(&[]))
        .expect("static response")
}

#[cfg(windows)]
const WRAPPER_SCHEME: &str = "planner-noise";
#[cfg(windows)]
const WRAPPER_URL: &str = "planner-noise://localhost/";

#[cfg(windows)]
fn is_youtube_wrapper_url(raw: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(raw) else {
        return false;
    };
    let local_wrapper = match url.scheme() {
        "planner-noise" => url.host_str() == Some("localhost"),
        "https" => url.host_str() == Some("planner-noise.localhost"),
        _ => false,
    };
    local_wrapper
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && matches!(url.path(), "" | "/")
        && url.query().is_none()
        && url.fragment().is_none()
}

#[cfg(not(windows))]
fn is_youtube_wrapper_url(_raw: &str) -> bool {
    false
}

#[cfg(any(windows, test))]
fn escape_html_attribute(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(ch),
        }
    }
    out
}

/// 包装页自身是本地 HTTPS 来源，页面里的全屏 iframe 由浏览器按默认策略
/// 自动带上该来源作为 Referer，不依赖导航时附加的自定义请求头。
/// 只接受已通过白名单校验的 YouTube 嵌入地址。
#[cfg(any(windows, test))]
fn youtube_wrapper_html(embed_url: &str) -> Option<String> {
    if embed_provider(embed_url) != Some(Provider::YouTube) {
        return None;
    }
    let src = escape_html_attribute(embed_url);
    Some(format!(
        concat!(
            r#"<!doctype html><html><head><meta charset="utf-8">"#,
            r#"<meta name="referrer" content="strict-origin-when-cross-origin">"#,
            r#"<style>html,body{{margin:0;height:100%;background:#000;overflow:hidden}}"#,
            r#"iframe{{border:0;width:100%;height:100%;display:block}}</style></head><body>"#,
            r#"<iframe src="{}" referrerpolicy="strict-origin-when-cross-origin" "#,
            r#"allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>"#,
            "</body></html>"
        ),
        src
    ))
}

/// YouTube 的桌面 WebView 要求以应用标识为 HTTPS 来源。仅向已验证的
/// YouTube 嵌入请求加 Referer，不将手帐页面、路径或用户信息发给播放器。
fn player_headers(target: &str, identifier: &str) -> io::Result<HeaderMap> {
    let provider = embed_provider(target)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "E_PLAYER_URL"))?;
    let mut headers = HeaderMap::new();
    if provider == Provider::YouTube {
        let origin = format!("https://{identifier}/");
        headers.insert(
            REFERER,
            HeaderValue::from_str(&origin).map_err(io::Error::other)?,
        );
    }
    Ok(headers)
}

pub(crate) fn is_player_process() -> bool {
    std::env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == PLAYER_FLAG)
}

enum PlayerEvent {
    Volume(u8),
    PageLoaded,
    Show,
    Ping(Sender<()>),
}

fn read_launch() -> io::Result<Launch> {
    let mut line = String::new();
    io::stdin().read_line(&mut line)?;
    Ok(serde_json::from_str(&line)?)
}

pub(crate) fn run_player() -> Result<(), Box<dyn std::error::Error>> {
    use tao::event::{Event, WindowEvent};
    use tao::event_loop::{ControlFlow, EventLoopBuilder};
    use tao::window::WindowBuilder;

    let config = read_launch()?;
    let headers = player_headers(&config.url, &config.identifier)?;
    // 系统事件循环有心跳并不能证明网页已开始加载，空白页也会响应事件。
    // 在创建窗口前开始计时，覆盖原生初始化卡住和首次导航没有发出的情况。
    let (first_page, loaded) = mpsc::sync_channel(1);
    thread::spawn(move || {
        if loaded.recv_timeout(Duration::from_secs(25)) == Err(RecvTimeoutError::Timeout) {
            process::exit(3);
        }
    });
    let events = EventLoopBuilder::<PlayerEvent>::with_user_event().build();
    #[cfg(target_os = "macos")]
    let events = {
        use tao::platform::macos::{ActivationPolicy, EventLoopExtMacOS};
        let mut events = events;
        events.set_activation_policy(ActivationPolicy::Accessory);
        events.set_activate_ignoring_other_apps(false);
        events
    };

    let control = events.create_proxy();
    thread::spawn(move || {
        let mut byte = [0];
        while io::stdin().read_exact(&mut byte).is_ok() {
            let event = match byte[0] {
                SHOW => PlayerEvent::Show,
                volume @ 0..=100 => PlayerEvent::Volume(volume),
                _ => continue,
            };
            let _ = control.send_event(event);
        }
        // 父进程停止、切换或意外退出。此进程没有手帐数据需要写回。
        process::exit(0);
    });

    let watchdog = events.create_proxy();
    thread::spawn(move || loop {
        let (reply, wait) = mpsc::channel();
        if watchdog.send_event(PlayerEvent::Ping(reply)).is_err()
            || wait.recv_timeout(Duration::from_secs(12)).is_err()
        {
            process::exit(2);
        }
        thread::sleep(Duration::from_secs(1));
    });

    let window = WindowBuilder::new()
        .with_title("外部白噪音")
        .with_inner_size(tao::dpi::LogicalSize::new(420.0, 280.0))
        .with_min_inner_size(tao::dpi::LogicalSize::new(320.0, 200.0))
        .with_always_on_top(true)
        .with_focused(false)
        .with_visible(false)
        .build(&events)?;
    let mut context = wry::WebContext::new(Some(config.data_dir));
    let page = events.create_proxy();
    let mut volume = config.volume.min(100);
    let volume_init = include_str!("external_player_volume.js")
        .replace("__INITIAL_PERCENT__", &volume.to_string());
    let builder = wry::WebViewBuilder::new_with_web_context(&mut context)
        .with_initialization_script(volume_init)
        .with_autoplay(true)
        .with_devtools(false)
        .with_download_started_handler(|_, _| false)
        .with_on_page_load_handler(move |_, url| {
            if url.starts_with("https://") {
                let _ = first_page.try_send(());
                let _ = page.send_event(PlayerEvent::PageLoaded);
            }
        })
        .with_navigation_handler(|url| player_navigation_allowed(&url))
        .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny);
    // WKWebView 不支持 data_directory，改用独立的非持久化数据存储。
    #[cfg(target_os = "macos")]
    let builder = builder.with_incognito(true);
    // WebView2 的 NavigateWithWebResourceRequest 会丢弃 Referer，导致 YouTube 报错误 153。
    // Windows 上改为加载本地 HTTPS 包装页，由页面内的 iframe 正常发出 Referer。
    #[cfg(windows)]
    let wrapper = (embed_provider(&config.url) == Some(Provider::YouTube))
        .then(|| youtube_wrapper_html(&config.url))
        .flatten();
    #[cfg(windows)]
    let builder = if let Some(html) = wrapper.clone() {
        use wry::WebViewBuilderExtWindows;
        builder.with_https_scheme(true).with_custom_protocol(
            WRAPPER_SCHEME.into(),
            move |_id, request| {
                let ok = request.method() == wry::http::Method::GET
                    && is_youtube_wrapper_url(&request.uri().to_string());
                if ok {
                    wry::http::Response::builder()
                        .header(wry::http::header::CONTENT_TYPE, "text/html; charset=utf-8")
                        .header("Referrer-Policy", "strict-origin-when-cross-origin")
                        .header("Cache-Control", "no-store")
                        .body(Cow::Owned(html.clone().into_bytes()))
                        .unwrap_or_else(|_| not_found())
                } else {
                    not_found()
                }
            },
        )
    } else {
        builder
    };
    #[cfg(windows)]
    let builder = if wrapper.is_some() {
        builder.with_url(WRAPPER_URL)
    } else if headers.is_empty() {
        builder.with_url(config.url)
    } else {
        builder.with_url_and_headers(config.url, headers)
    };
    #[cfg(not(windows))]
    let builder = if headers.is_empty() {
        builder.with_url(config.url)
    } else {
        builder.with_url_and_headers(config.url, headers)
    };
    #[cfg(any(target_os = "macos", windows))]
    let webview = builder.build(&window)?;
    #[cfg(target_os = "linux")]
    let webview = {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        builder.build_gtk(window.default_vbox().ok_or("missing player container")?)?
    };
    window.set_visible(true);
    events.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(PlayerEvent::Ping(reply)) => {
                let _ = reply.send(());
            }
            Event::UserEvent(event @ (PlayerEvent::Volume(_) | PlayerEvent::PageLoaded)) => {
                if let PlayerEvent::Volume(value) = event {
                    volume = value;
                }
                // 仅传数字，不向第三方页面暴露本机接口。
                let _ = webview.evaluate_script(&format!(
                    "window.dispatchEvent(new CustomEvent('planner-volume', {{ detail: {volume} }}))"
                ));
            }
            Event::UserEvent(PlayerEvent::Show) => {
                window.set_minimized(false);
                window.set_visible(true);
            }
            Event::WindowEvent {
                event: WindowEvent::CloseRequested | WindowEvent::Destroyed,
                ..
            } => {
                // 系统关闭按钮、Alt+F4 共用这一条路径。无需等待 WebView 的 Close。
                process::exit(0);
            }
            _ => {}
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const APP_ID: &str = "com.tongyunplanner.app";
    const TIMEOUT: Duration = Duration::from_secs(5);

    #[test]
    fn youtube_uses_the_app_as_referer_for_new_and_saved_links() {
        for host in ["www.youtube-nocookie.com", "www.youtube.com"] {
            let url = format!("https://{host}/embed/xliiGJNlnal?rel=0&autoplay=1");
            let headers = player_headers(&url, APP_ID).unwrap();
            assert_eq!(headers.len(), 1);
            assert_eq!(headers[REFERER], "https://com.tongyunplanner.app/");
            assert!(player_headers(&url, "bad\r\nX-Test: injected").is_err());
        }
    }

    #[test]
    fn bilibili_does_not_receive_the_youtube_header() {
        let url = "https://player.bilibili.com/player.html?bvid=BV1ue4y167SD&autoplay=1";
        assert!(player_headers(url, APP_ID).unwrap().is_empty());
    }

    #[test]
    fn rejects_untrusted_initial_requests_before_setting_headers() {
        for url in [
            "http://www.youtube.com/embed/xliiGJNlnal",
            "https://www.youtube.com/watch?v=xliiGJNlnal",
            "https://www.youtube.com/embed/not-an-id",
            "https://www.youtube.com/embed/xliiGJNlnal/more",
            "https://www.youtube-nocookie.com.evil.test/embed/xliiGJNlnal",
            "https://evil.test@www.youtube.com/embed/xliiGJNlnal",
            "https://player.bilibili.com:444/player.html",
            "https://player.bilibili.com/player.html#fragment",
            "https://player.bilibili.com/index.html",
            "http://127.0.0.1/",
            "file:///tmp/player.html",
        ] {
            assert!(player_headers(url, APP_ID).is_err(), "{url}");
        }
    }

    #[test]
    fn youtube_wrapper_embeds_only_whitelisted_youtube_urls() {
        for host in ["www.youtube-nocookie.com", "www.youtube.com"] {
            let url = format!("https://{host}/embed/xliiGJNlnal?rel=0&autoplay=1");
            let html = youtube_wrapper_html(&url).unwrap();
            assert!(html.contains(&format!(
                "<iframe src=\"https://{host}/embed/xliiGJNlnal?rel=0&amp;autoplay=1\""
            )));
            assert!(html.contains("referrerpolicy=\"strict-origin-when-cross-origin\""));
            assert!(html.contains("allow=\"autoplay;"));
            assert_eq!(html.matches("<iframe").count(), 1);
        }
        for url in [
            "https://player.bilibili.com/player.html?bvid=BV1ue4y167SD",
            "http://www.youtube.com/embed/xliiGJNlnal",
            "https://www.youtube.com/watch?v=xliiGJNlnal",
            "https://www.youtube.com.evil.test/embed/xliiGJNlnal",
        ] {
            assert!(youtube_wrapper_html(url).is_none(), "{url}");
        }
    }

    #[test]
    fn html_attribute_escaping_neutralizes_markup() {
        assert_eq!(
            escape_html_attribute("a&b\"c'd<e>"),
            "a&amp;b&quot;c&#39;d&lt;e&gt;"
        );
    }

    #[cfg(windows)]
    #[test]
    fn windows_wrapper_navigation_only_allows_the_local_wrapper_page() {
        for url in [
            "planner-noise://localhost/",
            "planner-noise://localhost",
            "https://planner-noise.localhost/",
        ] {
            assert!(player_navigation_allowed(url), "{url}");
        }
        for url in [
            "planner-noise://evil.test/",
            "http://planner-noise.localhost/",
            "https://planner-noise.localhost.evil.test/",
            "planner-noise://localhost/other",
            "planner-noise://localhost/?next=https://evil.test",
            "https://user@planner-noise.localhost/",
        ] {
            assert!(!player_navigation_allowed(url), "{url}");
        }
    }

    #[test]
    fn navigation_stays_restricted_to_https_and_about() {
        assert!(player_navigation_allowed(
            "https://www.youtube-nocookie.com/embed/xliiGJNlnal"
        ));
        assert!(player_navigation_allowed("about:blank"));
        for url in [
            "http://localhost/",
            "http://127.0.0.1/",
            "tauri://localhost/",
            "file:///tmp",
            "asset://localhost/",
            "blob:null/",
            "javascript:alert(1)",
        ] {
            assert!(!player_navigation_allowed(url), "{url}");
        }
    }

    // 只运行同一测试二进制中的管道读端，不初始化 Tauri、WebView 或网络。
    fn fixture(mode: &str) -> io::Result<Child> {
        let mut command = Command::new(std::env::current_exe()?);
        command
            .args(["--exact", "external_player::tests::pipe_lifecycle"])
            .env("PLANNER_TEST_PIPE", "1");
        launch(
            &mut command,
            &Launch {
                volume: 35,
                url: mode.into(),
                data_dir: "播放器 测试目录".into(),
                identifier: APP_ID.into(),
            },
        )
    }

    #[test]
    fn pipe_lifecycle() {
        if std::env::var_os("PLANNER_TEST_PIPE").is_some() {
            let config = read_launch().unwrap();
            assert_eq!(config.identifier, APP_ID);
            assert_eq!(config.data_dir, PathBuf::from("播放器 测试目录"));
            let mut byte = [0];
            match config.url.as_str() {
                "stop" => assert_eq!(io::stdin().read(&mut byte).unwrap(), 0),
                "hang" => thread::sleep(Duration::from_secs(30)),
                "show" => {
                    io::stdin().read_exact(&mut byte).unwrap();
                    assert_eq!(byte, [SHOW]);
                }
                "volume" => {
                    assert_eq!(config.volume, 35);
                    io::stdin().read_exact(&mut byte).unwrap();
                    assert_eq!(byte, [83]);
                    io::stdin().read_exact(&mut byte).unwrap();
                    assert_eq!(byte, [0]);
                }
                "crash" => process::exit(2),
                "close" => (),
                _ => panic!("unexpected launch"),
            }
            return;
        }

        let mut child = fixture("stop").unwrap();
        stop(&mut child).unwrap();
        assert!(child.try_wait().unwrap().unwrap().success());
        let mut stuck = fixture("hang").unwrap();
        let started = Instant::now();
        stop(&mut stuck).unwrap();
        assert!(started.elapsed() < TIMEOUT);
        assert!(!stuck.try_wait().unwrap().unwrap().success());
    }

    #[test]
    fn switches_and_stops_even_when_the_old_child_ignores_eof() {
        let (tx, rx) = mpsc::channel();
        let (started, openings) = mpsc::channel();
        let (done, exits) = mpsc::channel();
        let worker = thread::spawn(move || {
            supervise(
                rx,
                &AtomicU8::new(35),
                |mode, _| {
                    let child = fixture(mode)?;
                    started.send(mode.to_owned()).unwrap();
                    Ok(child)
                },
                |id, error| done.send((id, error)).unwrap(),
            )
        });
        let send = |id, mode: Option<&str>| {
            tx.send(Request {
                id,
                url: mode.map(String::from),
            })
            .unwrap();
        };
        send(1, Some("hang"));
        assert_eq!(openings.recv_timeout(TIMEOUT).unwrap(), "hang");
        send(2, Some("show"));
        assert_eq!(openings.recv_timeout(TIMEOUT).unwrap(), "show");
        send(3, Some("show")); // 原窗口收到 SHOW，无需启动第二个进程。
        assert_eq!(exits.recv_timeout(TIMEOUT).unwrap(), (3, None));
        send(4, Some("stop"));
        assert_eq!(openings.recv_timeout(TIMEOUT).unwrap(), "stop");
        send(5, None);
        send(4, Some("hang")); // 迟到的旧播放命令不能拉回已关闭的小窗。
        send(6, Some("crash"));
        assert_eq!(openings.recv_timeout(TIMEOUT).unwrap(), "crash");
        let (id, error) = exits.recv_timeout(TIMEOUT).unwrap();
        assert_eq!(id, 6);
        assert_eq!(error.as_deref(), Some("player event loop unresponsive"));
        send(7, Some("close"));
        assert_eq!(exits.recv_timeout(TIMEOUT).unwrap(), (7, None));
        drop(tx);
        worker.join().unwrap();
        assert!(exits.try_recv().is_err());
    }

    #[test]
    fn slider_updates_reach_a_live_child_without_reopening() {
        let mut child = fixture("volume").unwrap();
        child.stdin.as_mut().unwrap().write_all(&[83, 0]).unwrap();
        assert!(child.wait().unwrap().success());
    }

    #[test]
    fn queued_stop_wins_and_start_failure_reports_only_the_live_id() {
        let (tx, rx) = mpsc::channel();
        tx.send(Request { id: 2, url: None }).unwrap();
        tx.send(Request {
            id: 1,
            url: Some("cancelled".into()),
        })
        .unwrap();
        drop(tx);
        supervise(
            rx,
            &AtomicU8::new(35),
            |_, _| panic!("reopened after stop"),
            |_, _| panic!("spurious close"),
        );

        let (tx, rx) = mpsc::channel();
        tx.send(Request {
            id: 3,
            url: Some("start".into()),
        })
        .unwrap();
        drop(tx);
        let mut failures = vec![];
        supervise(
            rx,
            &AtomicU8::new(35),
            |_, _| Err(io::Error::other("spawn failed")),
            |id, err| failures.push((id, err)),
        );
        assert_eq!(failures, vec![(3, Some("spawn failed".into()))]);
    }
}
