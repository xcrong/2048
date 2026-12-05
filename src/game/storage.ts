import type { Snapshot } from "./engine";

export const MAX_HISTORY = 500;
const K = {
  auto: "mofang2048.auto.v1",
  best: "mofang2048.best.v1",
  saves: "mofang2048.saves.v1",
  aiDepth: "mofang2048.aiDepth.v1",
} as const;

export interface SaveSlot {
  id: string;
  name: string;
  createdAt: number;
  snapshot: Snapshot;
}

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function loadBest(): number {
  try {
    return Number(localStorage.getItem(K.best) ?? 0) || 0;
  } catch {
    return 0;
  }
}
export function saveBest(v: number) {
  try {
    localStorage.setItem(K.best, String(v));
  } catch {
    /* 忽略配额错误 */
  }
}

export function loadAuto(): Snapshot | null {
  try {
    return safeParse<Snapshot | null>(localStorage.getItem(K.auto), null);
  } catch {
    return null;
  }
}
export function saveAuto(s: Snapshot | null) {
  try {
    if (!s) localStorage.removeItem(K.auto);
    else localStorage.setItem(K.auto, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

export function loadSaves(): SaveSlot[] {
  try {
    const list = safeParse<SaveSlot[]>(localStorage.getItem(K.saves), []);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
export function persistSaves(list: SaveSlot[]) {
  try {
    localStorage.setItem(K.saves, JSON.stringify(list.slice(0, 20)));
  } catch {
    /* ignore */
  }
}

export function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** AI 搜索层数：1–8，默认 5 */
export const AI_DEPTH_MIN = 1;
export const AI_DEPTH_MAX = 8;
export const AI_DEPTH_DEFAULT = 5;

export function loadAiDepth(): number {
  try {
    const v = Number(localStorage.getItem(K.aiDepth));
    if (Number.isInteger(v) && v >= AI_DEPTH_MIN && v <= AI_DEPTH_MAX) return v;
  } catch {
    /* 忽略 */
  }
  return AI_DEPTH_DEFAULT;
}
export function saveAiDepth(v: number) {
  try {
    localStorage.setItem(K.aiDepth, String(v));
  } catch {
    /* ignore */
  }
}

export function formatTime(ts: number) {
  try {
    return new Date(ts).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(ts);
  }
}
