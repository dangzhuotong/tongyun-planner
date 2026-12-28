import { logger } from "./utils/logger";
import React, { useEffect, useState, useRef, useCallback, useMemo } from "react";
import { flushDiagnosticLog } from "./utils/diagnosticLog";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { Task } from "./types";
import type { MainSlot } from "./plugins/host/slots";
import { TitleBar } from "./components/TitleBar";
import { Sidebar } from "./components/Sidebar";
const DashboardView = React.lazy(() =>
  import("./components/DashboardView").then((m) => ({ default: m.DashboardView })),
);
const MatrixView = React.lazy(() =>
  import("./components/MatrixView").then((m) => ({ default: m.MatrixView })),
);
const ListView = React.lazy(() =>
  import("./components/ListView").then((m) => ({ default: m.ListView })),
);
import { TaskDetailModal } from "./components/TaskDetailModal";
const CalendarView = React.lazy(() =>
  import("./components/CalendarView").then((m) => ({ default: m.CalendarView })),
);
const StickyNotesView = React.lazy(() =>
  import("./components/StickyNotesView").then((m) => ({ default: m.StickyNotesView })),
);
import { CelebrationOverlay } from "./components/CelebrationOverlay";
const AnalyticsView = React.lazy(() =>
  import("./components/AnalyticsView").then((m) => ({ default: m.AnalyticsView })),
);
const CompletedView = React.lazy(() =>
  import("./components/CompletedView").then((m) => ({ default: m.CompletedView })),
);
const WidgetWindow = React.lazy(() =>
  import("./components/WidgetWindow").then((m) => ({ default: m.WidgetWindow })),
);
import { CommandPalette } from "./components/CommandPalette";
const SettingsView = React.lazy(() =>
  import("./components/SettingsView").then((m) => ({ default: m.SettingsView })),
);
import { FloatingNoteWindow } from "./components/FloatingNoteWindow";
const CountdownView = React.lazy(() =>
  import("./components/CountdownView").then((m) => ({ default: m.CountdownView })),
);
const FlowMode = React.lazy(() =>
  import("./components/FlowMode").then((m) => ({ default: m.FlowMode })),
);
const GanttView = React.lazy(() =>
  import("./components/GanttView").then((m) => ({ default: m.GanttView })),
);
const JournalView = React.lazy(() =>
  import("./components/JournalView").then((m) => ({ default: m.JournalView })),
);
const MemoryView = React.lazy(() =>
  import("./components/MemoryView").then((m) => ({ default: m.MemoryView })),
);
import type { Update } from "@tauri-apps/plugin-updater";
import { UpdateModal } from "./components/UpdateModal";
import { checkForAppUpdate } from "./utils/updater";
import { LegacySyncNotice } from "./components/sync/LegacySyncNotice";
import { detectLegacySyncBackend } from "./utils/sync/legacyBackends";
import { SunsetShutdownModal } from "./components/sunset/SunsetShutdownModal";
import { EnergyTimeBlockModal } from "./components/energy/EnergyTimeBlockModal";
import { QuickCaptureModal } from "./components/QuickCaptureModal";
import { shouldPromptSunsetShutdown, getTodayString } from "./utils/sunsetShutdown";
import { PluginHostProvider, usePluginHost } from "./plugins/host/PluginHostContext";
import { PluginErrorBoundary } from "./plugins/host/PluginErrorBoundary";

const viewFallback = (
  <div className="flex-grow flex items-center justify-center text-slate-400 text-sm py-20">
    <span className="animate-pulse">…</span>
  </div>
);
import { audioEngine } from "./utils/audioEngine";
import { Sparkles, LayoutGrid, ListTodo, Clock, BookOpen, Settings } from "lucide-react";
import { LanguageProvider, useTranslation } from "./i18n/LanguageContext";
import { useTasks } from "./hooks/useTasks";
import { usePomodoro } from "./hooks/usePomodoro";
import { useStickyNotes } from "./hooks/useStickyNotes";
import { useCountdown } from "./hooks/useCountdown";
import { useCustomization } from "./hooks/useCustomization";
import { useAI } from "./hooks/useAI";
import { useWidget } from "./hooks/useWidget";
import { useHabits } from "./hooks/useHabits";
import { useDebouncedPersistence } from "./hooks/useDebouncedPersistence";
import type { JournalEntry } from "./types";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { PomodoroContext } from "./context/PomodoroContext";
import { PersonalProvider, usePersonal } from "./context/PersonalContext";
import { createId } from "./utils/id";
import { getLocalDateString } from "./utils/date";
import { safeJsonParse } from "./utils/json";
import { syncEngine } from "./utils/sync/engine";
import { journalRepository, taskRepository } from "./data/repositories";
import { flushPendingStorage } from "./utils/deferredStorage";
import { sidebarStatusFromSync } from "./utils/sync/sidebarDbStatus";
import { storage } from "./utils/unifiedStorage";
import {
  SYNC_APPLIED_EVENT,
  bumpSyncVersion,
  bumpCategoryVersion,
  dedupeActiveTasks,
  withLocalSecrets,
  type SyncCategory,
  type SyncData,
  type SyncConflict,
} from "./utils/sync/types";
import { beginSyncApply, consumeCategoryReplace, endSyncApply, isSyncApplying } from "./utils/sync/syncApplyGuard";
import {
  clearDismissedJournalTodos,
  isJournalTodoDismissed,
} from "./utils/journalTodoLink";
import { usePomodoroTimer, type MicroBreakSession } from "./hooks/usePomodoroTimer";
import { MicroBreakOverlay } from "./components/MicroBreakOverlay";
import { getRandomMicroBreakTheme, pickMicroBreakDurationSec } from "./utils/microBreak";
import { useDueNotifications } from "./hooks/useDueNotifications";
import { useCrossWindowSync } from "./hooks/useCrossWindowSync";
import { useStoreInit } from "./hooks/useStoreInit";
import { usePlannerAgent } from "./hooks/usePlannerAgent";
import { SyncConflictModal } from "./components/sync/SyncConflictModal";
import { ensureDailySnapshot } from "./utils/sync/localSnapshots";
import { applyWindowTitle } from "./utils/windowTitle";

/** 当前 webview 是否为主窗口（同步调度 / 退出刷盘只允许主窗口执行，避免挂件、便签窗口重复同步或抢先退出） */
function isMainWebview(): boolean {
  if (typeof window === "undefined" || !(window as any).__TAURI_INTERNALS__) return true;
  try {
    return getCurrentWebviewWindow().label === "main";
  } catch {
    return false;
  }
}

function AppInner() {
  return (
    <PersonalProvider>
      <AppBody />
    </PersonalProvider>
  );
}

