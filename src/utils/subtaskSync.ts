import type { SubTask, Task } from "../types";

export type SubtaskEdit =
  | { type: "add"; subtask: SubTask; updatedAt: number }
  | { type: "check"; id: string; completed: boolean; updatedAt: number };

export function parseSubtaskEdit(raw: unknown): SubtaskEdit | null {
  if (typeof raw !== "string") return null;
  try {
    const edit = JSON.parse(raw) as SubtaskEdit;
    if (!Number.isSafeInteger(edit?.updatedAt) || edit.updatedAt <= 0) return null;
    if (edit.type === "add") {
      const { id, title, completed } = edit.subtask;
      if (
        typeof id === "string" &&
        id &&
        typeof title === "string" &&
        typeof completed === "boolean"
      )
        return { type: "add", subtask: { id, title, completed }, updatedAt: edit.updatedAt };
    } else if (
      edit.type === "check" &&
      typeof edit.id === "string" &&
      edit.id &&
      typeof edit.completed === "boolean"
    ) {
      return edit;
    }
  } catch {
    // Ignore malformed cross-window events.
  }
  return null;
}

// 只合并本次操作。重复收到新增或勾选事件时，保留本窗口其余任务和子任务的更新。
export function applySubtaskEdit(tasks: Task[], taskId: string, edit: SubtaskEdit): Task[] {
  const task = tasks.find((item) => item.id === taskId);
  if (!task) return tasks;
  const current = task.subtasks ?? [];
  let subtasks: SubTask[];
  if (edit.type === "add") {
    if (current.some((s) => s.id === edit.subtask.id)) return tasks;
    subtasks = [...current, edit.subtask];
  } else {
    const target = current.find((s) => s.id === edit.id);
    if (!target || target.completed === edit.completed) return tasks;
    subtasks = current.map((s) => (s === target ? { ...s, completed: edit.completed } : s));
  }
  const updatedAt = Math.max(task.updatedAt ?? 0, edit.updatedAt);
  return tasks.map((item) => (item === task ? { ...task, subtasks, updatedAt } : item));
}
