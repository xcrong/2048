// i18n：联合国 6 官方语言（zh-Hans / en / fr / es / ru / ar），localStorage 2048-lang 持久。
// 默认用浏览器语言（navigator.languages 依次匹配），匹配不上回退英文。
// 用法：import { lang, setLang, t } from "./i18n"；JSX 里直接 t("…") 即随语言响应式更新。
import { createSignal } from "solid-js";
import zhHans from "../locales/zh-Hans.json";
import en from "../locales/en.json";
import fr from "../locales/fr.json";
import es from "../locales/es.json";
import ru from "../locales/ru.json";
import ar from "../locales/ar.json";

export type Lang = "zh-Hans" | "en" | "fr" | "es" | "ru" | "ar";
export const LANGS: Lang[] = ["zh-Hans", "en", "fr", "es", "ru", "ar"];
const KEY = "2048-lang";

const dicts: Record<Lang, Record<string, string>> = {
  "zh-Hans": zhHans as Record<string, string>,
  en: en as unknown as Record<string, string>,
  fr: fr as unknown as Record<string, string>,
  es: es as unknown as Record<string, string>,
  ru: ru as unknown as Record<string, string>,
  ar: ar as unknown as Record<string, string>,
};

/** BCP47 语言标签归一到本项目 Lang：zh 系统一归简中，其余取主子标签匹配 */
function normalizeTag(tag: string): Lang | null {
  const t = tag.toLowerCase().replace("_", "-");
  const base = t.split("-")[0];
  if (base === "zh") return "zh-Hans";
  if (base === "en") return "en";
  if (base === "fr") return "fr";
  if (base === "es") return "es";
  if (base === "ru") return "ru";
  if (base === "ar") return "ar";
  return null;
}

function detect(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    if (v && (LANGS as string[]).includes(v)) return v as Lang;
  } catch {
    /* 忽略 */
  }
  try {
    if (typeof navigator !== "undefined") {
      const tags: string[] = Array.isArray(navigator.languages) && navigator.languages.length
        ? [...navigator.languages]
        : navigator.language
          ? [navigator.language]
          : [];
      for (const tag of tags) {
        const hit = normalizeTag(tag);
        if (hit) return hit;
      }
    }
  } catch {
    /* 忽略 */
  }
  return "en";
}

const [lang, setLangState] = createSignal<Lang>(detect());

function applyHtmlLang(l: Lang) {
  try {
    document.documentElement.lang = l;
    document.documentElement.dir = l === "ar" ? "rtl" : "ltr";
    document.title = `${t("app.titleLead")} ${t("app.titleNum")}`;
  } catch {
    /* 忽略 */
  }
}

export { lang };

/** 语言原生名（如下拉选项文案），缺失时回退为标签本身 */
export function langName(l: Lang): string {
  return dicts[l]?.["lang.name"] ?? l;
}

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

/** 首屏调用一次，把 <html lang/dir> 与标题设为当前语言 */
export function initLang() {
  applyHtmlLang(lang());
}

/** 查字典：当前语言缺 key 则回退英文，再缺则原样返回 key；支持 {name} 插值 */
export function t(key: string, params?: Record<string, string | number>): string {
  const l = lang();
  const s = dicts[l]?.[key] ?? dicts.en[key] ?? key;
  if (!params) return s;
  let out = s;
  for (const [k, v] of Object.entries(params)) out = out.split(`{${k}}`).join(String(v));
  return out;
}

const SAVE_TIME_LOCALES: Record<Lang, string> = {
  "zh-Hans": "zh-CN",
  en: "en-US",
  fr: "fr-FR",
  es: "es-ES",
  ru: "ru-RU",
  ar: "ar-EG",
};

/** 存档时间按当前语言格式化（响应式：JSX 内调用即可跟随切换） */
export function formatSaveTime(ts: number): string {
  const locale = SAVE_TIME_LOCALES[lang()] ?? "en-US";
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
