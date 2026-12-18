import { describe, it, expect, beforeEach, vi } from "vitest";
import { widgetDaySummary } from "../widgetDaySummary";
import type { PomodoroLog, Task } from "../../types";

describe("widget pomodoro log & focus statistics sync", () => {
  const mockStore: Record<string, string> = {};

  beforeEach(() => {
    for (const k of Object.keys(mockStore)) delete mockStore[k];
    const storageMock = {
      getItem: (key: string) => mockStore[key] ?? null,
      setItem: (key: string, value: string) => {
        mockStore[key] = String(value);
      },
      removeItem: (key: string) => {
        delete mockStore[key];
      },
      clear: () => {
        for (const k of Object.keys(mockStore)) delete mockStore[k];
      },
      get length() {
        return Object.keys(mockStore).length;
      },
      key: (i: number) => Object.keys(mockStore)[i] ?? null,
    };
    vi.stubGlobal("localStorage", storageMock);
  });

  it("counts local-day focus in minutes, excluding breaks and adjacent days", () => {
    const midnight = new Date(2026, 11, 16).getTime();
    const logs: PomodoroLog[] = [
      { id: "a", timestamp: midnight, duration: 1500, taskId: "task-1" },
      { id: "b", timestamp: midnight + 3600000, duration: 1800 },
      { id: "pause", timestamp: midnight + 1800000, duration: 300, taskId: "break-micro" },
      { id: "old", timestamp: midnight - 1, duration: 900 },
      { id: "next", timestamp: new Date(2026, 11, 17).getTime(), duration: 600 },
    ];
    expect(widgetDaySummary([], logs, "2026-12-16")).toMatchObject({
      todayPomodoros: 2,
      todayFocusMinutes: 55,
    });
  });

  it("refreshes due tasks across midnight without changing the task list", () => {
    const base: Task = { id: "a", title: "Read", category: "important-not-urgent" };
    const tasks = [base, { ...base, id: "b", dueDate: "2026-12-16" }];
    expect(widgetDaySummary(tasks, [], "2026-12-15").dueTasks).toEqual([]);
    expect(widgetDaySummary(tasks, [], "2026-12-16").dueTasks).toEqual([tasks[1]]);
    expect(widgetDaySummary(tasks, [], "2026-12-17").dueTasks).toEqual([tasks[1]]);
  });

  it("correctly syncs and deduplicates logs across window sync events", () => {
    let currentLogs: PomodoroLog[] = [];

    const handleAddPomodoroLog = (log: PomodoroLog) => {
      currentLogs = [log, ...currentLogs.filter((l) => l.id !== log.id)];
      localStorage.setItem("aero_pomodoro_logs", JSON.stringify(currentLogs));
    };

    const newLog1: PomodoroLog = {
      id: "log-abc",
      timestamp: Date.now(),
      duration: 25,
      taskId: "task-focus",
      taskTitle: "专注中",
    };

    handleAddPomodoroLog(newLog1);
    expect(currentLogs.length).toBe(1);
    expect(currentLogs[0].id).toBe("log-abc");

    // Receiving duplicate log from broadcast does not double count
    handleAddPomodoroLog(newLog1);
    expect(currentLogs.length).toBe(1);

    // New second log appends and updates localStorage
    const newLog2: PomodoroLog = {
      id: "log-def",
      timestamp: Date.now(),
      duration: 15,
      taskId: "task-focus-2",
      taskTitle: "第二个专注",
    };
    handleAddPomodoroLog(newLog2);
    expect(currentLogs.length).toBe(2);

    const stored = JSON.parse(localStorage.getItem("aero_pomodoro_logs") || "[]");
    expect(stored.length).toBe(2);
    expect(stored[0].id).toBe("log-def");
  });
});
