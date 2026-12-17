import { createContext, useContext } from "react";
import type { Locale } from "../types";
import type { Translations } from "./types";

export interface LanguageContextType {
  locale: Locale;
  t: Translations;
  setLocale: (locale: Locale) => void;
}

export const LanguageContext = createContext<LanguageContextType | null>(null);

export function useTranslation(): LanguageContextType {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error("useTranslation must be used within a LanguageProvider");
  }
  return ctx;
}
