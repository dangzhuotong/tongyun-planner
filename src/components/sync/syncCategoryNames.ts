import type { SyncCategory } from "../../utils/sync/types";

export const CATEGORY_NAMES: Record<SyncCategory, string> = {
  tasks: "待办",
  completedTasks: "已完成",
  stickyNotes: "便签",
  pomodoroLogs: "专注记录",
  countdowns: "倒数日",
  journal: "日记",
  config: "设置",
};
