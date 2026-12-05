// 主题系统：classic（米色原版）/ mc（像素方块风），localStorage 持久。
// 主题挂在 <html data-theme> 上，组件样式只读 var()，主题文件只负责赋值。
export type Theme = "classic" | "mc";

const KEY = "2048-theme";

const META_COLORS: Record<Theme, string> = {
  classic: "#faf8ef",
  mc: "#141414",
};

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

/** 将主题同步到 <html> 与 theme-color，避免挂在局部 div 导致选择器不对称 */
export function applyTheme(t: Theme) {
  try {
    document.documentElement.setAttribute("data-theme", t);
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "theme-color");
      document.head.appendChild(meta);
    }
    meta.setAttribute("content", META_COLORS[t]);
  } catch {
    /* SSR/无 DOM 时忽略 */
  }
}
