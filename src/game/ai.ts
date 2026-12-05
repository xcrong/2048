// 2048 AI：Expectimax 搜索 + 启发式局面评估，与框架无关的纯函数。
//
// 用法：chooseMove(values) 返回最优方向。耗时自适应（局面越复杂搜索越浅，
// 并带时间预算做迭代加深），在普通设备上单步通常 < 50ms。
import type { Direction, Grid } from "./engine";
import { emptyCells, moveValues } from "./engine";

export const AI_DIRS: Direction[] = ["up", "left", "right", "down"];

const LOG2 = (v: number) => (v === 0 ? 0 : Math.log2(v));

// 启发式权重（log2 值域下调参，越大越好）
const W_EMPTY = 2.7;
const W_SMOOTH = 0.1;
const W_MONO = 1.0;
const W_CORNER = 2.0;

function toLog(values: Grid): Grid {
  return values.map((row) => row.map(LOG2));
}

/** 平滑度：相邻非空格数值越接近越好（返回 <= 0 的惩罚项） */
function smoothness(log: Grid): number {
  const n = log.length;
  let s = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const v = log[r][c];
      if (!v) continue;
      if (c + 1 < n && log[r][c + 1]) s -= Math.abs(v - log[r][c + 1]);
      if (r + 1 < n && log[r + 1][c]) s -= Math.abs(v - log[r + 1][c]);
    }
  }
  return s;
}

/** 单调性：行/列越接近单 direction 排列越好（返回 <= 0 的惩罚项） */
function monotonicity(log: Grid): number {
  const n = log.length;
  let total = 0;
  // 行：左→右递减 vs 递增，取更单调的一边
  for (let r = 0; r < n; r++) {
    let dec = 0;
    let inc = 0;
    for (let c = 0; c + 1 < n; c++) {
      const d = log[r][c + 1] - log[r][c];
      if (d > 0) inc += d;
      else dec -= d;
    }
    total -= Math.min(inc, dec);
  }
  // 列：上→下递减 vs 递增
  for (let c = 0; c < n; c++) {
    let dec = 0;
    let inc = 0;
    for (let r = 0; r + 1 < n; r++) {
      const d = log[r + 1][c] - log[r][c];
      if (d > 0) inc += d;
      else dec -= d;
    }
    total -= Math.min(inc, dec);
  }
  return total;
}

/** 大数沉角：最大值在四角奖励，否则按大小惩罚 */
function cornerBonus(values: Grid): number {
  const n = values.length;
  let max = 0;
  for (const row of values) for (const v of row) if (v > max) max = v;
  if (!max) return 0;
  const logMax = Math.log2(max);
  const inCorner =
    values[0][0] === max ||
    values[0][n - 1] === max ||
    values[n - 1][0] === max ||
    values[n - 1][n - 1] === max;
  return inCorner ? logMax * W_CORNER : -logMax;
}

/** 局面静态评分，越大越好 */
export function evaluateGrid(values: Grid): number {
  const e = emptyCells(values).length;
  if (e === 0) return monotonicity(toLog(values)) * W_MONO - 1000;
  const log = toLog(values);
  return (
    e * W_EMPTY +
    smoothness(log) * W_SMOOTH +
    monotonicity(log) * W_MONO +
    cornerBonus(values)
  );
}

interface SearchState {
  deadline: number;
  timedOut: boolean;
  /** 置换表：同一次思考内同局面同深度直接复用（只存无剪枝的精确值） */
  tt: Map<string, number>;
  nodes: number;
}

function fingerprint(values: Grid): string {
  let s = "";
  for (let r = 0; r < values.length; r++) s += values[r].join(",") + ";";
  return s;
}

/** 超时检查：每 64 个节点看一次表，摊薄 Date.now 开销 */
function alive(st: SearchState): boolean {
  if ((st.nodes++ & 63) !== 0) return true;
  if (Date.now() > st.deadline) {
    st.timedOut = true;
    return false;
  }
  return true;
}

