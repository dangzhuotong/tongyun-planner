import React, { useState, useCallback } from "react";
import type { Locale } from "../types";
import type { Translations } from "./types";
import zhCN from "./zh-CN";
import en from "./en";
import { LanguageContext, type LanguageContextType } from "./useTranslation";

const TRANSLATIONS: Record<Locale, Translations> = {
  "zh-CN": zhCN,
  en: en,
};

export const LanguageProvider: React.FC<{ children: React.ReactNode; initialLocale?: Locale }> = ({
  children,
  initialLocale = "zh-CN",
}) => {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);

  const setLocale = useCallback((newLocale: Locale) => {
    setLocaleState(newLocale);
    localStorage.setItem("tongyun_locale", newLocale);
  }, []);

  const value: LanguageContextType = {
    locale,
    t: TRANSLATIONS[locale],
    setLocale,
  };

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};
