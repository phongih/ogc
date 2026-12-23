// Interface language (UI-1). The English text IS the key: `t("Members")` shows the Vietnamese
// entry from vi.ts when the language is Vietnamese, and the English text otherwise — so a string
// without a translation still reads correctly, and screens can be translated one at a time.
// `{name}` placeholders are filled from `vars`. No library: the web app installs nothing new.
//
// Outside an <I18nProvider> (feature tests, the demo app) the language is English.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { VI } from "./vi";

export type Lang = "vi" | "en";
export type Vars = Record<string, string | number>;
export type T = (text: string, vars?: Vars) => string;

const STORAGE_KEY = "ogc.lang";
/** BCP-47 locale for dates and numbers. */
export const LOCALE: Record<Lang, string> = { vi: "vi-VN", en: "en-GB" };

const fill = (s: string, vars?: Vars) =>
  vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;

/**
 * PK-0: the words of a school's package. A K-12 school has "students" (học sinh) where a language
 * school has "learners" (học viên); everything else reads the same.
 */
export type Terms = "default" | "k12";
export function withTerms(lang: Lang, s: string, terms: Terms): string {
  if (terms !== "k12") return s;
  return lang === "vi"
    ? s
        .replace(/Học viên/g, "Học sinh")
        .replace(/học viên/g, "học sinh")
        .replace(/HỌC VIÊN/g, "HỌC SINH")
    : s
        .replace(/\bLearners\b/g, "Students")
        .replace(/\blearners\b/g, "students")
        .replace(/\bLearner\b/g, "Student")
        .replace(/\blearner\b/g, "student");
}

/** Translate outside React (module-level labels are translated where they are rendered). */
export function translate(lang: Lang, text: string, vars?: Vars, terms: Terms = "default"): string {
  return fill(withTerms(lang, lang === "vi" ? (VI[text] ?? text) : text, terms), vars);
}

interface I18n {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: T;
  locale: string;
  terms: Terms;
  setTerms: (t: Terms) => void;
}

const english: I18n = {
  lang: "en",
  setLang: () => {},
  t: (s, v) => fill(s, v),
  locale: LOCALE.en,
  terms: "default",
  setTerms: () => {},
};
const Ctx = createContext<I18n>(english);

function stored(): Lang | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === "vi" || v === "en" ? v : null;
  } catch {
    return null;
  }
}

export function I18nProvider({
  children,
  initial = "vi",
}: {
  children: ReactNode;
  initial?: Lang;
}) {
  const [lang, setLangState] = useState<Lang>(() => stored() ?? initial);
  const [terms, setTerms] = useState<Terms>("default");
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const value = useMemo<I18n>(
    () => ({
      lang,
      locale: LOCALE[lang],
      t: (s, v) => translate(lang, s, v, terms),
      terms,
      setTerms,
      setLang: (l) => {
        try {
          localStorage.setItem(STORAGE_KEY, l);
        } catch {
          /* private mode: the choice lasts for this page only */
        }
        setLangState(l);
      },
    }),
    [lang, terms],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** `t(text, vars?)` for the current language. */
export const useT = (): T => useContext(Ctx).t;
/** Language, setter and locale. */
export const useI18n = (): I18n => useContext(Ctx);