function chanceScore(
  values: Grid,
  depth: number,
  alpha: number,
  beta: number,
  st: SearchState
): number {
  if (!alive(st)) return 0;
  let cells = emptyCells(values);
  if (cells.length === 0 || depth <= 0) return evaluateGrid(values);
  // 高层数时分支爆炸：空位多则随机采样一部分，保证预算内有结果
  if (cells.length > 6) {
    cells = [...cells].sort(() => Math.random() - 0.5).slice(0, 6);
  }
  const key = `c${depth}:${fingerprint(values)}`;
  const hit = st.tt.get(key);
  if (hit !== undefined) return hit;
  // 空位 × {2: 0.9, 4: 0.1} 的期望值
  let total = 0;
  for (const [r, c] of cells) {
    values[r][c] = 2;
    const s2 = playerScore(values, depth - 1, alpha, beta, st);
    if (st.timedOut) {
      values[r][c] = 0;
      return 0;
    }
    values[r][c] = 4;
    const s4 = playerScore(values, depth - 1, alpha, beta, st);
    values[r][c] = 0;
    if (st.timedOut) return 0;
    total += s2 * 0.9 + s4 * 0.1;
  }
  const v = total / cells.length;
  st.tt.set(key, v);
  return v;
}

function playerScore(
  values: Grid,
  depth: number,
  alpha: number,
  beta: number,
  st: SearchState
): number {
  if (!alive(st)) return 0;
  const key = `p${depth}:${fingerprint(values)}`;
  const hit = st.tt.get(key);
  if (hit !== undefined) return hit;
  // 先算静态分排序，好方向先搜，剪枝效率更高
  const cand: Array<{ next: Grid; stat: number }> = [];
  for (const dir of AI_DIRS) {
    const { next, moved } = moveValues(values, dir);
    if (moved) cand.push({ next, stat: evaluateGrid(next) });
  }
  if (!cand.length) return evaluateGrid(values);
  cand.sort((a, b) => b.stat - a.stat);
  let best = -Infinity;
  let pruned = false;
  for (const { next } of cand) {
    const s = chanceScore(next, depth, alpha, beta, st);
    if (st.timedOut) return 0;
    if (s > best) best = s;
    if (best >= beta) {
      pruned = true;
      break; // β 剪枝
    }
    if (best > alpha) alpha = best;
  }
  // 发生剪枝的值是界而非精确值，不进置换表
  if (!pruned) st.tt.set(key, best);
  return best;
}

export interface AIMove {
  dir: Direction;
  /** 四个方向的搜索评分（不可走的方向为 -Infinity），供 UI 展示 */
  scores: Record<Direction, number>;
  /** 实际搜到的深度 */
  depth: number;
}

export interface ChooseOptions {
  /** 单步时间预算（ms），默认 250 */
  timeBudgetMs?: number;
  /** 最大搜索深度，默认 5 */
  maxDepth?: number;
}

/** 选出最优移动方向。无合法移动时返回 null。 */
export function chooseMove(values: Grid, opts?: ChooseOptions): AIMove | null {
  const budget = opts?.timeBudgetMs ?? 250;
  const maxDepth = opts?.maxDepth ?? 5;
  const empties = emptyCells(values).length;
  const startDepth = empties > 8 ? 1 : empties > 4 ? 2 : 3;
  const deadline = Date.now() + budget;

  const scores = {} as Record<Direction, number>;
  let any = false;
  for (const dir of AI_DIRS) {
    const { next, moved } = moveValues(values, dir);
    if (!moved) {
      scores[dir] = -Infinity;
      continue;
    }
    any = true;
    scores[dir] = evaluateGrid(next);
  }
  if (!any) return null;

  const order: Direction[] = [...AI_DIRS].sort((a, b) => scores[b] - scores[a]);
  let depthReached = 0;

  // 迭代加深：从浅到深逐层搜，超时则沿用上一层的完整结果
  // 置换表在各层之间共享，深层搜索可复用浅层已算过的局面
  const tt = new Map<string, number>();
  for (let depth = startDepth; depth <= maxDepth; depth++) {
    const st: SearchState = { deadline, timedOut: false, tt, nodes: 0 };
    const layer = {} as Record<Direction, number>;
    let alpha = -Infinity;
    for (const dir of order) {
      if (scores[dir] === -Infinity) {
        layer[dir] = -Infinity;
        continue;
      }
      const { next } = moveValues(values, dir);
      const s = chanceScore(next, depth, alpha, Infinity, st);
      if (st.timedOut) break;
      layer[dir] = s;
      if (s > alpha) alpha = s;
    }
    if (st.timedOut) break;
    Object.assign(scores, layer);
    // 按新评分重排下一层的搜索顺序（alpha 剪枝的轻量替代：好方向先搜超时也不亏）
    order.sort((a, b) => scores[b] - scores[a]);
    depthReached = depth;
    if (Date.now() > deadline) break;
  }

  return { dir: order[0], scores, depth: depthReached };
}
