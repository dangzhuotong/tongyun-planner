import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "../types";
import { parseTaskCompletion } from "../utils/taskCompletion";

const harness = vi.hoisted(() => ({
  states: [] as unknown[],
  cursor: 0,
  sync: vi.fn(),
  onEvent: vi.fn(),
  remove: vi.fn(),
  syncActive: vi.fn(),
  syncCompleted: vi.fn(),
  scheduleStorageWrite: vi.fn(),
  markDirty: vi.fn(),
}));
vi.mock("react", () => ({
  useCallback: (fn: unknown) => fn,
  useEffect: (fn: () => void) => fn(),
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => {
    const i = harness.cursor++;
    if (!(i in harness.states)) harness.states[i] = initial;
    return [
      harness.states[i],
      (next: unknown) => {
        harness.states[i] = typeof next === "function" ? next(harness.states[i]) : next;
      },
    ];
  },
}));
vi.mock("./useSync", () => ({
  useSync: () => ({ syncState: harness.sync }),
  subscribeDevSync: harness.onEvent,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => undefined }));
import { useCrossWindowSync } from "./useCrossWindowSync";
vi.mock("../utils/deferredStorage", () => ({ scheduleStorageWrite: harness.scheduleStorageWrite }));
vi.mock("../utils/sync/engine", () => ({ syncEngine: { markDirty: harness.markDirty } }));
vi.mock("../utils/journalTodoLink", () => ({
  dismissJournalTodo: vi.fn(),
  restoreJournalTodo: vi.fn(),
}));
vi.mock("../data/repositories", () => ({
  taskRepository: {
    syncActive: harness.syncActive,
    syncCompleted: harness.syncCompleted,
    remove: harness.remove,
    restore: vi.fn(),
  },
}));
import { useTasks } from "./useTasks";

const daily: Task = {
  id: "original",
  title: "Read",
  category: "important-not-urgent",
  repeat: "daily",
  dueDate: "2026-11-04",
};
function RenderTasks(tasks?: Task[], completed?: Task[]) {
  if (tasks) harness.states = [tasks, completed ?? []];
  harness.cursor = 0;
  return useTasks();
}
beforeEach(() => {
  harness.states = [];
  harness.cursor = 0;
  vi.clearAllMocks();
});

describe("task completion persistence and window replay", () => {
  it("persists hydration locally without marking either task category dirty", async () => {
    const view = RenderTasks([daily]);
    await view.saveAll([daily], [], false);
    expect(harness.scheduleStorageWrite.mock.calls).toEqual([
      ["aero_todos", [daily]],
      ["aero_completed_todos", []],
    ]);
    expect(harness.syncActive).toHaveBeenCalledWith([daily]);
    expect(harness.syncCompleted).toHaveBeenCalledWith([]);
    expect(harness.markDirty).not.toHaveBeenCalled();

    await view.saveAll([daily], []);
    expect(harness.markDirty).toHaveBeenCalledWith("tasks", "completedTasks");
  });

  it("replays the sender's exact successor and ignores duplicate completion events", () => {
    RenderTasks([daily]).handleComplete(daily.id);
    const sender = RenderTasks();
    const event = harness.sync.mock.calls[0];
    const payload = parseTaskCompletion(event[2], daily.id)!;
    const senderTask = sender.tasks[0];
    harness.sync.mockClear();
    RenderTasks([daily]).handleComplete(daily.id, false, payload);
    expect(RenderTasks().tasks).toEqual([senderTask]);
    RenderTasks().handleComplete(daily.id, false, payload);
    expect(RenderTasks().tasks).toEqual([senderTask]);
    expect(harness.sync).not.toHaveBeenCalled();
  });

  it("undo removes the successor from storage as well as the visible list", () => {
    RenderTasks([daily]).handleComplete(daily.id);
    const generatedId = RenderTasks().tasks[0].id;
    RenderTasks().handleUndoComplete(daily.id);
    expect(RenderTasks().tasks.map((t) => t.id)).toEqual([daily.id]);
    expect(RenderTasks().completedTasks).toEqual([]);
    expect(harness.remove).toHaveBeenCalledWith(generatedId);
    expect(
      harness.syncActive.mock.calls[harness.syncActive.mock.calls.length - 1]?.[0].map(
        (t: Task) => t.id,
      ),
    ).toEqual([daily.id]);
  });

  it("undo and re-complete preserve an edited next occurrence", () => {
    RenderTasks([daily]).handleComplete(daily.id);
    const completed = RenderTasks().completedTasks;
    const edited = { ...RenderTasks().tasks[0], notes: "Keep this work" };
    RenderTasks([edited], completed).handleUndoComplete(daily.id);
    expect(harness.remove).not.toHaveBeenCalled();
    RenderTasks().handleComplete(daily.id);
    expect(RenderTasks().tasks).toEqual([edited]);
  });

  it("re-complete does not recreate a successor already completed", () => {
    RenderTasks([daily]).handleComplete(daily.id);
    const firstCompleted = RenderTasks().completedTasks[0];
    const next = RenderTasks().tasks[0];
    RenderTasks([], [firstCompleted, { ...next, completedAt: 123 }]).handleUndoComplete(daily.id);
    RenderTasks().handleComplete(daily.id);
    expect(RenderTasks().tasks).toEqual([]);
    expect(RenderTasks().completedTasks.some((t) => t.id === next.id)).toBe(true);
  });
});

