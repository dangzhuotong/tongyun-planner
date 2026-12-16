import { afterEach, beforeEach, expect, it, vi } from "vitest";
import zhCN from "../i18n/zh-CN";
import { usePomodoro } from "./usePomodoro";
import { usePomodoroTimer, type MicroBreakSession } from "./usePomodoroTimer";
import { pomodoroStatsOn } from "../utils/dailyReview";
import { getLocalDateString } from "../utils/date";
import { audioEngine } from "../utils/audioEngine";
import { notifyMicroBreak } from "../utils/appNotice";

// 保留每次渲染的状态和 effect 依赖，真实执行两个 hook，只替换窗口、声音和时钟。
const hooks = vi.hoisted(() => ({
  cursor: 0,
  beginRender() {
    this.cursor = 0;
  },
  label: "main",
  state: [] as unknown[],
  effects: new Map<number, { deps?: unknown[]; cleanup?: () => void }>(),
  sync: vi.fn(),
  overlay: vi.fn<(session: MicroBreakSession | null) => void>(),
}));
vi.mock("react", () => ({
  useCallback: (fn: unknown) => fn,
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.state)) {
      hooks.state[index] = typeof initial === "function" ? initial() : initial;
    }
    return [
      hooks.state[index],
      (next: unknown) => {
        hooks.state[index] = typeof next === "function" ? next(hooks.state[index]) : next;
      },
    ];
  },
  useRef: (current: unknown) => (hooks.state[hooks.cursor++] ??= { current }),
  useEffect: (effect: () => (() => void) | undefined, deps?: unknown[]) => {
    const index = hooks.cursor++;
    const prev = hooks.effects.get(index);
    if (deps && prev?.deps && deps.every((value, i) => Object.is(value, prev.deps?.[i]))) return;
    prev?.cleanup?.();
    hooks.effects.set(index, { deps, cleanup: effect() });
  },
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ label: hooks.label }),
}));
vi.mock("./useSync", () => ({ useSync: () => ({ syncState: hooks.sync }) }));
vi.mock("../utils/appNotice", () => ({ notifyMicroBreak: vi.fn() }));
vi.mock("../utils/audioEngine", () => ({
  audioEngine: {
    ensureAudioContext: vi.fn(),
    playMicroBreakSound: vi.fn(),
    playMicroBreakEndSound: vi.fn(),
    playCompletionSound: vi.fn(),
    startNoise: vi.fn(),
    stopNoise: vi.fn(),
  },
}));

function RenderTimer() {
  hooks.beginRender();
  const pomodoroHook = usePomodoro();
  usePomodoroTimer({
    pomodoroHook,
    locale: "zh-CN",
    windowLabel: hooks.label,
    t: zhCN,
    onCelebration: vi.fn(),
    onMicroBreak: hooks.overlay,
  });
  return pomodoroHook;
}

function focus(seconds: number, microBreak = false) {
  const timer = RenderTimer();
  timer.setPomodoroIsActive(true);
  timer.setPomodoroIsBreak(false);
  timer.setPomodoroTaskId("task-1");
  timer.setPomodoroTaskTitle("Read");
  timer.setRandomBreakEnabled(microBreak);
  timer.setMicroBreakGap(30, 30);
  timer.setMicroBreakDuration(5, 5);
  timer.syncPomodoro(true, seconds, false, 25, 5, 0, "task-1", "Read");
  return RenderTimer();
}

function lastSync() {
  const messages = hooks.sync.mock.calls.filter(([, action]) => action === "pomodoro_sync");
  return JSON.parse(messages[messages.length - 1][2]);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 10, 7, 12));
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });
  vi.mocked(notifyMicroBreak).mockResolvedValue(false);
});

