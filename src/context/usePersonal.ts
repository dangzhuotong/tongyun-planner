import React from "react";
import type { JournalEntry } from "../types";

export interface PersonalState {
  // 日记
  journal: JournalEntry[];
  journalReady: boolean;
  handleUpsertJournal: (entry: JournalEntry) => void;
  handleDeleteJournal: (id: string) => void;
  journalAddTodo: boolean;
  handleToggleJournalAddTodo: (value: boolean) => void;
  // 日历导航
  calendarYear: number;
  setCalendarYear: React.Dispatch<React.SetStateAction<number>>;
  calendarMonth: number;
  setCalendarMonth: React.Dispatch<React.SetStateAction<number>>;
  selectedCalendarDate: string;
  setSelectedCalendarDate: (d: string) => void;
  // 原始 setter（供 App 的跨窗口 restore / applySync 调用）
  setJournal: React.Dispatch<React.SetStateAction<JournalEntry[]>>;
}

export const PersonalContext = React.createContext<PersonalState | null>(null);

export function usePersonal(): PersonalState {
  const ctx = React.useContext(PersonalContext);
  if (!ctx) throw new Error("usePersonal must be used within PersonalProvider");
  return ctx;
}