function AppBody() {
  const { t, setLocale, locale } = useTranslation();
  const tasksHook = useTasks();
  const {
    tasks,
    completedTasks,
    handleAddTask,
    handleEditTask,
    handleDeleteTask,
    handleUndoDelete,
  } = tasksHook;
  const pomodoroHook = usePomodoro();
  const { handleStartFocus, pomodoroTaskId, setPomodoroTaskId, setPomodoroTaskTitle } = pomodoroHook;
  const notesHook = useStickyNotes();
  const countdownHook = useCountdown();
  const customizationHook = useCustomization();
  const widgetHook = useWidget();
  const habitsHook = useHabits();
  const aiHook = useAI(customizationHook.customizationConfig);
  const { aiPreviewTasks, setAiPreviewTasks, setAiInputText, setAiInputMessage, aiAutoCategorize } =
    aiHook;

  const [windowLabel, setWindowLabel] = useState<string>("main");
  const [syncStatus, setSyncStatus] = useState<"synced" | "syncing" | "error">("synced");
  const [lastBackupTime, setLastBackupTime] = useState<number | null>(() => {
    const saved = localStorage.getItem("aero_last_backup_time");
    return saved ? parseInt(saved, 10) : null;
  });
  const isFirstLoad = useRef(true);
  const isRestoringRef = useRef(false);
  const [isHydrated, setIsHydrated] = useState(false);
  const [syncConflicts, setSyncConflicts] = useState<SyncConflict[]>(() => syncEngine.conflicts);
  const [conflictDismissedKey, setConflictDismissedKey] = useState<string | null>(null);

  const conflictSetKey = useMemo(() => {
    if (syncConflicts.length === 0) return "";
    return syncConflicts
      .map((c) => `${c.category}:${c.remoteFingerprint || c.remoteManifestVersion}`)
      .sort()
      .join("|");
  }, [syncConflicts]);

  useEffect(() => {
    const handleReopenConflict = () => {
      setConflictDismissedKey(null);
    };
    window.addEventListener("tongyun-reopen-conflict-modal", handleReopenConflict);
    return () => window.removeEventListener("tongyun-reopen-conflict-modal", handleReopenConflict);
  }, []);

  const [celebrationData, setCelebrationData] = useState<{
    message: string;
    task?: { id: string; title: string };
  } | null>(null);

  const setCelebrationMessage = useCallback(
    (msg: string | null, task?: { id: string; title: string }) => {
      if (msg === null) {
        setCelebrationData(null);
      } else {
        setCelebrationData({ message: msg, task });
      }
    },
    [],
  );
  const [activeBreak, setActiveBreak] = useState<MicroBreakSession | null>(null);
  const [previewBreak, setPreviewBreak] = useState<MicroBreakSession | null>(null);
  const microBreakSession = activeBreak ?? previewBreak;
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelPreview = useCallback(() => {
    if (previewTimer.current !== null) clearTimeout(previewTimer.current);
    previewTimer.current = null;
    setPreviewBreak(null);
  }, []);
  const handleMicroBreak = useCallback(
    (session: MicroBreakSession | null) => {
      cancelPreview();
      setActiveBreak(session);
    },
    [cancelPreview],
  );
  const [microBreakToast, setMicroBreakToast] = useState<string | null>(null);
  const microBreakToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showMicroBreakToast = useCallback((text: string) => {
    setMicroBreakToast(text);
    if (microBreakToastTimer.current) clearTimeout(microBreakToastTimer.current);
    microBreakToastTimer.current = setTimeout(() => setMicroBreakToast(null), 5000);
  }, []);
  const handleTestMicroBreak = useCallback(() => {
    if (activeBreak) return;
    cancelPreview();
    try {
      void audioEngine.playMicroBreakSound();
    } catch {
      // ignore audio play errors in background
    }
    const durationSec = pickMicroBreakDurationSec(
      pomodoroHook.microBreakDurationMinSec,
      pomodoroHook.microBreakDurationMaxSec,
    );
    previewTimer.current = setTimeout(() => {
      cancelPreview();
      try {
        void audioEngine.playMicroBreakEndSound();
      } catch {
        // ignore audio play errors in background
      }
    }, durationSec * 1000);
    setPreviewBreak({
      skip: cancelPreview,
      theme: getRandomMicroBreakTheme(),
      durationSec,
    });
  }, [
    activeBreak,
    cancelPreview,
    pomodoroHook.microBreakDurationMinSec,
    pomodoroHook.microBreakDurationMaxSec,
  ]);
  const [deleteUndoToast, setDeleteUndoToast] = useState<string | null>(null);
  const deleteUndoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [activeTab, setActiveTab] = useState<MainSlot>("home");
  const [flowMode, setFlowMode] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  // 傍晚下班自动提醒日落离线（18:00后且今日未做）
  const [sunsetShutdownOpen, setSunsetShutdownOpen] = useState(() => {
    const lastDate = localStorage.getItem("tongyun_last_sunset_date");
    return shouldPromptSunsetShutdown(new Date(), lastDate);
  });
  const [energyTimeBlockOpen, setEnergyTimeBlockOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);

  // Cmd/Ctrl+K 全局快捷键与极速捕捉胶囊 (Alt+N / Ctrl+Shift+K)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      } else if (
        (e.altKey && e.key.toLowerCase() === "n") ||
        ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "k")
      ) {
        e.preventDefault();
        setQuickCaptureOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  useEffect(() => {
    void applyWindowTitle(t.app.title, (title) => getCurrentWebviewWindow().setTitle(title));
  }, [t.app.title]);

  useEffect(() => {
    const cfgLocale = customizationHook.customizationConfig.locale;
    if (cfgLocale && cfgLocale !== locale) {
      setLocale(cfgLocale);
    }
  }, [customizationHook.customizationConfig.locale, locale, setLocale]);

  const { journal, journalReady, journalAddTodo, handleUpsertJournal, setJournal } = usePersonal();

  // ============ handler ref 转发 (#4) ============
  // initStore 的 useEffect 依赖为 []，但需要在跨窗口 listener 里调用最新的 hook 函数。
  // 用 ref 转发：每次 render 更新 ref.current，listener 通过 handlersRef.current.xxx 调用最新引用。
  const handlersRef = useRef({
    tasksHook,
    pomodoroHook,
    notesHook,
    countdownHook,
    customizationHook,
    widgetHook,
    setLocale,
  });
  useEffect(() => {
    handlersRef.current = {
      tasksHook,
      pomodoroHook,
      notesHook,
      countdownHook,
      customizationHook,
      widgetHook,
      setLocale,
    };
  });

  // 日记变更时读最新任务，任务变更本身无需重新扫描日记。
  const agentJournalCreatesRef = useRef(new Set<string>());
  const previousJournalTodoStateRef = useRef<Map<string, string>>(new Map());
  const previousJournalTodoToggleRef = useRef<boolean | null>(null);

  useEffect(() => {
    if (!isHydrated || !journalReady) return;
    const latest = handlersRef.current.tasksHook;
    const knownTasks = [...latest.tasks, ...latest.completedTasks];
    const previous = previousJournalTodoStateRef.current;
    const previousToggle = previousJournalTodoToggleRef.current;
    const toggleChanged = previousToggle !== null && previousToggle !== journalAddTodo;
    if (previousToggle === false && journalAddTodo) clearDismissedJournalTodos();
    const nextState = new Map<string, string>();
    const changedEntries: JournalEntry[] = [];

    for (const entry of journal) {
      const signature = `${entry.updatedAt || 0}:${entry.date}:${entry.content.slice(0, 200)}`;
      nextState.set(entry.id, signature);
      if (agentJournalCreatesRef.current.delete(entry.id)) continue;
      // Initial hydration is a baseline, not a new edit to every old journal entry.
      if (previousToggle !== null && (toggleChanged || previous.get(entry.id) !== signature)) {
        changedEntries.push(entry);
      }
    }
    previousJournalTodoStateRef.current = nextState;
    previousJournalTodoToggleRef.current = journalAddTodo;
    // 同步回写只是换了数组，日记内容没变就不生成。守卫还在时更不能新建，否则会把刚删的待办写回去。
    if (isSyncApplying() || changedEntries.length === 0) return;

    const deletedTaskIds: string[] = [];
    for (const entry of changedEntries) {
      if (!entry.isDaily) continue;
      const title = `日记 ${entry.date}`;
      const linked = knownTasks.filter(
        (task) =>
          task.journalId === entry.id || (task.tags?.includes("日记") && task.title === title),
      );
      const activeLinked = latest.tasks.filter(
        (task) =>
          task.journalId === entry.id || (task.tags?.includes("日记") && task.title === title),
      );
      if (journalAddTodo) {
        if (isJournalTodoDismissed(entry.id, entry.date) || linked.length > 0) continue;
        handleAddTask({
          title,
          description: entry.content.slice(0, 200),
          notes: "",
          category: "important-not-urgent",
          dueDate: entry.date,
          isExplicit: true,
          tags: ["日记"],
          journalId: entry.id,
        });
      } else {
        for (const task of activeLinked) {
          if (task.journalId === entry.id) deletedTaskIds.push(task.id);
        }
      }
    }
    latest.handleDeleteTasks(deletedTaskIds);
  }, [journal, journalAddTodo, isHydrated, journalReady, handleAddTask]);

  // ============ Store Initialization ============
  const windowLabelRef = useRef("main");
  useStoreInit(handlersRef, setWindowLabel, windowLabelRef, setIsHydrated);

  // ============ 跨窗口 event listener ============
  useCrossWindowSync(handlersRef, windowLabelRef, setJournal);

  // ============ State Persistence (#2) ============
  // 统一改为 debounce 写入：isHydrated 后才启用，250ms 合并多次变更为一次落盘。
  useDebouncedPersistence(notesHook.stickyNotes, "aero_sticky_notes", 250, isHydrated);
  useDebouncedPersistence(
    customizationHook.customizationConfig,
    "aero_customization_config",
    250,
    isHydrated,
  );
  useDebouncedPersistence(pomodoroHook.pomodoroLogs, "aero_pomodoro_logs", 250, isHydrated);
  useDebouncedPersistence(countdownHook.countdowns, "tongyun_countdowns", 250, isHydrated);

  usePlannerAgent(windowLabel === "main", isHydrated && journalReady, {
    tasks: tasksHook.tasks,
    completed: tasksHook.completedTasks,
    notes: notesHook.stickyNotes,
    journal,
    addTask: handleAddTask,
    addNote: notesHook.handleAddNote,
    addJournal: (entry) => {
      agentJournalCreatesRef.current.add(entry.id);
      handleUpsertJournal(entry);
    },
  });

  // ============ Pomodoro Timer Effect ============
  usePomodoroTimer({
    pomodoroHook,
    locale,
    windowLabel,
    t,
    onCelebration: setCelebrationMessage,
    onToast: showMicroBreakToast,
    onMicroBreak: handleMicroBreak,
  });

  // Audio cleanup
  useEffect(() => {
    return () => {
      if (previewTimer.current !== null) clearTimeout(previewTimer.current);
      if (microBreakToastTimer.current !== null) clearTimeout(microBreakToastTimer.current);
      if (deleteUndoTimerRef.current !== null) clearTimeout(deleteUndoTimerRef.current);
      audioEngine.close();
    };
  }, []);

  const handleStartFocusWithToast = useCallback(
    (taskId: string, taskTitle: string) => {
      handleStartFocus(taskId, taskTitle);
      showMicroBreakToast(
        (t.taskCard.startFocusToast || "已开始专注任务：「{title}」🍅").replace(
          "{title}",
          taskTitle,
        ),
      );
    },
    [handleStartFocus, showMicroBreakToast, t.taskCard.startFocusToast],
  );

  // ============ 任务到期系统通知 ============
  const dueNotifications = useDueNotifications({
    isHydrated,
    locale,
    tasks: tasksHook.tasks,
    completedTasks: tasksHook.completedTasks,
    onOpenTask: (taskId) => {
      try {
        getCurrentWebviewWindow()
          .setFocus()
          .catch(() => {});
      } catch {
        /* browser / non-tauri */
      }
      setActiveTab("home");
      setFlowMode(false);
      tasksHook.setDetailTaskId(taskId);
    },
  });

  // ============ 自动更新状态与启动静默检查 ============
  const [activeUpdate, setActiveUpdate] = useState<Update | null>(null);

  useEffect(() => {
    const handleShowUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<Update>;
      if (customEvent.detail) {
        setActiveUpdate(customEvent.detail);
      }
    };
    window.addEventListener("tongyun-show-update", handleShowUpdate);
    return () => window.removeEventListener("tongyun-show-update", handleShowUpdate);
  }, []);

  useEffect(() => {
    if (windowLabelRef.current !== "main") return;
    const timer = setTimeout(async () => {
      try {
        const update = await checkForAppUpdate();
        if (update) {
          setActiveUpdate(update);
        }
      } catch (err) {
        logger.warn("[App] Silent update check skipped/failed:", err);
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, []);

  // ============ 旧版同步后端迁移提醒 ============
  // hydration 完成后（本地设置已从 Store 恢复）才检测，只在主窗口提示一次
  const legacySyncBackend = useMemo(() => {
    if (!isHydrated || !isMainWebview()) return null;
    try {
      return detectLegacySyncBackend();
    } catch (err) {
      logger.warn("[App] Legacy sync backend check failed:", err);
      return null;
    }
  }, [isHydrated]);
  const [legacyNoticeDismissed, setLegacyNoticeDismissed] = useState(false);
  const showLegacySyncNotice = legacySyncBackend !== null && !legacyNoticeDismissed;

  const handleGoSettingsFromNotice = useCallback(() => {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem("tongyun_settings_initial_tab", "sync");
    }
    setActiveTab("settings");
    setFlowMode(false);
  }, []);

  // ============ AI Confirm Tasks ============
  const handleConfirmAiTasks = useCallback(() => {
    if (aiPreviewTasks.length === 0) return;
    aiPreviewTasks.forEach((item) => {
      handleAddTask({
        title: item.title,
        description: item.description || "",
        notes: item.notes || "",
        category: item.category,
        dueDate: item.dueDate || getLocalDateString(),
        dueTime: item.dueTime || undefined,
        isExplicit: true,
      });
    });
    const count = aiPreviewTasks.length;
    setAiPreviewTasks([]);
    setAiInputText("");
    setAiInputMessage({
      type: "success",
      text: `🎉 AI 成功规划并录入 ${count} 项日程待办！`,
    });
  }, [aiPreviewTasks, handleAddTask, setAiPreviewTasks, setAiInputText, setAiInputMessage]);

  // ============ Celebration on Complete ============
  const triggerCelebration = useCallback(() => {
    if (customizationHook.customizationConfig.enableCelebration === false) return;
    const fixedPool =
      locale === "en"
        ? [
            "You're amazing! 🎉",
            "Nailed it! 💪",
            "Perfect! ✨",
            "On fire! 🚀",
            "Task destroyer! 🏆",
            "Unstoppable! 😎",
            "What a day! ☀️",
            "Have a cookie! 🍪",
            "Brilliant! 🔥",
            "Flawless! ⭐",
          ]
        : [
            "你真牛逼！🎉",
            "太强了吧！💪",
            "完美收官！✨",
            "效率爆表！🚀",
            "任务终结者！🏆",
            "无敌是多么寂寞！😎",
            "今天也是元气满满的一天！☀️",
            "你值得一朵小红花 🌸",
            "帅呆了！🔥",
            "行云流水！⭐",
          ];
    let aiPool: string[] = [];
    try {
      const stored = localStorage.getItem("tongyun_ai_praise");
      if (stored) aiPool = safeJsonParse(stored, []);
    } catch {
      /* ignore parse error */
    }
    const pool = [...fixedPool, ...aiPool];
    setCelebrationMessage(pool[Math.floor(Math.random() * pool.length)]);
  }, [customizationHook.customizationConfig.enableCelebration, locale, setCelebrationMessage]);

  const originalHandleComplete = tasksHook.handleComplete;
  const originalHandleCompleteTasks = tasksHook.handleCompleteTasks;
  const wrappedHandleCompleteTasks = useCallback(
    (ids: string[]) => {
      const result = originalHandleCompleteTasks(ids);
      if (result.completedCount > 0) triggerCelebration();
      return result;
    },
    [originalHandleCompleteTasks, triggerCelebration],
  );
  const wrappedHandleComplete = useCallback(
    (id: string) => {
      originalHandleComplete(id);
      if (customizationHook.customizationConfig.enableCelebration !== false) {
        const fixedPool =
          locale === "en"
            ? [
                "You're amazing! 🎉",
                "Nailed it! 💪",
                "Perfect! ✨",
                "On fire! 🚀",
                "Task destroyer! 🏆",
                "Unstoppable! 😎",
                "What a day! ☀️",
                "Have a cookie! 🍪",
                "Brilliant! 🔥",
                "Flawless! ⭐",
              ]
            : [
                "你真牛逼！🎉",
                "太强了吧！💪",
                "完美收官！✨",
                "效率爆表！🚀",
                "任务终结者！🏆",
                "无敌是多么寂寞！😎",
                "今天也是元气满满的一天！☀️",
                "你值得一朵小红花 🌸",
                "帅呆了！🔥",
                "行云流水！⭐",
              ];
        let aiPool: string[] = [];
        try {
          const stored = localStorage.getItem("tongyun_ai_praise");
          if (stored) aiPool = safeJsonParse(stored, []);
        } catch {
          /* ignore parse error */
        }
        const pool = [...fixedPool, ...aiPool];
        setCelebrationMessage(pool[Math.floor(Math.random() * pool.length)]);
      }
    },
    [
      originalHandleComplete,
      customizationHook.customizationConfig.enableCelebration,
      locale,
      setCelebrationMessage,
    ],
  );

  const wrappedHandleDeleteTask = useCallback(
    (id: string) => {
      audioEngine.playPaperSwipeSound();
      const victim = tasks.find((t) => t.id === id) || completedTasks.find((t) => t.id === id);
      handleDeleteTask(id);
      if (pomodoroTaskId === id) {
        setPomodoroTaskId(null);
        setPomodoroTaskTitle(null);
      }
      if (!victim) return;
      if (deleteUndoTimerRef.current) clearTimeout(deleteUndoTimerRef.current);
      setDeleteUndoToast(victim.title);
      deleteUndoTimerRef.current = setTimeout(() => {
        setDeleteUndoToast(null);
        deleteUndoTimerRef.current = null;
      }, 5000);
    },
    [tasks, completedTasks, handleDeleteTask, pomodoroTaskId, setPomodoroTaskId, setPomodoroTaskTitle],
  );

  const originalHandleDeleteTasks = tasksHook.handleDeleteTasks;
  const wrappedHandleDeleteTasks = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      audioEngine.playPaperSwipeSound();
      originalHandleDeleteTasks(ids);
      if (pomodoroTaskId && ids.includes(pomodoroTaskId)) {
        setPomodoroTaskId(null);
        setPomodoroTaskTitle(null);
      }
    },
    [originalHandleDeleteTasks, pomodoroTaskId, setPomodoroTaskId, setPomodoroTaskTitle],
  );

  const wrappedHandleEditTask = useCallback(
    (id: string, updates: Partial<Task>) => {
      handleEditTask(id, updates);
      if (pomodoroTaskId === id && updates.title !== undefined) {
        setPomodoroTaskTitle(updates.title);
      }
    },
    [handleEditTask, pomodoroTaskId, setPomodoroTaskTitle],
  );

  const handleUndoDeleteClick = useCallback(() => {
    if (deleteUndoTimerRef.current) {
      clearTimeout(deleteUndoTimerRef.current);
      deleteUndoTimerRef.current = null;
    }
    audioEngine.playPopSound();
    handleUndoDelete();
    setDeleteUndoToast(null);
  }, [handleUndoDelete]);

  // ============ 云端同步（统一走 syncEngine）============
  const applySyncDataToState = useCallback(
    (data: SyncData) => {
      if (!data || typeof data !== "object" || !Array.isArray(data.tasks)) {
        consumeCategoryReplace();
        if (data) logger.warn("[sync] Received invalid SyncData without tasks array, ignoring");
        return;
      }
      const replacements = consumeCategoryReplace();
      if (!replacements.size) return;
      beginSyncApply();
      isRestoringRef.current = true;
      try {
        if (replacements.has("tasks") || replacements.has("completedTasks")) {
          const completed = Array.isArray(data.completedTasks) ? data.completedTasks : [];
          const tasks = dedupeActiveTasks(data.tasks, completed);
          tasksHook.setTasks(tasks);
          tasksHook.setCompletedTasks(completed);
          tasksHook.replaceStoredTasks(tasks, completed, false);
        }
        if (replacements.has("stickyNotes") && Array.isArray(data.stickyNotes)) {
          notesHook.setStickyNotes(data.stickyNotes);
        }
        if (replacements.has("pomodoroLogs") && Array.isArray(data.pomodoroLogs)) {
          pomodoroHook.setPomodoroLogs(data.pomodoroLogs);
        }
        if (replacements.has("countdowns") && Array.isArray(data.countdowns)) {
          countdownHook.setCountdowns(data.countdowns);
        }
        if (replacements.has("journal") && Array.isArray(data.journal)) {
          setJournal(data.journal);
          localStorage.setItem("tongyun_journal", JSON.stringify(data.journal));
          journalRepository.syncSnapshot(data.journal);
        }
        if (replacements.has("config") && data.customizationConfig) {
          customizationHook.setCustomizationConfig((prev) =>
            withLocalSecrets(data.customizationConfig!, prev),
          );
        }
      } finally {
        endSyncApply();
      }
    },
    [tasksHook, notesHook, pomodoroHook, countdownHook, customizationHook, setJournal],
  );

  // 监听 syncEngine 拉取远程数据后刷新 UI
  useEffect(() => {
    const handler = (e: Event) => {
      const data = (e as CustomEvent<SyncData>).detail;
      applySyncDataToState(data);
    };
    window.addEventListener(SYNC_APPLIED_EVENT, handler);
    return () => window.removeEventListener(SYNC_APPLIED_EVENT, handler);
  }, [applySyncDataToState]);

  // 侧栏只跟个人远端库写入。WebDAV 失败留在设置页。公司名册读失败和派活写失败不进这里。
  // 存储恢复之后再读 tongyun_sync_backend，避免构造时凭 WebDAV 地址把后端猜错。
  useEffect(() => {
    let cancelled = false;
    storage
      .init()
      .catch((error) => {
        logger.error("Failed to restore storage before roster read", error);
      })
      .then(() => {
        if (cancelled) return;
        syncEngine.reloadFromStorage();
      })
      .catch((error) => {
        logger.error("Failed to restore storage", error);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const apply = (state: {
      backend: typeof syncEngine.currentBackend;
      status: typeof syncEngine.status;
      channel: typeof syncEngine.statusChannel;
      lastSyncTime: number | null;
      conflicts: SyncConflict[];
    }) => {
      setSyncStatus(
        sidebarStatusFromSync({
          backend: state.backend,
          status: state.status,
          channel: state.channel,
        }),
      );
      if (state.lastSyncTime) {
        setLastBackupTime(state.lastSyncTime);
      }
      setSyncConflicts(state.conflicts || []);
    };
    apply({
      backend: syncEngine.currentBackend,
      status: syncEngine.status,
      channel: syncEngine.statusChannel,
      lastSyncTime: syncEngine.lastSyncTime,
      conflicts: syncEngine.conflicts,
    });
    return syncEngine.subscribe(apply);
  }, []);

  // ============ 数据变更 → 按分类标记脏 + 递增版本号 ============
  // 之前 markDirty() 无参会把所有分类都标记脏，导致「改一处也全量上传所有分类文件」。
  // 现在用 diff 比对，只把真正变化的分类标记脏，sync 时只上传变化的文件，减少无谓的全量上传。
  // 云端 apply / isSyncApplying 期间不 bump，避免空本地被标脏后盖掉远端。
  const prevSyncDataRef = useRef<{
    tasks: Task[];
    completedTasks: Task[];
    stickyNotes: unknown;
    config: unknown;
    pomodoroLogs: unknown;
    countdowns: unknown;
  } | null>(null);

  useEffect(() => {
    if (isFirstLoad.current) return;
    if (!isHydrated) return;
    if (isRestoringRef.current || isSyncApplying()) {
      isRestoringRef.current = false;
      prevSyncDataRef.current = {
        tasks: tasksHook.tasks,
        completedTasks: tasksHook.completedTasks,
        stickyNotes: notesHook.stickyNotes,
        config: customizationHook.customizationConfig,
        pomodoroLogs: pomodoroHook.pomodoroLogs,
        countdowns: countdownHook.countdowns,
      };
      return;
    }

    const prev = prevSyncDataRef.current;
    if (!prev) {
      // hydration 后首次运行：只记录基线，不标记脏，防止空/初始数据被推上远端
      prevSyncDataRef.current = {
        tasks: tasksHook.tasks,
        completedTasks: tasksHook.completedTasks,
        stickyNotes: notesHook.stickyNotes,
        config: customizationHook.customizationConfig,
        pomodoroLogs: pomodoroHook.pomodoroLogs,
        countdowns: countdownHook.countdowns,
      };
      return;
    }

    const changed: SyncCategory[] = [];
    if (prev.tasks !== tasksHook.tasks) changed.push("tasks");
    if (prev.completedTasks !== tasksHook.completedTasks) changed.push("completedTasks");
    if (prev.stickyNotes !== notesHook.stickyNotes) changed.push("stickyNotes");
    if (prev.config !== customizationHook.customizationConfig) changed.push("config");
    if (prev.pomodoroLogs !== pomodoroHook.pomodoroLogs) changed.push("pomodoroLogs");
    if (prev.countdowns !== countdownHook.countdowns) changed.push("countdowns");

    prevSyncDataRef.current = {
      tasks: tasksHook.tasks,
      completedTasks: tasksHook.completedTasks,
      stickyNotes: notesHook.stickyNotes,
      config: customizationHook.customizationConfig,
      pomodoroLogs: pomodoroHook.pomodoroLogs,
      countdowns: countdownHook.countdowns,
    };
    if (changed.length === 0) return;
    bumpSyncVersion();
    for (const c of changed) {
      bumpCategoryVersion(c);
      syncEngine.markDirty(c);
    }
  }, [
    isHydrated,
    tasksHook.tasks,
    tasksHook.completedTasks,
    notesHook.stickyNotes,
    customizationHook.customizationConfig,
    pomodoroHook.pomodoroLogs,
    countdownHook.countdowns,
  ]);

  // 自动同步开关（仅 main 窗口）。
  useEffect(() => {
    if (!isHydrated || !isMainWebview()) return;
    syncEngine.reloadFromStorage();
    syncEngine.setAutoSync(customizationHook.customizationConfig.enableAutoBackup !== false);
    return () => {
      syncEngine.setAutoSync(false);
    };
  }, [isHydrated, customizationHook.customizationConfig.enableAutoBackup]);

  useEffect(() => {
    isFirstLoad.current = false;
  }, []);

  // 启动时从云端同步（仅 main 窗口）
  useEffect(() => {
    if (!isHydrated || !isMainWebview()) return;
    syncEngine.reloadFromStorage();
    if (customizationHook.customizationConfig.enableAutoBackup === false) return;
    if (!syncEngine.isConfigured()) return;
    const timer = setTimeout(() => syncEngine.sync(), 3000);
    return () => clearTimeout(timer);
  }, [isHydrated, customizationHook.customizationConfig.enableAutoBackup]);

  // 每日本地自动快照（仅 main 窗口）：启动后稍候检查一次，之后每小时检查（跨过午夜也能补上当天快照），保留最近 14 份
  useEffect(() => {
    if (!isHydrated || !isMainWebview()) return;
    const run = () => {
      void ensureDailySnapshot();
    };
    const timer = setTimeout(run, 10000);
    const interval = setInterval(run, 60 * 60 * 1000);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [isHydrated]);

  // 监听 Tauri 窗口隐藏及退出事件（仅 main 窗口）
  useEffect(() => {
    if (typeof window === "undefined" || !(window as any).__TAURI_INTERNALS__) return;
    // listen() 默认接收所有目标的事件，因此必须按真实窗口 label 过滤，只让主窗口处理
    if (!isMainWebview()) return;

    let cancelled = false;
    const unlisteners: Array<() => void> = [];
    const keep = (fn: () => void) => {
      // effect 已清理（如 StrictMode 二次挂载）时立即注销，避免重复监听
      if (cancelled) fn();
      else unlisteners.push(fn);
    };

    listen("tongyun-main-hidden", () => {
      syncEngine.flush(8000);
    })
      .then(keep)
      .catch(() => {});

    listen("tongyun-quit-requested", async () => {
      try {
        flushPendingStorage();
        const results = await Promise.allSettled([
          taskRepository.flushPendingWrites(),
          syncEngine.flush(6000),
        ]);
        flushPendingStorage();
        await storage.flushNow();
        for (const result of results) {
          if (result.status === "rejected") {
            logger.error("[App] quit flush failed:", result.reason);
          }
        }
      } finally {
        try {
          await invoke("app_quit_ready");
        } catch (e) {
          logger.error("[App] app_quit_ready failed:", e);
        }
      }
    })
      .then(keep)
      .catch(() => {});

    return () => {
      cancelled = true;
      unlisteners.forEach((fn) => fn());
    };
  }, []);

  // Add task with AI auto-categorize
  const handleAddTaskWithAI = useCallback(
    async (taskData: {
      title: string;
      description?: string;
      notes?: string;
      category?: Task["category"];
      dueDate?: string;
      dueTime?: string;
      isExplicit?: boolean;
      repeat?: any;
      tags?: string[];
      project?: string;
      priority?: Task["priority"];
      assigneeKind?: Task["assigneeKind"];
      assigneeAgentId?: Task["assigneeAgentId"];
      runStatus?: Task["runStatus"];
      pipelineTaskId?: Task["pipelineTaskId"];
      id?: string;
    }) => {
      const isAgent = taskData.assigneeKind === "agent";
      const fullData = {
        title: taskData.title,
        description: taskData.description || "",
        notes: taskData.notes || "",
        category: taskData.category || "important-not-urgent",
        dueDate: taskData.dueDate || getLocalDateString(),
        dueTime: taskData.dueTime,
        isExplicit: taskData.isExplicit ?? isAgent,
        repeat: taskData.repeat,
        tags: taskData.tags,
        project: taskData.project,
        priority: taskData.priority,
        assigneeKind: taskData.assigneeKind,
        assigneeAgentId: taskData.assigneeAgentId,
        runStatus: taskData.runStatus,
        pipelineTaskId: taskData.pipelineTaskId,
        id: taskData.id,
      };
      const created = await handleAddTask(fullData);

      // useAI 负责判断配置和开关。返回时用户可能已经改过任务。
      if (!isAgent && !fullData.isExplicit) {
        const category = await aiAutoCategorize(fullData.title, fullData.description);
        if (category && category !== fullData.category) {
          handleEditTask(created.taskId, { category }, created.newTask);
        }
      }
      return created;
    },
    [handleAddTask, handleEditTask, aiAutoCategorize],
  );

  // News → action linkage (feature A): turn an article into a task / journal entry
  const handleNewsSaveTask = useCallback(
    (ref: { title: string; url: string }) => {
      handleAddTaskWithAI({
        title: ref.title,
        description: ref.url,
        notes: ref.url,
        category: "important-not-urgent",
        dueDate: getLocalDateString(),
        priority: "low",
        tags: ["资讯"],
      });
    },
    [handleAddTaskWithAI],
  );

  const handleNewsSaveJournal = useCallback(
    (ref: { title: string; url: string; description?: string }) => {
      const entry: JournalEntry = {
        id: createId(),
        linkKey: "news-" + createId(),
        title: ref.title,
        content: (ref.description ? ref.description + "\n\n" : "") + "来源: " + (ref.url || ""),
        date: getLocalDateString(),
        isDaily: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      handleUpsertJournal(entry);
    },
    [handleUpsertJournal],
  );

  const handlePinNoteToDesktop = useCallback(async (id: string) => {
    try {
      const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
      const label = `note-${id}`;
      const noteWindow = new WebviewWindow(label, {
        url: `${window.location.origin}${window.location.pathname}?noteId=${id}`,
        title: `便签贴-${id}`,
        width: 240,
        height: 240,
        resizable: true,
        decorations: false,
        transparent: true,
        alwaysOnTop: true,
        skipTaskbar: true,
        shadow: false,
      });
      noteWindow.once("tauri://error", () => {
        WebviewWindow.getByLabel(label)?.then((w) => w?.setFocus());
      });
    } catch (err) {
      logger.error("创建桌面便签贴失败", err);
    }
  }, []);

  const handleQuickCaptureTask = useCallback(
    (taskData: { title: string; category?: any; tags?: string[]; dueDate?: string }) => {
      handleAddTaskWithAI({
        title: taskData.title,
        description: "",
        notes: "",
        category: taskData.category || "important-urgent",
        dueDate: taskData.dueDate || getLocalDateString(),
        priority: "medium",
        tags: taskData.tags || [],
      });
    },
    [handleAddTaskWithAI],
  );

  const handleQuickCaptureNote = useCallback(
    (text: string) => {
      notesHook.handleAddNote(text);
    },
    [notesHook],
  );

  const handleQuickCaptureJournal = useCallback(
    (text: string) => {
      const today = getLocalDateString();
      const existing = journal.find((e) => e.isDaily && e.date === today);
      if (existing) {
        handleUpsertJournal({
          ...existing,
          content: existing.content ? `${existing.content}\n\n${text}` : text,
          updatedAt: Date.now(),
        });
      } else {
        handleUpsertJournal({
          id: createId(),
          linkKey: today,
          title: today,
          date: today,
          content: text,
          isDaily: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      }
    },
    [journal, handleUpsertJournal],
  );

  const handleSunsetTomorrowAnchor = useCallback(
    (anchorText: string) => {
      const today = getLocalDateString();
      const existing = journal.find((e) => e.isDaily && e.date === today);
      const anchorFormatted = `\n\n📌 **明日启动锚点**：${anchorText}`;
      if (existing) {
        handleUpsertJournal({
          ...existing,
          content: existing.content
            ? `${existing.content}${anchorFormatted}`
            : `📌 **明日启动锚点**：${anchorText}`,
          updatedAt: Date.now(),
        });
      } else {
        handleUpsertJournal({
          id: createId(),
          linkKey: today,
          title: today,
          date: today,
          content: `📌 **明日启动锚点**：${anchorText}`,
          isDaily: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      }
    },
    [journal, handleUpsertJournal],
  );

  // ============ FloatingNote / Widget / Main Render ============
  if (windowLabel.startsWith("note-")) {
    const noteId = windowLabel.substring(5);
    return <FloatingNoteWindow noteId={noteId} />;
  }

  if (windowLabel === "widget") {
    return (
      <React.Suspense fallback={<div className="w-full h-screen bg-[#FAFAF8]" />}>
        <WidgetWindow
          tasks={tasks}
          completedTasks={tasksHook.completedTasks}
          stickyNotes={notesHook.stickyNotes}
          progressPercentage={tasksHook.progressPercentage}
          pomodoroLogs={pomodoroHook.pomodoroLogs}
          isWidgetLocked={widgetHook.isWidgetLocked}
          handleToggleWidgetLock={widgetHook.handleToggleWidgetLock}
          handleComplete={wrappedHandleComplete}
          handleSnooze={tasksHook.handleSnooze}
          handleToggleSubtask={tasksHook.handleToggleSubtask}
          handleAddSubtask={tasksHook.handleAddSubtask}
          handleAddNote={notesHook.handleAddNote}
          handleDeleteNote={notesHook.handleDeleteNote}
          handleEditNoteText={notesHook.handleEditNoteText}
          handleChangeNoteColor={notesHook.handleChangeNoteColor}
          pomodoroIsActive={pomodoroHook.pomodoroIsActive}
          setPomodoroIsActive={pomodoroHook.setPomodoroIsActive}
          pomodoroTimeLeft={pomodoroHook.pomodoroTimeLeft}
          setPomodoroTimeLeft={pomodoroHook.setPomodoroTimeLeft}
          pomodoroIsBreak={pomodoroHook.pomodoroIsBreak}
          pomodoroSessionCount={pomodoroHook.pomodoroSessionCount}
          focusDuration={pomodoroHook.focusDuration}
          setFocusDuration={pomodoroHook.setFocusDuration}
          breakDuration={pomodoroHook.breakDuration}
          setBreakDuration={pomodoroHook.setBreakDuration}
          syncPomodoro={pomodoroHook.syncPomodoro}
          handleAddTask={handleAddTask}
          handleEditTask={wrappedHandleEditTask}
          handleSaveNotes={tasksHook.handleSaveNotes}
          handleUpdateTags={tasksHook.handleUpdateTags}
          customizationConfig={customizationHook.customizationConfig}
          pomodoroTaskId={pomodoroTaskId}
          pomodoroTaskTitle={pomodoroHook.pomodoroTaskTitle}
          setPomodoroTaskId={setPomodoroTaskId}
          setPomodoroTaskTitle={setPomodoroTaskTitle}
          handleStartFocus={handleStartFocus}
          handleToggleFavorite={tasksHook.handleToggleFavorite}
          celebrationMessage={celebrationData?.message || null}
          onClearCelebration={() => setCelebrationMessage(null)}
          handleUndoComplete={tasksHook.handleUndoComplete}
        />
      </React.Suspense>
    );
  }

  return (
    <PluginHostProvider
      saveTask={handleNewsSaveTask}
      saveJournal={handleNewsSaveJournal}
      config={customizationHook.customizationConfig}
    >
      <PomodoroContext.Provider value={pomodoroHook}>
        <MainLayout
          flowMode={flowMode}
          setFlowMode={setFlowMode}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          t={t}
          fontFamily={customizationHook.customizationConfig.fontFamily || "sans"}
          tasks={tasksHook.tasks}
          completedTasks={tasksHook.completedTasks}
          journal={journal}
          progressPercentage={tasksHook.progressPercentage}
          wrappedHandleComplete={wrappedHandleComplete}
          wrappedHandleCompleteTasks={wrappedHandleCompleteTasks}
          handleEditTasks={tasksHook.handleEditTasks}
          handleDeleteTask={wrappedHandleDeleteTask}
          handleDeleteTasks={wrappedHandleDeleteTasks}
          handleTaskClick={tasksHook.handleTaskClick}
          handleCloseDetail={tasksHook.handleCloseDetail}
          handleToggleSubtask={tasksHook.handleToggleSubtask}
          handleAddSubtask={tasksHook.handleAddSubtask}
          handleSaveNotes={tasksHook.handleSaveNotes}
          handleUpdateTags={tasksHook.handleUpdateTags}
          handleEditTask={wrappedHandleEditTask}
          handleUndoComplete={tasksHook.handleUndoComplete}
          handleToggleFavorite={tasksHook.handleToggleFavorite}
          handleTogglePin={tasksHook.handleTogglePin}
          handleAddTaskWithAI={handleAddTaskWithAI}
          handleConfirmAiTasks={handleConfirmAiTasks}
          expandedNoteId={tasksHook.expandedNoteId}
          setExpandedNoteId={tasksHook.setExpandedNoteId}
          editingNotes={tasksHook.editingNotes}
          setEditingNotes={tasksHook.setEditingNotes}
          detailTaskId={tasksHook.detailTaskId}
          notesHook={notesHook}
          countdownHook={countdownHook}
          widgetHook={widgetHook}
          aiHook={aiHook}
          customizationHook={customizationHook}
          habitsHook={habitsHook}
          handlePinNoteToDesktop={handlePinNoteToDesktop}
          celebrationData={celebrationData}
          onClearCelebration={() => setCelebrationData(null)}
          deleteUndoToast={deleteUndoToast}
          onUndoDelete={handleUndoDeleteClick}
          syncStatus={syncStatus}
          lastBackupTime={lastBackupTime}
          commandPaletteOpen={commandPaletteOpen}
          setCommandPaletteOpen={setCommandPaletteOpen}
          windowLabel={windowLabel}
          resetTasks={tasksHook.resetTasks}
          handleStartFocus={handleStartFocusWithToast}
          activeFocusTaskId={pomodoroTaskId}
          isPomodoroActive={pomodoroHook.pomodoroIsActive}
          pomodoroLogs={pomodoroHook.pomodoroLogs}
          alertSoundType={pomodoroHook.alertSoundType}
          setAlertSoundType={pomodoroHook.setAlertSoundType}
          handleClearCompleted={tasksHook.handleClearCompleted}
          onTestMicroBreak={handleTestMicroBreak}
          onOpenSunsetShutdown={() => setSunsetShutdownOpen(true)}
          onOpenEnergyTimeBlock={() => setEnergyTimeBlockOpen(true)}
          onOpenQuickCapture={() => setQuickCaptureOpen(true)}
        />
        <SunsetShutdownModal
          isOpen={sunsetShutdownOpen}
          onClose={() => {
            setSunsetShutdownOpen(false);
            try {
              localStorage.setItem("tongyun_last_sunset_date", getTodayString());
            } catch {
              // ignore localStorage quota errors
            }
          }}
          tasks={tasksHook.tasks}
          completedTasks={tasksHook.completedTasks}
          pomodoroLogs={pomodoroHook.pomodoroLogs}
          onUpdateTasks={(updated) => tasksHook.saveTasks(updated)}
          onAppendJournalNote={handleSunsetTomorrowAnchor}
        />
        <EnergyTimeBlockModal
          isOpen={energyTimeBlockOpen}
          onClose={() => setEnergyTimeBlockOpen(false)}
          tasks={tasksHook.tasks}
          onStartFocus={(taskId, title) => {
            setEnergyTimeBlockOpen(false);
            handleStartFocusWithToast(taskId, title);
          }}
          onUpdateTask={(task) => {
            wrappedHandleEditTask(task.id, task);
          }}
        />
        <QuickCaptureModal
          isOpen={quickCaptureOpen}
          onClose={() => setQuickCaptureOpen(false)}
          onAddTask={handleQuickCaptureTask}
          onAddNote={handleQuickCaptureNote}
          onAppendJournal={handleQuickCaptureJournal}
          onToast={showMicroBreakToast}
        />
        {dueNotifications.reminders.length > 0 && (
          <div className="fixed bottom-5 right-5 z-[95] max-w-80 max-h-64 overflow-y-auto space-y-2">
            {dueNotifications.reminders.map((reminder) => (
              <div
                key={reminder.taskId}
                role="status"
                className="rounded-xl border bg-white dark:bg-[#26282E] shadow-lg p-3 text-xs text-slate-800 dark:text-slate-100"
              >
                <p className="font-semibold break-words">{reminder.title}</p>
                <p className="mt-1">{reminder.body}</p>
                <div className="flex flex-wrap gap-3 mt-2">
                  <button
                    type="button"
                    className="underline"
                    onClick={() => {
                      const task = tasksHook.tasks.find((item) => item.id === reminder.taskId);
                      if (
                        task?.dependsOn?.some((id) =>
                          tasksHook.tasks.some((open) => open.id === id),
                        )
                      ) {
                        showMicroBreakToast(
                          locale === "en"
                            ? "Complete the prerequisite tasks first."
                            : "请先完成前置任务",
                        );
                        return;
                      }
                      wrappedHandleComplete(reminder.taskId);
                      dueNotifications.dismiss(reminder.taskId);
                    }}
                  >
                    {locale === "en" ? "Complete" : "完成"}
                  </button>
                  <button
                    type="button"
                    className="underline"
                    onClick={() => dueNotifications.snooze(reminder.taskId)}
                  >
                    {locale === "en" ? "In 10 minutes" : "10 分钟后提醒"}
                  </button>
                  <button
                    type="button"
                    className="underline"
                    onClick={() => dueNotifications.dismiss(reminder.taskId)}
                  >
                    {locale === "en" ? "Dismiss" : "关闭"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {microBreakSession && (
          <MicroBreakOverlay
            key={activeBreak ? "timer" : "preview"}
            onSkip={microBreakSession.skip}
            initialTheme={microBreakSession.theme}
            durationSec={microBreakSession.durationSec}
          />
        )}
        {microBreakToast && !microBreakSession && (
          <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-[90] px-4 py-2.5 rounded-xl bg-[#2D323A] text-white text-xs font-bold shadow-lg animate-fade-in-up">
            {microBreakToast}
          </div>
        )}
        {activeUpdate && (
          <UpdateModal
            update={activeUpdate}
            onClose={() => {
              activeUpdate.close().catch(() => {});
              setActiveUpdate(null);
            }}
          />
        )}
        {showLegacySyncNotice && (
          <LegacySyncNotice
            onClose={() => setLegacyNoticeDismissed(true)}
            onGoSettings={handleGoSettingsFromNotice}
          />
        )}
        {syncEngine.status === "conflict" &&
          syncConflicts.length > 0 &&
          conflictDismissedKey !== conflictSetKey && (
            <SyncConflictModal
              conflicts={syncConflicts}
              onResolve={async (choice) => {
                await syncEngine.resolveConflicts(choice);
              }}
              onClose={() => setConflictDismissedKey(conflictSetKey)}
            />
          )}
      </PomodoroContext.Provider>
    </PluginHostProvider>
  );
}

// Memoized main layout — only re-renders when view-relevant state changes
interface MainLayoutProps {
  flowMode: boolean;
  setFlowMode: (v: boolean) => void;
  activeTab: MainSlot;
  setActiveTab: (v: MainSlot) => void;
  t: ReturnType<typeof useTranslation>["t"];
  fontFamily: string;
  tasks: Task[];
  completedTasks: Task[];
  journal: JournalEntry[];
  progressPercentage: number;
  wrappedHandleComplete: (id: string) => void;
  wrappedHandleCompleteTasks: (ids: string[]) => { completedCount: number; blockedCount: number };
  handleEditTasks: (ids: string[], updates: Partial<Task>) => number;
  handleDeleteTask: (id: string) => void;
  handleDeleteTasks: (ids: string[]) => void;
  handleTaskClick: (task: Task) => void;
  handleCloseDetail: () => void;
  handleToggleSubtask: (taskId: string, subtaskId: string) => void;
  handleAddSubtask: (taskId: string, title: string) => void;
  handleSaveNotes: (id: string, notes: string) => void;
  handleUpdateTags: (id: string, tags: string[]) => void;
  handleEditTask: (id: string, updates: Partial<Task>) => void;
  handleUndoComplete: (id: string) => void;
  handleToggleFavorite: (id: string) => void;
  handleTogglePin: (id: string) => void;
  handleAddTaskWithAI: (data: any) => void;
  handleConfirmAiTasks: () => void;
  expandedNoteId: string | null;
  setExpandedNoteId: (id: string | null) => void;
  editingNotes: string;
  setEditingNotes: (notes: string) => void;
  detailTaskId: string | null;
  notesHook: ReturnType<typeof useStickyNotes>;
  countdownHook: ReturnType<typeof useCountdown>;
  // 仅传递「跨秒级 tick 稳定」的 pomodoro 派生字段（函数/日志/音效类型），
  // 避免把整个每帧变化的 pomodoroHook 传给 MainLayout 导致其随每秒 tick 重渲染。
  // 实时倒计时由 Sidebar 通过 PomodoroContext 自行消费。
  handleStartFocus: (taskId: string, taskTitle: string) => void;
  activeFocusTaskId: string | null;
  isPomodoroActive: boolean;
  pomodoroLogs: ReturnType<typeof usePomodoro>["pomodoroLogs"];
  alertSoundType: ReturnType<typeof usePomodoro>["alertSoundType"];
  setAlertSoundType: ReturnType<typeof usePomodoro>["setAlertSoundType"];
  widgetHook: ReturnType<typeof useWidget>;
  habitsHook: ReturnType<typeof useHabits>;
  aiHook: ReturnType<typeof useAI>;
  customizationHook: ReturnType<typeof useCustomization>;
  handlePinNoteToDesktop: (id: string) => void;
  celebrationData: { message: string; task?: { id: string; title: string } } | null;
  onClearCelebration: () => void;
  deleteUndoToast: string | null;
  onUndoDelete: () => void;
  syncStatus: "synced" | "syncing" | "error";
  lastBackupTime: number | null;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (v: boolean) => void;
  windowLabel: string;
  resetTasks: () => void;
  handleClearCompleted: () => void;
  onTestMicroBreak: () => void;
  onOpenSunsetShutdown: () => void;
  onOpenEnergyTimeBlock: () => void;
  onOpenQuickCapture: () => void;
}

const MainLayout = React.memo(function MainLayout({
  flowMode,
  setFlowMode,
  activeTab,
  setActiveTab,
  t,
  fontFamily,
  tasks,
  completedTasks,
  journal,
  progressPercentage,
  wrappedHandleComplete,
  wrappedHandleCompleteTasks,
  handleEditTasks,
  handleDeleteTask,
  handleDeleteTasks,
  handleTaskClick,
  handleCloseDetail,
  handleToggleSubtask,
  handleAddSubtask,
  handleSaveNotes,
  handleUpdateTags,
  handleEditTask,
  handleUndoComplete,
  handleToggleFavorite,
  handleTogglePin,
  handleAddTaskWithAI,
  handleConfirmAiTasks,
  expandedNoteId,
  setExpandedNoteId,
  editingNotes,
  setEditingNotes,
  detailTaskId,
  notesHook,
  countdownHook,
  widgetHook,
  habitsHook,
  aiHook,
  customizationHook,
  handleStartFocus,
  activeFocusTaskId,
  isPomodoroActive,
  pomodoroLogs,
  alertSoundType,
  setAlertSoundType,
  handlePinNoteToDesktop,
  celebrationData,
  onClearCelebration,
  deleteUndoToast,
  onUndoDelete,
  syncStatus,
  lastBackupTime,
  commandPaletteOpen,
  setCommandPaletteOpen,
  windowLabel,
  resetTasks,
  handleClearCompleted,
  onTestMicroBreak,
  onOpenSunsetShutdown,
  onOpenEnergyTimeBlock,
  onOpenQuickCapture,
}: MainLayoutProps) {
  const [journalDate, setJournalDate] = useState<string>();
  const { host, revision, bridges, markFailed } = usePluginHost();
  useEffect(() => {
    const next = host.normalizeSlot(activeTab);
    if (next !== activeTab) setActiveTab(next);
  }, [activeTab, host, revision, setActiveTab]);
  const pluginId = host.idForLocation(activeTab);
  const pluginRecord = pluginId ? host.record(pluginId) : undefined;
  const pluginApi = pluginId ? host.viewApi(pluginId, bridges) : null;
  const mainContent = useMemo(() => {
    return (
      <main
        className={`flex-grow ${
          activeTab === "matrix"
            ? "p-3.5 sm:p-4 gap-2.5 overflow-hidden"
            : "p-6 gap-5 overflow-y-auto"
        } flex flex-col z-10 relative custom-scrollbar min-h-0`}
      >
        {activeTab !== "home" && activeTab !== "matrix" && (
          <>
            <header className="flex justify-between items-center border-b border-[#EFEBE4] dark:border-[#33353A] pb-4">
              <div>
                <h2 className="text-xl font-bold tracking-wide text-[#2D323A] dark:text-slate-100">
                  {pluginRecord?.status === "enabled"
                    ? pluginRecord.plugin.manifest.name
                    : activeTab === "list"
                      ? t.header.list
                      : activeTab === "calendar"
                        ? t.header.calendar
                        : activeTab === "notes"
                          ? t.header.notes
                          : activeTab === "analytics"
                            ? t.header.analytics
                            : activeTab === "completed"
                              ? t.header.completed
                              : activeTab === "countdown"
                                ? t.header.countdown
                                : activeTab === "news"
                                  ? t.header.news
                                  : activeTab === "gantt"
                                    ? "甘特图"
                                    : activeTab === "journal"
                                      ? t.journal?.title || "日记手账"
                                      : activeTab === "memory"
                                        ? t.sidebar?.memory || "时光长廊"
                                        : t.sidebar.settings}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-medium">
                  {pluginRecord?.status === "enabled"
                    ? pluginRecord.plugin.manifest.description
                    : activeTab === "list"
                      ? t.header.listDesc
                      : activeTab === "calendar"
                        ? t.header.calendarDesc
                        : activeTab === "notes"
                          ? t.header.notesDesc
                          : activeTab === "analytics"
                            ? t.header.analyticsDesc
                            : activeTab === "completed"
                              ? t.header.completedDesc
                              : activeTab === "countdown"
                                ? t.header.countdownDesc
                                : activeTab === "settings"
                                  ? t.header.settingsDesc
                                  : activeTab === "news"
                                    ? t.header.newsDesc
                                    : activeTab === "memory"
                                      ? t.header.memoryDesc
                                      : t.header.homeDesc}
                </p>
              </div>
              {activeTab === "list" && (
                <button
                  onClick={() => aiHook.setShowAiInbox(!aiHook.showAiInbox)}
                  className={`text-xs px-3.5 py-2 rounded-xl font-bold border transition-all cursor-pointer flex items-center gap-1.5 shadow-xs select-none ${
                    aiHook.showAiInbox
                      ? "bg-[#FCF2F0] dark:bg-[#3D2325] text-[#A34E36] dark:text-[#E06D53] border-[#F5DFDB] dark:border-[#422D30]"
                      : "bg-white dark:bg-[#1C1D21] text-slate-500 dark:text-slate-400 border-[#EFEBE4] dark:border-[#33353A] hover:bg-[#FAF8F5] dark:hover:bg-[#282A30]"
                  }`}
                  title={aiHook.showAiInbox ? t.quickAdd.closeAi : t.quickAdd.aiInbox}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{aiHook.showAiInbox ? t.quickAdd.closeAi : t.quickAdd.aiInbox}</span>
                </button>
              )}
            </header>
          </>
        )}

        {aiHook.showAiInbox && (activeTab === "matrix" || activeTab === "list") && (
          <div className="bg-white/90 dark:bg-[#1C1D21]/95 border border-[#EFEBE4] dark:border-[#33353A] p-4 rounded-2xl shadow-sm dark:shadow-md z-10 relative flex flex-col gap-2.5 transition-all duration-300">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#8B6E3C] dark:text-[#CBB182] tracking-wide flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#8B6E3C] dark:text-[#CBB182]" />
                <span>{t.quickAdd.aiInboxTitle}</span>
              </span>
            </div>
            {aiHook.aiInputMessage && (
              <div
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between gap-2 animate-fade-in-up ${aiHook.aiInputMessage.type === "success" ? "bg-[#E8F5E9] dark:bg-[#1D2B22] text-[#2E7D32] dark:text-[#6FAD84] border border-[#C8E6C9] dark:border-[#2D3A31]" : "bg-[#FFF3E0] dark:bg-[#2D231B] text-[#E65100] dark:text-[#E06D53] border border-[#FFE0B2] dark:border-[#3E2D26]"}`}
              >
                <span>
                  {aiHook.aiInputMessage.text === "API_KEY_MISSING"
                    ? t.quickAdd.apiKeyMissing
                    : aiHook.aiInputMessage.text}
                </span>
                {aiHook.aiInputMessage.text === "API_KEY_MISSING" && (
                  <button
                    onClick={() => {
                      setActiveTab("settings");
                      aiHook.setShowAiInbox(false);
                      aiHook.setAiInputMessage(null);
                    }}
                    className="flex-shrink-0 px-3 py-1 rounded-lg bg-[#E65100] text-white text-[10px] font-bold hover:bg-[#BF360C] transition-colors cursor-pointer"
                  >
                    {t.quickAdd.goToSettings}
                  </button>
                )}
              </div>
            )}
            {aiHook.aiPreviewTasks.length > 0 ? (
              <div className="flex flex-col gap-3 animate-fade-in-up">
                <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 mb-1 border-b border-[#EFEBE4] dark:border-[#33353A] pb-1.5">
                  {t.quickAdd.aiPreview}
                </div>
                <div className="space-y-3.5 max-h-[220px] overflow-y-auto pr-1 custom-scrollbar">
                  {aiHook.aiPreviewTasks.map((item, idx) => (
                    <div
                      key={`ai-${item.title}-${idx}`}
                      className="p-3 bg-[#FAF8F5]/85 dark:bg-[#23252B] border border-[#EFEBE4] dark:border-[#33353A] rounded-xl flex flex-col gap-2 shadow-2xs"
                    >
                      <div className="flex gap-2 items-center">
                        <input
                          type="text"
                          value={item.title}
                          onChange={(e) => {
                            const u = [...aiHook.aiPreviewTasks];
                            u[idx].title = e.target.value;
                            aiHook.setAiPreviewTasks(u);
                          }}
                          className="flex-grow bg-white dark:bg-[#1C1D21] border border-[#EFEBE4] dark:border-[#383A42] px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-[#4D7C5D]"
                          placeholder={t.quickAdd.taskTitle}
                        />
                        <input
                          type="date"
                          value={item.dueDate}
                          onChange={(e) => {
                            const u = [...aiHook.aiPreviewTasks];
                            u[idx].dueDate = e.target.value;
                            aiHook.setAiPreviewTasks(u);
                          }}
                          className="bg-white dark:bg-[#1C1D21] border border-[#EFEBE4] dark:border-[#383A42] px-2 py-1 rounded-lg text-[10px] text-slate-700 dark:text-slate-200 font-bold focus:outline-none focus:border-[#4D7C5D] w-28 flex-shrink-0"
                        />
                        <input
                          type="time"
                          value={item.dueTime || ""}
                          onChange={(e) => {
                            const u = [...aiHook.aiPreviewTasks];
                            u[idx].dueTime = e.target.value;
                            aiHook.setAiPreviewTasks(u);
                          }}
                          className="bg-white dark:bg-[#1C1D21] border border-[#EFEBE4] dark:border-[#383A42] px-2 py-1 rounded-lg text-[10px] text-slate-700 dark:text-slate-200 font-bold focus:outline-none focus:border-[#4D7C5D] w-16 flex-shrink-0"
                        />
                        <select
                          value={item.category}
                          onChange={(e) => {
                            const u = [...aiHook.aiPreviewTasks];
                            u[idx].category = e.target.value as Task["category"];
                            aiHook.setAiPreviewTasks(u);
                          }}
                          className="bg-white dark:bg-[#1C1D21] border border-[#EFEBE4] dark:border-[#383A42] px-2 py-1 rounded-lg text-[10px] text-slate-700 dark:text-slate-200 font-semibold focus:outline-none focus:border-[#4D7C5D] w-32 flex-shrink-0"
                        >
                          <option value="urgent-important">I. {t.matrix.urgentImportant}</option>
                          <option value="important-not-urgent">
                            II. {t.matrix.importantNotUrgent}
                          </option>
                          <option value="urgent-not-important">
                            III. {t.matrix.urgentNotImportant}
                          </option>
                          <option value="not-urgent-not-important">
                            IV. {t.matrix.notUrgentNotImportant}
                          </option>
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[8px] font-bold text-slate-400 dark:text-slate-500 uppercase block mb-0.5">
                            任务说明/详情描述
                          </label>
                          <input
                            type="text"
                            value={item.description}
                            onChange={(e) => {
                              const u = [...aiHook.aiPreviewTasks];
                              u[idx].description = e.target.value;
                              aiHook.setAiPreviewTasks(u);
                            }}
                            className="w-full bg-white dark:bg-[#1C1D21] border border-[#EFEBE4] dark:border-[#383A42] px-2.5 py-1 rounded-lg text-[10px] text-slate-600 dark:text-slate-300 focus:outline-none focus:border-[#4D7C5D]"
                            placeholder={t.quickAdd.noDescription}
                          />
                        </div>
                        <div>
                          <label className="text-[8px] font-bold text-slate-400 dark:text-slate-500 uppercase block mb-0.5">
                            {t.quickAdd.techNotes}
                          </label>
                          <input
                            type="text"
                            value={item.notes}
                            onChange={(e) => {
                              const u = [...aiHook.aiPreviewTasks];
                              u[idx].notes = e.target.value;
                              aiHook.setAiPreviewTasks(u);
                            }}
                            className="w-full bg-white dark:bg-[#1C1D21] border border-[#EFEBE4] dark:border-[#383A42] px-2.5 py-1 rounded-lg text-[10px] text-slate-600 dark:text-slate-300 focus:outline-none focus:border-[#4D7C5D]"
                            placeholder={t.quickAdd.noNotes}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex gap-2 justify-end pt-1.5 border-t border-[#EFEBE4] dark:border-[#33353A]">
                  <button
                    onClick={() => aiHook.setAiPreviewTasks([])}
                    className="text-[10px] text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 px-3.5 py-1.5 rounded-lg border border-[#EFEBE4] dark:border-[#383A42] bg-white dark:bg-[#1C1D21] transition-colors cursor-pointer"
                  >
                    {t.quickAdd.discard}
                  </button>
                  <button
                    onClick={handleConfirmAiTasks}
                    className="text-[10px] text-white bg-[#4D7C5D] dark:bg-[#3F684C] hover:bg-[#3F684C] dark:hover:bg-[#33553C] px-4.5 py-1.5 rounded-lg font-bold transition-colors cursor-pointer shadow-xs"
                  >
                    {t.quickAdd.confirmImport}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex gap-3">
                <textarea
                  value={aiHook.aiInputText}
                  onChange={(e) => aiHook.setAiInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      aiHook.handleAiBatchInput();
                    }
                  }}
                  onFocus={() => aiHook.aiInputMessage && aiHook.setAiInputMessage(null)}
                  placeholder={t.quickAdd.aiPlaceholder}
                  className="flex-grow bg-[#FAF8F5]/80 dark:bg-[#23252B] border border-[#EFEBE4] dark:border-[#383A42] px-3.5 py-2.5 rounded-xl text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-[#4D7C5D] transition-colors resize-none h-16 custom-scrollbar font-semibold"
                  disabled={aiHook.aiInputLoading}
                />
                <button
                  onClick={aiHook.handleAiBatchInput}
                  disabled={aiHook.aiInputLoading}
                  className={`px-4.5 rounded-xl text-xs font-bold text-white flex items-center justify-center gap-1.5 transition-all shadow-[0_2px_4px_rgba(77,124,93,0.1)] select-none ${aiHook.aiInputLoading ? "bg-slate-300 dark:bg-slate-700 border-slate-300 dark:border-slate-700 cursor-not-allowed" : "bg-[#4D7C5D] dark:bg-[#3F684C] hover:bg-[#3F684C] dark:hover:bg-[#33553C] border-[#4D7C5D] dark:border-[#3F684C] cursor-pointer hover:scale-105"}`}
                >
                  {aiHook.aiInputLoading ? (
                    <>
                      <Sparkles className="w-3.5 h-3.5 animate-spin" />
                      <span>{t.quickAdd.aiProcessing}</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{t.quickAdd.aiAnalyze}</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        )}

        {activeTab === "home" && (
          <DashboardView
            tasks={tasks}
            completedTasks={completedTasks}
            pomodoroLogs={pomodoroLogs}
            handleComplete={wrappedHandleComplete}
            onTaskClick={handleTaskClick}
            onOpenJournal={() => setActiveTab("journal")}
            config={customizationHook.customizationConfig}
            habitsHook={habitsHook}
          />
        )}
        {activeTab === "matrix" && (
          <MatrixView
            tasks={tasks}
            handleComplete={wrappedHandleComplete}
            qColors={customizationHook.customizationConfig.qColors}
            handleStartFocus={handleStartFocus}
            handleAddTask={handleAddTaskWithAI}
            handleToggleFavorite={handleToggleFavorite}
            handleTogglePin={handleTogglePin}
            onTaskClick={handleTaskClick}
            onEditTask={handleEditTask}
            handleDeleteTask={handleDeleteTask}
            searchQuery={aiHook.searchQuery}
            setSearchQuery={aiHook.setSearchQuery}
            showAiInbox={aiHook.showAiInbox}
            onToggleAiInbox={() => aiHook.setShowAiInbox(!aiHook.showAiInbox)}
            pomodoroLogs={pomodoroLogs}
            activeFocusTaskId={activeFocusTaskId}
            isPomodoroActive={isPomodoroActive}
          />
        )}
        {activeTab === "list" && (
          <ListView
            tasks={tasks}
            searchQuery={aiHook.searchQuery}
            setSearchQuery={aiHook.setSearchQuery}
            categoryFilter={aiHook.categoryFilter}
            setCategoryFilter={aiHook.setCategoryFilter}
            tagFilter={aiHook.tagFilter}
            setTagFilter={aiHook.setTagFilter}
            handleComplete={wrappedHandleComplete}
            handleCompleteTasks={wrappedHandleCompleteTasks}
            handleEditTasks={handleEditTasks}
            handleDeleteTask={handleDeleteTask}
            handleDeleteTasks={handleDeleteTasks}
            expandedNoteId={expandedNoteId}
            setExpandedNoteId={setExpandedNoteId}
            editingNotes={editingNotes}
            setEditingNotes={setEditingNotes}
            handleSaveNotes={handleSaveNotes}
            handleStartFocus={handleStartFocus}
            handleAddTask={handleAddTaskWithAI}
            handleToggleFavorite={handleToggleFavorite}
            handleTogglePin={handleTogglePin}
            onTaskClick={handleTaskClick}
            pomodoroLogs={pomodoroLogs}
            activeFocusTaskId={activeFocusTaskId}
            isPomodoroActive={isPomodoroActive}
          />
        )}
        {activeTab === "calendar" && (
          <CalendarView
            tasks={tasks}
            completedTasks={completedTasks}
            pomodoroLogs={pomodoroLogs}
            handleComplete={wrappedHandleComplete}
            handleUndoComplete={handleUndoComplete}
            handleAddTask={handleAddTaskWithAI}
            config={customizationHook.customizationConfig}
          />
        )}
        {activeTab === "notes" && (
          <StickyNotesView
            stickyNotes={notesHook.stickyNotes}
            handleAddNote={notesHook.handleAddNote}
            handleEditNoteText={notesHook.handleEditNoteText}
            handleEditNoteTitle={notesHook.handleEditNoteTitle}
            handleChangeNoteColor={notesHook.handleChangeNoteColor}
            handleDeleteNote={notesHook.handleDeleteNote}
            pinType={customizationHook.customizationConfig.pinType}
            onPinNoteToDesktop={handlePinNoteToDesktop}
          />
        )}
        {pluginApi && pluginRecord?.status === "enabled" && pluginRecord.plugin.renderView && (
          <PluginErrorBoundary
            pluginName={pluginRecord.plugin.manifest.name}
            onFail={(message) => markFailed(pluginRecord.plugin.manifest.id, message)}
          >
            {pluginRecord.plugin.renderView(pluginApi)}
          </PluginErrorBoundary>
        )}
        {activeTab === "analytics" && (
          <AnalyticsView
            customizationConfig={customizationHook.customizationConfig}
            pomodoroLogs={pomodoroLogs}
            tasks={tasks}
            completedTasks={completedTasks}
          />
        )}
        {activeTab === "completed" && (
          <CompletedView
            completedTasks={completedTasks}
            handleClearCompleted={handleClearCompleted}
            handleUndoComplete={handleUndoComplete}
            handleDeleteTask={handleDeleteTask}
          />
        )}
        {activeTab === "countdown" && (
          <CountdownView
            countdowns={countdownHook.countdowns}
            handleAddCountdown={countdownHook.handleAddCountdown}
            handleDeleteCountdown={countdownHook.handleDeleteCountdown}
          />
        )}
        {activeTab === "gantt" && (
          <GanttView tasks={tasks} onTaskClick={handleTaskClick} onEditTask={handleEditTask} />
        )}
        {activeTab === "journal" && (
          <JournalView
            initialDate={journalDate}
            tasks={tasks}
            completedTasks={completedTasks}
            pomodoroLogs={pomodoroLogs}
            aiConfig={customizationHook.customizationConfig}
            habitsHook={habitsHook}
          />
        )}
        {activeTab === "memory" && (
          <MemoryView
            completedTasks={completedTasks}
            pomodoroLogs={pomodoroLogs}
            journal={journal}
            config={customizationHook.customizationConfig}
            onOpenJournalDate={(date) => {
              setJournalDate(date);
              setActiveTab("journal");
            }}
          />
        )}
        {activeTab === "settings" && (
          <SettingsView
            config={customizationHook.customizationConfig}
            onChange={customizationHook.handleConfigChange}
            alertSoundType={alertSoundType}
            setAlertSoundType={setAlertSoundType}
            resetTasks={resetTasks}
            tasks={tasks}
            onEditTask={handleEditTask}
            onTestMicroBreak={onTestMicroBreak}
          />
        )}
      </main>
    );
  }, [
    activeTab,
    tasks,
    completedTasks,
    journal,
    journalDate,
    t,
    wrappedHandleComplete,
    handleDeleteTask,
    handleTaskClick,
    handleSaveNotes,
    handleEditTask,
    handleUndoComplete,
    handleToggleFavorite,
    handleTogglePin,
    handleAddTaskWithAI,
    handleConfirmAiTasks,
    expandedNoteId,
    setExpandedNoteId,
    editingNotes,
    setEditingNotes,
    aiHook,
    handleStartFocus,
    activeFocusTaskId,
    isPomodoroActive,
    pomodoroLogs,
    alertSoundType,
    setAlertSoundType,
    customizationHook.customizationConfig,
    customizationHook.handleConfigChange,
    notesHook.stickyNotes,
    notesHook.handleAddNote,
    notesHook.handleEditNoteText,
    notesHook.handleEditNoteTitle,
    notesHook.handleChangeNoteColor,
    notesHook.handleDeleteNote,
    countdownHook.countdowns,
    countdownHook.handleAddCountdown,
    countdownHook.handleDeleteCountdown,
    habitsHook,
    pluginId,
    pluginRecord?.status,
    pluginRecord?.plugin,
    pluginApi,
    revision,
    markFailed,
    onTestMicroBreak,
    setActiveTab,
    handlePinNoteToDesktop,
    resetTasks,
    handleClearCompleted,
  ]);
  return (
    <>
      {flowMode ? (
        <React.Suspense fallback={viewFallback}>
          <FlowMode
            tasks={tasks}
            pomodoroLogs={pomodoroLogs}
            handleComplete={wrappedHandleComplete}
            onExit={() => setFlowMode(false)}
          />
        </React.Suspense>
      ) : (
        <div
          className={`w-full h-full min-h-screen bg-[#FAFAF8] dark:bg-[#121316] text-[#2D323A] dark:text-slate-100 flex flex-col select-none overflow-hidden relative theme-font-${fontFamily || "sans"} main-window-root`}
        >
          <TitleBar />
          <div className="flex flex-grow min-h-0 relative">
            <Sidebar
              activeTab={activeTab}
              setActiveTab={setActiveTab}
              progressPercentage={progressPercentage}
              completedTasksCount={completedTasks.length}
              tasksCount={tasks.length}
              stickyNotesCount={notesHook.stickyNotes.length}
              countdownCount={countdownHook.countdowns.length}
              handleToggleWidget={widgetHook.handleToggleWidget}
              handleToggleWidgetLock={widgetHook.handleToggleWidgetLock}
              isWidgetLocked={widgetHook.isWidgetLocked}
              resetTasks={resetTasks}
              syncStatus={syncStatus}
              lastBackupTime={lastBackupTime}
              onEnterFlowMode={() => setFlowMode(true)}
              onTestMicroBreak={onTestMicroBreak}
              onOpenSunsetShutdown={onOpenSunsetShutdown}
              onOpenEnergyTimeBlock={onOpenEnergyTimeBlock}
              onOpenQuickCapture={onOpenQuickCapture}
            />
            <React.Suspense fallback={viewFallback}>{mainContent}</React.Suspense>

            {celebrationData && (
              <CelebrationOverlay
                message={celebrationData.message}
                task={celebrationData.task}
                onCompleteTask={(taskId) => wrappedHandleComplete(taskId)}
                onDone={onClearCelebration}
              />
            )}
            {deleteUndoToast && (
              <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-[90] flex items-center gap-3 px-4 py-2.5 rounded-xl bg-[#2D323A] dark:bg-[#1E2026] text-white text-xs font-bold shadow-lg dark:border dark:border-[#33353A] animate-fade-in-up">
                <span className="max-w-[240px] truncate">
                  {(t.listView.deletedToast || "已删除「{title}」").replace(
                    "{title}",
                    deleteUndoToast,
                  )}
                </span>
                <button
                  type="button"
                  onClick={onUndoDelete}
                  className="shrink-0 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-[#C4D7B2] cursor-pointer transition-colors"
                >
                  {t.common.undoDelete || t.common.undo || "撤销"}
                </button>
              </div>
            )}
            {detailTaskId &&
              (() => {
                const activeTask = tasks.find((t: Task) => t.id === detailTaskId);
                const completedTask = !activeTask
                  ? completedTasks.find((t: Task) => t.id === detailTaskId)
                  : undefined;
                const task = activeTask || completedTask;
                if (!task) return null;
                return (
                  <TaskDetailModal
                    key={task.id}
                    task={task}
                    onClose={handleCloseDetail}
                    onToggleSubtask={handleToggleSubtask}
                    onAddSubtask={handleAddSubtask}
                    onSaveNotes={handleSaveNotes}
                    onUpdateTags={handleUpdateTags}
                    onEditTask={handleEditTask}
                    onDeleteTask={handleDeleteTask}
                    allTasks={tasks}
                    pomodoroLogs={pomodoroLogs}
                    handleStartFocus={handleStartFocus}
                    isFocusing={activeFocusTaskId === task.id && isPomodoroActive}
                  />
                );
              })()}
          </div>
          {/* Mobile Bottom Navigation Bar (md:hidden) */}
          <nav className="md:hidden flex-shrink-0 border-t border-[#EFEBE4] dark:border-[#282A30] bg-[#F4EFEA]/95 dark:bg-[#16171B]/95 backdrop-blur-md px-2 py-1.5 flex items-center justify-around z-30 select-none pb-[env(safe-area-inset-bottom,4px)]">
            <button
              onClick={() => setActiveTab("matrix")}
              className={`flex flex-col items-center gap-0.5 px-3 py-1 rounded-xl text-[10px] font-bold transition-colors cursor-pointer ${
                activeTab === "matrix"
                  ? "text-[#4D7C5D] dark:text-[#6FAD84]"
                  : "text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
              <span>{t.sidebar.matrix}</span>
            </button>

            <button
              onClick={() => setActiveTab("list")}
              className={`flex flex-col items-center gap-0.5 px-3 py-1 rounded-xl text-[10px] font-bold transition-colors cursor-pointer relative ${
                activeTab === "list"
                  ? "text-[#4D7C5D] dark:text-[#6FAD84]"
                  : "text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              }`}
            >
              <ListTodo className="w-4 h-4" />
              <span>{t.sidebar.list}</span>
              {tasks.length > 0 && (
                <span className="absolute top-0.5 right-2 w-1.5 h-1.5 rounded-full bg-[#4D7C5D]" />
              )}
            </button>

            <button
              onClick={() => setActiveTab("analytics")}
              className={`flex flex-col items-center gap-0.5 px-3 py-1 rounded-xl text-[10px] font-bold transition-colors cursor-pointer relative ${
                activeTab === "analytics"
                  ? "text-[#4D7C5D] dark:text-[#6FAD84]"
                  : "text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              }`}
            >
              <Clock className="w-4 h-4" />
              <span>{t.sidebar.focusMode}</span>
              {isPomodoroActive && (
                <span className="absolute top-0.5 right-2 w-1.5 h-1.5 rounded-full bg-red-500 animate-ping" />
              )}
            </button>

            <button
              onClick={() => setActiveTab("journal")}
              className={`flex flex-col items-center gap-0.5 px-3 py-1 rounded-xl text-[10px] font-bold transition-colors cursor-pointer ${
                activeTab === "journal"
                  ? "text-[#4D7C5D] dark:text-[#6FAD84]"
                  : "text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              }`}
            >
              <BookOpen className="w-4 h-4" />
              <span>{t.sidebar.journal}</span>
            </button>

            <button
              onClick={() => setActiveTab("settings")}
              className={`flex flex-col items-center gap-0.5 px-3 py-1 rounded-xl text-[10px] font-bold transition-colors cursor-pointer ${
                activeTab === "settings"
                  ? "text-[#4D7C5D] dark:text-[#6FAD84]"
                  : "text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              }`}
            >
              <Settings className="w-4 h-4" />
              <span>{t.sidebar.settings}</span>
            </button>
          </nav>
        </div>
      )}
      {windowLabel === "main" && commandPaletteOpen && (
        <CommandPalette
          open={commandPaletteOpen}
          onClose={() => setCommandPaletteOpen(false)}
          tasks={tasks}
          stickyNotes={notesHook.stickyNotes}
          journal={journal}
          onTaskClick={(task) => {
            handleTaskClick(task);
            setCommandPaletteOpen(false);
          }}
          onNavigate={(tab) => {
            setActiveTab(tab);
            setFlowMode(false);
          }}
          onCreateTask={() => {}}
          onStartFocus={handleStartFocus}
          onToggleWidget={widgetHook.handleToggleWidget}
          onToggleWidgetLock={() => widgetHook.handleToggleWidgetLock()}
          onEnterFlowMode={() => setFlowMode(true)}
        />
      )}
    </>
  );
});

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  state = { hasError: false, error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    logger.error("AppErrorBoundary caught:", error, info.componentStack);
    void flushDiagnosticLog();
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="w-full h-screen bg-[#FAFAF8] dark:bg-[#121316] flex items-center justify-center select-none">
          <div className="text-center space-y-4 max-w-md px-6">
            <span className="text-5xl block">🌿</span>
            <h2 className="text-xl font-bold text-slate-500 dark:text-slate-300">
              出了点问题，请刷新页面
            </h2>
            <p className="text-xs text-slate-400 dark:text-slate-400 font-mono bg-slate-100 dark:bg-[#1E2026] border border-transparent dark:border-[#2D3039] rounded-lg p-3 text-left break-words max-h-32 overflow-y-auto">
              {this.state.error?.message}
            </p>
            <button
              onClick={() => {
                this.setState({ hasError: false });
                window.location.reload();
              }}
              className="px-6 py-2.5 rounded-xl bg-[#4D7C5D] text-white text-sm font-bold hover:bg-[#3F684C] transition-all cursor-pointer"
            >
              刷新
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function App() {
  const savedLocale = localStorage.getItem("tongyun_locale") as "zh-CN" | "en" | null;
  return (
    <LanguageProvider initialLocale={savedLocale || "zh-CN"}>
      <AppErrorBoundary>
        <AppInner />
      </AppErrorBoundary>
    </LanguageProvider>
  );
}

export default App;