afterEach(() => {
  for (const effect of hooks.effects.values()) effect.cleanup?.();
  hooks.effects.clear();
  hooks.label = "main";
  hooks.state = [];
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("records a completed 25-minute session as 1500 seconds and shows 25 minutes", () => {
  focus(-1);
  const { pomodoroLogs } = RenderTimer();
  expect(pomodoroLogs).toHaveLength(1);
  expect(pomodoroLogs[0].duration).toBe(1500);
  expect(pomodoroStatsOn(pomodoroLogs, getLocalDateString()).minutes).toBe(25);
});

it("不足一秒时按真实截止时间结算", () => {
  focus(0.4);
  vi.advanceTimersByTime(399);
  expect(RenderTimer().pomodoroLogs).toHaveLength(0);
  vi.advanceTimersByTime(1);
  expect(RenderTimer().pomodoroLogs).toHaveLength(1);
});

it("旧结算不能覆盖马上开始的新一轮", () => {
  focus(1);
  vi.advanceTimersByTime(1000);
  const next = focus(60);
  vi.advanceTimersByTime(100);
  expect(RenderTimer().pomodoroEndTime).toBe(next.pomodoroEndTime);
  expect(lastSync().active).toBe(true);
});

it("关闭自动白噪音后，专注中途手动开启的外部音源也须在到点时停止", () => {
  focus(2).startExternalNoise("rain");
  expect(RenderTimer().isPlayingExternalNoise).toBe(true);
  vi.advanceTimersByTime(2000);
  expect(RenderTimer().isPlayingExternalNoise).toBe(false);
});

it("微休息期间同步暂停挂件，手动跳过时按实际毫秒补偿并恢复外部音源", async () => {
  RenderTimer().startExternalNoise("rain");
  const start = focus(60, true);
  await vi.advanceTimersByTimeAsync(30000);
  expect(RenderTimer().isPlayingExternalNoise).toBe(false);
  expect(lastSync()).toMatchObject({
    active: false,
    endTime: null,
    timeLeft: 30,
    taskId: "task-1",
  });
  vi.advanceTimersByTime(1250);
  hooks.overlay.mock.lastCall?.[0]?.skip();
  const resumed = RenderTimer();
  expect(resumed.pomodoroEndTime).toBe(start.pomodoroEndTime! + 1250);
  expect(lastSync()).toMatchObject({
    active: true,
    endTime: resumed.pomodoroEndTime,
    timeLeft: 30,
    taskId: "task-1",
  });
  expect(resumed.isPlayingExternalNoise).toBe(true);
  expect(resumed.externalPlaySignal).toBe(start.externalPlaySignal + 1);
  vi.advanceTimersByTime(30000);
  expect(RenderTimer().pomodoroLogs).toHaveLength(1);
});

it("休息中关闭自动白噪音时，结束后不再自动复播", async () => {
  const timer = RenderTimer();
  timer.setAutoNoiseEnabled(true);
  timer.startNoise("brown", 0.3);
  focus(60, true);
  await vi.advanceTimersByTimeAsync(30000);
  RenderTimer().setAutoNoiseEnabled(false);
  RenderTimer();
  vi.advanceTimersByTime(5000);
  expect(RenderTimer().isPlayingNoise).toBe(false);
});

it("暂停后迟到的微休息响应不会再响铃或显示浮层", async () => {
  let finish!: (value: boolean) => void;
  vi.mocked(notifyMicroBreak).mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  focus(60, true);
  await vi.advanceTimersByTimeAsync(30000);
  RenderTimer().setPomodoroIsActive(false);
  RenderTimer();
  finish(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(audioEngine.playMicroBreakSound).not.toHaveBeenCalled();
  expect(hooks.overlay.mock.calls.filter(([session]) => session)).toHaveLength(0);
});

it("后台通知不暂停挂件，不延长截止时间", async () => {
  vi.mocked(notifyMicroBreak).mockResolvedValueOnce(true);
  const start = focus(60, true);
  await vi.advanceTimersByTimeAsync(35000);
  expect(RenderTimer().pomodoroEndTime).toBe(start.pomodoroEndTime);
  expect(hooks.sync).toHaveBeenCalledTimes(1);
  expect(hooks.overlay).not.toHaveBeenCalled();
});

it("挂件点任务开始专注只同步状态，避免与主窗口重复播放", () => {
  hooks.label = "widget";
  RenderTimer().setAutoNoiseEnabled(true);
  RenderTimer().handleStartFocus("task-1", "Read");
  expect(lastSync()).toMatchObject({ active: true, taskId: "task-1", timeLeft: 1500 });
  expect(audioEngine.startNoise).not.toHaveBeenCalled();
});

it("微休息中从挂件暂停时，旧跳过按钮和超时都不能恢复播放", async () => {
  RenderTimer().startExternalNoise("rain");
  focus(60, true);
  await vi.advanceTimersByTimeAsync(30000);
  const overlay = hooks.overlay.mock.lastCall?.[0];
  expect(overlay).toBeTruthy();
  const paused = RenderTimer();
  paused.setPomodoroIsActive(false);
  paused.setPomodoroEndTime(null);
  RenderTimer();
  overlay?.skip();
  vi.advanceTimersByTime(6000);
  const result = RenderTimer();
  expect(result.pomodoroEndTime).toBeNull();
  expect(result.isPlayingExternalNoise).toBe(false);
  expect(lastSync().active).toBe(false);
});

it("已手动静音的外部音源，在微休息结束后保持静音", async () => {
  const initial = RenderTimer();
  initial.setAutoNoiseEnabled(true);
  initial.startExternalNoise("rain");
  focus(60, true);
  await vi.advanceTimersByTimeAsync(30000);
  RenderTimer().stopNoise("manual");
  RenderTimer();
  vi.advanceTimersByTime(5000);
  const result = RenderTimer();
  expect(result.isPlayingExternalNoise).toBe(false);
  expect(lastSync().endTime).toBe(result.pomodoroEndTime);
  expect(lastSync().active).toBe(true);
});

it("系统禁用通知构造器时，微休息正常结束且仍能记录专注", async () => {
  vi.stubGlobal(
    "Notification",
    class {
      static permission = "granted";
      constructor() {
        throw new Error("not supported");
      }
    },
  );
  focus(60, true);
  await vi.advanceTimersByTimeAsync(30000);
  RenderTimer();
  vi.advanceTimersByTime(5000);
  expect(RenderTimer().pomodoroEndTime).toBe(Date.now() + 30000);
  vi.advanceTimersByTime(30000);
  expect(RenderTimer().pomodoroLogs).toHaveLength(1);
});

it("普通休息结束仅返回专注待开始，不重复计数或写日志", () => {
  const initial = RenderTimer();
  initial.setPomodoroIsActive(true);
  initial.setPomodoroIsBreak(true);
  initial.setPomodoroSessionCount(2);
  initial.syncPomodoro(true, 1, true, 25, 5, 2);
  RenderTimer();
  vi.advanceTimersByTime(1000);
  const result = RenderTimer();
  expect(result.pomodoroIsBreak).toBe(false);
  expect(result.pomodoroIsActive).toBe(false);
  expect(result.pomodoroSessionCount).toBe(2);
  expect(result.pomodoroLogs).toHaveLength(0);
  expect(result.pomodoroTimeLeft).toBe(1500);
});

it("更换计时长度不能沿用旧阈值，导致新一轮刚开始就微休息", async () => {
  focus(180, true);
  focus(60, true);
  await vi.advanceTimersByTimeAsync(29000);
  expect(notifyMicroBreak).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(notifyMicroBreak).toHaveBeenCalledTimes(1);
});

it("微休息通知未返回时关闭开关，不再暂停主窗和挂件", async () => {
  let finish!: (value: boolean) => void;
  vi.mocked(notifyMicroBreak).mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  const start = focus(60, true);
  await vi.advanceTimersByTimeAsync(30000);
  RenderTimer().setRandomBreakEnabled(false);
  RenderTimer();
  finish(false);
  await vi.advanceTimersByTimeAsync(5000);
  expect(hooks.overlay).not.toHaveBeenCalled();
  expect(lastSync().active).toBe(true);
  expect(RenderTimer().pomodoroEndTime).toBe(start.pomodoroEndTime);
});

it("试听不覆盖外部音源的偏好、选择和手动静音", () => {
  RenderTimer().startExternalNoise("rain");
  RenderTimer().stopNoise("manual");
  RenderTimer().startNoise("brown", 0.3, { preview: true });
  const result = RenderTimer();
  expect(result.noiseSource).toBe("external");
  expect(result.activeCustomNoiseId).toBe("rain");
  expect(result.isNoiseManuallyStopped()).toBe(true);
  expect(result.isPlayingNoise).toBe(true);
});
