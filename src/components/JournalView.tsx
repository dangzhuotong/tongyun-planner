import { useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef } from "react";
import {
  Trash2,
  Search,
  ListChecks,
  Tag as TagIcon,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  Plus,
  Camera,
  X,
  Lightbulb,
  Bookmark,
} from "lucide-react";
import { getDailyJournalPrompt, formatPromptForJournal } from "../utils/journalPrompts";
import { PolaroidCard } from "./journal/PolaroidCard";
import { MoodPixelCanvas } from "./journal/MoodPixelCanvas";
import { JournalPostcardModal } from "./journal/JournalPostcardModal";
import {
  WashiTape,
  VintageStamp,
  STAMP_PRESETS,
  type WashiTapeType,
  type StampType,
} from "./journal/JournalStickers";
import type {
  JournalEntry,
  Task,
  CustomizationConfig,
  PomodoroLog,
  Attachment,
  HabitItem,
} from "../types";
import { extractJournalTags, JOURNAL_TEMPLATES } from "../constants";
import { createId } from "../utils/id";
import { getLocalDateString } from "../utils/date";
import { pomodoroStatsOn, taskCompletedOn } from "../utils/dailyReview";
import { getDailyTaskPomodoroSummaries } from "../utils/pomodoroTaskStats";
import { useTranslation } from "../i18n/LanguageContext";
import { registerPersistenceFlusher } from "../utils/deferredStorage";
import { callAI, canUseAI } from "../utils/aiEngine";
import { usePersonal } from "../context/PersonalContext";
import { matchesSearch } from "../utils/textSearch";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import {
  deleteJournalAttachment,
  journalAttachmentSrc,
  saveJournalAttachment,
} from "../utils/journalAttachmentStorage";

/** 日记页心情：五级，存为 emoji 字符串 */
const JOURNAL_MOODS = [
  { emoji: "😞", label: "很差" },
  { emoji: "😔", label: "不好" },
  { emoji: "😐", label: "一般" },
  { emoji: "😊", label: "不错" },
  { emoji: "😄", label: "很棒" },
] as const;

import { buildDefaultCommentPrompt } from "../utils/aiPrompts";

interface JournalViewProps {
  initialDate?: string;
  tasks: Task[];
  completedTasks: Task[];
  pomodoroLogs: Pick<PomodoroLog, "id" | "timestamp" | "duration">[];
  aiConfig: CustomizationConfig;
  habitsHook: { habits: HabitItem[]; toggleHabit: (id: string) => void };
}

