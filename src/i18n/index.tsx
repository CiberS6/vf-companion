import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import { en } from "./en.ts";
import { es } from "./es.ts";
import { ja } from "./ja.ts";
import { ko } from "./ko.ts";
import { pt } from "./pt.ts";
import type { Messages } from "./pt.ts";
import { zh } from "./zh.ts";

export type { Messages };
export const LANGS = ["pt", "en", "es", "ja", "ko", "zh"] as const;
export type Lang = (typeof LANGS)[number];
export const LANG_NAMES: Record<Lang, string> = { pt: "Português", en: "English", es: "Español", ja: "日本語", ko: "한국어", zh: "简体中文" };
export const MESSAGES: Record<Lang, Messages> = { pt, en, es, ja, ko, zh };
export const LOCALES: Record<Lang, string> = { pt: "pt-PT", en: "en-GB", es: "es-ES", ja: "ja-JP", ko: "ko-KR", zh: "zh-CN" };

const KEY = "vf:lang";
const isLang = (x: unknown): x is Lang => LANGS.includes(x as Lang);

/** A língua que o jogador escolheu; até lá, inglês. */
export const pickLang = (saved: string | null): Lang => (isLang(saved) ? saved : "en");
export function readLang(): Lang {
  let saved: string | null = null;
  try { saved = localStorage.getItem(KEY); } catch { /* modo privado */ }
  return pickLang(saved);
}
export function writeLang(lang: Lang): void {
  try { localStorage.setItem(KEY, lang); } catch { /* modo privado */ }
}

function makeDates(lang: Lang) {
  const format = (options: Intl.DateTimeFormatOptions) => { const f = new Intl.DateTimeFormat(LOCALES[lang], options); return (at: number | Date) => f.format(at); };
  return {
    date: format({ day: "numeric", month: "short", year: "numeric" }),
    weekday: format({ weekday: "short", day: "numeric", month: "short", year: "numeric" }),
    short: format({ day: "numeric", month: "short" }),
    long: format({ dateStyle: "long" }),
    time: format({ hour: "2-digit", minute: "2-digit" }),
    dateTime: format({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }),
  };
}
export interface I18n {
  lang: Lang;
  t: Messages;
  dates: ReturnType<typeof makeDates>;
}
const cache = new Map<Lang, I18n>();
export function i18nFor(lang: Lang): I18n {
  let value = cache.get(lang);
  if (!value) cache.set(lang, (value = { lang, t: MESSAGES[lang], dates: makeDates(lang) }));
  return value;
}

export const I18nContext = createContext<I18n>(i18nFor("en"));
export const useI18n = () => useContext(I18nContext);

/** Transforma **negrito**, ++subida++, --ponto fraco-- e [[ligação]] em elementos. */
export function rich(text: string, link?: (label: string) => ReactNode): ReactNode[] {
  return text.split(/(\*\*.+?\*\*|\+\+.+?\+\+|--.+?--|\[\[.+?\]\])/).filter(Boolean).map((part, i) => {
    const inner = part.slice(2, -2);
    if (part.startsWith("**")) return <b key={i}>{inner}</b>;
    if (part.startsWith("++") && part.endsWith("++")) return <b key={i} className="up">{inner}</b>;
    if (part.startsWith("--") && part.endsWith("--")) return <b key={i} className="weak">{inner}</b>;
    if (part.startsWith("[[")) return <span key={i}>{link ? link(inner) : inner}</span>;
    return part;
  });
}

export const formatChance = (p: number, t: Messages) => (p < 0.01 ? t.common.lessThan1 : `${Math.round(p * 100)}%`);
