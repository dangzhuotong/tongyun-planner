import type { PomodoroLog, Task } from "../types";
import { pomodoroStatsOn } from "./dailyReview";

export function widgetDaySummary(tasks: Task[], logs: PomodoroLog[], date: string) {
  const { count, minutes } = pomodoroStatsOn(
    logs.filter((log) => !log.taskId?.startsWith("break")),
    date,
  );
  return {
    todayPomodoros: count,
    todayFocusMinutes: minutes,
    dueTasks: tasks.filter((task) => task.dueDate && task.dueDate <= date),
  };
}
