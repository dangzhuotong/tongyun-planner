import type { Task } from "../types";
import { PRIORITY_LEVELS, PRIORITY_OPTIONS } from "../constants";
import { getLocalDateString, parseLocalDate } from "./date";
import { safeJsonParse } from "./json";
import { applyDueAnchor, isRepeatAnchorDay } from "./nextDueDate";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const text = (v: unknown): v is string => typeof v === "string";
const nonEmpty = (v: unknown) => text(v) && !!v.trim();
const flag = (v: unknown) => typeof v === "boolean";
const level = (v: unknown) => PRIORITY_LEVELS.some((item) => item.value === v);
const count = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const time = (v: unknown) => text(v) && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

function isAttachment(v: unknown) {
  return (
    isRecord(v) &&
    nonEmpty(v.id) &&
    text(v.name) &&
    text(v.type) &&
    text(v.path) &&
    nonEmpty(v.path) &&
    !v.path.split("/").includes("..") &&
    count(v.size) &&
    text(v.createdAt) &&
    Number.isFinite(Date.parse(v.createdAt)) &&
    Object.keys(v).every((key) => ["id", "name", "path", "type", "size", "createdAt"].includes(key))
  );
}

// 只传用户可编辑的字段。任务身份、派活、归档、日记归属和子任务另有各自操作。
const fields = {
  title: nonEmpty,
  category: (v) => PRIORITY_OPTIONS.some((item) => item.value === v),
  description: text,
  notes: text,
  dueDate: (v) => {
    const date = text(v) && parseLocalDate(v);
    return !!date && getLocalDateString(date) === v;
  },
  dueTime: time,
  repeat: nonEmpty,
  priority: level,
  energyLevel: level,
  stamp: text,
  timeBlock: (v) => isRecord(v) && time(v.start) && time(v.end) && Object.keys(v).length === 2,
  project: text,
  reminderOffsets: (v) => Array.isArray(v) && v.every(count),
  estimatedPomodoros: count,
  isEvening: flag,
  isFavorite: flag,
  isPinned: flag,
  tags: (v) => Array.isArray(v) && v.every(text),
  dependsOn: (v) => Array.isArray(v) && v.every(nonEmpty),
  attachments: (v) => Array.isArray(v) && v.every(isAttachment),
} satisfies Partial<Record<keyof Task, (v: unknown) => boolean>>;

type Field = keyof typeof fields;
const editable = (key: string): key is Field => Object.prototype.hasOwnProperty.call(fields, key);

type TaskEdit = { updatedAt: number; changes: Partial<Task> };

export function makeTaskEdit(task: Task, updates: Partial<Task>, expected?: Task): TaskEdit | null {
  if (
    expected &&
    (task.id !== expected.id ||
      task.completedAt != null ||
      task.title !== expected.title ||
      task.description !== expected.description ||
      task.category !== expected.category)
  )
    return null;

  const changed = Object.entries(updates).filter(
    ([key, value]) =>
      editable(key) &&
      value !== task[key] &&
      (typeof value !== "object" || JSON.stringify(value) !== JSON.stringify(task[key])),
  );
  if (!changed.length) return null;
  const changes = Object.fromEntries(changed);
  return { updatedAt: Date.now(), changes };
}

// JSON.stringify 会丢掉 undefined。只把显式传入的清空操作编码为 null。
export function encodeTaskEdit({ changes, updatedAt }: TaskEdit) {
  return JSON.stringify({
    updatedAt,
    changes: Object.fromEntries(
      Object.entries(changes).map(([key, value]) => [key, value ?? null]),
    ),
  });
}

export function parseTaskEdit(payload: Record<string, unknown>): TaskEdit | null {
  let updatedAt = payload.timestamp;
  let changes: unknown;
  if (payload.action === "update") {
    // 旧 update 中 null 是未发送，空字符串才是显式清空。
    const legacy: Record<string, unknown> = {};
    if (payload.title) legacy.title = payload.title;
    if (payload.category) legacy.category = payload.category;
    for (const [field, key] of Object.entries({
      description: "description",
      notes: "notes",
      dueDate: "due_date",
      dueTime: "due_time",
    })) {
      const value = payload[key];
      if (value != null) legacy[field] = value === "" ? null : value;
    }
    changes = legacy;
  } else {
    const event = text(payload.title) && safeJsonParse<unknown>(payload.title, null);
    if (!isRecord(event)) return null;
    if (payload.action === "task_planning") {
      if (Object.keys(event).some((key) => key !== "project" && key !== "reminderOffsets"))
        return null;
      changes = event;
    } else {
      updatedAt = event.updatedAt;
      changes = event.changes;
    }
  }
  if (!isRecord(changes)) return null;
  if (typeof updatedAt !== "number" || !Number.isSafeInteger(updatedAt) || updatedAt <= 0)
    return null;
  const entries = Object.entries(changes);
  if (!entries.length) return null;
  for (const [key, value] of entries) {
    if (!editable(key)) return null;
    if (value === null && key !== "title" && key !== "category") changes[key] = undefined;
    else if (!fields[key](value)) return null;
  }
  return { updatedAt, changes };
}

export function applyTaskEdit(tasks: Task[], id: string, edit: TaskEdit): Task[] {
  const current = tasks.find((task) => task.id === id);
  if (!current) return tasks;
  const next = applyDueAnchor(current, edit.changes);
  next.updatedAt = Math.max(current.updatedAt ?? 0, edit.updatedAt);
  return tasks.map((task) => (task === current ? next : task));
}

/** 新建入口固定为个人任务，不能通过回放新增把现有任务改派给其他人。 */
export function parseAddedTask(raw: unknown, taskId: string): Task | null {
  const task = text(raw) && safeJsonParse<unknown>(raw, null);
  if (
    !isRecord(task) ||
    !nonEmpty(taskId) ||
    task.id !== taskId ||
    !nonEmpty(task.title) ||
    !fields.category(task.category)
  )
    return null;
  for (const [key, value] of Object.entries(task)) {
    if (key === "id") continue;
    if (key === "updatedAt" && count(value)) continue;
    if (key === "assigneeKind" && value === "human") continue;
    if (key === "repeatAnchorDay" && isRepeatAnchorDay(value)) continue;
    if ((key === "journalId" || key === "pipelineTaskId") && text(value)) continue;
    if (!editable(key) || !fields[key](value)) return null;
  }
  return task as unknown as Task;
}
