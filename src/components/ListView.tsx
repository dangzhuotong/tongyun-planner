import React, { useEffect, useMemo, useState, useRef } from "react";
import {
  Search,
  Check,
  CheckSquare,
  Trash2,
  FileEdit,
  Clock,
  Heart,
  Calendar,
  Pin,
  Repeat,
  ListTodo,
  X,
} from "lucide-react";
import type { Task, PomodoroLog } from "../types";
import {
  CATEGORY_META,
  FILTER_OPTIONS,
  getDueDateCountdown,
  PRIORITY_META,
  PRIORITY_OPTIONS,
} from "../constants";
import { computeBatchDueDate, type BatchDueDatePreset } from "../utils/taskBatch";
import { CustomSelect } from "./CustomSelect";
import { QuickAddTask } from "./QuickAddTask";
import { useTranslation } from "../i18n/LanguageContext";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import { audioEngine } from "../utils/audioEngine";
import { matchesTaskView, SAVED_VIEWS_KEY, type TaskView } from "../utils/taskOrganization";
import { safeJsonParse } from "../utils/json";
import { createId } from "../utils/id";
import { getTaskPomodoroStats, formatTaskPomodoroBadge } from "../utils/pomodoroTaskStats";
import { TaskDateFilter } from "./TaskDateFilter";
import { useLocalToday } from "../hooks/useLocalToday";
import { TaskTagFilter } from "./TaskTagControls";

interface ListViewProps {
  tasks: Task[];
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  categoryFilter: string;
  setCategoryFilter: (c: string) => void;
  tagFilter: string;
  setTagFilter: (t: string) => void;
  handleComplete: (id: string) => void;
  handleCompleteTasks?: (ids: string[]) => { completedCount: number; blockedCount: number };
  handleEditTasks?: (ids: string[], updates: Partial<Task>) => number;
  handleDeleteTask: (id: string) => void;
  handleDeleteTasks?: (ids: string[]) => void;
  expandedNoteId: string | null;
  setExpandedNoteId: (id: string | null) => void;
  editingNotes: string;
  setEditingNotes: (notes: string) => void;
  handleSaveNotes: (id: string, notes: string) => void;
  handleStartFocus: (taskId: string, taskTitle: string) => void;
  handleAddTask: (taskData: {
    title: string;
    description: string;
    notes: string;
    category: Task["category"];
    dueDate: string;
    dueTime?: string;
    isExplicit?: boolean;
    project?: string;
    tags?: string[];
  }) => void;
  handleToggleFavorite: (id: string) => void;
  handleTogglePin: (id: string) => void;
  onTaskClick?: (task: Task) => void;
  pomodoroLogs?: PomodoroLog[];
  activeFocusTaskId?: string | null;
  isPomodoroActive?: boolean;
}

