// AI Web Worker：把 Expectimax 搜索搬出主线程，界面不再掉帧。
// 主线程发 AiRequest，Worker 回 AiResponse；棋盘变化导致过期的一律由主线程丢弃。
import { chooseMove } from "./ai";
import type { Direction, Grid } from "./engine";

export interface AiRequest {
  jobId: number;
  values: Grid;
  maxDepth: number;
  timeBudgetMs: number;
}

export interface AiResponse {
  jobId: number;
  /** 无合法移动时为 null */
  dir: Direction | null;
  /** 实际搜到的深度 */
  depth: number;
}

self.onmessage = (e: MessageEvent<AiRequest>) => {
  const { jobId, values, maxDepth, timeBudgetMs } = e.data;
  try {
    const pick = chooseMove(values, { timeBudgetMs, maxDepth });
    const res: AiResponse = pick
      ? { jobId, dir: pick.dir, depth: pick.depth }
      : { jobId, dir: null, depth: 0 };
    self.postMessage(res);
  } catch {
    self.postMessage({ jobId, dir: null, depth: 0 } satisfies AiResponse);
  }
};
