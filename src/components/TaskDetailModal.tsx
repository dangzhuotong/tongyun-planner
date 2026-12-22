import React, { useState, useRef, useEffect, useLayoutEffect } from "react";
import {
  X,
  Check,
  Plus,
  ListTodo,
  Calendar,
  Flag,
  Repeat,
  Tag,
  Zap,
  Link2,
  Unlink,
  Paperclip,
  File,
  Trash2,
  Pencil,
  Upload,
  Download,
  ExternalLink,
  RefreshCw,
} from "lucide-react";
import type { Task, Attachment, TaskPriority, PomodoroLog } from "../types";
import { useTranslation } from "../i18n/LanguageContext";
import { parseNaturalDate, formatNaturalPreview } from "../utils/dateParser";
import { storageManager, getAttachmentPath } from "../utils/storage";
import { PRIORITY_LEVELS } from "../constants";
import { CustomSelect } from "./CustomSelect";
import { REMINDER_OFFSETS } from "../utils/taskOrganization";
import { TaskTagPresets } from "./TaskTagControls";
import { createId } from "../utils/id";
import { getTaskPomodoroStats } from "../utils/pomodoroTaskStats";

interface TaskDetailModalProps {
  task: Task;
  onClose: () => void;
  onToggleSubtask: (taskId: string, subtaskId: string) => void;
  onAddSubtask: (taskId: string, title: string) => void;
  onSaveNotes: (taskId: string, notes: string) => void;
  onUpdateTags: (taskId: string, tags: string[]) => void;
  onEditTask: (taskId: string, updates: Partial<Task>) => void;
  /** 删除任务；不传时不显示删除入口。删除前会在弹窗内二次确认。 */
  onDeleteTask?: (taskId: string) => void;
  allTasks?: Task[]; // for dependency selection
  pomodoroLogs?: PomodoroLog[];
  handleStartFocus?: (taskId: string, taskTitle: string) => void;
  isFocusing?: boolean;
}

