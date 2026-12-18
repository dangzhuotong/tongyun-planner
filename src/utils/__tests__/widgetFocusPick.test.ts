import { describe, expect, it } from "vitest";
import type { TaskCategory } from "../../types";
import {
  advanceWidgetCard,
  buildWidgetCardDeck,
  cursorAfterVisibleCardLeaves,
  stepWidgetCard,
  widgetCardAt,
  widgetCardIndex,
  widgetListFocusAction,
  type WidgetCardRef,
} from "../widgetFocusPick";

function card(id: string, category: TaskCategory): WidgetCardRef {
  return { id, category };
}

/** 与 useTasks.handleSnooze 相同：从原位移除，再追加到末尾。测试用来对照，不替代那个实现。 */
function snoozeOrder<T extends { id: string }>(tasks: readonly T[], id: string): T[] {
  const item = tasks.find((task) => task.id === id);
  if (!item) return [...tasks];
  return [...tasks.filter((task) => task.id !== id), item];
}

function historicalTop<T extends WidgetCardRef>(tasks: readonly T[]): T | undefined {
  return tasks.find((task) => task.category === "urgent-important") || tasks[0];
}

describe("widget card deck", () => {
  it("keeps the historical top card: first urgent-important, otherwise the first task", () => {
    const urgentFirst = [
      card("a", "urgent-important"),
      card("b", "important-not-urgent"),
      card("c", "urgent-not-important"),
    ];
    expect(widgetCardAt(buildWidgetCardDeck(urgentFirst), null)?.id).toBe(
      historicalTop(urgentFirst)?.id,
    );

    const urgentLater = [
      card("b", "important-not-urgent"),
      card("a", "urgent-important"),
      card("c", "not-urgent-not-important"),
    ];
    const deck = buildWidgetCardDeck(urgentLater);
    expect(deck.map((task) => task.id)).toEqual(["a", "b", "c"]);
    expect(widgetCardAt(deck, null)?.id).toBe("a");
    expect(widgetCardAt(deck, null)).toBe(historicalTop(urgentLater));

    const noUrgent = [card("b", "important-not-urgent"), card("c", "urgent-not-important")];
    expect(widgetCardAt(buildWidgetCardDeck(noUrgent), null)?.id).toBe("b");
  });

  it("preserves relative order inside the urgent group and the rest", () => {
    const tasks = [
      card("n1", "important-not-urgent"),
      card("u2", "urgent-important"),
      card("n2", "not-urgent-not-important"),
      card("u1", "urgent-important"),
    ];
    expect(buildWidgetCardDeck(tasks).map((task) => task.id)).toEqual(["u2", "u1", "n1", "n2"]);
  });

  it("does not mutate the task list while building or stepping the deck", () => {
    const tasks = [
      card("a", "urgent-important"),
      card("b", "important-not-urgent"),
      card("c", "urgent-important"),
    ];
    const before = tasks.map((task) => task.id);
    const deck = buildWidgetCardDeck(tasks);
    expect(stepWidgetCard(deck, "a", "next")).toBe("c");
    expect(stepWidgetCard(deck, "a", "prev")).toBe("b");
    expect(tasks.map((task) => task.id)).toEqual(before);
    expect(deck.map((task) => task.id)).toEqual(["a", "c", "b"]);
  });

  it("wraps previous and next so a later card can be chosen without snoozing", () => {
    const deck = buildWidgetCardDeck([
      card("a", "urgent-important"),
      card("b", "important-not-urgent"),
      card("c", "urgent-not-important"),
    ]);
    expect(stepWidgetCard(deck, widgetCardAt(deck, null)?.id, "next")).toBe("b");
    expect(stepWidgetCard(deck, "b", "next")).toBe("c");
    expect(stepWidgetCard(deck, "c", "next")).toBe("a");
    expect(stepWidgetCard(deck, "a", "prev")).toBe("c");
    expect(widgetCardIndex(deck, "c")).toBe(2);
  });

  it("leaves a null cursor null on snooze, so the top card still follows the old rule", () => {
    const tasks = [
      card("a", "urgent-important"),
      card("b", "important-not-urgent"),
      card("c", "urgent-important"),
    ];
    const deck = buildWidgetCardDeck(tasks);
    expect(cursorAfterVisibleCardLeaves(null, "a", deck)).toBeNull();

    const snoozed = snoozeOrder(tasks, "a");
    const nextDeck = buildWidgetCardDeck(snoozed);
    expect(snoozed.map((task) => task.id)).toEqual(["b", "c", "a"]);
    expect(widgetCardAt(nextDeck, null)?.id).toBe(historicalTop(snoozed)?.id);
    expect(widgetCardAt(nextDeck, null)?.id).toBe("c");
  });

  it("clears an explicit cursor when the natural top card is snoozed", () => {
    const tasks = [card("a", "urgent-important"), card("b", "important-not-urgent")];
    const deck = buildWidgetCardDeck(tasks);
    expect(cursorAfterVisibleCardLeaves("a", "a", deck)).toBeNull();
    const snoozed = snoozeOrder(tasks, "a");
    expect(widgetCardAt(buildWidgetCardDeck(snoozed), null)?.id).toBe("a");
    expect(widgetCardAt(buildWidgetCardDeck(snoozed), null)?.id).toBe(historicalTop(snoozed)?.id);
  });

  it("moves a manually chosen card off itself after that card is snoozed", () => {
    const tasks = [
      card("a", "urgent-important"),
      card("b", "important-not-urgent"),
      card("c", "urgent-not-important"),
    ];
    const deck = buildWidgetCardDeck(tasks);
    const cursor = cursorAfterVisibleCardLeaves("b", "b", deck);
    expect(cursor).toBe("c");
    const snoozed = snoozeOrder(tasks, "b");
    expect(widgetCardAt(buildWidgetCardDeck(snoozed), cursor)?.id).toBe("c");
    expect(snoozed.map((task) => task.id)).toEqual(["a", "c", "b"]);
  });

  it("does not treat stepping as a snooze reorder", () => {
    const tasks = [
      card("a", "important-not-urgent"),
      card("b", "urgent-not-important"),
      card("c", "not-urgent-not-important"),
    ];
    const deck = buildWidgetCardDeck(tasks);
    const nextId = stepWidgetCard(deck, "a", "next");
    expect(nextId).toBe("b");
    expect(tasks.map((task) => task.id)).toEqual(["a", "b", "c"]);
    expect(snoozeOrder(tasks, "a").map((task) => task.id)).toEqual(["b", "c", "a"]);
  });

  it("falls back to the top card when the cursor task is no longer in the deck", () => {
    const deck = buildWidgetCardDeck([
      card("a", "urgent-important"),
      card("b", "important-not-urgent"),
    ]);
    expect(widgetCardAt(deck, "gone")?.id).toBe("a");
    expect(widgetCardIndex(deck, "gone")).toBe(0);
  });

  it("returns an empty deck and no step when there is nothing to show", () => {
    expect(buildWidgetCardDeck([])).toEqual([]);
    expect(widgetCardAt([], null)).toBeUndefined();
    expect(stepWidgetCard([], null, "next")).toBeNull();
    expect(advanceWidgetCard([card("only", "important-not-urgent")], "only")).toBeNull();
  });
});