export const ListView: React.FC<ListViewProps> = React.memo(
  ({
    tasks,
    searchQuery,
    setSearchQuery,
    categoryFilter,
    setCategoryFilter,
    tagFilter,
    setTagFilter,
    handleComplete,
    handleCompleteTasks,
    handleEditTasks,
    handleDeleteTask,
    handleDeleteTasks,
    expandedNoteId,
    setExpandedNoteId,
    editingNotes,
    setEditingNotes,
    handleSaveNotes,
    handleStartFocus,
    handleAddTask,
    handleToggleFavorite,
    handleTogglePin,
    onTaskClick,
    pomodoroLogs,
    activeFocusTaskId,
    isPomodoroActive,
  }) => {
    const { t } = useTranslation();
    const lv = t.listView;
    const tc = t.taskCard;
    // Local state to filter only starred tasks
    const [showFavoritesOnly, setShowFavoritesOnly] = useState(false);
    const [project, setProject] = useState("all");
    const [due, setDue] = useState("actionable");
    const today = useLocalToday();
    const [viewName, setViewName] = useState("");
    const [activeView, setActiveView] = useState("");
    const [savedViews, setSavedViews] = useState<TaskView[]>(() => {
      const saved = safeJsonParse<TaskView[]>(localStorage.getItem(SAVED_VIEWS_KEY), []);
      return Array.isArray(saved) ? saved : [];
    });
    const projects = [...new Set(tasks.flatMap((task) => task.project ? [task.project] : []))].sort();
    const updateViews = (next: TaskView[]) => {
      localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(next));
      setSavedViews(next);
    };
    const saveView = () => {
      const name = viewName.trim();
      if (!name) return;
      const entry: TaskView = { id: createId("view"), name, query: searchQuery, category: categoryFilter, tag: tagFilter, project, due, starred: showFavoritesOnly };
      updateViews([...savedViews, entry]);
      setActiveView(entry.id);
      setViewName("");
    };
    const chooseView = (id: string) => {
      setActiveView(id);
      const view = savedViews.find((entry) => entry.id === id);
      if (!view) return;
      setSearchQuery(view.query);
      setCategoryFilter(view.category);
      setTagFilter(view.tag);
      setProject(view.project);
      setDue(view.due);
      setShowFavoritesOnly(view.starred);
    };


    // 依赖未完成时的轻提示（handleComplete 内部对 dependsOn 是静默拦截，这里补上反馈）
    const [toast, setToast] = useState<string | null>(null);
    const toastTimer = useRef<number | null>(null);
    const showToast = (msg: string) => {
      setToast(msg);
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => setToast(null), 2200);
    };

    // 多选与批量操作状态
    const [batchMode, setBatchMode] = useState(false);
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [confirmingBatchDelete, setConfirmingBatchDelete] = useState(false);

    const exitBatchMode = () => {
      setBatchMode(false);
      setSelectedIds(new Set());
      setConfirmingBatchDelete(false);
    };

    const toggleBatchMode = () => {
      if (batchMode) {
        exitBatchMode();
      } else {
        setBatchMode(true);
        setConfirmingBatchDelete(false);
        setExpandedNoteId(null);
      }
    };

    const toggleSelectTask = (id: string) => {
      setConfirmingBatchDelete(false);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    };

    useEffect(() => {
      if (!batchMode) return;
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape") return;
        if (confirmingBatchDelete) {
          setConfirmingBatchDelete(false);
        } else {
          setBatchMode(false);
          setSelectedIds(new Set());
        }
      };
      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    }, [batchMode, confirmingBatchDelete]);

    // 划掉动画状态
    const [completingTaskIds, setCompletingTaskIds] = useState<Set<string>>(new Set());

    const handleCompleteWithAnimation = (taskId: string) => {
      if (completingTaskIds.has(taskId)) return;
      audioEngine.playPencilScratchSound();
      setCompletingTaskIds((prev) => new Set(prev).add(taskId));
      setTimeout(() => {
        handleComplete(taskId);
        setCompletingTaskIds((prev) => {
          const next = new Set(prev);
          next.delete(taskId);
          return next;
        });
      }, 220);
    };

    // Filter tasks matching search query, category, and favorite filter
    // then sort so pinned tasks float to the top
    const debouncedQuery = useDebouncedValue(searchQuery, 200);
    const filteredTasks = useMemo(() => {
      const query = debouncedQuery.toLowerCase();

      return tasks
        .filter((task) => {
          const matchesSearch =
            task.title.toLowerCase().includes(query) ||
            (task.description || "").toLowerCase().includes(query) ||
            (task.notes || "").toLowerCase().includes(query);

          const matchesCategory = categoryFilter === "all" || task.category === categoryFilter;
          const matchesTag = tagFilter === "all" || (task.tags || []).includes(tagFilter);
          const matchesFavorite = !showFavoritesOnly || task.isFavorite;

          return matchesSearch && matchesCategory && matchesTag && matchesFavorite && matchesTaskView(task, project, due, new Date(today + "T12:00:00"));
        })
        .sort((a, b) => {
          if (a.isPinned && !b.isPinned) return -1;
          if (!a.isPinned && b.isPinned) return 1;
          return 0;
        });
    }, [categoryFilter, debouncedQuery, showFavoritesOnly, tagFilter, tasks, project, due, today]);

    // 仅对当前可见且仍存在的任务生效，筛选切换时不会误操作隐藏项
    const visibleSelectedIds = useMemo(
      () => filteredTasks.filter((task) => selectedIds.has(task.id)).map((task) => task.id),
      [filteredTasks, selectedIds],
    );
    const visibleSelectedSet = useMemo(() => new Set(visibleSelectedIds), [visibleSelectedIds]);
    const allVisibleSelected =
      filteredTasks.length > 0 && visibleSelectedIds.length === filteredTasks.length;

    const handleToggleSelectAll = () => {
      setConfirmingBatchDelete(false);
      if (allVisibleSelected) {
        setSelectedIds(new Set());
      } else {
        setSelectedIds(new Set(filteredTasks.map((task) => task.id)));
      }
    };

    const handleBatchComplete = () => {
      if (visibleSelectedIds.length === 0) return;
      audioEngine.playPencilScratchSound();
      if (handleCompleteTasks) {
        const { completedCount, blockedCount } = handleCompleteTasks(visibleSelectedIds);
        if (completedCount > 0 && blockedCount > 0) {
          showToast(
            (lv.batchCompletedPartialToast || "已完成 {count} 项，{blocked} 项因前置任务未完成已跳过")
              .replace("{count}", String(completedCount))
              .replace("{blocked}", String(blockedCount)),
          );
        } else if (completedCount > 0) {
          showToast(
            (lv.batchCompletedToast || "已完成 {count} 项任务").replace(
              "{count}",
              String(completedCount),
            ),
          );
        } else {
          showToast(lv.batchAllBlockedToast || "所选任务均存在未完成的前置任务，已跳过");
        }
      } else {
        for (const id of visibleSelectedIds) handleComplete(id);
        showToast(
          (lv.batchCompletedToast || "已完成 {count} 项任务").replace(
            "{count}",
            String(visibleSelectedIds.length),
          ),
        );
      }
      setSelectedIds(new Set());
      setConfirmingBatchDelete(false);
    };

    const handleBatchMoveQuadrant = (category: Task["category"]) => {
      if (!category || visibleSelectedIds.length === 0 || !handleEditTasks) return;
      const changed = handleEditTasks(visibleSelectedIds, { category });
      const label = CATEGORY_META[category]?.label || category;
      showToast(
        (lv.batchMovedToast || "已将 {count} 项移至「{quadrant}」")
          .replace("{count}", String(changed || visibleSelectedIds.length))
          .replace("{quadrant}", label),
      );
      setConfirmingBatchDelete(false);
    };

    const handleBatchSetDue = (preset: BatchDueDatePreset) => {
      if (visibleSelectedIds.length === 0 || !handleEditTasks) return;
      const nextDue = computeBatchDueDate(preset, today);
      const changed = handleEditTasks(visibleSelectedIds, { dueDate: nextDue });
      if (preset === "clear") {
        showToast(
          (lv.batchDueClearedToast || "已清除 {count} 项的到期日").replace(
            "{count}",
            String(changed || visibleSelectedIds.length),
          ),
        );
      } else {
        showToast(
          (lv.batchDueUpdatedToast || "已更新 {count} 项的到期日").replace(
            "{count}",
            String(changed || visibleSelectedIds.length),
          ),
        );
      }
      setConfirmingBatchDelete(false);
    };

    const handleBatchDeleteConfirm = () => {
      if (visibleSelectedIds.length === 0) return;
      const count = visibleSelectedIds.length;
      if (handleDeleteTasks) {
        handleDeleteTasks(visibleSelectedIds);
      } else {
        for (const id of visibleSelectedIds) handleDeleteTask(id);
      }
      setSelectedIds(new Set());
      setConfirmingBatchDelete(false);
      showToast(
        (lv.batchDeletedToast || "已删除 {count} 项任务").replace("{count}", String(count)),
      );
    };

    return (
      <div className="animate-fade-in-up rounded-2xl bg-white/90 dark:bg-[#16171B]/90 border border-[#EFEBE4] dark:border-[#282A30] p-6 flex flex-col gap-4 flex-grow overflow-y-auto max-h-[600px] custom-scrollbar select-none shadow-sm relative">
        {/* 筛选与搜索 */}
        <div className="flex flex-wrap gap-3 pb-2 border-b border-[#EFEBE4] dark:border-[#282A30] items-center">
          <div className="relative min-w-40 basis-40 flex-grow">
            <Search className="absolute left-3.5 top-3.5 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder={lv.search}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-[#FAF8F5]/80 dark:bg-[#202228] border border-[#EFEBE4] dark:border-[#2E313A] pl-10 pr-4 py-2.5 rounded-xl text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-[#4D7C5D] dark:focus:border-[#78C496] transition-colors font-semibold"
            />
          </div>
          <CustomSelect
            value={categoryFilter}
            onChange={setCategoryFilter}
            options={FILTER_OPTIONS}
            className="w-40 shrink-0"
          />
          {/* Star Filter Button */}
          <button
            onClick={() => setShowFavoritesOnly(!showFavoritesOnly)}
            className={`px-3.5 py-2.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 shadow-xs ${
              showFavoritesOnly
                ? "bg-[#FCF2F0] dark:bg-[#3D2325] text-[#A34E36] dark:text-[#E06D53] border-[#F5DFDB] dark:border-[#522E31]"
                : "bg-white dark:bg-[#202228] text-slate-500 dark:text-slate-400 border-[#EFEBE4] dark:border-[#2E313A] hover:bg-[#FAF8F5] dark:hover:bg-[#282A32]"
            }`}
            title={lv.search}
          >
            <Heart
              className={`w-3.5 h-3.5 ${showFavoritesOnly ? "fill-[#A34E36] text-[#A34E36]" : "text-slate-400"}`}
            />
            <span>{lv.starred}</span>
          </button>
          {/* Batch Mode Toggle Button */}
          <button
            type="button"
            onClick={toggleBatchMode}
            data-testid="list-batch-toggle"
            className={`px-3.5 py-2.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 shadow-xs ${
              batchMode
                ? "bg-[#F0F5F1] dark:bg-[#1C2820] text-[#4D7C5D] dark:text-[#78C496] border-[#C4D7B2] dark:border-[#2E4A36]"
                : "bg-white dark:bg-[#202228] text-slate-500 dark:text-slate-400 border-[#EFEBE4] dark:border-[#2E313A] hover:bg-[#FAF8F5] dark:hover:bg-[#282A32]"
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5" />
            <span>{batchMode ? lv.exitBatch || "退出批量" : lv.batchMode || "批量"}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <TaskDateFilter value={due} onChange={setDue} />
          <TaskTagFilter tasks={tasks} value={tagFilter} onChange={setTagFilter} />
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-[#EFEBE4] pt-3 text-xs dark:border-[#33353A]">
          <select aria-label="项目" value={project} onChange={(event) => setProject(event.target.value)} className="min-h-8 max-w-full rounded-lg border border-[#D9D5CD] bg-[#FAF8F5] px-2 text-slate-600 dark:border-[#555963] dark:bg-[#23252B] dark:text-slate-300">
            <option value="all">所有项目</option><option value="none">未归项目</option>
            {projects.map((name) => <option value={`project:${name}`} key={name}>{name}</option>)}
          </select>
          <select aria-label="保存的筛选" value={activeView} onChange={(event) => chooseView(event.target.value)} className="min-h-8 max-w-full rounded-lg border border-[#D9D5CD] bg-[#FAF8F5] px-2 text-slate-600 dark:border-[#555963] dark:bg-[#23252B] dark:text-slate-300">
            <option value="">保存的筛选</option>
            {savedViews.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
          {activeView && <button type="button" className="underline" onClick={() => {
            updateViews(savedViews.filter((view) => view.id !== activeView));
            setActiveView("");
          }}>移除筛选</button>}
          <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); saveView(); }}>
            <input aria-label="筛选名称" placeholder="给当前筛选命名" maxLength={60} value={viewName} onChange={(event) => setViewName(event.target.value)} className="min-h-8 min-w-0 w-36 rounded-lg border border-[#D9D5CD] bg-transparent px-2 text-slate-700 placeholder:text-slate-500 dark:border-[#555963] dark:text-slate-200 dark:placeholder:text-slate-400" />
            <button type="submit" disabled={!viewName.trim()} className="min-h-8 shrink-0 rounded-lg border border-[#D9D5CD] px-3 text-slate-600 hover:bg-[#F7F5F1] disabled:opacity-50 dark:border-[#555963] dark:text-slate-300 dark:hover:bg-[#31343D]">保存筛选</button>
          </form>
        </div>

        {/* Batch Action Bar or Inline Quick Add */}
        {batchMode ? (
          <div
            data-testid="list-batch-bar"
            className="rounded-xl bg-[#FAF5ED]/95 dark:bg-[#1F2127] border border-[#E6D9C3] dark:border-[#343742] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shadow-xs"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={handleToggleSelectAll}
                disabled={filteredTasks.length === 0}
                data-testid="list-batch-select-all"
                className="px-2.5 py-1.5 rounded-lg border border-[#D9CFC0] dark:border-[#444854] bg-white dark:bg-[#262932] text-slate-700 dark:text-slate-200 hover:bg-[#F7F3EC] dark:hover:bg-[#2F333E] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 transition-colors"
              >
                <span
                  className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                    allVisibleSelected
                      ? "bg-[#4D7C5D] border-[#4D7C5D] text-white"
                      : "border-slate-300 dark:border-slate-500"
                  }`}
                >
                  {allVisibleSelected && <Check className="w-2.5 h-2.5" />}
                </span>
                <span>{lv.selectAll || "全选当前"}</span>
              </button>
              <span
                data-testid="list-batch-count"
                className="font-bold text-[#7A6A5A] dark:text-slate-300 px-1"
              >
                {(lv.selectedCount || "已选 {selected} / {total}")
                  .replace("{selected}", String(visibleSelectedIds.length))
                  .replace("{total}", String(filteredTasks.length))}
              </span>
              {visibleSelectedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedIds(new Set());
                    setConfirmingBatchDelete(false);
                  }}
                  className="text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 underline cursor-pointer"
                >
                  {lv.clearSelection || "清空"}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {confirmingBatchDelete ? (
                <>
                  <span className="font-bold text-[#A34E36] dark:text-[#E06D53]">
                    {(lv.batchDeleteConfirm || "确认删除 {count} 项？").replace(
                      "{count}",
                      String(visibleSelectedIds.length),
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={handleBatchDeleteConfirm}
                    data-testid="list-batch-confirm-delete"
                    className="px-3 py-1.5 rounded-lg bg-[#A34E36] hover:bg-[#8E412C] text-white font-bold cursor-pointer transition-colors"
                  >
                    {lv.batchConfirmDelete || "确认删除"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingBatchDelete(false)}
                    className="px-2.5 py-1.5 rounded-lg border border-[#D9CFC0] dark:border-[#444854] bg-white dark:bg-[#262932] text-slate-600 dark:text-slate-300 hover:bg-[#F7F3EC] dark:hover:bg-[#2F333E] font-bold cursor-pointer transition-colors"
                  >
                    {t.common.cancel}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleBatchComplete}
                    disabled={visibleSelectedIds.length === 0}
                    data-testid="list-batch-complete"
                    className="px-3 py-1.5 rounded-lg bg-[#4D7C5D] hover:bg-[#3F684C] text-white font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{lv.batchComplete || "完成"}</span>
                  </button>
                  {handleEditTasks && (
                    <>
                      <select
                        aria-label={lv.batchMoveQuadrant || "移至象限"}
                        data-testid="list-batch-quadrant"
                        value=""
                        disabled={visibleSelectedIds.length === 0}
                        onChange={(e) => {
                          const value = e.target.value as Task["category"];
                          if (value) handleBatchMoveQuadrant(value);
                        }}
                        className="min-h-8 rounded-lg border border-[#D9CFC0] dark:border-[#444854] bg-white dark:bg-[#262932] px-2.5 text-slate-700 dark:text-slate-200 font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <option value="">{lv.batchMoveQuadrant || "移至象限"}</option>
                        {PRIORITY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label={lv.batchSetDue || "改到期日"}
                        data-testid="list-batch-due"
                        value=""
                        disabled={visibleSelectedIds.length === 0}
                        onChange={(e) => {
                          const value = e.target.value as BatchDueDatePreset;
                          if (value) handleBatchSetDue(value);
                        }}
                        className="min-h-8 rounded-lg border border-[#D9CFC0] dark:border-[#444854] bg-white dark:bg-[#262932] px-2.5 text-slate-700 dark:text-slate-200 font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <option value="">{lv.batchSetDue || "改到期日"}</option>
                        <option value="today">{lv.batchDueToday || "今天"}</option>
                        <option value="tomorrow">{lv.batchDueTomorrow || "明天"}</option>
                        <option value="next-monday">{lv.batchDueNextMonday || "下周一"}</option>
                        <option value="clear">{lv.batchDueClear || "清除到期日"}</option>
                      </select>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setConfirmingBatchDelete(true)}
                    disabled={visibleSelectedIds.length === 0}
                    data-testid="list-batch-delete"
                    className="px-2.5 py-1.5 rounded-lg border border-[#F0CFC6] dark:border-[#5C3430] bg-[#FCF2F0] dark:bg-[#332022] text-[#A34E36] dark:text-[#E06D53] hover:bg-[#F7E3DE] dark:hover:bg-[#43282B] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{lv.batchDelete || "删除"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={exitBatchMode}
                    title={lv.exitBatch || "退出批量"}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-white/70 dark:hover:bg-[#2B2E38] cursor-pointer transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="w-full">
            <QuickAddTask
              handleAddTask={(task) => handleAddTask({
                ...task,
                project: project.startsWith("project:") ? project.slice(8) : undefined,
                tags: tagFilter === "all" ? task.tags : [...new Set([...(task.tags || []), tagFilter])],
              })}
              defaultCategory={
                categoryFilter !== "all" ? (categoryFilter as Task["category"]) : undefined
              }
              placeholder={lv.addPlaceholder}
            />
          </div>
        )}

        {/* 列表渲染 */}
        {filteredTasks.length > 0 ? (
          <div className="space-y-2 pr-1 custom-scrollbar overflow-y-auto">
            {filteredTasks.map((task) => {
              const countdown = getDueDateCountdown(task.dueDate, task.dueTime);
              const isCompleting = completingTaskIds.has(task.id);
              const isFocusing = activeFocusTaskId === task.id && isPomodoroActive;
              const pomodoroStats = getTaskPomodoroStats(task.id, pomodoroLogs || []);
              const pomodoroBadge = formatTaskPomodoroBadge(
                pomodoroStats.count,
                task.estimatedPomodoros,
              );

              const isSelected = batchMode && visibleSelectedSet.has(task.id);

              return (
                <div
                  key={task.id}
                  data-testid={`list-task-row-${task.id}`}
                  onClick={batchMode ? () => toggleSelectTask(task.id) : undefined}
                  className={`rounded-xl border shadow-paper transition-all duration-200 group relative [content-visibility:auto] [contain-intrinsic-size:0_96px] ${
                    isSelected
                      ? "bg-[#F3F8F4] dark:bg-[#1C2720] border-[#8FB89D] dark:border-[#3D6E4C] shadow-xs"
                      : "bg-white/80 dark:bg-[#1A1C22]/80 border-[#EFEBE4]/80 dark:border-[#282A30] hover:border-[#C4D7B2] dark:hover:border-[#3E5244] hover:bg-white dark:hover:bg-[#22242B] hover:shadow-xs"
                  } ${batchMode ? "cursor-pointer" : ""} ${
                    isFocusing ? "ring-2 ring-red-400/70 dark:ring-red-400/50 shadow-md" : ""
                  }`}
                >
                  <div className="px-4 py-2.5 flex justify-between items-center gap-3">
                    <div className="flex items-center gap-3 min-w-0 flex-grow">
                      {batchMode ? (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            toggleSelectTask(task.id);
                          }}
                          aria-label={(lv.selectTaskAria || "选择任务「{title}」").replace(
                            "{title}",
                            task.title,
                          )}
                          aria-pressed={isSelected}
                          className={`w-5 h-5 rounded-md border flex items-center justify-center transition-all flex-shrink-0 cursor-pointer ${
                            isSelected
                              ? "border-[#4D7C5D] bg-[#4D7C5D] text-white"
                              : "border-slate-300 dark:border-slate-600 bg-white dark:bg-[#202228] hover:border-[#4D7C5D] dark:hover:border-[#78C496]"
                          }`}
                        >
                          {isSelected && <Check className="w-3.5 h-3.5" />}
                        </button>
                      ) : (
                        <button
                          onClick={() => {
                            if (task.dependsOn && task.dependsOn.length > 0) {
                              const pending = task.dependsOn.filter((depId) =>
                                tasks.some((t) => t.id === depId),
                              );
                              if (pending.length > 0) {
                                const names = pending
                                  .map((id) => tasks.find((t) => t.id === id)?.title)
                                  .filter(Boolean)
                                  .join("、");
                                showToast(`${tc.dependsBlocked}${names ? "：" + names : ""}`);
                                return;
                              }
                            }
                            handleCompleteWithAnimation(task.id);
                          }}
                          title={tc.complete}
                          className={`w-5 h-5 rounded-full border border-slate-300 dark:border-slate-600 hover:border-[#4D7C5D] dark:hover:border-[#78C496] hover:bg-[#F0F5F1] dark:hover:bg-[#1F2C23] flex items-center justify-center transition-all flex-shrink-0 group/btn cursor-pointer ${
                            isCompleting
                              ? "border-[#4D7C5D] dark:border-[#78C496] bg-[#F0F5F1] dark:bg-[#1F2C23]"
                              : ""
                          }`}
                        >
                          <Check
                            className={`w-3 h-3 text-[#4D7C5D] dark:text-[#78C496] transition-opacity ${
                              isCompleting
                                ? "opacity-100 scale-110"
                                : "opacity-60 group-hover/btn:opacity-100"
                            }`}
                          />
                        </button>
                      )}
                      <div className="min-w-0 flex-grow">
                        <div className="flex items-center gap-2 min-w-0">
                          {task.isPinned && (
                            <span title={lv.pinned} className="flex-shrink-0 flex items-center">
                              <Pin className="w-3 h-3 text-[#8B6E3C] dark:text-[#C4A066] fill-[#8B6E3C] dark:fill-[#C4A066]" />
                            </span>
                          )}
                          <h4
                            className={`text-xs font-bold text-slate-800 dark:text-slate-100 truncate leading-snug cursor-pointer ${
                              batchMode ? "" : "hover:underline"
                            } ${isCompleting ? "pencil-strike-through" : ""}`}
                            onClick={() => {
                              if (!batchMode) onTaskClick?.(task);
                            }}
                          >
                            {task.title}
                          </h4>
                          {isFocusing && (
                            <span className="inline-flex items-center gap-1 text-[8px] font-bold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900/40 px-1.5 py-0.2 rounded-full leading-none shrink-0 animate-pulse">
                              <span>🍅</span>
                              <span>{tc.focusing || "专注中"}</span>
                            </span>
                          )}
                          {isCompleting && (
                            <span className="seal-stamp text-[8.5px] font-black text-red-600 dark:text-red-400 border border-red-500/70 dark:border-red-400/70 px-1 py-0.2 rounded-xs leading-none shrink-0 scale-90">
                              済
                            </span>
                          )}
                          {task.isFavorite && (
                            <span title={lv.starred} className="flex-shrink-0 flex items-center">
                              <Heart className="w-3 h-3 text-[#E8A0BF] fill-[#E8A0BF]" />
                            </span>
                          )}
                          {task.priority && PRIORITY_META[task.priority] && (
                            <span
                              title={`${tc.priority}: ${t.taskCard[("priority" + (task.priority.charAt(0).toUpperCase() + task.priority.slice(1))) as "priorityHigh"]}`}
                              className={`text-[8.5px] px-1.5 py-0.5 rounded-lg border border-[#EFEBE4] dark:border-[#2E313A] font-bold flex items-center gap-1 flex-shrink-0 whitespace-nowrap ${PRIORITY_META[task.priority].text}`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${PRIORITY_META[task.priority].dot}`}
                              />
                              {PRIORITY_META[task.priority].label}
                            </span>
                          )}
                          <span
                            className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                              task.category === "urgent-important"
                                ? "bg-[#E8A0BF]"
                                : task.category === "important-not-urgent"
                                  ? "bg-[#C4D7B2]"
                                  : task.category === "urgent-not-important"
                                    ? "bg-[#B2C8DF]"
                                    : "bg-[#FAF5ED] dark:bg-[#2C271E] border border-[#EFE5D3] dark:border-[#423828]"
                            }`}
                          />
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 text-[10px] text-slate-400 font-medium min-w-0">
                          {task.description && (
                            <p className="truncate max-w-[200px] flex-grow min-w-0">
                              {task.description}
                            </p>
                          )}

                          {/* Pomodoro Badge */}
                          {pomodoroBadge && (
                            <span
                              className="text-[8.5px] px-1.5 py-0.5 rounded-lg border bg-[#FCF2F0] dark:bg-[#332224] border-[#F5DFDB] dark:border-[#422D30] text-[#A34E36] dark:text-[#E06D53] font-bold flex items-center gap-1 flex-shrink-0 whitespace-nowrap"
                              title={(
                                tc.pomodorosSpent || "已专注 {count} 个番茄（{minutes} 分钟）"
                              )
                                .replace("{count}", String(pomodoroStats.count))
                                .replace("{minutes}", String(pomodoroStats.minutes))}
                            >
                              <span>🍅</span>
                              <span>{pomodoroBadge}</span>
                            </span>
                          )}

                          {/* Beautiful non-wrapping Pill Badge for Due Date */}
                          {countdown &&
                            (() => {
                              const badgeStyle = countdown.isOverdue
                                ? "bg-[#FCF2F0] dark:bg-[#3D2325] border-[#F5DFDB] dark:border-[#522E31] text-[#A34E36] dark:text-[#E06D53] font-extrabold"
                                : countdown.isToday
                                  ? "bg-[#FBECE5] dark:bg-[#38231C] border-[#F6DCD2] dark:border-[#4D2E24] text-[#A64424] dark:text-[#E27E58] font-extrabold"
                                  : "bg-[#FAF8F5] dark:bg-[#252830] border-[#EFEBE4] dark:border-[#2E313A] text-slate-500 dark:text-slate-400 font-semibold";
                              return (
                                <span
                                  className={`text-[8.5px] px-1.5 py-0.5 rounded-lg border flex items-center gap-1 flex-shrink-0 whitespace-nowrap ${badgeStyle}`}
                                >
                                  <Calendar className="w-2.5 h-2.5 text-slate-400" />
                                  <span>
                                    {task.dueDate?.split("-").slice(1).join("/")}
                                    {task.dueTime ? ` ${task.dueTime}` : ""} ({countdown.text})
                                  </span>
                                </span>
                              );
                            })()}

                          {task.repeat && task.repeat !== "none" && (
                            <span className="text-[8.5px] px-1.5 py-0.5 rounded-lg border bg-[#F0F5F1] dark:bg-[#1C2820] border-[#DEEAE2] dark:border-[#2B3E32] text-[#4D7C5D] dark:text-[#78C496] font-bold flex items-center gap-1 flex-shrink-0 whitespace-nowrap">
                              <Repeat className="w-2.5 h-2.5" />
                              <span>
                                {
                                  tc[
                                    "repeat" +
                                      task.repeat.charAt(0).toUpperCase() +
                                      task.repeat.slice(1)
                                  ]
                                }
                              </span>
                            </span>
                          )}

                          {task.subtasks &&
                            task.subtasks.length > 0 &&
                            (() => {
                              const done = task.subtasks.filter((s) => s.completed).length;
                              const total = task.subtasks.length;
                              const pct = Math.round((done / total) * 100);
                              return (
                                <span className="text-[8.5px] px-1.5 py-0.5 rounded-lg border bg-[#FAF5ED] dark:bg-[#2B2721] border-[#EFE5D3] dark:border-[#3E372E] text-[#8B6E3C] dark:text-[#CBB182] font-bold flex items-center gap-1.5 flex-shrink-0 whitespace-nowrap">
                                  <ListTodo className="w-2.5 h-2.5" />
                                  <span>
                                    {done}/{total}
                                  </span>
                                  <span className="w-8 h-1 rounded-full bg-[#EFE5D3] dark:bg-[#3E372E] overflow-hidden">
                                    <span
                                      className="block h-full rounded-full bg-[#8B6E3C] dark:bg-[#CBB182] transition-all duration-300"
                                      style={{ width: `${pct}%` }}
                                    />
                                  </span>
                                </span>
                              );
                            })()}

                          {task.tags &&
                            task.tags.length > 0 &&
                            task.tags.map((tag) => (
                              <span
                                key={tag}
                                className="text-[8.5px] px-1.5 py-0.5 rounded-md bg-[#F0F5F1] dark:bg-[#1C2820] border border-[#DEEAE2] dark:border-[#2B3E32] text-[#4D7C5D] dark:text-[#78C496] font-bold flex-shrink-0"
                              >
                                {tag}
                              </span>
                            ))}
                          {task.notes && (
                            <span className="text-[#8B6E3C] dark:text-[#C4A066] italic font-semibold truncate max-w-[150px] flex-shrink-0">
                              {t.taskCard.notes}: {task.notes}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Hover-reveal actions panel (hidden in batch mode to prevent accidental single-item edits) */}
                    {!batchMode && (
                    <div className="flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition-all duration-200 flex-shrink-0">
                      {/* Pin button */}
                      <button
                        onClick={() => handleTogglePin(task.id)}
                        className="p-1 rounded hover:bg-slate-100 dark:hover:bg-[#2B2D35] flex-shrink-0 cursor-pointer text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                        title={task.isPinned ? lv.unpin : lv.pin}
                      >
                        <svg
                          className={`w-3.5 h-3.5 ${task.isPinned ? "text-[#8B6E3C] dark:text-[#C4A066] fill-[#8B6E3C] dark:fill-[#C4A066]" : "text-slate-300 dark:text-slate-600"}`}
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth="2"
                            d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"
                          />
                        </svg>
                      </button>

                      {/* Favorite button */}
                      <button
                        onClick={() => handleToggleFavorite(task.id)}
                        className="p-1 rounded hover:bg-slate-100 dark:hover:bg-[#2B2D35] flex-shrink-0 cursor-pointer text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                        title={task.isFavorite ? lv.unfavorite : lv.favorite}
                      >
                        <Heart
                          className={`w-3.5 h-3.5 text-[#E8A0BF] transition-all ${task.isFavorite ? "fill-[#E8A0BF]" : "text-slate-300 dark:text-slate-600"}`}
                        />
                      </button>

                      <button
                        onClick={() => handleStartFocus(task.id, task.title)}
                        className={`p-1 rounded flex-shrink-0 cursor-pointer transition-colors ${
                          isFocusing
                            ? "text-red-500 bg-red-50 dark:bg-red-950/60 animate-pulse"
                            : "hover:bg-slate-100 dark:hover:bg-[#2B2D35] text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                        }`}
                        title={isFocusing ? tc.focusing || "专注中" : lv.startFocus}
                      >
                        <Clock
                          className={`w-3.5 h-3.5 ${isFocusing ? "text-red-500 fill-red-500/20" : ""}`}
                        />
                      </button>
                      <button
                        onClick={() => {
                          setExpandedNoteId(expandedNoteId === task.id ? null : task.id);
                          setEditingNotes(task.notes || "");
                        }}
                        className={`text-[10px] px-2.5 py-1 rounded-lg border transition-all cursor-pointer font-extrabold flex items-center gap-1 shadow-xs ${
                          expandedNoteId === task.id
                            ? "bg-[#FAF5ED] dark:bg-[#2C271E] text-[#8B6E3C] dark:text-[#C4A066] border-[#EFE5D3] dark:border-[#423828]"
                            : "bg-white dark:bg-[#202228] text-slate-400 dark:text-slate-400 border-[#EFEBE4] dark:border-[#2E313A] hover:bg-[#FAF8F5] dark:hover:bg-[#282A32] hover:text-slate-600 dark:hover:text-slate-200"
                        }`}
                      >
                        <FileEdit className="w-2.5 h-2.5" />
                        {t.taskCard.notes}
                      </button>
                      <button
                        onClick={() => handleDeleteTask(task.id)}
                        className="text-[10px] hover:text-red-600 dark:hover:text-red-400 border border-[#EFEBE4] dark:border-[#2E313A] hover:border-red-100 dark:hover:border-red-900/40 hover:bg-red-50 dark:hover:bg-[#381E20] p-1 rounded-lg bg-white dark:bg-[#202228] text-slate-400 transition-all cursor-pointer shadow-xs"
                        title={lv.deleteTask}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    )}
                  </div>

                  {/* 展开的备注编辑区 */}
                  {expandedNoteId === task.id && (
                    <div className="px-4 pb-3.5 pt-1 border-t border-[#EFEBE4] dark:border-[#282A30] bg-[#FAF8F5]/30 dark:bg-[#15161A]/50 rounded-b-xl animate-fade-in-up">
                      <label className="text-[9px] font-bold text-[#8B6E3C] dark:text-[#C4A066] uppercase tracking-wider block mb-1">
                        {lv.notesDetail}
                      </label>
                      <textarea
                        value={editingNotes}
                        onChange={(e) => setEditingNotes(e.target.value)}
                        placeholder={lv.notesPlaceholder}
                        className="w-full bg-[#FAF8F5]/60 dark:bg-[#202228] border border-[#EFEBE4] dark:border-[#2E313A] px-3 py-2 rounded-xl text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-[#4D7C5D] dark:focus:border-[#78C496] transition-all resize-none h-20 custom-scrollbar font-medium"
                        autoFocus
                      />
                      <div className="flex gap-2 mt-2 justify-end">
                        <button
                          onClick={() => setExpandedNoteId(null)}
                          className="text-[10px] text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 px-3 py-1 rounded-lg border border-[#EFEBE4] dark:border-[#2E313A] dark:hover:bg-[#252830] transition-colors cursor-pointer"
                        >
                          {t.common.cancel}
                        </button>
                        <button
                          onClick={() => handleSaveNotes(task.id, editingNotes)}
                          className="text-[10px] text-white bg-[#4D7C5D] dark:bg-[#3D6E4C] hover:bg-[#3F684C] dark:hover:bg-[#4D7C5D] px-3.5 py-1 rounded-lg transition-colors font-bold cursor-pointer"
                        >
                          {lv.saveNotes}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-center py-16 flex flex-col items-center gap-3">
            <Check className="w-10 h-10 text-[#EFEBE4] dark:text-[#282A30]" />
            <p className="text-xs text-slate-400 font-bold">{lv.noTasks}</p>
          </div>
        )}

        {toast && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-xl bg-[#3F684C] text-white text-xs font-bold shadow-lg animate-fade-in-up whitespace-nowrap">
            {toast}
          </div>
        )}
      </div>
    );
  },
);
