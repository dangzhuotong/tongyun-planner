import type { TaskCategory } from "../types";

/**
 * 桌面挂件里挑当前要专注的任务。
 *
 * 牌堆顺序只决定「现在看着哪一张」，不写入任务库，也不进 localStorage。
 * 左滑延后仍由既有的 handleSnooze 把任务挪到列表末尾；这里的翻页不会调用它。
 * 点「专注」仍走既有的 handleStartFocus，番茄钟语义不变。
 */

export interface WidgetCardRef {
  id: string;
  category: TaskCategory;
}

export interface WidgetFocusSession {
  pomodoroTaskId: string | null;
  pomodoroIsActive: boolean;
  pomodoroIsBreak: boolean;
}

export type WidgetListFocusAction =
  { type: "open-timer" } | { type: "start-focus"; taskId: string; taskTitle: string };

/** 紧急且重要的排在前面，组内保持原顺序。没有紧急任务时保持原列表顺序。 */
export function buildWidgetCardDeck<T extends WidgetCardRef>(tasks: readonly T[]): T[] {
  const urgent: T[] = [];
  const rest: T[] = [];
  for (const task of tasks) {
    if (task.category === "urgent-important") urgent.push(task);
    else rest.push(task);
  }
  if (urgent.length === 0) return [...tasks];
  return [...urgent, ...rest];
}

/** 没翻过页（cursor 为空）或指针已失效时，显示牌堆第一张。 */
export function widgetCardAt<T extends { id: string }>(
  deck: readonly T[],
  cursorId: string | null,
): T | undefined {
  if (deck.length === 0) return undefined;
  if (!cursorId) return deck[0];
  return deck.find((task) => task.id === cursorId) ?? deck[0];
}

export function widgetCardIndex(deck: readonly { id: string }[], cursorId: string | null): number {
  const current = widgetCardAt(deck, cursorId);
  if (!current) return 0;
  const index = deck.findIndex((task) => task.id === current.id);
  return index < 0 ? 0 : index;
}

/**
 * 上一张 / 下一张。只返回要看的任务 id，不改任务数组，也不表示延后。
 * 到头之后从另一头继续，这样每一条都能被翻到。
 */
export function stepWidgetCard(
  deck: readonly { id: string }[],
  currentId: string | null | undefined,
  direction: "prev" | "next",
): string | null {
  if (deck.length === 0) return null;
  const current = widgetCardIndex(deck, currentId ?? null);
  const delta = direction === "next" ? 1 : -1;
  const nextIndex = (current + delta + deck.length) % deck.length;
  return deck[nextIndex]?.id ?? null;
}

/** 当前这张离开牌面后，下一张的 id。只剩一张或找不到时返回空，交给牌堆第一张。 */
export function advanceWidgetCard(
  deck: readonly { id: string }[],
  currentId: string,
): string | null {
  if (deck.length <= 1) return null;
  const index = deck.findIndex((task) => task.id === currentId);
  if (index < 0) return null;
  const next = deck[(index + 1) % deck.length];
  if (!next || next.id === currentId) return null;
  return next.id;
}

/**
 * 左滑延后或右滑完成之后的浏览指针。
 * 没翻过页时指针保持为空。正在看的如果就是牌堆第一张，也把指针清空，
 * 让显示继续走原来的顶卡规则（紧急优先，否则列表第一张）。
 * 只有翻到后面的卡片离开时，才指向它的下一张，避免那张飞出后又停在上面。
 */
export function cursorAfterVisibleCardLeaves(
  cursorId: string | null,
  leavingId: string,
  deck: readonly { id: string }[],
): string | null {
  if (cursorId !== leavingId) return cursorId;
  if (deck[0]?.id === leavingId) return null;
  return advanceWidgetCard(deck, leavingId);
}

/**
 * 列表里点某一条的专注。
 * 这条已经在专注计时中时只打开计时页，避免把正在走的番茄钟清零重来。
 * 其余情况交给既有的 handleStartFocus（含休息中改回专注、或从另一条任务换过来）。
 */
export function widgetListFocusAction(
  task: { id: string; title: string },
  session: WidgetFocusSession,
): WidgetListFocusAction {
  const alreadyFocusing =
    session.pomodoroIsActive && !session.pomodoroIsBreak && session.pomodoroTaskId === task.id;
  if (alreadyFocusing) return { type: "open-timer" };
  return { type: "start-focus", taskId: task.id, taskTitle: task.title };
}
