// 主题系统：classic（米色原版）/ mc（像素方块风），localStorage 持久。
export type Theme = "classic" | "mc";

const KEY = "2048-theme";

export function loadTheme(): Theme {
  try {
    return localStorage.getItem(KEY) === "mc" ? "mc" : "classic";
  } catch {
    return "classic";
  }
}

export function saveTheme(t: Theme) {
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* 忽略配额错误 */
  }
}