describe("task deletion persistence and window replay", () => {
  it("persists all journal-linked deletes in one snapshot and event", () => {
    const first = { ...daily, id: "first" };
    const second = { ...daily, id: "second" };
    RenderTasks([first, second, daily]).handleDeleteTasks([first.id, second.id]);

    expect(RenderTasks().tasks).toEqual([daily]);
    expect(harness.scheduleStorageWrite).toHaveBeenCalledWith("aero_todos", [daily]);
    expect(harness.remove.mock.calls).toEqual([[first.id], [second.id]]);
    expect(harness.sync.mock.calls).toEqual([
      [first.id, "delete_batch", JSON.stringify([first.id, second.id])],
    ]);
  });

  it("restores the full completed task in another window without duplicating it", () => {
    const task = { ...daily, completedAt: 123, tags: ["日记"], journalId: "entry" };
    RenderTasks([], [task]).handleDeleteTask(task.id);
    RenderTasks().handleUndoDelete();
    const [id, action, payload] = harness.sync.mock.calls[1];
    expect([id, action]).toEqual([task.id, "restore_deleted"]);

    const restored = JSON.parse(payload);
    const receiver = RenderTasks([], []);
    receiver.restoreDeletedTask(restored.task, restored.wasCompleted);
    receiver.restoreDeletedTask(restored.task, restored.wasCompleted);
    expect(RenderTasks().completedTasks).toEqual([task]);
    expect(RenderTasks().tasks).toEqual([]);
  });
});

function RenderReceiver(receiver: ReturnType<typeof useTasks>, label: string) {
  const ref = { current: { tasksHook: receiver } } as Parameters<typeof useCrossWindowSync>[0];
  useCrossWindowSync(ref, { current: label }, vi.fn());
  const listener = harness.onEvent.mock.calls[0][0];
  return ([task_id, action, title]: unknown[], source_window: string) =>
    listener({ payload: { task_id, action, title, source_window, timestamp: Date.now() } });
}

describe("subtask edits between the widget and main window", () => {
  it("replays one new subtask without overwriting unrelated changes or re-saving stale tasks", async () => {
    RenderTasks([daily]).handleAddSubtask(daily.id, "Read article");
    await Promise.resolve();
    expect(harness.sync).toHaveBeenCalledOnce();
    const sent = harness.sync.mock.calls[0];
    const item = RenderTasks().tasks[0].subtasks![0];
    expect(item.title).toBe("Read article");
    const sibling = { id: "other", title: "Local work", completed: false };
    const receiver = RenderTasks([{ ...daily, title: "New title", subtasks: [sibling] }]);
    vi.clearAllMocks();
    const replay = RenderReceiver(receiver, "main");
    replay(sent, "widget");
    replay(sent, "widget");
    expect(RenderTasks().tasks[0]).toMatchObject({ title: "New title", subtasks: [sibling, item] });
    expect(harness.syncActive).not.toHaveBeenCalled();
    expect(harness.sync).not.toHaveBeenCalled();
  });

  it("sends an absolute checked state and honors completed tasks, self events and malformed data", async () => {
    const item = { id: "step", title: "Read article", completed: false };
    const task = { ...daily, subtasks: [item], completedAt: 123 };
    RenderTasks([], [task]).handleToggleSubtask(task.id, item.id);
    await Promise.resolve();
    expect(harness.sync).toHaveBeenCalledOnce();
    const sent = harness.sync.mock.calls[0];
    expect(RenderTasks().completedTasks[0].subtasks![0].completed).toBe(true);
    expect(harness.syncCompleted).toHaveBeenCalledOnce();
    const replay = RenderReceiver(RenderTasks([], [task]), "widget");
    replay(sent, "widget");
    replay([task.id, sent[1], "{"], "main");
    expect(RenderTasks().completedTasks[0]).toEqual(task);
    replay(sent, "main");
    replay(sent, "main");
    expect(RenderTasks().completedTasks[0].subtasks).toEqual([{ ...item, completed: true }]);
    expect(harness.syncCompleted).toHaveBeenCalledOnce();
    expect(harness.sync).toHaveBeenCalledOnce();
  });
});

