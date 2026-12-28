import type { Task } from "../types";
import { completeTask, type TaskCompletion } from "./taskCompletion";
import { applyTaskEdit, encodeTaskEdit, makeTaskEdit } from "./taskEdit";
import { getLocalDateString, parseLocalDate } from "./date";

export type BatchDueDatePreset = "today" | "tomorrow" | "next-monday" | "clear";

export interface BatchCompleteResult {
  nextTasks: Task[];
  nextCompleted: Task[];
  completions: Array<{ id: string; completion: TaskCompletion }>;
  blockedIds: string[];
}

export interface BatchEditResult {
  nextTasks: Task[];
  changes: Array<{ id: string; encoded: string }>;
}

/**
 * 原子化批量完成任务：
 * - 按依赖关系多轮推进，若用户同时选中前置任务和后置任务，会先完成前置再完成后置；
 * - 未被选中的前置依赖仍未完成时，跳过该任务并记入 blockedIds；
 * - 重复任务自动生成下一期后继任务（不覆盖已有同名后继或已完成项）。
 */
export function completeTaskBatch(
  ids: string[],
  tasks: Task[],
  completedTasks: Task[],
  now: number = Date.now(),
): BatchCompleteResult {
  const uniqueIds = Array.from(new Set(ids));
  let currentTasks = tasks;
  let currentCompleted = completedTasks;
  const completions: Array<{ id: string; completion: TaskCompletion }> = [];

  const pending = uniqueIds.filter((id) => currentTasks.some((t) => t.id === id));
  const remainingQueue = [...pending];

  let progressed = true;
  while (progressed && remainingQueue.length > 0) {
    progressed = false;
    for (let i = 0; i < remainingQueue.length; ) {
      const id = remainingQueue[i];
      const task = currentTasks.find((t) => t.id === id);
      if (!task) {
        remainingQueue.splice(i, 1);
        continue;
      }

      const blocked =
        task.dependsOn &&
        task.dependsOn.length > 0 &&
        task.dependsOn.some((depId) => currentTasks.some((t) => t.id === depId));

      if (blocked) {
        i += 1;
        continue;
      }

      const generated = completeTask(task, now);
      const { completed } = generated;
      const successorId = generated.successor?.id;
      const successor =
        successorId && !currentCompleted.some((t) => t.id === successorId)
          ? (currentTasks.find((t) => t.id === successorId) ?? generated.successor)
          : undefined;
      const completion: TaskCompletion = { completed, successor };

      const kept = currentTasks.filter((t) => t.id !== id && t.id !== successor?.id);
      currentTasks = successor ? [successor, ...kept] : kept;
      currentCompleted = [completed, ...currentCompleted.filter((t) => t.id !== id)];
      completions.push({ id, completion });

      remainingQueue.splice(i, 1);
      progressed = true;
    }
  }

  return {
    nextTasks: currentTasks,
    nextCompleted: currentCompleted,
    completions,
    blockedIds: remainingQueue,
  };
}

/**
 * 原子化批量编辑活跃任务，仅对实际发生字段变化的任务生成同步负载。
 */
export function editTaskBatch(
  ids: string[],
  updates: Partial<Task>,
  tasks: Task[],
): BatchEditResult {
  const uniqueIds = Array.from(new Set(ids));
  let currentTasks = tasks;
  const changes: Array<{ id: string; encoded: string }> = [];

  for (const id of uniqueIds) {
    const task = currentTasks.find((t) => t.id === id);
    if (!task) continue;
    const change = makeTaskEdit(task, updates);
    if (!change) continue;
    currentTasks = applyTaskEdit(currentTasks, id, change);
    changes.push({ id, encoded: encodeTaskEdit(change) });
  }

  return { nextTasks: currentTasks, changes };
}

/**
 * 计算批量修改到期日的快捷日期预设。
 */
export function computeBatchDueDate(
  preset: BatchDueDatePreset,
  todayStr: string,
): string | undefined {
  if (preset === "clear") return undefined;
  if (preset === "today") return todayStr;

  const base = parseLocalDate(todayStr);
  if (!base) return todayStr;

  if (preset === "tomorrow") {
    const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1);
    return getLocalDateString(next);
  }

  // next-monday: 下一个周一（若今天已是周一，则跳到下周一 +7 天）
  const day = base.getDay(); // 0=Sun..6=Sat
  const delta = day === 0 ? 1 : 8 - day;
  const nextMonday = new Date(base.getFullYear(), base.getMonth(), base.getDate() + delta);
  return getLocalDateString(nextMonday);
}