export function JournalView({
  initialDate,
  tasks,
  completedTasks,
  pomodoroLogs,
  aiConfig,
  habitsHook,
}: JournalViewProps) {
  const {
    journal,
    handleUpsertJournal: onUpsert,
    handleDeleteJournal: onDelete,
    journalAddTodo: addTodoEnabled,
    handleToggleJournalAddTodo: onToggleAddTodo,
  } = usePersonal();
  const { t, locale } = useTranslation();
  const j = t.journal as Record<string, string>;
  const today = getLocalDateString();

  const [currentDate, setCurrentDate] = useState<string>(initialDate || today);
  const [search, setSearch] = useState("");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [tagOpen, setTagOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showMoodCanvas, setShowMoodCanvas] = useState(false);
  const [showPostcardModal, setShowPostcardModal] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const activeDateRef = useRef<HTMLButtonElement>(null);

  const dailyEntryMap = useMemo(() => {
    const m = new Map<string, JournalEntry>();
    journal.forEach((e) => {
      if (e.isDaily) m.set(e.date, e);
    });
    return m;
  }, [journal]);

  const selected = useMemo(
    () => dailyEntryMap.get(currentDate) || null,
    [currentDate, dailyEntryMap],
  );
  const viewDate = currentDate;

  // 本地草稿，避免每次按键都触发父级重渲染造成的光标跳动
  const [draftContent, setDraftContent] = useState(() => selected?.content || "");
  const [prevSelected, setPrevSelected] = useState(selected);
  const draftDirtyRef = useRef(false);
  const [draftDirty, setDraftDirty] = useState(false);
  if (selected !== prevSelected) {
    const sameDay =
      draftDirty &&
      Boolean(selected?.date) &&
      selected?.date === prevSelected?.date &&
      selected?.date === currentDate;
    setPrevSelected(selected);
    // 同步回写会换成新对象。同一天还在输入时保留草稿，避免正文被旧内容盖掉。
    if (!sameDay) {
      setDraftContent(selected?.content || "");
      setConfirmDelete(false);
    }
  }

  const draftContentRef = useRef(draftContent);
  const selectedRef = useRef<JournalEntry | null>(selected);
  const viewDateRef = useRef(viewDate);
  const onUpsertRef = useRef(onUpsert);

  useEffect(() => {
    draftContentRef.current = draftContent;
    selectedRef.current = selected;
    viewDateRef.current = viewDate;
    onUpsertRef.current = onUpsert;
  });

  const latestJournalRef = useRef(journal);
  useLayoutEffect(() => {
    latestJournalRef.current = journal;
  }, [journal]);
  const saveJournal = useCallback((entry: JournalEntry) => {
    const prev = latestJournalRef.current;
    latestJournalRef.current = prev.some((e) => e.id === entry.id)
      ? prev.map((e) => (e.id === entry.id ? entry : e))
      : [entry, ...prev];
    onUpsertRef.current(entry);
  }, []);

  const flushDraft = useCallback(() => {
    if (!draftDirtyRef.current) return;
    draftDirtyRef.current = false;
    setDraftDirty(false);
    const date = viewDateRef.current;
    let latest: JournalEntry | undefined;
    for (const e of latestJournalRef.current) {
      if (e.isDaily && e.date === date) latest = e;
    }
    const base =
      latest ||
      (selectedRef.current?.date === date ? selectedRef.current : null) ||
      ({
        id: createId("journal"),
        linkKey: date,
        title: date,
        content: "",
        date,
        isDaily: true,
        createdAt: Date.now(),
      } as JournalEntry);
    saveJournal({
      ...base,
      content: draftContentRef.current,
      updatedAt: Date.now(),
    });
  }, [saveJournal]);

  useEffect(() => {
    if (!draftDirtyRef.current) return;
    const timer = window.setTimeout(flushDraft, 600);
    return () => window.clearTimeout(timer);
  }, [draftContent, flushDraft]);

  useEffect(() => {
    const unregister = registerPersistenceFlusher(flushDraft);
    const onHide = () => flushDraft();
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      unregister();
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onHide);
      flushDraft();
    };
  }, [flushDraft]);

  const commit = useCallback(
    (patch: Partial<JournalEntry>) => {
      const base =
        selected ||
        ({
          id: createId("journal"),
          linkKey: viewDate,
          title: viewDate,
          content: "",
          date: viewDate,
          isDaily: true,
          createdAt: Date.now(),
        } as JournalEntry);
      const pendingContent = draftDirtyRef.current ? draftContentRef.current : base.content;
      draftDirtyRef.current = false;
      setDraftDirty(false);
      const next: JournalEntry = {
        ...base,
        content: pendingContent,
        ...patch,
        updatedAt: Date.now(),
      };
      if (next.mood === undefined) {
        delete next.mood;
      }
      saveJournal(next);
    },
    [selected, saveJournal, viewDate],
  );

  const [promptOffset, setPromptOffset] = useState(0);
  const [showPrompt, setShowPrompt] = useState(true);
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [warmExpanded, setWarmExpanded] = useState(false);
  const dailyPrompt = useMemo(
    () => getDailyJournalPrompt(currentDate, promptOffset),
    [currentDate, promptOffset],
  );

  const handleInsertPrompt = useCallback(() => {
    const promptText = formatPromptForJournal(dailyPrompt);
    const cur = draftDirtyRef.current ? draftContentRef.current : selected?.content || "";
    const next = cur ? `${promptText}${cur}` : promptText;
    setDraftContent(next);
    draftDirtyRef.current = true;
    setDraftDirty(true);
    draftContentRef.current = next;
    commit({ content: next });
  }, [dailyPrompt, selected?.content, commit]);

  const handleCycleTape = useCallback(() => {
    const tapes: WashiTapeType[] = ["bamboo", "sakura", "kraft", "cloud"];
    const cur = selected?.washiTape || "bamboo";
    const nextIndex = (tapes.indexOf(cur as WashiTapeType) + 1) % tapes.length;
    commit({ washiTape: tapes[nextIndex] });
  }, [selected?.washiTape, commit]);

  const handleCycleStamp = useCallback(() => {
    const stamps: StampType[] = ["done", "great", "pass", "fast", "super"];
    const cur = selected?.stamp;
    const nextStamp = !cur
      ? "done"
      : stamps[(stamps.indexOf(cur as StampType) + 1) % stamps.length];
    commit({ stamp: nextStamp });
  }, [selected?.stamp, commit]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachImage = useCallback(
    async (file: File, pasted = false) => {
      const date = viewDateRef.current;
      const storedPath = await saveJournalAttachment(file, createId("att-file"));
      const att: Attachment = {
        id: createId("att"),
        name: file.name || (pasted ? `pasted-${Date.now()}.png` : ""),
        path: storedPath,
        type: file.type,
        size: file.size,
        createdAt: new Date().toISOString(),
      };
      // 图片读取期间用户可能继续写作或翻页，始终合并到开始上传时那一天的最新内容。
      let latest: JournalEntry | undefined;
      for (const e of latestJournalRef.current) {
        if (e.isDaily && e.date === date) latest = e;
      }
      const base: JournalEntry =
        latest ||
        ({
          id: createId("journal"),
          linkKey: date,
          title: date,
          content: "",
          date,
          isDaily: true,
          createdAt: Date.now(),
        } as JournalEntry);
      const hasPendingDraft = viewDateRef.current === date && draftDirtyRef.current;
      if (hasPendingDraft) {
        draftDirtyRef.current = false;
        setDraftDirty(false);
      }
      saveJournal({
        ...base,
        content: hasPendingDraft ? draftContentRef.current : base.content,
        attachments: [...(base.attachments || []), att],
        updatedAt: Date.now(),
      });
    },
    [saveJournal],
  );

  const handlePickImage = useCallback(() => fileInputRef.current?.click(), []);

  const handleFileChosen = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      e.target.value = "";
      if (!file.type.startsWith("image/")) return;
      await attachImage(file);
    },
    [attachImage],
  );

  const handleImagePaste = useCallback(
    async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith("image/")) {
          e.preventDefault();
          const file = items[i].getAsFile();
          if (!file) continue;
          await attachImage(file, true);
          break;
        }
      }
    },
    [attachImage],
  );

  const handleRemoveImage = useCallback(
    (attId: string) => {
      const existing = selected?.attachments || [];
      const removed = existing.find((attachment) => attachment.id === attId);
      commit({ attachments: existing.filter((a) => a.id !== attId) });
      if (removed) void deleteJournalAttachment(removed.path);
    },
    [commit, selected?.attachments],
  );

  const handleContentChange = (v: string) => {
    draftDirtyRef.current = true;
    setDraftDirty(true);
    draftContentRef.current = v;
    setDraftContent(v);
  };

  const navigateToDate = useCallback(
    (date: string) => {
      flushDraft();
      setCurrentDate(date);
    },
    [flushDraft],
  );

  const handleMoodPick = useCallback(
    (emoji: string) => {
      commit({ mood: selected?.mood === emoji ? undefined : emoji });
    },
    [commit, selected?.mood],
  );

  const shiftDate = (delta: number) => {
    const [y, m, d] = currentDate.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + delta);
    navigateToDate(getLocalDateString(dt));
  };
  const goToday = () => navigateToDate(today);

  const insertLine = (text: string) => {
    const next = draftContent ? `${draftContent}\n${text}` : text;
    handleContentChange(next);
  };

  const viewFocus = useMemo(
    () => pomodoroStatsOn(pomodoroLogs, viewDate),
    [pomodoroLogs, viewDate],
  );

  const dailyFocusSummaries = useMemo(
    () => getDailyTaskPomodoroSummaries(viewDate, pomodoroLogs as any),
    [pomodoroLogs, viewDate],
  );

  const viewDone = useMemo(
    () => completedTasks.filter((task) => taskCompletedOn(task, viewDate)),
    [completedTasks, viewDate],
  );

  // 温柔的 AI 评语
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const generateAiComment = useCallback(async () => {
    if (!aiConfig || !canUseAI(aiConfig)) {
      setAiError(j.needApiKey || "请先在设置中配置 AI API Key");
      return;
    }
    if (!draftContent.trim()) {
      setAiError(j.emptyContent || "先写点什么，AI 才好回应你～");
      return;
    }
    setAiLoading(true);
    setAiError(null);
    try {
      const lang = locale === "zh-CN" ? "简体中文" : "English";
      const custom = aiConfig?.journalCommentPrompt?.trim();
      const system = custom ? custom.replace(/\$\{lang\}/g, lang) : buildDefaultCommentPrompt(lang);
      const result = await callAI(aiConfig, system, `这是用户今天的日记：\n${draftContent}`);
      if (result) commit({ aiComment: result });
    } catch (e: any) {
      setAiError(
        e?.message === "API_KEY_MISSING"
          ? j.needApiKey || "请先配置 AI Key"
          : j.aiError || "AI 回应失败，请稍后再试",
      );
    } finally {
      setAiLoading(false);
    }
  }, [aiConfig, draftContent, commit, locale, j]);

  // 导出
  const entryToMarkdown = useCallback((entry: JournalEntry): string => {
    const lines: string[] = [];
    lines.push(`# ${entry.title}`);
    lines.push(`日期：${entry.date}`);
    if (entry.mood) lines.push(`心情：${entry.mood}`);
    lines.push("");
    if (entry.content.trim()) lines.push(entry.content);
    if ((entry.attachments?.length ?? 0) > 0) {
      lines.push("");
      for (const att of entry.attachments!) {
        lines.push(`![${att.name}](${att.path})`);
      }
    }
    if (entry.aiComment) {
      lines.push("");
      lines.push("---");
      lines.push(entry.aiComment);
    }
    return lines.join("\n");
  }, []);

  const downloadMarkdown = useCallback((filename: string, content: string) => {
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, []);

  const handleExportCurrent = useCallback(() => {
    const entry = selected || dailyEntryMap.get(currentDate);
    if (!entry) return;
    const md = entryToMarkdown(entry);
    downloadMarkdown(`journal-${currentDate}.md`, md);
  }, [selected, currentDate, dailyEntryMap, entryToMarkdown, downloadMarkdown]);

  const handleExportAll = useCallback(() => {
    const dailies = journal
      .filter((e) => e.isDaily)
      .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
    const parts = dailies.map(entryToMarkdown);
    const md = parts.join("\n\n---\n\n");
    downloadMarkdown(`tongyun-journal-all-${today}.md`, md);
  }, [journal, entryToMarkdown, downloadMarkdown, today]);

  const [flipTick, setFlipTick] = useState(0);
  const prevFlipDate = useRef(currentDate);
  useEffect(() => {
    if (prevFlipDate.current === currentDate) return;
    prevFlipDate.current = currentDate;
    setFlipTick((n) => n + 1);
  }, [currentDate]);

  // 顶部日期滑条：过去 60 天 ~ 未来 7 天
  const dateStrip = useMemo(() => {
    const days: string[] = [];
    const start = new Date(today + "T00:00:00");
    start.setDate(start.getDate() - 60);
    const end = new Date(today + "T00:00:00");
    end.setDate(end.getDate() + 7);
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      days.push(getLocalDateString(d));
    }
    return days;
  }, [today]);

  const stripStart = dateStrip[0];
  const stripEnd = dateStrip[dateStrip.length - 1];

  // 搜索过滤：匹配日记正文或标签
  const debouncedSearch = useDebouncedValue(search, 200);
  const searchMatchedDates = useMemo(() => {
    if (!debouncedSearch.trim()) return null;
    const matched = new Set<string>();
    journal.forEach((e) => {
      if (!e.isDaily) return;
      const haystack = [e.content || "", ...extractJournalTags(e.content)].join(" ");
      if (matchesSearch(haystack, debouncedSearch)) matched.add(e.date);
    });
    return matched;
  }, [journal, debouncedSearch]);

  const searchMatchCount = searchMatchedDates?.size ?? 0;

  const visibleDateStrip = useMemo(() => {
    let days = dateStrip;
    if (activeTag) {
      const tagged = new Set(
        journal
          .filter((e) => e.isDaily && extractJournalTags(e.content || "").includes(activeTag))
          .map((e) => e.date),
      );
      days = days.filter((ds) => tagged.has(ds));
    }
    if (!searchMatchedDates) return days;
    return days.filter((ds) => searchMatchedDates.has(ds));
  }, [dateStrip, searchMatchedDates, activeTag, journal]);

  const earliestDaily = useMemo(() => {
    let min: string | null = null;
    for (const e of journal) {
      if (!e.isDaily) continue;
      if (!min || e.date < min) min = e.date;
    }
    return min;
  }, [journal]);

  const jumpEarlier = () => {
    if (earliestDaily && earliestDaily < stripStart) {
      navigateToDate(earliestDaily);
      return;
    }
    const base = currentDate < stripStart ? currentDate : stripStart;
    const [y, m, d] = base.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() - 1);
    navigateToDate(getLocalDateString(dt));
  };

  const jumpLater = () => {
    const base = currentDate > stripEnd ? currentDate : stripEnd;
    const [y, m, d] = base.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + 1);
    navigateToDate(getLocalDateString(dt));
  };

  // 只滚动日期滑条本身，避免带动外层页面。首次打开直接定位到选中日期。
  const centerDateStrip = useCallback((behavior: ScrollBehavior) => {
    const strip = stripRef.current;
    if (!strip) return;
    const active = activeDateRef.current;
    if (!active) {
      strip.scrollTo({ left: 0, behavior: "instant" });
      return;
    }
    const sr = strip.getBoundingClientRect();
    const ar = active.getBoundingClientRect();
    const left =
      strip.scrollLeft + ar.left - sr.left - strip.clientLeft - (strip.clientWidth - ar.width) / 2;
    strip.scrollTo({ left: Math.max(0, left), behavior });
  }, []);

  const previousStripDate = useRef<string | null>(null);
  useLayoutEffect(() => {
    const changedDate =
      previousStripDate.current !== null && previousStripDate.current !== currentDate;
    previousStripDate.current = currentDate;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    centerDateStrip(changedDate && !reducedMotion ? "smooth" : "instant");
  }, [currentDate, debouncedSearch, activeTag, centerDateStrip]);

  useEffect(() => {
    const strip = stripRef.current;
    if (!strip || typeof ResizeObserver === "undefined") return;
    let width = strip.clientWidth;
    const observer = new ResizeObserver(() => {
      if (strip.clientWidth === width) return;
      width = strip.clientWidth;
      centerDateStrip("instant");
    });
    observer.observe(strip);
    return () => observer.disconnect();
  }, [centerDateStrip]);

  // 全部日记中出现过的标签（去重排序），用于标签筛选
  const allTags = useMemo(() => {
    const set = new Set<string>();
    journal.forEach((e) => {
      if (e.isDaily) extractJournalTags(e.content).forEach((tag) => set.add(tag));
    });
    return [...set].sort((a, b) => a.localeCompare(b, locale === "zh-CN" ? "zh" : "en"));
  }, [journal, locale]);

  const viewTasks = useMemo(
    () => tasks.filter((task) => task.dueDate === viewDate),
    [tasks, viewDate],
  );

  const tags = useMemo(() => extractJournalTags(draftContent), [draftContent]);

  // 农历（装饰，动态加载 lunar-javascript，失败则忽略）
  const [lunarText, setLunarText] = useState("");
  useEffect(() => {
    let cancelled = false;
    import("lunar-javascript")
      .then((mod: any) => {
        try {
          const Solar = mod.Solar || (mod.default && mod.default.Solar);
          if (!Solar) return;
          const d = new Date(currentDate + "T00:00:00");
          const lunar = Solar.fromDate(d).getLunar();
          if (!cancelled) setLunarText(`${lunar.getMonthInChinese()}月${lunar.getDayInChinese()}`);
        } catch {
          /* ignore */
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentDate]);

  const weekdayNames =
    locale === "zh-CN"
      ? ["日", "一", "二", "三", "四", "五", "六"]
      : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const fmtDate = (ds: string) => {
    const [y, m, d] = ds.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    const wd = weekdayNames[dt.getDay()];
    return locale === "zh-CN"
      ? { big: `${m}月${d}日`, small: `星期${wd}${lunarText ? " · 农历" + lunarText : ""}` }
      : { big: `${m}/${d}`, small: `${wd}${lunarText ? " · " + lunarText : ""}` };
  };
  const headerDate = fmtDate(currentDate);
  const isFuture = currentDate > today;
  const isToday = currentDate === today;

  // 编辑器主体（纯文字书写，无 Markdown 噪声；工具合并单行，让出最大写作区）
  const editorInner = (
    <>
      <div
        className="flex items-center gap-1 flex-wrap flex-shrink-0"
        data-testid="journal-toolbar"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleFileChosen}
        />
        <button
          type="button"
          onClick={handlePickImage}
          className="flex items-center gap-1 text-[11px] font-semibold px-1.5 py-1 rounded-lg whitespace-nowrap border border-[#EFEBE4] text-slate-500 hover:text-[#4D7C5D] hover:border-[#4D7C5D] hover:bg-[#F0F5F1] cursor-pointer transition-colors dark:border-[#3A3A3A] dark:text-slate-400 dark:hover:text-[#6FAD84] dark:hover:border-[#6FAD84] dark:hover:bg-[#232924]"
          title={j.addImage}
        >
          <Camera className="w-3 h-3" />
          {j.addImage}
        </button>
        <button
          type="button"
          onClick={handleCycleTape}
          className="flex items-center gap-1 text-[11px] font-semibold px-1.5 py-1 rounded-lg whitespace-nowrap border border-[#EFEBE4] text-slate-500 hover:text-[#8B6E3C] hover:border-[#8B6E3C] hover:bg-[#FAF7F0] cursor-pointer transition-colors dark:border-[#3A3A3A] dark:text-slate-400 dark:hover:text-[#CBB182] dark:hover:border-[#CBB182] dark:hover:bg-[#282520]"
          title="切换和纸胶带风格"
        >
          <Bookmark className="w-3 h-3" />
          胶带:{" "}
          {{ bamboo: "青竹", sakura: "落樱", kraft: "牛皮", cloud: "暮云" }[
            (selected?.washiTape || "bamboo") as WashiTapeType
          ] || "青竹"}
        </button>
        <button
          type="button"
          onClick={handleCycleStamp}
          className="flex items-center gap-1 text-[11px] font-semibold px-1.5 py-1 rounded-lg whitespace-nowrap border border-[#EFEBE4] text-slate-500 hover:text-[#A33A2C] hover:border-[#A33A2C] hover:bg-[#FDF2F0] cursor-pointer transition-colors dark:border-[#3A3A3A] dark:text-slate-400 dark:hover:text-[#E57373] dark:hover:border-[#E57373] dark:hover:bg-[#2C1E20]"
          title="加盖复古印章"
        >
          <span className="font-serif font-bold text-[9px]">印</span>
          {selected?.stamp
            ? `印章: ${STAMP_PRESETS[selected.stamp as StampType]?.label || selected.stamp}`
            : "盖章"}
        </button>
        <select
          value=""
          aria-label={locale === "en" ? "Journal template" : "日记模板"}
          title={locale === "en" ? "Journal template" : "插入日记模板"}
          className="text-[11px] font-semibold px-1.5 py-1 rounded-lg whitespace-nowrap border border-[#EFEBE4] dark:border-[#3A3A3A] bg-transparent text-slate-600 dark:text-slate-300 hover:border-[#4D7C5D] dark:hover:border-[#6FAD84] cursor-pointer transition-colors"
          onChange={(event) => {
            const template = JOURNAL_TEMPLATES.find((item) => item.id === event.target.value);
            if (!template?.content) return;
            const current = draftContentRef.current;
            const next = current.trim()
              ? `${current.trimEnd()}\n\n${template.content}`
              : template.content;
            setDraftContent(next);
            draftContentRef.current = next;
            commit({ content: next, templateId: template.id });
          }}
        >
          <option value="" disabled>
            {locale === "en" ? "Insert template" : "插入模板"}
          </option>
          {JOURNAL_TEMPLATES.filter((item) => item.content).map((item) => (
            <option value={item.id} key={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => setShowPostcardModal(true)}
          className="flex items-center gap-1 text-[11px] font-bold px-1.5 py-1 rounded-lg whitespace-nowrap text-[#8B6E3C] dark:text-[#D4A373] bg-[#FAF3E0] dark:bg-[#2D281E] border border-[#EFE2C5] dark:border-[#423825] hover:bg-[#F3E9CD] dark:hover:bg-[#383124] cursor-pointer transition-colors shadow-2xs"
          title="生成今日手账明信片并导出分享"
        >
          <Camera className="w-3 h-3" />
          <span>生成明信片</span>
        </button>

        {selected &&
          (confirmDelete ? (
            <div className="ml-auto flex items-center gap-1.5">
              <span className="text-[10px] text-[#A34E36]">{j.confirmDelete || "确定删除？"}</span>
              <button
                onClick={() => {
                  onDelete(selected.id);
                  setConfirmDelete(false);
                }}
                className="text-[10px] font-semibold px-1.5 py-1 rounded-lg whitespace-nowrap bg-[#A34E36] text-white hover:bg-[#8A4029] cursor-pointer transition-colors"
              >
                {j.delete}
              </button>
              <button
                onClick={() => setConfirmDelete(false)}
                className="text-[10px] px-1.5 py-1 rounded-lg whitespace-nowrap border border-[#EFEBE4] text-slate-500 hover:bg-[#FAF8F5] cursor-pointer transition-colors"
              >
                {j.cancel || "取消"}
              </button>
            </div>
          ) : (
            <button
              onClick={() => setConfirmDelete(true)}
              className="ml-auto p-1.5 rounded-lg text-slate-300 hover:text-[#A34E36] hover:bg-[#FCF2F0] cursor-pointer transition-colors"
              title={j.delete}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          ))}
      </div>

      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <span
              key={tag}
              className="text-[10px] text-[#8B6E3C] bg-[#8B6E3C]/10 rounded-full px-2 py-0.5 font-medium"
            >
              #{tag}
            </span>
          ))}
        </div>
      )}

      {showPrompt && (
        <div className="rounded-lg bg-[#FAF7F0] dark:bg-[#23252B] border border-[#EFE8D8] dark:border-[#383A42] text-xs shadow-sm overflow-hidden flex-shrink-0">
          {/* 紧凑条头部 */}
          <div className="flex items-center gap-1.5 px-2.5 py-1">
            <Lightbulb className="w-3 h-3 text-[#D4A373] flex-shrink-0" />
            <span className="font-bold text-[#8B6E3C] dark:text-[#CBB182] text-[10px] flex-shrink-0">
              走心微问
            </span>
            <button
              type="button"
              onClick={() => setPromptExpanded((v) => !v)}
              className="flex-1 text-left text-[10px] text-slate-500 dark:text-slate-400 truncate cursor-pointer hover:text-slate-700 dark:hover:text-slate-200"
              title={promptExpanded ? "收起" : "展开问题"}
            >
              {promptExpanded ? "▲ " : "▼ "}
              {dailyPrompt.question.slice(0, 30)}
              {dailyPrompt.question.length > 30 ? "…" : ""}
            </button>
            <button
              type="button"
              onClick={() => setPromptOffset((p) => p + 1)}
              className="text-[10px] text-slate-400 hover:text-[#4D7C5D] dark:hover:text-[#78C496] cursor-pointer flex-shrink-0"
              title="换一个问题"
            >
              ↻
            </button>
            <button
              type="button"
              onClick={handleInsertPrompt}
              className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-[#4D7C5D] text-white hover:bg-[#3F684C] cursor-pointer transition-colors flex-shrink-0"
            >
              写入
            </button>
            <button
              type="button"
              onClick={() => setShowPrompt(false)}
              className="text-[10px] text-slate-300 hover:text-slate-500 cursor-pointer flex-shrink-0"
              title="收起"
            >
              ✕
            </button>
          </div>
          {/* 展开后显示完整问题与提示 */}
          {promptExpanded && (
            <div className="px-2.5 pb-2 pt-0 border-t border-[#EFE8D8] dark:border-[#383A42]">
              <p className="text-slate-700 dark:text-slate-300 font-medium text-[12px] leading-snug mt-1.5">
                {dailyPrompt.question}
              </p>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 italic mt-0.5">
                {dailyPrompt.hint}
              </p>
            </div>
          )}
        </div>
      )}

      <textarea
        ref={textareaRef}
        value={draftContent}
        onChange={(e) => handleContentChange(e.target.value)}
        onBlur={flushDraft}
        onPaste={handleImagePaste}
        placeholder={j.diaryPlaceholder || "写点什么，记下今天…"}
        className="flex-grow shrink-0 min-h-[12rem] w-full resize-none [--journal-line:#EADFC9] dark:[--journal-line:#383A42] rounded-xl text-[15px] text-slate-700 dark:text-slate-200 font-serif focus:outline-none custom-scrollbar bg-transparent border-transparent"
        style={{
          padding: "6px 16px 16px 16px",
          lineHeight: "32px",
          backgroundImage: "linear-gradient(transparent 31px, var(--journal-line) 31px)",
          backgroundSize: "100% 32px",
          backgroundPosition: "0 0",
          backgroundAttachment: "local",
        }}
        spellCheck={false}
      />

      {(selected?.attachments?.length ?? 0) > 0 && (
        <div className="flex flex-wrap gap-4 py-2 px-1 flex-shrink-0">
          {selected!.attachments!.map((att, idx) => (
            <div key={att.id} className="relative group">
              <PolaroidCard
                imageSrc={journalAttachmentSrc(att.path)}
                caption={att.name.replace(/\.[^/.]+$/, "")}
                date={currentDate}
                rotateDeg={idx % 2 === 0 ? -2 : 2}
                className="w-44"
              />
              <button
                onClick={() => handleRemoveImage(att.id)}
                className="absolute top-1 right-1 w-6 h-6 flex items-center justify-center rounded-full bg-red-500 text-white opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer shadow-md hover:bg-red-600 z-20"
                title="删除照片"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-lg border border-[#E4EEE6] dark:border-[#33353A] overflow-hidden flex-shrink-0">
        {/* 暖评窄条头部 */}
        <div className="flex items-center gap-1.5 px-2.5 py-1.5 bg-gradient-to-r from-[#F0F5F1] to-[#FCEFF4] dark:from-[#232924] dark:to-[#2B2125]">
          <Sparkles className="w-3 h-3 text-[#E8A0BF] dark:text-[#E8A0BF]/80 flex-shrink-0" />
          <span className="text-[10px] font-bold text-[#E8A0BF] dark:text-[#E8A0BF]/80 flex-shrink-0">
            {j.aiCommentTitle || "暖评"}
          </span>
          {selected?.aiComment ? (
            <>
              <span className="flex-1 text-[10px] text-slate-500 dark:text-slate-400 truncate">
                {warmExpanded
                  ? ""
                  : selected.aiComment.slice(0, 25) + (selected.aiComment.length > 25 ? "…" : "")}
              </span>
              <button
                onClick={() => setWarmExpanded((v) => !v)}
                className="text-[10px] text-slate-400 hover:text-slate-600 cursor-pointer flex-shrink-0"
              >
                {warmExpanded ? "收起 ▲" : "展开 ▼"}
              </button>
              <button
                onClick={generateAiComment}
                disabled={aiLoading}
                className="text-[10px] text-[#4D7C5D] dark:text-[#6FAD84] hover:underline disabled:opacity-40 cursor-pointer flex-shrink-0"
              >
                {aiLoading ? "..." : j.regenerate || "重新生成"}
              </button>
            </>
          ) : (
            <>
              <span className="flex-1 text-[10px] text-slate-400 dark:text-slate-500 italic truncate">
                {aiLoading ? j.aiThinking || "正在写暖评..." : "写完今天，点右侧按钮收下暖评"}
              </span>
              <button
                onClick={() => {
                  setWarmExpanded(true);
                  generateAiComment();
                }}
                disabled={aiLoading}
                className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-[#E8A0BF]/20 border border-[#E8A0BF]/40 text-[#C07090] dark:text-[#E8A0BF] hover:bg-[#E8A0BF]/30 transition-colors cursor-pointer disabled:opacity-40 flex items-center gap-1 flex-shrink-0"
              >
                <Sparkles className="w-2.5 h-2.5" />
                {j.aiGenerate
                  ? j.aiGenerate.replace("完成今天，收下今天的暖评", "完成今天")
                  : "完成今天"}
              </button>
            </>
          )}
          {aiError && <span className="text-[10px] text-red-500 flex-shrink-0">{aiError}</span>}
        </div>
        {/* 展开后显示内容 */}
        {warmExpanded && selected?.aiComment && (
          <div className="px-3 py-2 bg-gradient-to-br from-[#F0F5F1] to-[#FCEFF4] dark:from-[#232924] dark:to-[#2B2125] border-t border-[#E4EEE6] dark:border-[#33353A]">
            <p className="text-[13px] leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
              {selected.aiComment}
            </p>
          </div>
        )}
      </div>
      {selected && (
        <div className="flex items-center justify-end gap-3 flex-shrink-0 text-[10px] text-slate-400 text-right">
          {selected.stamp && (
            <div
              data-testid="journal-stamp"
              className="mr-auto py-1 pointer-events-none opacity-90"
            >
              <VintageStamp type={selected.stamp} size="sm" />
            </div>
          )}
          <span>
            {j.updatedAt}{" "}
            {new Date(selected.updatedAt).toLocaleString([], {
              month: "2-digit",
              day: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
        </div>
      )}
    </>
  );

  return (
    <div className="flex flex-col gap-2 h-full min-h-0">
      {/* 顶部：日期滑条 + 工具 */}
      <header
        data-testid="journal-date-header"
        className="flex items-center gap-2 flex-shrink-0 max-[900px]:flex-wrap"
      >
        <button
          onClick={() => onToggleAddTodo(!addTodoEnabled)}
          className={`flex items-center gap-1.5 flex-shrink-0 whitespace-nowrap text-[11px] font-bold rounded-xl px-2 py-1.5 cursor-pointer transition-colors border ${
            addTodoEnabled
              ? "text-white bg-[#4D7C5D] hover:bg-[#3F684C] border-[#4D7C5D]"
              : "text-[#4D7C5D] bg-[#F0F5F1] hover:bg-[#E4EEE6] border border-[#C4D7B2] dark:border-[#2D3A31] dark:text-[#78C496] dark:bg-[#1E2620] dark:hover:bg-[#253328]"
          }`}
          title={j.addTodoHint || "开启后，每一天的日记都会加入当日待办"}
        >
          <ListChecks className="w-3.5 h-3.5 max-[1100px]:hidden" />
          {addTodoEnabled ? "✓ " : ""}
          {j.addTodo}
        </button>

        <button
          type="button"
          onClick={() => setShowMoodCanvas(true)}
          className="flex items-center gap-1.5 flex-shrink-0 whitespace-nowrap text-[11px] font-bold rounded-xl px-2 py-1.5 cursor-pointer transition-colors border border-[#DEEAE2] dark:border-[#2D3A31] text-[#4D7C5D] dark:text-[#78C496] bg-[#F0F5F1] dark:bg-[#1E2620] hover:bg-[#E4EEE6] dark:hover:bg-[#253328]"
          title="查看年度情绪像素色块画卷 (Year in Pixels)"
        >
          <Sparkles className="w-3.5 h-3.5 max-[1100px]:hidden" />
          <span>情绪画卷</span>
        </button>

        <div
          ref={stripRef}
          data-testid="journal-date-strip"
          className="flex-1 min-w-0 overflow-x-auto overflow-y-hidden custom-scrollbar flex items-stretch gap-1 pb-1 max-[900px]:order-last max-[900px]:basis-full"
        >
          <button
            type="button"
            onClick={jumpEarlier}
            className="flex-shrink-0 px-2 py-1 rounded-xl text-[10px] font-bold text-slate-400 dark:text-slate-400 border border-[#EFEBE4] dark:border-[#282A30] bg-white dark:bg-[#16171B] hover:bg-[#FAF8F5] dark:hover:bg-[#202228] hover:text-[#4D7C5D] dark:hover:text-[#78C496] cursor-pointer"
            title={j.jumpEarlier || "更早"}
          >
            ‹ {j.jumpEarlier || "更早"}
          </button>
          {(currentDate < stripStart || currentDate > stripEnd) && (
            <button
              type="button"
              ref={activeDateRef}
              onClick={() => {}}
              className="flex-shrink-0 flex flex-col justify-center items-center gap-0.5 min-h-[46px] px-1.5 py-1 rounded-xl bg-[#4D7C5D] text-white border border-[#4D7C5D]"
              title={currentDate}
            >
              <span className="text-[11px] font-bold leading-none">
                {(() => {
                  const [, m, d] = currentDate.split("-");
                  return `${Number(m)}/${Number(d)}`;
                })()}
              </span>
              <span className="text-[9px] mt-0.5 leading-none">{j.outsideStrip || "滑条外"}</span>
            </button>
          )}
          {visibleDateStrip.map((ds) => {
            const [y, m, d] = ds.split("-").map(Number);
            const wd = weekdayNames[new Date(y, m - 1, d).getDay()];
            const entry = dailyEntryMap.get(ds);
            const has = !!entry && !!(entry.content?.trim() || entry.mood);
            const active = ds === currentDate;
            return (
              <button
                key={ds}
                ref={active ? activeDateRef : undefined}
                onClick={() => navigateToDate(ds)}
                className={`flex-shrink-0 flex flex-col justify-center items-center gap-0.5 min-h-[46px] min-w-[44px] px-1.5 py-1 rounded-xl transition-colors cursor-pointer border ${
                  active
                    ? "bg-[#4D7C5D] text-white border-[#4D7C5D]"
                    : has
                      ? "bg-[#F0F5F1] dark:bg-[#1F2C23] text-[#4D7C5D] dark:text-[#78C496] border-[#C4D7B2] dark:border-[#2D4534] hover:bg-[#E4EEE6] dark:hover:bg-[#26372B]"
                      : "bg-white dark:bg-[#16171B] text-slate-400 dark:text-slate-400 border-[#EFEBE4] dark:border-[#282A30] hover:bg-[#FAF8F5] dark:hover:bg-[#202228]"
                }`}
                title={ds}
              >
                <span className="block shrink-0 whitespace-nowrap text-[11px] font-bold !leading-[16px]">
                  {m}/{d}
                </span>
                <span className="flex shrink-0 items-center justify-center gap-1 h-[16px]">
                  <span className="block text-[10px] !leading-[16px]">{wd}</span>
                  {entry?.mood ? (
                    <span className="flex shrink-0 items-center justify-center text-[12px] !leading-[16px]">
                      {entry.mood}
                    </span>
                  ) : has ? (
                    <span
                      data-testid="journal-date-dot"
                      className={`block shrink-0 w-1.5 h-1.5 rounded-full ${active ? "bg-white" : "bg-[#4D7C5D] dark:bg-[#78C496]"}`}
                    />
                  ) : null}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={jumpLater}
            className="flex-shrink-0 px-2 py-1 rounded-xl text-[10px] font-bold text-slate-400 dark:text-slate-400 border border-[#EFEBE4] dark:border-[#282A30] bg-white dark:bg-[#16171B] hover:bg-[#FAF8F5] dark:hover:bg-[#202228] hover:text-[#4D7C5D] dark:hover:text-[#78C496] cursor-pointer"
            title={j.jumpLater || "更晚"}
          >
            {j.jumpLater || "更晚"} ›
          </button>
        </div>

        <div className="ml-auto flex items-center gap-1 flex-shrink-0 relative max-[480px]:ml-0 max-[480px]:w-full">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={locale === "zh-CN" ? "搜索日记" : j.search}
              aria-label={j.search}
              title={j.search}
              className={`w-[112px] bg-white dark:bg-[#16171B] border border-[#EFEBE4] dark:border-[#282A30] pl-7 ${search.trim() ? "!w-[144px] pr-10" : "pr-2"} py-1.5 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-[#4D7C5D] dark:focus:border-[#78C496]`}
            />
            {search.trim() && (
              <>
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-8 top-1/2 -translate-y-1/2 text-[10px] text-slate-300 hover:text-slate-500 cursor-pointer"
                >
                  ×
                </button>
                <span
                  className={`absolute right-1 top-1/2 -translate-y-1/2 text-[9px] font-bold rounded-full px-1.5 py-0.5 ${
                    searchMatchCount > 0
                      ? "bg-[#F0F5F1] dark:bg-[#1F2C23] text-[#4D7C5D] dark:text-[#78C496]"
                      : "bg-red-50 dark:bg-[#381E20] text-red-400 dark:text-red-300"
                  }`}
                >
                  {searchMatchCount}
                </span>
              </>
            )}
          </div>
          {allTags.length > 0 && (
            <div className="relative">
              <button
                onClick={() => setTagOpen((v) => !v)}
                className={`w-8 h-8 flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  tagOpen || activeTag
                    ? "border-[#8B6E3C] dark:border-[#CBB182] text-[#8B6E3C] dark:text-[#CBB182] bg-[#8B6E3C]/10 dark:bg-[#CBB182]/10"
                    : "border-[#EFEBE4] dark:border-[#282A30] text-slate-500 dark:text-slate-400 hover:bg-[#FAF8F5] dark:hover:bg-[#202228]"
                }`}
                title={j.tags}
              >
                <TagIcon className="w-3.5 h-3.5" />
              </button>
              {tagOpen && (
                <div className="absolute right-0 top-10 z-20 w-56 bg-white dark:bg-[#1C1D21] border border-[#EFEBE4] dark:border-[#282A30] rounded-xl shadow-lg p-3 space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {allTags.map((tag) => (
                      <button
                        key={tag}
                        onClick={() => setActiveTag((prev) => (prev === tag ? null : tag))}
                        className={`text-[10px] rounded-full px-2 py-0.5 font-medium transition-colors cursor-pointer border ${
                          activeTag === tag
                            ? "bg-[#8B6E3C] text-white border-[#8B6E3C]"
                            : "text-[#8B6E3C] dark:text-[#CBB182] bg-[#8B6E3C]/10 dark:bg-[#CBB182]/10 border-transparent hover:bg-[#8B6E3C]/20"
                        }`}
                      >
                        #{tag}
                      </button>
                    ))}
                  </div>
                  {activeTag && (
                    <button
                      onClick={() => setActiveTag(null)}
                      className="text-[10px] text-slate-400 hover:text-slate-600"
                    >
                      {j.clearTag} ✕
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          <button
            onClick={handleExportCurrent}
            className="w-8 h-8 flex items-center justify-center rounded-lg border border-[#EFEBE4] dark:border-[#282A30] text-slate-500 dark:text-slate-400 hover:bg-[#FAF8F5] dark:hover:bg-[#202228] hover:text-[#4D7C5D] dark:hover:text-[#78C496] cursor-pointer transition-colors"
            title={j.exportCurrent}
          >
            <span className="text-[10px] font-bold">↓1</span>
          </button>
          <button
            onClick={handleExportAll}
            className="w-8 h-8 flex items-center justify-center rounded-lg border border-[#EFEBE4] dark:border-[#282A30] text-slate-500 dark:text-slate-400 hover:bg-[#FAF8F5] dark:hover:bg-[#202228] hover:text-[#4D7C5D] dark:hover:text-[#78C496] cursor-pointer transition-colors"
            title={j.exportAll}
          >
            <span className="text-[10px] font-bold">↓*</span>
          </button>
          <button
            onClick={goToday}
            className="w-8 h-8 flex items-center justify-center rounded-lg bg-[#4D7C5D] hover:bg-[#3F684C] text-white cursor-pointer transition-colors"
            title={j.goToday || "今天"}
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* 主体：日记本 + 右侧关联 */}
      <div className="flex flex-grow min-h-0 gap-4 max-[900px]:flex-col max-[900px]:overflow-y-auto custom-scrollbar">
        <section className="flex-grow min-w-0 flex flex-col gap-3 max-[900px]:shrink-0 max-[900px]:min-h-[500px]">
          <div className="flex-grow min-h-0 flex flex-col rounded-2xl overflow-hidden bg-[#FCFBF7] dark:bg-[#1C1D21] shadow-[0_2px_14px_rgba(120,100,70,0.10)] dark:shadow-none border border-[#ECE3D2] dark:border-[#383A42] relative">
            {/* 书脊 */}
            <div className="absolute left-0 top-0 bottom-0 w-2 bg-gradient-to-b from-[#EFE7D6] via-[#E7DCC6] to-[#EFE7D6] dark:from-[#25272D] dark:via-[#1F2025] dark:to-[#25272D]" />
            <div className="absolute left-2 top-0 bottom-0 w-px bg-[#D9CDB4]/70 dark:bg-[#383A42]" />
            {/* 和纸胶带与复古印章装饰 */}
            <div className="absolute top-0 right-10 z-10 -rotate-1 pointer-events-none opacity-85">
              <WashiTape type={selected?.washiTape || "bamboo"} width="110px" />
            </div>
            <div
              key={`page-${currentDate}-${flipTick}`}
              className="pl-6 pr-5 py-3 flex flex-col gap-1.5 h-full min-h-0 overflow-y-auto overflow-x-hidden custom-scrollbar animate-fade-in-up"
            >
              {/* 页眉：日期翻页 + 心情同行紧凑排布，释放正文写作空间 */}
              <div className="flex items-center justify-between gap-2 flex-wrap flex-shrink-0 pb-1 border-b border-[#F0E8D8]/80 dark:border-[#2D2F36]">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => shiftDate(-1)}
                    className="w-7 h-7 flex items-center justify-center rounded-lg border border-[#E5D9C2] dark:border-[#383A42] text-[#8B6E3C] dark:text-[#CBB182] hover:bg-[#F3ECDF] dark:hover:bg-[#282A30] cursor-pointer transition-colors flex-shrink-0"
                    title={j.prevDay || "前一天"}
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <div className="flex items-baseline gap-2 min-w-0">
                    <span className="text-xl font-bold text-[#5A4A33] dark:text-[#EADFC9] font-serif tracking-tight whitespace-nowrap">
                      {headerDate.big}
                    </span>
                    <span className="text-[11px] text-[#9A8866] dark:text-[#A89878] truncate">
                      {headerDate.small}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => shiftDate(1)}
                    className="w-7 h-7 flex items-center justify-center rounded-lg border border-[#E5D9C2] dark:border-[#383A42] text-[#8B6E3C] dark:text-[#CBB182] hover:bg-[#F3ECDF] dark:hover:bg-[#282A30] cursor-pointer transition-colors flex-shrink-0"
                    title={j.nextDay || "后一天"}
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  {!isToday && (
                    <button
                      type="button"
                      onClick={goToday}
                      className="text-[10px] px-2 py-0.5 rounded-full bg-[#F0F5F1] dark:bg-[#1F2C23] text-[#4D7C5D] dark:text-[#78C496] hover:bg-[#E4EEE6] dark:hover:bg-[#283C2D] cursor-pointer border border-[#C4D7B2] dark:border-[#2D4534] flex-shrink-0"
                    >
                      {j.goToday}
                    </button>
                  )}
                  {isFuture && (
                    <span className="text-[10px] text-slate-400 whitespace-nowrap">
                      · {j.futureDay}
                    </span>
                  )}
                </div>
                <div
                  className="flex items-center gap-0.5 flex-shrink-0"
                  aria-label={j.mood || "今日心情"}
                >
                  {JOURNAL_MOODS.map((m) => {
                    const active = selected?.mood === m.emoji;
                    return (
                      <button
                        key={m.emoji}
                        type="button"
                        onClick={() => handleMoodPick(m.emoji)}
                        title={m.label}
                        className={`w-6 h-6 flex items-center justify-center rounded-full text-sm transition-all cursor-pointer border ${
                          active
                            ? "bg-[#F0F5F1] dark:bg-[#1F2C23] border-[#4D7C5D] dark:border-[#78C496] scale-110 shadow-sm"
                            : "bg-transparent border-transparent hover:bg-[#F3ECDF]/80 dark:hover:bg-[#282A30] opacity-60 hover:opacity-100"
                        }`}
                      >
                        {m.emoji}
                      </button>
                    );
                  })}
                </div>
              </div>

              {editorInner}
            </div>
          </div>
        </section>

        {/* 右：今日关联 */}
        <aside className="w-52 flex-shrink-0 flex flex-col gap-3 border-l border-[#EFEBE4] dark:border-[#282A30] pl-3 overflow-y-auto custom-scrollbar max-[900px]:w-full max-[900px]:border-l-0 max-[900px]:border-t max-[900px]:pl-0 max-[900px]:pt-3 max-[900px]:overflow-visible">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#4D7C5D] dark:text-[#78C496] mb-2">
              <ListChecks className="w-3.5 h-3.5" />
              {j.todayLinks}
            </div>
            <div className="text-[9px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
              {j.todayTasks}
            </div>
            <div className="space-y-1 mb-3">
              {viewTasks.length === 0 && (
                <div className="text-[11px] text-slate-300 dark:text-slate-600">{j.noTasks}</div>
              )}
              {viewTasks.map((task) => (
                <button
                  key={task.id}
                  onClick={() => insertLine(task.title)}
                  className="w-full text-left text-[11px] text-slate-600 dark:text-slate-300 bg-white dark:bg-[#16171B] border border-[#EFEBE4] dark:border-[#282A30] hover:border-[#4D7C5D] dark:hover:border-[#78C496] rounded-lg px-2 py-1.5 cursor-pointer transition-colors truncate"
                  title={task.title}
                >
                  {task.title}
                </button>
              ))}
            </div>
            <div className="text-[9px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
              {j.todayDone || "今日完成"}
            </div>
            <div className="space-y-1 mb-3">
              {viewDone.length === 0 && (
                <div className="text-[11px] text-slate-300 dark:text-slate-600">
                  {j.noDone || "今天还没有完成任务"}
                </div>
              )}
              {viewDone.slice(0, 8).map((task) => (
                <button
                  key={task.id}
                  onClick={() => insertLine(`✓ ${task.title}`)}
                  className="w-full text-left text-[11px] text-[#4D7C5D] dark:text-[#78C496] bg-[#F0F5F1] dark:bg-[#1F2C23] border border-[#C4D7B2]/60 dark:border-[#2D4534] hover:border-[#4D7C5D] dark:hover:border-[#78C496] rounded-lg px-2 py-1.5 cursor-pointer transition-colors truncate"
                  title={task.title}
                >
                  ✓ {task.title}
                </button>
              ))}
            </div>
            {viewFocus.count > 0 && (
              <button
                onClick={() =>
                  insertLine(`🍅 专注 ${viewFocus.minutes} 分钟（${viewFocus.count} 个番茄）`)
                }
                className="w-full text-left text-[11px] text-[#A64424] dark:text-[#E07A5F] bg-[#FBECE5] dark:bg-[#2D1F1C] border border-[#F6DCD2] dark:border-[#472E27] hover:border-[#E57C58] dark:hover:border-[#E07A5F] rounded-lg px-2 py-1.5 cursor-pointer transition-colors mt-2"
                title={j.insertFocus || "插入到日记"}
              >
                🍅 {j.todayFocus || "今日专注"}：{viewFocus.minutes} 分钟 · {viewFocus.count} 个番茄
              </button>
            )}

            {dailyFocusSummaries.length > 0 && (
              <div className="mt-2 pt-2 border-t border-[#EFEBE4] dark:border-[#33353A] space-y-1.5">
                <div className="flex items-center justify-between text-[9px] font-semibold text-slate-400 uppercase tracking-wider">
                  <span>{j.focusTasks || "今日专注任务"}</span>
                  <button
                    onClick={() => {
                      const lines = dailyFocusSummaries.map(
                        (s) => `🍅 ${s.taskTitle}（${s.count} 个番茄 · ${s.minutes} 分钟）`,
                      );
                      insertLine(lines.join("\n"));
                    }}
                    className="text-[9px] text-[#A64424] dark:text-[#E07A5F] hover:underline cursor-pointer"
                    title={j.insertAllFocus || "全部专注记录插入日记"}
                  >
                    {j.insertAllFocus || "全部插入"}
                  </button>
                </div>
                <div className="space-y-1">
                  {dailyFocusSummaries.map((s, idx) => (
                    <button
                      key={s.taskId || `untracked-${idx}`}
                      onClick={() =>
                        insertLine(`🍅 ${s.taskTitle}（${s.count} 个番茄 · ${s.minutes} 分钟）`)
                      }
                      className="w-full text-left text-[10.5px] text-[#A64424] dark:text-[#E07A5F] bg-[#FBECE5]/70 dark:bg-[#2D1F1C]/70 border border-[#F6DCD2]/80 dark:border-[#472E27]/80 hover:border-[#E57C58] dark:hover:border-[#E07A5F] rounded-lg px-2 py-1 cursor-pointer transition-colors flex items-center justify-between gap-1"
                      title={j.insertFocus || "点击插入到日记"}
                    >
                      <span className="truncate">🍅 {s.taskTitle}</span>
                      <span className="text-[9.5px] opacity-80 shrink-0 font-medium">
                        {s.count} 🍅 · {s.minutes}m
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 今日习惯 */}
          {habitsHook.habits.length > 0 && (
            <div>
              <div className="text-[9px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                {(t.habits as Record<string, string>)?.todayHabits || "今日习惯"}
              </div>
              <div className="space-y-1">
                {habitsHook.habits.map((h) => (
                  <button
                    key={h.id}
                    onClick={() => habitsHook.toggleHabit(h.id)}
                    className={`w-full text-left text-[11px] font-bold px-2 py-1.5 rounded-lg cursor-pointer transition-colors border flex items-center gap-1.5 ${
                      h.doneToday
                        ? "text-[#A34434] bg-[#FCF2F0] border-[#F5DFDB] dark:bg-[#3D2325] dark:border-[#422D30] dark:text-[#E06D53] line-through"
                        : "text-slate-600 bg-[#FAF8F5] hover:bg-white border-transparent dark:bg-[#24262B] dark:text-slate-300 dark:hover:bg-[#282A30]"
                    }`}
                  >
                    <span>{h.emoji}</span>
                    <span>{h.name}</span>
                    {h.doneToday && <span className="ml-auto text-[9px]">✓</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>

      <MoodPixelCanvas
        isOpen={showMoodCanvas}
        onClose={() => setShowMoodCanvas(false)}
        journal={journal}
        onSelectDate={(d) => navigateToDate(d)}
      />

      <JournalPostcardModal
        isOpen={showPostcardModal}
        onClose={() => setShowPostcardModal(false)}
        entry={selected || undefined}
        dateStr={currentDate}
        completedTasks={completedTasks}
        lunarText={lunarText}
      />
    </div>
  );
}