describe("task edits between windows", () => {
  it("replays the full task even without a project and never rewrites existing work", async () => {
    const { newTask } = await RenderTasks([]).handleAddTask({
      title: "Monthly review",
      dueDate: "2027-01-31",
      repeat: "monthly",
      tags: ["Review"],
      priority: "high",
      journalId: "entry",
      notes: "Notes",
    });
    const sent = harness.sync.mock.calls[0];
    expect(sent[1]).toBe("add_with_planning");
    expect(newTask.repeatAnchorDay).toBe(31);
    vi.clearAllMocks();
    const replay = RenderReceiver(RenderTasks([]), "widget");
    replay(sent, "main");
    expect(RenderTasks().tasks).toEqual([newTask]);
    RenderTasks().setTasks([{ ...newTask, title: "Renamed" }]);
    replay(sent, "main");
    expect(RenderTasks().tasks[0].title).toBe("Renamed");
    expect(harness.syncActive).not.toHaveBeenCalled();
    expect(harness.sync).not.toHaveBeenCalled();
  });

  it("sends changed fields, including false, [] and explicit clears, without replacing unrelated work", async () => {
    const task: Task = {
      ...daily,
      repeat: "monthly",
      repeatAnchorDay: 4,
      dueTime: "09:10",
      notes: "old",
      tags: ["old"],
      project: "Project",
      reminderOffsets: [0, 15],
      priority: "medium",
      isEvening: true,
      estimatedPomodoros: 3,
      dependsOn: ["other"],
    };
    const changes: Partial<Task> = {
      notes: undefined,
      tags: undefined,
      dueDate: undefined,
      dueTime: undefined,
      project: undefined,
      reminderOffsets: [],
      priority: "high",
      isEvening: false,
      estimatedPomodoros: undefined,
      dependsOn: [],
      attachments: [
        {
          id: "file",
          name: "n",
          path: "attachments/t/file/n",
          type: "",
          size: 10,
          createdAt: "2027-01-01T00:00:00Z",
        },
      ],
    };
    RenderTasks([task]).handleEditTask(task.id, { ...task, ...changes });
    await Promise.resolve();
    expect(harness.sync).toHaveBeenCalledTimes(1);
    const sent = harness.sync.mock.calls[0];
    expect(sent[1]).toBe("task_edit");
    expect(JSON.parse(sent[2]).changes).not.toHaveProperty("title");
    const receiver = RenderTasks([{ ...task, title: "New title", description: "My draft" }]);
    vi.clearAllMocks();
    const replay = RenderReceiver(receiver, "main");
    replay(sent, "widget");
    replay(sent, "widget");
    const result = RenderTasks().tasks[0];
    expect(result).toMatchObject({ ...changes, title: "New title", description: "My draft" });
    expect(result.repeatAnchorDay).toBeUndefined();
    expect(harness.syncActive).not.toHaveBeenCalled();
    expect(harness.markDirty).not.toHaveBeenCalled();
    expect(harness.sync).not.toHaveBeenCalled();
  });

  it("replays completed task edits and ignores malformed and self-originated events", async () => {
    const done = { ...daily, completedAt: 100, reminderOffsets: [0] };
    RenderTasks([], [done]).handleEditTask(done.id, {
      category: "urgent-important",
      reminderOffsets: undefined,
    });
    await Promise.resolve();
    const sent = harness.sync.mock.calls[0];
    expect(harness.syncCompleted).toHaveBeenCalledTimes(1);
    const replay = RenderReceiver(RenderTasks([], [done]), "widget");
    replay(sent, "widget");
    for (const changes of [
      { notes: 2 },
      { title: null },
      { category: "wrong" },
      { dueTime: "25:99" },
      { tags: [42] },
      { reminderOffsets: [-1] },
      { attachments: [{}] },
      { id: "other" },
      { assigneeKind: "agent" },
      { completedAt: null },
      { runStatus: "queued" },
      { pipelineTaskId: "changed" },
    ]) {
      replay([done.id, "task_edit", JSON.stringify({ changes, updatedAt: 200 })], "main");
    }
    expect(RenderTasks().completedTasks).toEqual([done]);
    replay(sent, "main");
    expect(RenderTasks().completedTasks[0]).toMatchObject({
      category: "urgent-important",
      completedAt: 100,
      reminderOffsets: undefined,
    });
    expect(harness.syncCompleted).toHaveBeenCalledTimes(1);
    expect(harness.sync).toHaveBeenCalledTimes(1);
  });

  it("preserves omitted fields and validates old update and task_planning events", () => {
    const receiver = RenderTasks([{ ...daily, notes: "old", description: "kept", project: "p" }]);
    const replay = RenderReceiver(receiver, "main");
    const listener = harness.onEvent.mock.calls[0][0];
    listener({
      payload: {
        task_id: daily.id,
        source_window: "widget",
        action: "update",
        timestamp: Date.now(),
        notes: "",
        description: null,
      },
    });
    replay(
      [daily.id, "task_planning", JSON.stringify({ project: null, reminderOffsets: [] })],
      "widget",
    );
    replay([daily.id, "task_planning", JSON.stringify({ project: 2, title: "ignored" })], "widget");
    expect(RenderTasks().tasks[0]).toMatchObject({
      title: daily.title,
      description: "kept",
      notes: undefined,
      project: undefined,
      reminderOffsets: [],
    });
    expect(harness.syncActive).not.toHaveBeenCalled();
    expect(harness.sync).not.toHaveBeenCalled();
  });

  it("uses the current task when late AI classification arrives", async () => {
    const view = RenderTasks([daily]);
    const proposed = { category: "urgent-important" } as const;
    for (const changed of [
      { title: "changed" },
      { description: "changed" },
      proposed,
      { category: "urgent-not-important" as const },
    ]) {
      const task = { ...daily, ...changed };
      RenderTasks([task]);
      view.handleEditTask(daily.id, proposed, daily);
      expect(RenderTasks().tasks).toEqual([task]);
    }
    const done = { ...daily, completedAt: 123 };
    RenderTasks([], [done]);
    view.handleEditTask(daily.id, proposed, daily);
    expect(RenderTasks().completedTasks).toEqual([done]);
    RenderTasks([]);
    view.handleEditTask(daily.id, proposed, daily);
    await Promise.resolve();
    expect(harness.sync).not.toHaveBeenCalled();
    expect(harness.syncActive).not.toHaveBeenCalled();
    expect(harness.syncCompleted).not.toHaveBeenCalled();
    RenderTasks([{ ...daily, notes: "keep" }]);
    view.handleEditTask(daily.id, proposed, daily);
    await Promise.resolve();
    expect(RenderTasks().tasks[0]).toMatchObject({ ...proposed, notes: "keep" });
    expect(harness.sync).toHaveBeenCalledOnce();
    expect(harness.syncActive).toHaveBeenCalledOnce();
  });
});

