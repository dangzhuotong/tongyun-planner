import { describe, expect, it } from "vitest";
import type { Task } from "../types";
import { completeTaskBatch, computeBatchDueDate, editTaskBatch } from "./taskBatch";

const makeTask = (id: string, extra: Partial<Task> = {}): Task => ({
  id,
  title: `Task ${id}`,
  category: "important-not-urgent",
  dueDate: "2026-12-28",
  ...extra,
});

describe("completeTaskBatch", () => {
  it("completes multiple independent tasks atomically and deduplicates ids", () => {
    const tasks = [makeTask("a"), makeTask("b"), makeTask("c")];
    const result = completeTaskBatch(["a", "b", "a"], tasks, [], 1000);

    expect(result.completions.map((c) => c.id)).toEqual(["a", "b"]);
    expect(result.blockedIds).toEqual([]);
    expect(result.nextTasks.map((t) => t.id)).toEqual(["c"]);
    expect(result.nextCompleted.map((t) => t.id)).toEqual(["b", "a"]);
  });

  it("completes dependency chains when both prerequisite and dependent are selected", () => {
    const tasks = [
      makeTask("dep"),
      makeTask("child", { dependsOn: ["dep"] }),
      makeTask("blocked", { dependsOn: ["unselected"] }),
      makeTask("unselected"),
    ];
    // 故意把 child 放在 dep 前面，验证多轮依赖推进
    const result = completeTaskBatch(["child", "blocked", "dep"], tasks, [], 2000);

    expect(result.completions.map((c) => c.id)).toEqual(["dep", "child"]);
    expect(result.blockedIds).toEqual(["blocked"]);
    expect(result.nextTasks.map((t) => t.id)).toEqual(["blocked", "unselected"]);
  });

  it("generates successor tasks for repeating tasks during batch completion", () => {
    const tasks = [makeTask("daily-1", { repeat: "daily", dueDate: "2026-12-28" })];
    const result = completeTaskBatch(["daily-1"], tasks, [], 3000);

    expect(result.completions).toHaveLength(1);
    expect(result.nextCompleted.map((t) => t.id)).toEqual(["daily-1"]);
    expect(result.nextTasks).toHaveLength(1);
    expect(result.nextTasks[0].dueDate).toBe("2026-12-29");
    expect(result.nextTasks[0].repeat).toBe("daily");
  });
});

describe("editTaskBatch", () => {
  it("updates category and dueDate across multiple tasks and skips unchanged ones", () => {
    const tasks = [
      makeTask("a", { category: "urgent-important", dueDate: "2026-12-28" }),
      makeTask("b", { category: "important-not-urgent", dueDate: "2026-12-28" }),
      makeTask("c", { category: "urgent-not-important", dueDate: "2026-12-28" }),
    ];
    const result = editTaskBatch(["a", "b"], { category: "urgent-important" }, tasks);

    expect(result.changes.map((c) => c.id)).toEqual(["b"]);
    expect(result.nextTasks.find((t) => t.id === "b")?.category).toBe("urgent-important");
    expect(result.nextTasks.find((t) => t.id === "c")?.category).toBe("urgent-not-important");
  });

  it("clears dueDate when updated with undefined", () => {
    const tasks = [makeTask("a", { dueDate: "2026-12-28" })];
    const result = editTaskBatch(["a"], { dueDate: undefined }, tasks);

    expect(result.changes).toHaveLength(1);
    expect(result.nextTasks[0].dueDate).toBeUndefined();
  });
});

describe("computeBatchDueDate", () => {
  it("computes today, tomorrow, next Monday, and clear", () => {
    // 2026-12-28 is Monday
    expect(computeBatchDueDate("today", "2026-12-28")).toBe("2026-12-28");
    expect(computeBatchDueDate("tomorrow", "2026-12-28")).toBe("2026-12-29");
    expect(computeBatchDueDate("next-monday", "2026-12-28")).toBe("2027-01-04");
    // 2026-12-30 is Wednesday -> next Monday is 2027-01-04
    expect(computeBatchDueDate("next-monday", "2026-12-30")).toBe("2027-01-04");
    // 2027-01-03 is Sunday -> next Monday is 2027-01-04
    expect(computeBatchDueDate("next-monday", "2027-01-03")).toBe("2027-01-04");
    expect(computeBatchDueDate("clear", "2026-12-28")).toBeUndefined();
  });
});
