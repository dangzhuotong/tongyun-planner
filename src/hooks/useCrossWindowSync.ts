import React, { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { subscribeDevSync } from "./useSync";
import { applySubtaskEdit, parseSubtaskEdit } from "../utils/subtaskSync";
import { parseTaskCompletion } from "../utils/taskCompletion";
import type { Task, JournalEntry, Locale } from "../types";
import type { useTasks } from "./useTasks";
import type { usePomodoro } from "./usePomodoro";
import type { useStickyNotes } from "./useStickyNotes";
import type { useWidget } from "./useWidget";
import type { useCustomization } from "./useCustomization";

interface Handlers {
  tasksHook: ReturnType<typeof useTasks>;
  pomodoroHook: ReturnType<typeof usePomodoro>;
  notesHook: ReturnType<typeof useStickyNotes>;
  countdownHook: { setCountdowns: (v: any[]) => void };
  customizationHook: ReturnType<typeof useCustomization>;
  widgetHook: ReturnType<typeof useWidget>;
  setLocale: (locale: Locale) => void;
}

export function useCrossWindowSync(
  handlersRef: React.MutableRefObject<Handlers>,
  windowLabelRef: React.MutableRefObject<string>,
  setJournal: (v: JournalEntry[]) => void,
) {
  const setJournalRef = useRef(setJournal);
  useEffect(() => {
    setJournalRef.current = setJournal;
  });

  useEffect(() => {
    const handleSyncPayload = (p: any) => {
      if (p.source_window && p.source_window === windowLabelRef.current) return;
      const {
        tasksHook: tH,
        pomodoroHook: pH,
        notesHook: nH,
        widgetHook: wH,
        customizationHook: cH,
      } = handlersRef.current;
      switch (p.action) {
        case "complete":
          tH.handleComplete(p.task_id, false, parseTaskCompletion(p.title, p.task_id));
          break;
        case "undo_complete":
          tH.handleUndoComplete(p.task_id, false);
          break;
        case "delete":
          tH.handleDeleteTask(p.task_id, false);
          break;
        case "delete_batch": {
          try {
            const ids: unknown = JSON.parse(p.title);
            if (Array.isArray(ids) && ids.every((id) => typeof id === "string" && id)) {
              tH.handleDeleteTasks(ids, false);
            }
          } catch {
            // Ignore a malformed delete event.
          }
          break;
        }
        case "restore_deleted": {
          try {
            const restored = JSON.parse(p.title);
            if (restored?.task?.id === p.task_id && typeof restored.wasCompleted === "boolean") {
              tH.restoreDeletedTask(restored.task, restored.wasCompleted);
            }
          } catch {
            // Ignore a malformed restore event.
          }
          break;
        }
        case "snooze":
          tH.handleSnooze(p.task_id, false);
          break;
        case "add_with_planning": {
          try {
            const task = JSON.parse(p.title) as Task;
            if (task?.id !== p.task_id || typeof task.title !== "string") break;
            tH.setTasks((prev) => {
              if (prev.some((item) => item.id === task.id)) return prev;
              const updated = [task, ...prev];
              tH.saveTasks(updated);
              return updated;
            });
          } catch {
            // Ignore malformed task data.
          }
          break;
        }
        case "add": {
          tH.setTasks((prev: Task[]) => {
            const existing = prev.find((t: Task) => t.id === p.task_id);
            // 同步载荷只有标题等字段。本机刚派出去的卡片已经带人选 / 待跑 / 公司库 id，
            // 不能被这条「新增」盖成普通待办，否则 Agent 看板上看不到。
            if (
              existing &&
              (existing.assigneeKind === "agent" ||
                existing.pipelineTaskId ||
                existing.assigneeAgentId ||
                existing.runStatus)
            ) {
              return prev;
            }
            const newTask: Task = {
              id: p.task_id,
              title: p.title || "无题任务",
              notes: p.notes || undefined,
              description: p.description || undefined,
              category: p.category || "urgent-important",
              dueDate: p.due_date || undefined,
              dueTime: p.due_time || undefined,
            };
            const updated = [newTask, ...prev.filter((t: Task) => t.id !== newTask.id)];
            tH.saveTasks(updated);
            return updated;
          });
          break;
        }
        case "favorite_sync":
          tH.setTasks((prev: Task[]) => {
            const updated = prev.map((t) =>
              t.id === p.task_id ? { ...t, isFavorite: p.title === "true" } : t,
            );
            tH.saveTasks(updated);
            return updated;
          });
          break;
        case "pin_sync":
          tH.setTasks((prev: Task[]) => {
            const updated = prev.map((t) =>
              t.id === p.task_id ? { ...t, isPinned: p.title === "true" } : t,
            );
            tH.saveTasks(updated);
            return updated;
          });
          break;
        case "subtask_edit": {
          const edit = parseSubtaskEdit(p.title);
          if (!edit) break;
          // 发送方已负责持久化。这里仅更新内存，避免用收方旧快照覆盖数据库。
          const apply = (prev: Task[]) => applySubtaskEdit(prev, p.task_id, edit);
          tH.setTasks(apply);
          tH.setCompletedTasks(apply);
          break;
        }
        case "task_planning": {
          try {
            const data = JSON.parse(p.title);
            tH.setTasks((prev) => {
              const updated = prev.map((task) => task.id === p.task_id ? {
                ...task,
                ...("project" in data ? { project: data.project ?? undefined } : {}),
                ...("reminderOffsets" in data ? { reminderOffsets: data.reminderOffsets ?? undefined } : {}),
              } : task);
              tH.saveTasks(updated);
              return updated;
            });
          } catch {
            // Ignore malformed planning metadata.
          }
          break;
        }
        case "update":
          tH.setTasks((prev: Task[]) => {
            const updated = prev.map((t) => {
              if (t.id !== p.task_id) return t;
              const next: Task = { ...t };
              if (p.title != null && p.title !== "") next.title = p.title;
              if (p.description != null) next.description = p.description || undefined;
              if (p.category != null && p.category !== "")
                next.category = p.category as Task["category"];
              if (p.notes != null) next.notes = p.notes || undefined;
              if (p.due_date != null) next.dueDate = p.due_date || undefined;
              if (p.due_time != null) next.dueTime = p.due_time || undefined;
              return next;
            });
            tH.saveTasks(updated);
            return updated;
          });
          break;
        case "reset":
          tH.setTasks(tH.INITIAL_TASKS);
          tH.setCompletedTasks([]);
          tH.replaceStoredTasks(tH.INITIAL_TASKS, []);
          break;
        case "clear_completed":
          tH.handleClearCompleted(false);
          break;
        case "lock_widget":
          wH.setIsWidgetLocked(true);
          break;
        case "unlock_widget":
          wH.setIsWidgetLocked(false);
          break;
        case "toggle_lock_from_tray":
          if (windowLabelRef.current === "main") wH.handleToggleWidgetLock();
          break;
        case "pomodoro_sync":
          try {
            const data = JSON.parse(p.title);
            pH.setPomodoroIsActive(data.active);
            pH.setPomodoroTimeLeft(data.timeLeft);
            pH.setPomodoroIsBreak(data.isBreak);
            pH.setFocusDuration(data.focusDuration);
            pH.setBreakDuration(data.breakDuration);
            pH.setPomodoroSessionCount(data.sessionCount);
            pH.setPomodoroTaskId(data.taskId || null);
            pH.setPomodoroTaskTitle(data.taskTitle || null);
            pH.setPomodoroEndTime(data.endTime);
            if (windowLabelRef.current === "main") {
              pH.applyAutoNoise(data.active, data.isBreak);
            }
          } catch {
            /* invalid pomodoro sync payload */
          }
          break;
        case "add_pomodoro_log":
          try {
            const log = JSON.parse(p.title);
            pH.setPomodoroLogs((prev: any[]) => {
              const next = [log, ...prev.filter((l: any) => l.id !== log.id)];
              if (typeof localStorage !== "undefined") {
                try {
                  localStorage.setItem("aero_pomodoro_logs", JSON.stringify(next));
                } catch {
                  /* ignore */
                }
              }
              return next;
            });
          } catch {
            /* invalid pomodoro log sync payload */
          }
          break;
        case "add_note":
          try {
            const note = JSON.parse(p.title);
            nH.setStickyNotes((prev: any[]) => [
              note,
              ...prev.filter((n: any) => n.id !== note.id),
            ]);
          } catch {
            /* invalid note sync payload */
          }
          break;
        case "edit_note_text":
          nH.setStickyNotes((prev: any[]) =>
            prev.map((n) => (n.id === p.task_id ? { ...n, text: p.title } : n)),
          );
          break;
        case "edit_note_title":
          nH.setStickyNotes((prev: any[]) =>
            prev.map((n) => (n.id === p.task_id ? { ...n, title: p.title } : n)),
          );
          break;
        case "change_note_color":
          nH.setStickyNotes((prev: any[]) =>
            prev.map((n) => (n.id === p.task_id ? { ...n, color: p.title } : n)),
          );
          break;
        case "delete_note":
          nH.setStickyNotes((prev: any[]) => prev.filter((n) => n.id !== p.task_id));
          break;
        case "settings_sync":
          try {
            const config = JSON.parse(p.title);
            cH.setCustomizationConfig(config);
          } catch {
            /* invalid settings sync payload */
          }
          break;
        case "restore_sync":
          try {
            const restored = JSON.parse(p.title);
            const tasks = restored.tasks || [];
            const completed = restored.completedTasks || [];
            const notes = restored.stickyNotes || [];
            tH.setTasks(tasks);
            tH.setCompletedTasks(completed);
            tH.replaceStoredTasks(tasks, completed);
            nH.setStickyNotes(notes);
            if (Array.isArray(restored.pomodoroLogs)) {
              pH.setPomodoroLogs(restored.pomodoroLogs);
              if (typeof localStorage !== "undefined") {
                try {
                  localStorage.setItem("aero_pomodoro_logs", JSON.stringify(restored.pomodoroLogs));
                } catch {
                  /* ignore */
                }
              }
            }
            setJournalRef.current(restored.journal || []);
            localStorage.setItem("tongyun_journal", JSON.stringify(restored.journal || []));
            cH.setCustomizationConfig(
              restored.customizationConfig || cH.DEFAULT_CUSTOMIZATION_CONFIG,
            );
          } catch {
            /* invalid restore sync payload */
          }
          break;
      }
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === "aero_pomodoro_logs" && e.newValue) {
        try {
          const logs = JSON.parse(e.newValue);
          if (Array.isArray(logs)) {
            handlersRef.current.pomodoroHook.setPomodoroLogs(logs);
          }
        } catch {
          /* ignore */
        }
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("storage", handleStorage);
    }

    const unlistenPromise = listen("todo-sync-event", (event: any) =>
      handleSyncPayload(event.payload),
    ).catch(() => undefined);
    const unsubDev = subscribeDevSync((event) => handleSyncPayload(event.payload));

    return () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("storage", handleStorage);
      }
      unlistenPromise
        .then((unlisten) => {
          if (typeof unlisten === "function") unlisten();
        })
        .catch(() => {});
      unsubDev();
    };
  }, [handlersRef, windowLabelRef]);
}
