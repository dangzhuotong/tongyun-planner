import React, { useMemo, useState } from "react";
import {
  Search,
  Heart,
  Clock,
  Check,
  Layers3,
  Maximize2,
  Minimize2,
  Repeat,
  ListTodo,
  Zap,
  Target,
  Info,
  Inbox,
  Plus,
  Sparkles,
  Moon,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import type { Task, TaskCategory, PomodoroLog } from "../types";
import { PLANNER_COLORS, getDueDateCountdown, PRIORITY_META } from "../constants";
import { QuickAddTask } from "./QuickAddTask";
import { useTranslation } from "../i18n/LanguageContext";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import { audioEngine } from "../utils/audioEngine";
import { getTaskPomodoroStats, formatTaskPomodoroBadge } from "../utils/pomodoroTaskStats";
import { TaskDateFilter } from "./TaskDateFilter";
import { matchesTaskView } from "../utils/taskOrganization";
import { useLocalToday } from "../hooks/useLocalToday";
import { TaskTagFilter } from "./TaskTagControls";
import { TaskFilterMenu } from "./TaskFilterMenu";

interface MatrixViewProps {
  tasks: Task[];
  handleComplete: (id: string) => void;
  qColors?: {
    "urgent-important": string;
    "important-not-urgent": string;
    "urgent-not-important": string;
    "not-urgent-not-important": string;
  };
  handleStartFocus: (taskId: string, taskTitle: string) => void;
  handleAddTask: (taskData: {
    title: string;
    description: string;
    notes: string;
    category: Task["category"];
    dueDate: string;
    dueTime?: string;
    isExplicit?: boolean;
    tags?: string[];
  }) => void;
  handleToggleFavorite: (id: string) => void;
  handleTogglePin: (id: string) => void;
  onTaskClick?: (task: Task) => void;
  onEditTask?: (id: string, updates: Partial<Task>) => void;
  /** 删除任务；不传时卡片不显示删除入口。删除前在卡片上二次确认。 */
  handleDeleteTask?: (id: string) => void;
  searchQuery?: string;
  setSearchQuery?: (q: string) => void;
  showAiInbox?: boolean;
  onToggleAiInbox?: () => void;
  pomodoroLogs?: PomodoroLog[];
  activeFocusTaskId?: string | null;
  isPomodoroActive?: boolean;
}

export const MatrixView: React.FC<MatrixViewProps> = React.memo(
  ({
    tasks,
    handleComplete,
    qColors,
    handleStartFocus,
    handleAddTask,
    handleToggleFavorite,
    handleTogglePin,
    onTaskClick,
    onEditTask,
    handleDeleteTask,
    searchQuery,
    setSearchQuery,
    showAiInbox,
    onToggleAiInbox,
    pomodoroLogs,
    activeFocusTaskId,
    isPomodoroActive,
  }) => {
    const { t, locale } = useTranslation();
    const lv = t.listView;
    const tc = t.taskCard;
    const m = t.matrix;

    // Fullscreen expand/collapse for a specific quadrant
    const [expandedQuadrant, setExpandedQuadrant] = useState<TaskCategory | null>(null);
    const [showMethodologyHelp, setShowMethodologyHelp] = useState(false);
    const [showEveningOnly, setShowEveningOnly] = useState(false);
    const [due, setDue] = useState("actionable");
    const [tagFilter, setTagFilter] = useState("all");
    const today = useLocalToday();
    const datedTasks = useMemo(
      () => tasks.filter((task) => matchesTaskView(task, "all", due, new Date(today + "T12:00:00"))),
      [tasks, due, today],
    );
    const [activeAddQuadrant, setActiveAddQuadrant] = useState<TaskCategory | null>(null);
    // 卡片上等待二次确认删除的任务
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [mobileActiveQuadrant, setMobileActiveQuadrant] =
      useState<TaskCategory>("urgent-important");

    // 拖拽与微交互状态
    const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
    const [dragOverQuadrant, setDragOverQuadrant] = useState<TaskCategory | null>(null);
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

    const quadrants = useMemo(
      () =>
        [
          {
            id: "urgent-important",
            label: "I. " + m.urgentImportant,
            strategy: locale === "en" ? "Do First" : "立即执行 (Do First)",
            desc: "紧急且关键，需要立刻投入专注解决。",
            defaultBg: "bg-[#FCF2F0] dark:bg-[#2B2123]",
            defaultBorder: "border-[#F5DFDB] dark:border-[#422D30]",
            defaultText: "text-[#A34E36] dark:text-[#E06D53]",
            defaultDot: "bg-[#E8A0BF]",
            icon: <Zap className="w-3.5 h-3.5" />,
          },
          {
            id: "important-not-urgent",
            label: "II. " + m.importantNotUrgent,
            strategy: locale === "en" ? "Schedule" : "计划安排 (Schedule)",
            desc: "高价值长期目标，决定成败与核心成长，需设定明确 Deadline。",
            defaultBg: "bg-[#F0F5F1] dark:bg-[#212923]",
            defaultBorder: "border-[#DEEAE2] dark:border-[#2D3A31]",
            defaultText: "text-[#4D7C5D] dark:text-[#6FAD84]",
            defaultDot: "bg-[#C4D7B2]",
            icon: <Target className="w-3.5 h-3.5" />,
          },
          {
            id: "urgent-not-important",
            label: "III. " + m.urgentNotImportant,
            strategy: locale === "en" ? "Delegate" : "快速处理/委派 (Delegate)",
            desc: "干扰项居多，尽量快速批处理或自动化解决。",
            defaultBg: "bg-[#F3F2F7] dark:bg-[#25232E]",
            defaultBorder: "border-[#E5E2EE] dark:border-[#353242]",
            defaultText: "text-[#5C528B] dark:text-[#8D82C4]",
            defaultDot: "bg-[#B2C8DF]",
            icon: <Clock className="w-3.5 h-3.5" />,
          },
          {
            id: "not-urgent-not-important",
            label: "IV. " + m.notUrgentNotImportant,
            strategy: locale === "en" ? "Eliminate" : "精简/删除 (Eliminate)",
            desc: "低价值消耗项，控制耗时，能不做就不做。",
            defaultBg: "bg-[#FAF5ED] dark:bg-[#2B2721]",
            defaultBorder: "border-[#EFE5D3] dark:border-[#3E372E]",
            defaultText: "text-[#8B6E3C] dark:text-[#CBB182]",
            defaultDot: "bg-[#F5EBEB]",
            icon: <Layers3 className="w-3.5 h-3.5" />,
          },
        ] as const,
      [
        m.importantNotUrgent,
        m.notUrgentNotImportant,
        m.urgentImportant,
        m.urgentNotImportant,
        locale,
      ],
    );

    const activeQuadrants = useMemo(
      () => (expandedQuadrant ? quadrants.filter((q) => q.id === expandedQuadrant) : quadrants),
      [expandedQuadrant, quadrants],
    );

    const [localSearch, setLocalSearch] = useState("");
    const effectiveQuery = searchQuery !== undefined ? searchQuery : localSearch;
    const debouncedQuery = useDebouncedValue(effectiveQuery, 200);
    const effectiveSetQuery = setSearchQuery || setLocalSearch;

    const eveningTaskCount = useMemo(() => {
      return datedTasks.filter((t) => t.isEvening).length;
    }, [datedTasks]);

    const tasksByQuadrant = useMemo(() => {
      const query = debouncedQuery.toLowerCase();
      const grouped: Record<TaskCategory, Task[]> = {
        "urgent-important": [],
        "important-not-urgent": [],
        "urgent-not-important": [],
        "not-urgent-not-important": [],
      };

      datedTasks.forEach((task) => {
        if (showEveningOnly && !task.isEvening) return;
        if (tagFilter !== "all" && !task.tags?.includes(tagFilter)) return;
        const matchesSearch =
          !query ||
          task.title.toLowerCase().includes(query) ||
          (task.description || "").toLowerCase().includes(query) ||
          (task.notes || "").toLowerCase().includes(query);

        if (matchesSearch) grouped[task.category].push(task);
      });

      Object.values(grouped).forEach((items) => {
        items.sort((a, b) => {
          if (a.isPinned && !b.isPinned) return -1;
          if (!a.isPinned && b.isPinned) return 1;
          return 0;
        });
      });

      return grouped;
    }, [debouncedQuery, datedTasks, showEveningOnly, tagFilter]);

    // Total tasks count for ratio calculation
    const totalMatchingTasks = useMemo(() => {
      return Object.values(tasksByQuadrant).reduce((acc, cur) => acc + cur.length, 0);
    }, [tasksByQuadrant]);

    return (
      <div className="animate-fade-in-up select-none flex-grow flex flex-col gap-3 min-h-0">
        {/* Top Control Bar: Compact Toolbar (Title + Stats + Search + Guide + AI Inbox) */}
        <div data-task-toolbar className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 bg-white/90 dark:bg-[#1C1D21]/90 p-3 rounded-2xl border border-[#EFEBE4] dark:border-[#33353A] shadow-xs flex-shrink-0">
          {/* Left: Title & Stats */}
          <div className="flex items-center gap-2.5">
            <h2 className="text-base font-bold tracking-wide text-[#2D323A] dark:text-slate-100 flex items-center gap-1.5">
              <span>{t.header.matrix}</span>
            </h2>
            <span className="text-[10px] bg-slate-100 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 px-2 py-0.5 rounded-md font-mono font-bold">
              {totalMatchingTasks}{" "}
              {locale === "en" ? (totalMatchingTasks === 1 ? "task" : "tasks") : "项待办"}
            </span>
          </div>

          {/* Center: Search */}
          <div className="relative min-w-28 flex-1">
            <Search className="absolute left-2.5 top-2 w-3.5 h-3.5 text-slate-400" />
            <input
              type="text"
              placeholder={lv.search}
              value={effectiveQuery}
              onChange={(e) => effectiveSetQuery(e.target.value)}
              className="w-full min-h-8 bg-[#FAF8F5] dark:bg-[#282A30] border border-[#EFEBE4] dark:border-[#383A42] pl-8 pr-3 py-1 rounded-lg text-xs text-slate-800 dark:text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#4D7C5D] font-medium transition-colors"
            />
          </div>

          {/* Right: Guide & AI Inbox */}
          <div className="flex flex-wrap items-center gap-2">
            {onToggleAiInbox && (
              <button onClick={onToggleAiInbox} className="min-h-8 flex items-center gap-1 rounded-lg border border-[#DEEAE2] bg-[#F0F5F1] px-2.5 text-xs font-medium text-[#365A40] dark:border-[#2D3A31] dark:bg-[#212923] dark:text-[#B8D6C1]" title={showAiInbox ? t.quickAdd.closeAi : t.quickAdd.aiInbox}>
                <Sparkles className="h-3.5 w-3.5" />{showAiInbox ? t.quickAdd.closeAi : t.quickAdd.aiInbox}
              </button>
            )}
            <TaskFilterMenu label={showEveningOnly ? (locale === "en" ? "This Evening" : "今晚清单") : (locale === "en" ? "More" : "更多")} active={showEveningOnly || showMethodologyHelp}>
            <button
              aria-pressed={showEveningOnly}
              onClick={() => setShowEveningOnly((only) => !only)}
              className={`min-h-8 flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                showEveningOnly
                  ? "bg-[#8D82C4]/20 text-[#5C528B] dark:text-[#C5BCF0] border-[#8D82C4]/50 shadow-2xs"
                  : "text-slate-500 dark:text-slate-400 hover:text-[#5C528B] dark:hover:text-[#C5BCF0] border-[#EFEBE4] dark:border-[#383A42] bg-[#FAF8F5] dark:bg-[#282A30]"
              }`}
              title="切换为只看今晚清单 (Things 3 This Evening)"
            >
              <Moon
                className={`w-3.5 h-3.5 ${showEveningOnly ? "fill-[#8D82C4]/40 text-[#5C528B] dark:text-[#C5BCF0]" : ""}`}
              />
              <span>{locale === "en" ? "This Evening" : "今晚清单"}</span>
              {eveningTaskCount > 0 && (
                <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-[#8D82C4]/25 text-[#5C528B] dark:text-[#C5BCF0] font-mono">
                  {eveningTaskCount}
                </span>
              )}
            </button>

            <button
              onClick={() => setShowMethodologyHelp(!showMethodologyHelp)}
              className={`min-h-8 flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                showMethodologyHelp
                  ? "bg-[#4D7C5D]/10 text-[#4D7C5D] dark:text-[#6FAD84] border-[#4D7C5D]/30"
                  : "text-slate-500 dark:text-slate-400 hover:text-[#4D7C5D] dark:hover:text-[#6FAD84] border-[#EFEBE4] dark:border-[#383A42] bg-[#FAF8F5] dark:bg-[#282A30]"
              }`}
              title="象限法则指引"
            >
              <Info className="w-3.5 h-3.5" />
              <span>{locale === "en" ? "Matrix Guide" : "象限法则指引"}</span>
            </button>

            </TaskFilterMenu>
          </div>
          <div className="basis-full flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-[#EFEBE4] pt-2 dark:border-[#33353A]">
            <TaskDateFilter value={due} onChange={setDue} />
            <TaskTagFilter tasks={tasks} value={tagFilter} onChange={setTagFilter} />
          </div>
        </div>

        {/* Methodology Tip Drawer */}
        {showMethodologyHelp && (
          <div className="bg-[#FAF8F5] dark:bg-[#23252B] border border-[#EFEBE4] dark:border-[#383A42] p-4.5 sm:p-5 rounded-2xl text-xs text-slate-600 dark:text-slate-300 space-y-2.5 animate-fade-in">
            <div className="font-bold text-[#2D323A] dark:text-slate-100 flex items-center justify-between pb-1 border-b border-[#EFEBE4] dark:border-[#33353A]">
              <span className="flex items-center gap-1.5 text-[#4D7C5D] dark:text-[#6FAD84] text-xs">
                <Target className="w-4 h-4" />
                <span>艾森豪威尔矩阵 (Eisenhower Matrix) 执行建议</span>
              </span>
              <button
                onClick={() => setShowMethodologyHelp(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer p-1 rounded-lg"
              >
                ✕
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] leading-relaxed pt-1">
              <div className="p-3 rounded-xl bg-white dark:bg-[#1C1D21] border border-[#F5DFDB] dark:border-[#422D30]">
                <strong className="text-[#A34E36] dark:text-[#E06D53]">
                  第一象限 (重要且紧急)：
                </strong>{" "}
                危机与限期任务。立即专注执行，避免过度堆积导致疲惫。
              </div>
              <div className="p-3 rounded-xl bg-white dark:bg-[#1C1D21] border border-[#DEEAE2] dark:border-[#2D3A31]">
                <strong className="text-[#4D7C5D] dark:text-[#6FAD84]">
                  第二象限 (重要不紧急)：
                </strong>{" "}
                高价值成长区。人生核心目标与规划，应分配最多的时间精力。
              </div>
              <div className="p-3 rounded-xl bg-white dark:bg-[#1C1D21] border border-[#E5E2EE] dark:border-[#353242]">
                <strong className="text-[#5C528B] dark:text-[#8D82C4]">
                  第三象限 (紧急不重要)：
                </strong>{" "}
                琐碎干扰。批处理、委派他人或借助 AI 工具快速搞定。
              </div>
              <div className="p-3 rounded-xl bg-white dark:bg-[#1C1D21] border border-[#EFE5D3] dark:border-[#3E372E]">
                <strong className="text-[#8B6E3C] dark:text-[#CBB182]">
                  第四象限 (不紧急不重要)：
                </strong>{" "}
                低价值消耗。记录并控制耗时，能不做就不做。
              </div>
            </div>
          </div>
        )}

        {/* Mobile Quadrant Switcher Chips (Visible only on mobile/narrow screen < md) */}
        <div className="flex md:hidden items-center gap-1.5 overflow-x-auto pb-1 shrink-0 custom-scrollbar">
          {quadrants.map((q) => {
            const isSelected = mobileActiveQuadrant === q.id;
            const count = tasksByQuadrant[q.id].length;
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => setMobileActiveQuadrant(q.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shrink-0 transition-all cursor-pointer border ${
                  isSelected
                    ? `${q.defaultBg} ${q.defaultText} ${q.defaultBorder} shadow-2xs ring-1 ring-black/5 dark:ring-white/10`
                    : "bg-white/80 dark:bg-[#1C1D21]/80 text-slate-500 dark:text-slate-400 border-[#EFEBE4] dark:border-[#33353A]"
                }`}
              >
                <span className="text-xs">{q.icon}</span>
                <span>{q.label.split(" ")[1] || q.label}</span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-black/5 dark:bg-white/10">
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Matrix Quadrants Grid */}
        <div
          className={`flex-grow min-h-0 ${
            expandedQuadrant
              ? "flex flex-col"
              : "grid grid-cols-1 md:grid-cols-2 grid-rows-1 md:grid-rows-2 gap-3"
          }`}
        >
          {activeQuadrants.map((quad) => {
            const quadrantTasks = tasksByQuadrant[quad.id];
            const colorKey = qColors ? qColors[quad.id] : null;
            const customColor = colorKey ? PLANNER_COLORS[colorKey] : null;

            const bgClass = customColor ? customColor.bg : quad.defaultBg;
            const borderClass = customColor ? customColor.border : quad.defaultBorder;
            const textClass = customColor ? customColor.text : quad.defaultText;

            const percentage =
              totalMatchingTasks > 0
                ? Math.round((quadrantTasks.length / totalMatchingTasks) * 100)
                : 0;

            const isDropTarget = dragOverQuadrant === quad.id;
            const isAdding = activeAddQuadrant === quad.id;
            const isMobileActive = mobileActiveQuadrant === quad.id;

            return (
              <div
                key={quad.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (dragOverQuadrant !== quad.id) {
                    setDragOverQuadrant(quad.id);
                  }
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    if (dragOverQuadrant === quad.id) {
                      setDragOverQuadrant(null);
                    }
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const taskId = e.dataTransfer.getData("text/plain") || draggingTaskId;
                  setDragOverQuadrant(null);
                  setDraggingTaskId(null);
                  if (taskId && onEditTask) {
                    onEditTask(taskId, { category: quad.id });
                  }
                }}
                className={`rounded-2xl border ${borderClass} ${bgClass} shadow-2xs transition-all duration-300 p-3 sm:p-3.5 flex flex-col gap-2 relative overflow-hidden min-h-0 ${
                  isDropTarget ? "dropzone-highlight" : ""
                } ${
                  expandedQuadrant
                    ? "flex-grow min-h-0 shadow-md"
                    : "flex-grow min-h-0 hover:-translate-y-0.5"
                } ${!expandedQuadrant && !isMobileActive ? "hidden md:flex" : "flex"}`}
              >
                {/* Quadrant Header */}
                <div
                  className={`flex items-center justify-between border-b ${borderClass} pb-2.5 z-10 shrink-0`}
                >
                  <div className="flex items-center gap-2">
                    <div
                      className={`w-6 h-6 rounded-lg ${bgClass} flex items-center justify-center border ${borderClass} ${textClass} shrink-0 shadow-2xs text-xs`}
                    >
                      {quad.icon}
                    </div>
                    <div>
                      <span
                        className={`text-xs font-bold ${textClass} tracking-wider block leading-none`}
                      >
                        {quad.label}
                      </span>
                      <span className="text-[11px] text-slate-600 dark:text-slate-300 font-medium mt-1 block">
                        {quad.strategy}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-[9px] ${bgClass} border ${borderClass} ${textClass} px-2 py-0.5 rounded-full font-bold font-mono`}
                      title={`占总任务比重 ${percentage}%`}
                    >
                      {m.taskCount.replace("{count}", String(quadrantTasks.length))} ({percentage}%)
                    </span>

                    {/* Quick Add Toggle Button */}
                    <button
                      onClick={() => setActiveAddQuadrant(isAdding ? null : quad.id)}
                      className={`w-8 h-8 rounded-lg transition-colors border ${borderClass} flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700 dark:focus-visible:outline-slate-200 ${
                        isAdding
                          ? "bg-slate-700 text-white dark:bg-slate-300 dark:text-slate-900 font-bold"
                          : "bg-white/70 hover:bg-white dark:bg-[#252B27] dark:hover:bg-[#334039] text-[#45664D] dark:text-[#B8D6C1]"
                      }`}
                      title={isAdding ? t.common.cancel : m.add}
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>

                    {/* Maximize / Collapse toggle buttons */}
                    <button
                      onClick={() => setExpandedQuadrant(expandedQuadrant ? null : quad.id)}
                      className={`w-8 h-8 rounded-lg hover:bg-white/80 dark:hover:bg-[#1C1D21]/80 transition-colors border ${borderClass} text-slate-600 dark:text-slate-300 cursor-pointer flex items-center justify-center`}
                      title={expandedQuadrant ? m.collapse : m.expand}
                    >
                      {expandedQuadrant ? (
                        <Minimize2 className="w-3.5 h-3.5" />
                      ) : (
                        <Maximize2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Inline Quick Add Component (Expandable) */}
                {isAdding && (
                  <div className="z-10 animate-fade-in-up shrink-0">
                    <QuickAddTask
                      handleAddTask={(data) => {
                        handleAddTask({
                          ...data,
                          isExplicit: true,
                          tags: tagFilter === "all" ? data.tags : [...new Set([...(data.tags || []), tagFilter])],
                        });
                        setActiveAddQuadrant(null);
                      }}
                      defaultCategory={quad.id}
                      compact={true}
                      autoFocus={true}
                      onCancel={() => setActiveAddQuadrant(null)}
                      placeholder={m.addPlaceholder.replace(
                        "{quadrant}",
                        quad.label.split(" ").slice(1).join(""),
                      )}
                    />
                  </div>
                )}

                {/* Task list container */}
                <div className="flex-grow min-h-0 space-y-2 overflow-y-auto pr-1 z-10 custom-scrollbar">
                  {quadrantTasks.length > 0 ? (
                    quadrantTasks.map((task) => {
                      const countdown = getDueDateCountdown(task.dueDate, task.dueTime, locale);
                      const isOverdue = countdown?.isOverdue;
                      const cardBg = isOverdue
                        ? "bg-[#FCF2F0]/90 dark:bg-[#2F2123]"
                        : "bg-white/90 dark:bg-[#1C1D21]/95";
                      const cardBorder = isOverdue
                        ? "border-[#F5DFDB] dark:border-[#422D30]"
                        : borderClass;

                      const isFocusing = activeFocusTaskId === task.id && isPomodoroActive;
                      const pomodoroStats = getTaskPomodoroStats(task.id, pomodoroLogs || []);
                      const pomodoroBadge = formatTaskPomodoroBadge(
                        pomodoroStats.count,
                        task.estimatedPomodoros,
                      );

                      const hasBadges =
                        countdown ||
                        (task.repeat && task.repeat !== "none") ||
                        (task.subtasks && task.subtasks.length > 0) ||
                        (task.tags && task.tags.length > 0) ||
                        (task.priority && PRIORITY_META[task.priority]) ||
                        pomodoroBadge !== "";

                      const isDragging = draggingTaskId === task.id;
                      const isCompleting = completingTaskIds.has(task.id);

                      return (
                        <div
                          key={task.id}
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData("text/plain", task.id);
                            e.dataTransfer.effectAllowed = "move";
                            setDraggingTaskId(task.id);
                          }}
                          onDragEnd={() => {
                            setDraggingTaskId(null);
                            setDragOverQuadrant(null);
                          }}
                          className={`p-3 rounded-xl ${cardBg} border ${cardBorder} shadow-paper hover:border-slate-300 dark:hover:border-slate-600 hover:bg-white dark:hover:bg-[#22242A] hover:shadow-xs transition-all duration-200 flex flex-col gap-1.5 relative overflow-hidden group cursor-grab active:cursor-grabbing [content-visibility:auto] [contain-intrinsic-size:0_120px] ${
                            isDragging ? "paper-card-dragging" : ""
                          } ${isCompleting ? "opacity-40 scale-[0.98]" : ""} ${
                            isFocusing
                              ? "ring-2 ring-red-400/70 dark:ring-red-400/50 shadow-md"
                              : ""
                          }`}
                        >
                          {/* Row 1: Header (Title + Hover Actions) */}
                          <div className="flex items-center justify-between gap-2 min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0 flex-grow">
                              {task.isPinned && (
                                <span
                                  className="text-[10px] text-[#8B6E3C] shrink-0"
                                  title={m.pinned}
                                >
                                  📌
                                </span>
                              )}
                              <h4
                                className={`text-xs font-bold text-[#2D323A] dark:text-slate-100 group-hover:${textClass} transition-colors truncate cursor-pointer hover:underline ${
                                  isCompleting ? "pencil-strike-through" : ""
                                }`}
                                onClick={() => onTaskClick?.(task)}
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
                                <span
                                  className="text-[10px] text-[#E8A0BF] shrink-0"
                                  title={m.starred}
                                >
                                  ♥
                                </span>
                              )}
                            </div>

                            {/* Hover Actions */}
                            {confirmDeleteId === task.id && handleDeleteTask ? (
                              <div
                                className="flex items-center gap-1 shrink-0"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <span className="text-[9px] font-bold text-[#A34E36] dark:text-[#E06D53] whitespace-nowrap">
                                  {m.confirmDelete || "删除？"}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteId(null);
                                    handleDeleteTask(task.id);
                                  }}
                                  className="p-1 rounded shrink-0 cursor-pointer bg-[#A34E36] text-white hover:bg-[#8A4029] transition-colors"
                                  title={lv.deleteTask}
                                  aria-label={lv.deleteTask}
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="p-1 rounded shrink-0 cursor-pointer text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                  title={t.common.cancel}
                                  aria-label={t.common.cancel}
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                            <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-200 shrink-0">
                              {onTaskClick && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onTaskClick(task);
                                  }}
                                  className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                                  title={m.editTask || "编辑任务"}
                                  aria-label={m.editTask || "编辑任务"}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                onClick={() => handleTogglePin(task.id)}
                                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                                title={task.isPinned ? m.unpin : m.pin}
                              >
                                <svg
                                  className={`w-3.5 h-3.5 ${
                                    task.isPinned
                                      ? "text-[#8B6E3C] fill-[#8B6E3C]"
                                      : "text-slate-300"
                                  }`}
                                  fill="none"
                                  viewBox="0 0 24 24"
                                  stroke="currentColor"
                                >
                                  <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth={2}
                                    d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"
                                  />
                                </svg>
                              </button>

                              <button
                                onClick={() => handleToggleFavorite(task.id)}
                                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer text-slate-400"
                                title={task.isFavorite ? m.unfavorite : m.favorite}
                              >
                                <Heart
                                  className={`w-3.5 h-3.5 text-[#E8A0BF] transition-all ${
                                    task.isFavorite ? "fill-[#E8A0BF]" : "text-slate-300"
                                  }`}
                                />
                              </button>

                              {onEditTask && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onEditTask(task.id, { isEvening: !task.isEvening });
                                  }}
                                  className={`p-1 rounded shrink-0 cursor-pointer transition-colors ${
                                    task.isEvening
                                      ? "text-[#8D82C4] bg-[#F3F0FA] dark:bg-[#2B263B]"
                                      : "hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                                  }`}
                                  title={
                                    task.isEvening
                                      ? "移出今晚清单"
                                      : "移入今晚清单 (🌙 This Evening)"
                                  }
                                >
                                  <Moon
                                    className={`w-3.5 h-3.5 ${task.isEvening ? "fill-[#8D82C4]/40 text-[#8D82C4]" : ""}`}
                                  />
                                </button>
                              )}

                              <button
                                onClick={() => handleStartFocus(task.id, task.title)}
                                className={`p-1 rounded shrink-0 cursor-pointer transition-colors ${
                                  isFocusing
                                    ? "text-red-500 bg-red-50 dark:bg-red-950/60 animate-pulse"
                                    : "hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                                }`}
                                title={isFocusing ? tc.focusing || "专注中" : m.startFocus}
                              >
                                <Clock
                                  className={`w-3.5 h-3.5 ${isFocusing ? "text-red-500 fill-red-500/20" : ""}`}
                                />
                              </button>

                              <button
                                onClick={() => handleCompleteWithAnimation(task.id)}
                                className={`p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors ${
                                  isCompleting
                                    ? "text-[#4D7C5D] bg-[#F0F5F1] dark:bg-[#232924]"
                                    : ""
                                }`}
                                title={m.complete}
                              >
                                <Check
                                  className={`w-3.5 h-3.5 ${isCompleting ? "text-[#4D7C5D]" : ""}`}
                                />
                              </button>

                              {handleDeleteTask && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setConfirmDeleteId(task.id);
                                  }}
                                  className="p-1 rounded hover:bg-[#FCF2F0] dark:hover:bg-[#332224] shrink-0 cursor-pointer text-slate-400 hover:text-[#A34E36] dark:hover:text-[#E06D53] transition-colors"
                                  title={lv.deleteTask}
                                  aria-label={lv.deleteTask}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                            )}
                          </div>

                          {/* Row 2: Description (if present) */}
                          {task.description && (
                            <p className="text-[10px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                              {task.description}
                            </p>
                          )}

                          {/* Row 3: Badges (if present) */}
                          {hasBadges && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              {/* Pomodoro Badge */}
                              {pomodoroBadge && (
                                <span
                                  className="text-[8.5px] px-2 py-0.5 rounded-lg border bg-[#FCF2F0] dark:bg-[#332224] border-[#F5DFDB] dark:border-[#422D30] text-[#A34E36] dark:text-[#E06D53] font-bold flex items-center gap-1 shrink-0 whitespace-nowrap"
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
                              {/* Due Date Badge */}
                              {countdown &&
                                (() => {
                                  const badgeStyle = countdown.isOverdue
                                    ? "bg-[#FCF2F0] dark:bg-[#3D2325] border-[#F5DFDB] dark:border-[#422D30] text-[#A34E36] dark:text-[#E06D53] font-extrabold"
                                    : countdown.isToday
                                      ? "bg-[#FBECE5] dark:bg-[#382723] border-[#F6DCD2] dark:border-[#4D2E28] text-[#A64424] dark:text-[#E57C58] font-extrabold"
                                      : "bg-[#FAF8F5] dark:bg-[#282A30] border-[#EFEBE4] dark:border-[#383A42] text-slate-500 dark:text-slate-400 font-semibold";
                                  return (
                                    <span
                                      className={`text-[8.5px] px-2 py-0.5 rounded-lg border flex items-center gap-1 shrink-0 whitespace-nowrap ${badgeStyle}`}
                                    >
                                      📅 {task.dueDate?.split("-").slice(1).join("/")}
                                      {task.dueTime ? ` ${task.dueTime}` : ""} ({countdown.text})
                                    </span>
                                  );
                                })()}

                              {task.repeat && task.repeat !== "none" && (
                                <span className="text-[8.5px] px-2 py-0.5 rounded-lg border bg-[#F0F5F1] dark:bg-[#232924] border-[#DEEAE2] dark:border-[#38433B] text-[#4D7C5D] dark:text-[#6FAD84] font-bold flex items-center gap-1 shrink-0 whitespace-nowrap">
                                  <Repeat className="w-2.5 h-2.5" />
                                  <span>
                                    {
                                      tc[
                                        ("repeat" +
                                          task.repeat.charAt(0).toUpperCase() +
                                          task.repeat.slice(1)) as "repeatDaily"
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
                                    <span className="text-[8.5px] px-2 py-0.5 rounded-lg border bg-[#FAF5ED] dark:bg-[#2B2721] border-[#EFE5D3] dark:border-[#3E372E] text-[#8B6E3C] dark:text-[#CBB182] font-bold flex items-center gap-1.5 shrink-0 whitespace-nowrap">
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
                                    className="text-[8.5px] px-2 py-0.5 rounded-md bg-[#F0F5F1] dark:bg-[#232924] border border-[#DEEAE2] dark:border-[#38433B] text-[#4D7C5D] dark:text-[#6FAD84] font-bold shrink-0"
                                  >
                                    {tag}
                                  </span>
                                ))}

                              {task.priority && PRIORITY_META[task.priority] && (
                                <span
                                  title={`${tc.priority}: ${
                                    t.taskCard[
                                      ("priority" +
                                        (task.priority.charAt(0).toUpperCase() +
                                          task.priority.slice(1))) as "priorityHigh"
                                    ]
                                  }`}
                                  className={`text-[8.5px] px-2 py-0.5 rounded-lg border border-[#EFEBE4] dark:border-[#383A42] font-bold flex items-center gap-1 shrink-0 whitespace-nowrap ${
                                    PRIORITY_META[task.priority].text
                                  }`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${
                                      PRIORITY_META[task.priority].dot
                                    }`}
                                  />
                                  {locale === "en"
                                    ? task.priority
                                    : PRIORITY_META[task.priority].label}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  ) : (
                    <div
                      onClick={() => setActiveAddQuadrant(quad.id)}
                      className="h-full min-h-[100px] flex flex-col items-center justify-center py-6 px-4 rounded-xl border border-dashed border-[#EFEBE4] dark:border-[#383A42] bg-white/40 dark:bg-[#1C1D21]/40 text-slate-400 dark:text-slate-500 text-center gap-1.5 transition-colors cursor-pointer hover:bg-white/60 dark:hover:bg-[#1C1D21]/60"
                      title="点击即可在此象限添加待办"
                    >
                      <Inbox className="w-5 h-5 text-slate-300 dark:text-slate-600 stroke-[1.5]" />
                      <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        {t.listView.noTasks}
                      </p>
                      <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        点击右上角 + 按钮添加，或拖拽卡片至此
                      </p>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  },
);