export const TaskDetailModal: React.FC<TaskDetailModalProps> = React.memo(
  ({
    task,
    onClose,
    onToggleSubtask,
    onAddSubtask,
    onSaveNotes,
    onUpdateTags,
    onEditTask,
    onDeleteTask,
    allTasks,
    pomodoroLogs,
    handleStartFocus,
    isFocusing,
  }) => {
    const { t } = useTranslation();
    const tc = t.taskCard;
    // 立即提交的字段始终读取最新任务。只有尚未提交的输入需要单独保留，空串表示主动清空。
    const [notesDraft, setNotesDraft] = useState<string | null>(null);
    const [projectDraft, setProjectDraft] = useState<string | null>(null);
    const [newSubtaskTitle, setNewSubtaskTitle] = useState("");
    const [tagInput, setTagInput] = useState("");
    const tags = task.tags ?? [];
    const estimatedPomodoros = task.estimatedPomodoros ?? 0;
    // 标题编辑：null 表示未在编辑。Esc 取消后紧接着的失焦不再保存。
    const [titleDraft, setTitleDraft] = useState<string | null>(null);
    const skipTitleBlur = useRef(false);
    const [confirmDelete, setConfirmDelete] = useState(false);

    const commitTitle = () => {
      if (titleDraft === null) return;
      const next = titleDraft.trim();
      setTitleDraft(null);
      // 空标题不覆盖原标题。
      if (next && next !== task.title) onEditTask(task.id, { title: next });
    };
    const cancelTitle = () => {
      skipTitleBlur.current = true;
      setTitleDraft(null);
    };

    const pomodoroStats = React.useMemo(
      () => getTaskPomodoroStats(task.id, pomodoroLogs || []),
      [task.id, pomodoroLogs],
    );
    const attachments = task.attachments ?? [];
    const latestAttachments = useRef(task.attachments);
    useLayoutEffect(() => {
      latestAttachments.current = task.attachments;
    }, [task.attachments]);
    const [uploading, setUploading] = useState(false);
    const [uploadError, setUploadError] = useState<string | null>(null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [imgUrls, setImgUrls] = useState<Record<string, string>>({});
    const fileInputRef = useRef<HTMLInputElement>(null);

    // Load blob URLs for image attachments
    useEffect(() => {
      let cancelled = false;
      const blobUrls: string[] = [];

      const load = async () => {
        const map: Record<string, string> = {};
        for (const att of task.attachments || []) {
          if (!att.type.startsWith("image/")) continue;
          const publicUrl = storageManager.getPublicUrl(att.path);
          if (publicUrl) {
            map[att.id] = publicUrl;
            continue;
          }
          try {
            const url = await storageManager.getFileUrl(att.path, att.type);
            if (cancelled) {
              URL.revokeObjectURL(url);
              return;
            }
            map[att.id] = url;
            blobUrls.push(url);
          } catch {
            /* ignore */
          }
        }
        if (!cancelled) setImgUrls(map);
      };
      load();
      return () => {
        cancelled = true;
        blobUrls.forEach((url) => URL.revokeObjectURL(url));
      };
    }, [task.attachments]);

    const editingTitle = titleDraft !== null;
    useEffect(() => {
      const handleKeyDown = (e: KeyboardEvent) => {
        // 正在编辑标题时，Esc 只取消编辑，不关闭弹窗。
        if (e.key === "Escape" && !editingTitle) onClose();
      };
      window.addEventListener("keydown", handleKeyDown);
      return () => {
        window.removeEventListener("keydown", handleKeyDown);
      };
    }, [onClose, editingTitle]);

    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 dark:bg-black/50 backdrop-blur-sm"
        onClick={onClose}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div
          className="bg-white dark:bg-[#1E2025] rounded-2xl shadow-xl border border-[#EFEBE4] dark:border-[#33353A] w-full max-w-md mx-4 max-h-[80vh] flex flex-col animate-fade-in-up"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-5 py-4 border-b border-[#EFEBE4] dark:border-[#33353A]">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              {titleDraft !== null ? (
                <input
                  type="text"
                  value={titleDraft}
                  autoFocus
                  aria-label={tc.editTitle || "编辑任务标题"}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={() => {
                    if (skipTitleBlur.current) {
                      skipTitleBlur.current = false;
                      return;
                    }
                    commitTitle();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitTitle();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      cancelTitle();
                    }
                  }}
                  className="flex-1 min-w-0 text-sm font-bold text-slate-800 dark:text-slate-100 bg-[#FAF8F5] dark:bg-[#26282E] border border-[#C4D7B2] dark:border-[#4D7C5D] rounded-lg px-2 py-0.5 focus:outline-none"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    skipTitleBlur.current = false;
                    setTitleDraft(task.title);
                  }}
                  title={tc.editTitle || "编辑任务标题"}
                  className="group/title flex items-center gap-1.5 min-w-0 text-left rounded-lg px-1 -mx-1 py-0.5 hover:bg-[#FAF8F5] dark:hover:bg-[#26282E] transition-colors cursor-text"
                >
                  <span className="text-sm font-bold text-slate-800 dark:text-slate-100 truncate">
                    {task.title}
                  </span>
                  <Pencil className="w-3 h-3 flex-shrink-0 text-slate-300 dark:text-slate-500 group-hover/title:text-[#4D7C5D] dark:group-hover/title:text-[#78C496] transition-colors" />
                </button>
              )}
              {task.repeat && task.repeat !== "none" && (
                <span className="text-[8.5px] px-1.5 py-0.5 rounded-lg border bg-[#F0F5F1] dark:bg-[#202E24] border-[#DEEAE2] dark:border-[#2D4534] text-[#4D7C5D] dark:text-[#78C496] font-bold flex items-center gap-1 flex-shrink-0">
                  <Repeat className="w-2.5 h-2.5" />
                  <span>
                    {tc["repeat" + task.repeat.charAt(0).toUpperCase() + task.repeat.slice(1)]}
                  </span>
                </span>
              )}
            </div>
            <button
              onClick={onClose}
              aria-label="关闭"
              className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-[#2A2D35] transition-colors cursor-pointer text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 flex-shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 custom-scrollbar">
            {/* Pomodoro Focus & Estimation */}
            <div className="bg-[#FAF8F5] dark:bg-[#23252B] p-3 rounded-xl border border-[#EFEBE4] dark:border-[#383A42] space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm">🍅</span>
                  <span className="text-[10px] font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">
                    {tc.focus || "番茄专注"}
                  </span>
                </div>
                {handleStartFocus && !task.completedAt && (
                  <button
                    type="button"
                    onClick={() => {
                      handleStartFocus(task.id, task.title);
                      onClose();
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center gap-1 ${
                      isFocusing
                        ? "bg-red-500/10 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900/40 animate-pulse"
                        : "bg-[#4D7C5D] hover:bg-[#3E654C] text-white shadow-xs"
                    }`}
                  >
                    {isFocusing
                      ? tc.focusing || "⏱️ 正在专注中"
                      : `▶ ${tc.focusThisTask || "专注此任务"}`}
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 pt-1.5 border-t border-[#EFEBE4]/60 dark:border-[#383A42]/60">
                <div className="flex items-center gap-1">
                  <span className="text-slate-500 dark:text-slate-400">已累计：</span>
                  <span className="font-bold text-[#A34E36] dark:text-[#E06D53]">
                    {pomodoroStats.count} 个番茄
                  </span>
                  <span className="text-slate-400 text-[10px]">({pomodoroStats.minutes} 分钟)</span>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-slate-500 dark:text-slate-400 text-[10px]">
                    {tc.estimatedPomodoros || "预估番茄"}：
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={estimatedPomodoros <= 0}
                      onClick={() => {
                        const next = Math.max(0, estimatedPomodoros - 1);
                        onEditTask(task.id, { estimatedPomodoros: next || undefined });
                      }}
                      className="w-5 h-5 rounded flex items-center justify-center bg-white dark:bg-[#1C1D21] border border-[#EFEBE4] dark:border-[#383A42] text-xs font-bold hover:bg-slate-100 dark:hover:bg-[#282A30] disabled:opacity-40 cursor-pointer"
                    >
                      -
                    </button>
                    <span className="font-mono font-bold text-xs w-4 text-center">
                      {estimatedPomodoros}
                    </span>
                    <button
                      type="button"
                      disabled={estimatedPomodoros >= 12}
                      onClick={() => {
                        const next = estimatedPomodoros + 1;
                        onEditTask(task.id, { estimatedPomodoros: next });
                      }}
                      className="w-5 h-5 rounded flex items-center justify-center bg-white dark:bg-[#1C1D21] border border-[#EFEBE4] dark:border-[#383A42] text-xs font-bold hover:bg-slate-100 dark:hover:bg-[#282A30] disabled:opacity-40 cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Tags */}
            <div>
              <div className="flex items-center gap-1.5 mb-1.5">
                <Tag className="w-3 h-3 text-slate-500 dark:text-slate-400" />
                <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider">
                  {tc.tags}
                </span>
              </div>
              <div className="mb-2">
                <TaskTagPresets
                  tags={tags}
                  onChange={(next) => {
                    onUpdateTags(task.id, next);
                  }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {tags.map((tag, i) => (
                  <span
                    key={tag}
                    className="text-[9px] px-1.5 py-0.5 rounded-md bg-[#F0F5F1] dark:bg-[#202E24] border border-[#DEEAE2] dark:border-[#2D4534] text-[#4D7C5D] dark:text-[#78C496] font-bold flex items-center gap-1"
                  >
                    {tag}
                    <button
                      type="button"
                      onClick={() => {
                        const next = tags.filter((_, j) => j !== i);
                        onUpdateTags(task.id, next);
                      }}
                      className="cursor-pointer hover:text-red-500"
                    >
                      ×
                    </button>
                  </span>
                ))}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (tagInput.trim() && !tags.includes(tagInput.trim())) {
                      const next = [...tags, tagInput.trim()];
                      onUpdateTags(task.id, next);
                    }
                    setTagInput("");
                  }}
                  className="flex items-center bg-[#FAF8F5] dark:bg-[#26282E] border border-[#EFEBE4] dark:border-[#33353A] px-2 rounded-xl"
                >
                  <input
                    type="text"
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    placeholder={tc.tagPlaceholder}
                    className="w-20 bg-transparent border-none text-[10px] text-slate-700 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none font-medium py-1"
                  />
                </form>
              </div>
            </div>

            {/* Description */}
            {task.description && (
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {task.description}
              </p>
            )}

            {/* Meta info */}
            <div className="flex flex-wrap gap-3">
              <div className="flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 font-medium bg-[#FAF8F5] dark:bg-[#26282E] px-2.5 py-1.5 rounded-lg border border-[#EFEBE4] dark:border-[#33353A]">
                <Flag className="w-3 h-3" />
                <span>
                  {task.category === "urgent-important"
                    ? t.matrix.urgentImportant
                    : task.category === "important-not-urgent"
                      ? t.matrix.importantNotUrgent
                      : task.category === "urgent-not-important"
                        ? t.matrix.urgentNotImportant
                        : t.matrix.notUrgentNotImportant}
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 font-medium bg-[#FAF8F5] dark:bg-[#26282E] px-2.5 py-1.5 rounded-lg border border-[#EFEBE4] dark:border-[#33353A]">
                <span className="font-bold uppercase tracking-wider">{tc.priority}</span>
                <CustomSelect
                  value={task.priority ?? "medium"}
                  onChange={(v) => {
                    onEditTask(task.id, { priority: v as TaskPriority });
                  }}
                  options={PRIORITY_LEVELS}
                  className="w-20 text-[10px]"
                  dropdownAlign="top"
                />
              </div>
              <div className="flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 font-medium bg-[#FAF8F5] dark:bg-[#26282E] px-2.5 py-1.5 rounded-lg border border-[#EFEBE4] dark:border-[#33353A]">
                <Calendar className="w-3 h-3" />
                <input
                  type="date"
                  value={task.dueDate ?? ""}
                  onChange={(e) => {
                    onEditTask(task.id, { dueDate: e.target.value || undefined });
                  }}
                  className="bg-transparent border-none text-[10px] text-slate-700 dark:text-slate-200 font-bold focus:outline-none cursor-pointer w-24"
                  title={t.taskCard.dueDate}
                />
                <input
                  type="time"
                  value={task.dueTime ?? ""}
                  onChange={(e) => {
                    onEditTask(task.id, { dueTime: e.target.value || undefined });
                  }}
                  className="bg-transparent border-none text-[10px] text-slate-700 dark:text-slate-200 font-bold focus:outline-none cursor-pointer w-16"
                />
                {/* Natural date parser */}
                <NLPDateInputDetail
                  onParse={(d, t) => {
                    if (d || t) {
                      onEditTask(task.id, {
                        ...(d ? { dueDate: d } : {}),
                        ...(t ? { dueTime: t } : {}),
                      });
                    }
                  }}
                />
              </div>

              <div className="w-full grid gap-3 text-xs">
                <label className="flex items-center gap-2">
                  项目
                  <input
                    value={projectDraft ?? task.project ?? ""}
                    list="planner-project-names"
                    maxLength={80}
                    placeholder="项目名称"
                    className="border rounded-lg px-2 py-1.5 bg-transparent"
                    onChange={({ target }) =>
                      setProjectDraft(target.value === (task.project ?? "") ? null : target.value)
                    }
                    onBlur={() => {
                      if (projectDraft === null) return;
                      const project = projectDraft.trim();
                      if (project !== (task.project ?? "")) {
                        onEditTask(task.id, { project: project || undefined });
                      }
                      setProjectDraft(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") event.currentTarget.blur();
                    }}
                  />
                  <datalist id="planner-project-names">
                    {[...new Set(allTasks?.flatMap((item) => item.project ? [item.project] : []) ?? [])].map((name) => <option key={name} value={name} />)}
                  </datalist>
                </label>
                <fieldset className="flex flex-wrap gap-2">
                  <legend className="mb-1">任务提醒</legend>
                  <select aria-label="提醒方式" value={task.reminderOffsets === undefined ? "default" : task.reminderOffsets.length ? "custom" : "off"}
                    onChange={(event) => onEditTask(task.id, { reminderOffsets: event.target.value === "default" ? undefined : event.target.value === "off" ? [] : [0] })}>
                    <option value="default">跟随全局设置</option>
                    <option value="custom">自定义</option>
                    <option value="off">关闭</option>
                  </select>
                  {!!task.reminderOffsets?.length && REMINDER_OFFSETS.map((offset) => (
                    <label className="flex gap-1 items-center" key={offset}>
                      <input type="checkbox" checked={task.reminderOffsets?.includes(offset)} onChange={(event) => {
                        const next = task.reminderOffsets ?? [];
                        onEditTask(task.id, { reminderOffsets: event.target.checked ? [...next, offset] : next.filter((item) => item !== offset) });
                      }} />
                      {offset === 0 ? "到期" : offset === 1440 ? "提前一天" : `提前 ${offset} 分钟`}
                    </label>
                  ))}
                </fieldset>
              </div>

              {/* Dependencies */}
              {allTasks && allTasks.length > 0 && (
                <div>
                  <div className="flex items-center gap-1.5 mb-1.5">
                    <Link2 className="w-3 h-3 text-slate-500 dark:text-slate-400" />
                    <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider">
                      前置任务
                    </span>
                  </div>
                  <div className="flex flex-col gap-1">
                    {(task.dependsOn || []).map((depId) => {
                      const depTask = allTasks.find((t) => t.id === depId);
                      return (
                        <div
                          key={depId}
                          className="flex items-center gap-2 bg-[#FAF8F5] dark:bg-[#26282E] px-2.5 py-1.5 rounded-lg border border-[#EFEBE4] dark:border-[#33353A]"
                        >
                          <span className="flex-1 text-[10px] text-slate-700 dark:text-slate-200 font-medium truncate">
                            {depTask?.title || "已删除"}
                          </span>
                          {depTask && (
                            <span
                              className={`text-[8px] font-bold px-1.5 py-0.5 rounded ${depTask.dueDate ? "bg-[#F0F5F1] dark:bg-[#202E24] text-[#4D7C5D] dark:text-[#78C496]" : "text-slate-400"}`}
                            >
                              {depTask.dueDate || "无日期"}
                            </span>
                          )}
                          <button
                            onClick={() =>
                              onEditTask(task.id, {
                                dependsOn: (task.dependsOn || []).filter((id) => id !== depId),
                              })
                            }
                            className="p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/30 text-slate-400 hover:text-red-500 transition-colors cursor-pointer"
                          >
                            <Unlink className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })}
                    <DepTaskSearch
                      allTasks={allTasks.filter(
                        (t) => t.id !== task.id && !(task.dependsOn || []).includes(t.id),
                      )}
                      onSelect={(depId) =>
                        onEditTask(task.id, { dependsOn: [...(task.dependsOn || []), depId] })
                      }
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Subtasks */}
            <div>
              <div className="flex items-center gap-1.5 mb-2">
                <ListTodo className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider">
                  {tc.subtasks}
                </span>
                {task.subtasks && task.subtasks.length > 0 && (
                  <span className="text-[9px] text-slate-400 font-medium">
                    {task.subtasks.filter((s) => s.completed).length}/{task.subtasks.length}
                  </span>
                )}
              </div>
              <div className="space-y-1.5 mb-2">
                {(task.subtasks || []).map((sub) => (
                  <div key={sub.id} className="flex items-center gap-2 px-1">
                    <button
                      onClick={() => onToggleSubtask(task.id, sub.id)}
                      className={`w-4 h-4 rounded-full border flex items-center justify-center flex-shrink-0 transition-all cursor-pointer ${
                        sub.completed
                          ? "bg-[#4D7C5D] border-[#4D7C5D]"
                          : "border-slate-300 dark:border-slate-600 hover:border-[#4D7C5D]"
                      }`}
                    >
                      {sub.completed && <Check className="w-2.5 h-2.5 text-white" />}
                    </button>
                    <span
                      className={`text-xs font-medium ${sub.completed ? "text-slate-400 dark:text-slate-500 line-through" : "text-slate-700 dark:text-slate-200"}`}
                    >
                      {sub.title}
                    </span>
                  </div>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (newSubtaskTitle.trim()) {
                    onAddSubtask(task.id, newSubtaskTitle.trim());
                    setNewSubtaskTitle("");
                  }
                }}
                className="flex items-center gap-2 bg-[#FAF8F5] dark:bg-[#26282E] border border-[#EFEBE4] dark:border-[#33353A] px-3 py-1.5 rounded-xl"
              >
                <Plus className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                <input
                  type="text"
                  value={newSubtaskTitle}
                  onChange={(e) => setNewSubtaskTitle(e.target.value)}
                  placeholder={tc.subtaskPlaceholder}
                  className="w-full bg-transparent border-none text-[11px] text-slate-700 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none font-medium"
                />
              </form>
            </div>

            {/* Notes */}
            <div>
              <label className="text-[10px] font-bold text-[#8B6E3C] dark:text-[#E2C799] uppercase tracking-wider block mb-1.5">
                {tc.notes}
              </label>
              <textarea
                value={notesDraft ?? task.notes ?? ""}
                onChange={({ target }) =>
                  setNotesDraft(target.value === (task.notes ?? "") ? null : target.value)
                }
                placeholder={t.listView.notesPlaceholder}
                className="w-full bg-[#FAF8F5]/60 dark:bg-[#26282E]/60 border border-[#EFEBE4] dark:border-[#33353A] px-3 py-2 rounded-xl text-xs text-slate-800 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-[#4D7C5D] transition-all resize-none h-20 custom-scrollbar font-medium"
              />
              <div className="flex justify-end mt-2">
                <button
                  onClick={() => {
                    if (notesDraft === null) return;
                    if (notesDraft !== (task.notes ?? "")) onSaveNotes(task.id, notesDraft);
                    setNotesDraft(null);
                  }}
                  className="text-[10px] text-white bg-[#4D7C5D] hover:bg-[#3F684C] px-4 py-1.5 rounded-lg transition-colors font-bold cursor-pointer"
                >
                  {t.listView.saveNotes}
                </button>
              </div>
            </div>

            {/* Attachments */}
            <div>
              <div className="flex items-center gap-1.5 mb-2">
                <Paperclip className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider">
                  附件
                </span>
                {attachments.length > 0 && (
                  <span className="text-[9px] text-slate-400 font-medium">
                    {attachments.length}
                  </span>
                )}
              </div>
              <div className="space-y-1.5 mb-2">
                {attachments.map((att) => {
                  const isImage = att.type.startsWith("image/");
                  const previewSrc = imgUrls[att.id];
                  const hasPublicUrl = storageManager.getPublicUrl(att.path) !== null;
                  return (
                    <div
                      key={att.id}
                      className="flex items-center gap-2 px-1 py-1.5 bg-[#FAF8F5] dark:bg-[#26282E] border border-[#EFEBE4] dark:border-[#33353A] rounded-lg"
                    >
                      {isImage && previewSrc ? (
                        <button
                          onClick={() => setPreviewUrl(previewSrc)}
                          className="w-10 h-10 rounded-lg overflow-hidden flex-shrink-0 bg-slate-100 dark:bg-slate-800 cursor-pointer hover:opacity-80 transition-opacity"
                        >
                          <img
                            src={previewSrc}
                            alt={att.name}
                            className="w-full h-full object-cover"
                          />
                        </button>
                      ) : (
                        <button
                          onClick={async () => {
                            try {
                              const data = await storageManager.downloadFile(att.path);
                              if (!data) return;
                              const blob = new Blob([data], { type: att.type });
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement("a");
                              a.href = url;
                              a.download = att.name;
                              document.body.appendChild(a);
                              a.click();
                              document.body.removeChild(a);
                              URL.revokeObjectURL(url);
                            } catch {
                              /* ignore download error */
                            }
                          }}
                          className="w-10 h-10 rounded-lg bg-[#F0F5F1] dark:bg-[#202E24] flex items-center justify-center flex-shrink-0 cursor-pointer hover:bg-[#E3EBE5] dark:hover:bg-[#283C2F] transition-colors"
                        >
                          <File className="w-4 h-4 text-[#4D7C5D] dark:text-[#78C496]" />
                        </button>
                      )}
                      <div className="flex-1 min-w-0">
                        <span className="text-[10px] font-medium text-slate-700 dark:text-slate-200 truncate block">
                          {att.name}
                        </span>
                        <span className="text-[8px] text-slate-400">
                          {(att.size / 1024).toFixed(1)} KB
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={async () => {
                            try {
                              const data = await storageManager.downloadFile(att.path);
                              if (!data) return;
                              const blob = new Blob([data], { type: att.type });
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement("a");
                              a.href = url;
                              a.download = att.name;
                              document.body.appendChild(a);
                              a.click();
                              document.body.removeChild(a);
                              URL.revokeObjectURL(url);
                            } catch {
                              /* ignore download error */
                            }
                          }}
                          className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer"
                          title="下载"
                        >
                          <Download className="w-3 h-3" />
                        </button>
                        {hasPublicUrl && (
                          <a
                            href={storageManager.getPublicUrl(att.path)!}
                            target="_blank"
                            rel="noreferrer"
                            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                            title="在新标签页打开"
                          >
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        <button
                          onClick={() => {
                            const next = attachments.filter((a) => a.id !== att.id);
                            onEditTask(task.id, { attachments: next });
                          }}
                          className="p-1 rounded hover:bg-red-100 dark:hover:bg-red-950/40 text-slate-400 hover:text-red-500 transition-colors cursor-pointer"
                          title="删除"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading || !storageManager.isConfigured()}
                  className="flex items-center gap-1.5 text-[10px] bg-white dark:bg-[#26282E] border border-[#EFEBE4] dark:border-[#33353A] hover:border-[#4D7C5D] dark:hover:border-[#4D7C5D] disabled:opacity-40 text-slate-600 dark:text-slate-200 px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer"
                >
                  {uploading ? (
                    <RefreshCw className="w-3 h-3 animate-spin" />
                  ) : (
                    <Upload className="w-3 h-3" />
                  )}
                  {uploading ? "上传中..." : "添加附件"}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setUploading(true);
                    setUploadError(null);
                    try {
                      const buffer = await file.arrayBuffer();
                      const bytes = new Uint8Array(buffer);
                      const attId = createId("att");
                      // Sanitize filename to avoid path issues with spaces/special chars
                      const ext = file.name.includes(".") ? file.name.split(".").pop()! : "bin";
                      const safeName = `${attId}.${ext}`;
                      const path = getAttachmentPath(task.id, attId, safeName);
                      const savedPath = await storageManager.uploadFile(path, bytes, file.type);
                      const att: Attachment = {
                        id: attId,
                        name: file.name,
                        path: savedPath,
                        type: file.type,
                        size: file.size,
                        createdAt: new Date().toISOString(),
                      };
                      // 上传期间其他窗口可能增删了附件，避免写回选择文件时的旧列表。
                      onEditTask(task.id, { attachments: [...(latestAttachments.current ?? []), att] });
                    } catch (err: any) {
                      // Tauri invoke errors are plain strings, not Error objects
                      const msg =
                        typeof err === "string" ? err : err?.message || JSON.stringify(err);
                      setUploadError(`上传失败：${msg}`);
                    } finally {
                      setUploading(false);
                      e.target.value = "";
                    }
                  }}
                />
                {!storageManager.isConfigured() && (
                  <span className="text-[9px] text-amber-600">
                    存储未配置，请在设置中配置存储后端
                  </span>
                )}
                {uploadError && <span className="text-[9px] text-red-500">{uploadError}</span>}
              </div>
            </div>
          </div>

          {/* Footer: delete task with inline confirmation */}
          {onDeleteTask && (
            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[#EFEBE4] dark:border-[#33353A]">
              {confirmDelete ? (
                <>
                  <span className="text-[10px] text-[#A34E36] dark:text-[#E06D53] mr-auto">
                    {tc.confirmDeleteTask || "确定删除这个任务？"}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDelete(false);
                      onDeleteTask(task.id);
                      onClose();
                    }}
                    className="text-[10px] font-semibold px-2.5 py-1 rounded-lg bg-[#A34E36] text-white hover:bg-[#8A4029] cursor-pointer transition-colors"
                  >
                    {t.common.delete}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="text-[10px] px-2.5 py-1 rounded-lg border border-[#EFEBE4] dark:border-[#33353A] text-slate-500 dark:text-slate-300 hover:bg-[#FAF8F5] dark:hover:bg-[#26282E] cursor-pointer transition-colors"
                  >
                    {t.common.cancel}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="flex items-center gap-1 text-[10px] font-semibold px-2 py-1 rounded-lg text-slate-400 hover:text-[#A34E36] dark:hover:text-[#E06D53] hover:bg-[#FCF2F0] dark:hover:bg-[#332224] cursor-pointer transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  {t.listView.deleteTask}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Image preview lightbox */}
        {previewUrl && (
          <div
            className="fixed inset-0 z-[100] bg-black/70 flex items-center justify-center p-8"
            onClick={() => setPreviewUrl(null)}
          >
            <button
              onClick={() => setPreviewUrl(null)}
              className="absolute top-4 right-4 p-2 rounded-full bg-black/40 text-white hover:bg-black/60 transition-colors cursor-pointer z-10"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={previewUrl}
              alt="preview"
              className="max-w-full max-h-full object-contain rounded-xl shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        )}
      </div>
    );
  },
);

// Dependency task search component
const DepTaskSearch: React.FC<{ allTasks: Task[]; onSelect: (id: string) => void }> = ({
  allTasks,
  onSelect,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const filtered = allTasks
    .filter((t) => t.title.toLowerCase().includes(query.toLowerCase()))
    .slice(0, 6);
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 text-[10px] text-slate-400 hover:text-[#4D7C5D] dark:hover:text-[#78C496] transition-colors cursor-pointer"
      >
        <Plus className="w-3 h-3" /> 添加依赖
      </button>
      {open && (
        <div className="absolute top-full left-0 mt-1 z-50 bg-white dark:bg-[#202227] border border-[#EFEBE4] dark:border-[#33353A] rounded-xl shadow-lg p-2 w-64 animate-fade-in-up">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索任务..."
            autoFocus
            className="w-full bg-[#FAF8F5] dark:bg-[#26282E] border border-[#EFEBE4] dark:border-[#33353A] px-2 py-1.5 rounded-lg text-[10px] text-slate-700 dark:text-slate-200 placeholder-slate-400 focus:outline-none focus:border-[#C4D7B2] dark:focus:border-[#4D7C5D] mb-1.5"
          />
          <div className="max-h-32 overflow-y-auto space-y-0.5">
            {filtered.map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  onSelect(t.id);
                  setOpen(false);
                  setQuery("");
                }}
                className="w-full text-left px-2 py-1.5 rounded-lg text-[10px] text-slate-600 dark:text-slate-300 hover:bg-[#F0F5F1] dark:hover:bg-[#283C2F] transition-colors cursor-pointer truncate"
              >
                {t.title}
              </button>
            ))}
            {filtered.length === 0 && (
              <p className="text-[9px] text-slate-400 text-center py-2">无匹配任务</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

// Natural language date input for TaskDetailModal
const NLPDateInputDetail: React.FC<{ onParse: (date?: string, time?: string) => void }> = ({
  onParse,
}) => {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const handleConfirm = () => {
    const parsed = parseNaturalDate(text);
    if (parsed) {
      onParse(parsed.dueDate, parsed.dueTime);
      setText("");
      setOpen(false);
    }
  };
  return (
    <div className="relative inline-flex">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
        title="自然语言解析日期"
      >
        <Zap className="w-3 h-3" />
      </button>
      {open && (
        <div className="absolute top-full left-0 mt-1 z-50 bg-white dark:bg-[#202227] border border-[#EFEBE4] dark:border-[#33353A] rounded-xl shadow-lg p-2 animate-fade-in-up min-w-[180px]">
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleConfirm();
                if (e.key === "Escape") setOpen(false);
              }}
              placeholder="明天下午3点"
              className="flex-grow bg-[#FAF8F5] dark:bg-[#26282E] border border-[#EFEBE4] dark:border-[#33353A] px-2 py-1 rounded-lg text-[10px] text-slate-700 dark:text-slate-200 placeholder-slate-400 focus:outline-none focus:border-[#C4D7B2] dark:focus:border-[#4D7C5D]"
            />
            <button
              type="button"
              onClick={handleConfirm}
              className="text-[10px] px-2 py-1 rounded-lg bg-[#4D7C5D] text-white font-bold hover:bg-[#3F684C] transition-colors cursor-pointer"
            >
              确定
            </button>
          </div>
          {text &&
            (() => {
              const preview = parseNaturalDate(text);
              return preview ? (
                <p className="text-[9px] text-slate-400 mt-1 px-1">
                  → {formatNaturalPreview(preview)}
                </p>
              ) : null;
            })()}
        </div>
      )}
    </div>
  );
};