describe("widget list focus", () => {
  const idle = {
    pomodoroTaskId: "top",
    pomodoroIsActive: false,
    pomodoroIsBreak: false,
  };

  it("starts focus on the clicked task rather than the first row", () => {
    expect(widgetListFocusAction({ id: "later", title: "先做这条" }, idle)).toEqual({
      type: "start-focus",
      taskId: "later",
      taskTitle: "先做这条",
    });
  });

  it("opens the timer without restarting when that task is already being focused", () => {
    expect(
      widgetListFocusAction(
        { id: "later", title: "先做这条" },
        { pomodoroTaskId: "later", pomodoroIsActive: true, pomodoroIsBreak: false },
      ),
    ).toEqual({ type: "open-timer" });
  });

  it("starts focus again when the same task is only on a break, or another task is running", () => {
    expect(
      widgetListFocusAction(
        { id: "later", title: "先做这条" },
        { pomodoroTaskId: "later", pomodoroIsActive: true, pomodoroIsBreak: true },
      ).type,
    ).toBe("start-focus");
    expect(
      widgetListFocusAction(
        { id: "later", title: "先做这条" },
        { pomodoroTaskId: "other", pomodoroIsActive: true, pomodoroIsBreak: false },
      ),
    ).toEqual({ type: "start-focus", taskId: "later", taskTitle: "先做这条" });
  });
});
