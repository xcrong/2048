// i18n：zh-Hans 默认 + en，localStorage 2048-lang 持久，缺 key 回退中文。
// 用法：import { lang, setLang, t } from "./i18n"；JSX 里直接 t("…") 即随语言响应式更新。
import { createSignal } from "solid-js";
import zhHans from "../locales/zh-Hans.json";
import en from "../locales/en.json";

export type Lang = "zh-Hans" | "en";
export const LANGS: Lang[] = ["zh-Hans", "en"];
const KEY = "2048-lang";

const dicts: Record<Lang, Record<string, string>> = {
  "zh-Hans": zhHans as Record<string, string>,
  en: en as unknown as Record<string, string>,
};

function detect(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "en" || v === "zh-Hans") return v;
  } catch {
    /* 忽略 */
  }
  try {
    if (typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("en"))
      return "en";
  } catch {
    /* 忽略 */
  }
  return "zh-Hans";
}

const [lang, setLangState] = createSignal<Lang>(detect());

function applyHtmlLang(l: Lang) {
  try {
    document.documentElement.lang = l;
    document.title = t("app.title");
  } catch {
    /* 忽略 */
  }
}

export { lang };

export function setLang(l: Lang) {
  if (l === lang()) return;
  setLangState(l);
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* 忽略配额错误 */
  }
  applyHtmlLang(l);
}

/** 首屏调用一次，把 <html lang> 与标题设为当前语言 */
export function initLang() {
  applyHtmlLang(lang());
}

/** 查字典：当前语言缺 key 则回退中文，再缺则原样返回 key；支持 {name} 插值 */
export function t(key: string, params?: Record<string, string | number>): string {
  const l = lang();
  const s = dicts[l][key] ?? dicts["zh-Hans"][key] ?? key;
  if (!params) return s;
  let out = s;
  for (const [k, v] of Object.entries(params)) out = out.split(`{${k}}`).join(String(v));
  return out;
}

/** 存档时间按当前语言格式化（响应式：JSX 内调用即可跟随切换） */
export function formatSaveTime(ts: number): string {
  const locale = lang() === "en" ? "en-US" : "zh-CN";
  try {
    return new Date(ts).toLocaleString(locale, {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(ts);
  }
}