describe("batch complete and edit tasks", () => {
  it("completes multiple tasks atomically, skips blocked tasks, and syncs each completion", () => {
    const dep: Task = { id: "dep", title: "Dep", category: "urgent-important", dueDate: "2026-12-28" };
    const blocked: Task = {
      id: "blocked",
      title: "Blocked",
      category: "urgent-important",
      dueDate: "2026-12-28",
      dependsOn: ["missing"],
    };
    const missing: Task = { id: "missing", title: "Missing", category: "important-not-urgent" };
    const res = RenderTasks([dep, blocked, missing]).handleCompleteTasks([dep.id, blocked.id]);

    expect(res).toEqual({ completedCount: 1, blockedCount: 1 });
    expect(RenderTasks().tasks.map((t) => t.id)).toEqual(["blocked", "missing"]);
    expect(RenderTasks().completedTasks.map((t) => t.id)).toEqual(["dep"]);
    expect(harness.sync).toHaveBeenCalledOnce();
    expect(harness.sync.mock.calls[0][0]).toBe("dep");
    expect(harness.sync.mock.calls[0][1]).toBe("complete");
  });

  it("edits category and dueDate across multiple tasks in one save and syncs each changed task", async () => {
    const first: Task = { id: "t1", title: "One", category: "urgent-important", dueDate: "2026-12-28" };
    const second: Task = { id: "t2", title: "Two", category: "important-not-urgent", dueDate: "2026-12-28" };
    const changed = RenderTasks([first, second]).handleEditTasks([first.id, second.id], {
      category: "urgent-not-important",
      dueDate: "2026-12-29",
    });
    await Promise.resolve();

    expect(changed).toBe(2);
    expect(RenderTasks().tasks.every((t) => t.category === "urgent-not-important")).toBe(true);
    expect(RenderTasks().tasks.every((t) => t.dueDate === "2026-12-29")).toBe(true);
    expect(harness.syncActive).toHaveBeenCalledOnce();
    expect(harness.sync).toHaveBeenCalledTimes(2);
    expect(harness.sync.mock.calls[0][1]).toBe("task_edit");
    expect(harness.sync.mock.calls[1][1]).toBe("task_edit");
  });
});
