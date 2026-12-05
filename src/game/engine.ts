// 2048 纯函数引擎：与框架无关，可单元测试。
export type Direction = "up" | "down" | "left" | "right";
export type Grid = number[][]; // 0 = 空

export interface Tile {
  id: number;
  value: number;
  row: number;
  col: number;
  isNew?: boolean;
  merged?: boolean;
}

export interface Snapshot {
  values: number[][];
  score: number;
  best: number;
  won: boolean;
  over: boolean;
  moveCount: number;
}

let tileId = 1;
export function nextTileId() {
  return tileId++;
}
export function resetTileId() {
  tileId = 1;
}

export const SIZE = 4;

export function emptyGrid(size = SIZE): Grid {
  return Array.from({ length: size }, () => Array(size).fill(0));
}

export function cloneGrid(g: Grid): Grid {
  return g.map((r) => [...r]);
}

export function emptyCells(values: number[][]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let r = 0; r < values.length; r++)
    for (let c = 0; c < values[r].length; c++) if (!values[r][c]) out.push([r, c]);
  return out;
}

export function valuesFromTiles(tiles: Tile[], size = SIZE): number[][] {
  const g = emptyGrid(size);
  for (const t of tiles) g[t.row][t.col] = t.value;
  return g;
}

export function tilesFromValues(values: number[][]): Tile[] {
  const tiles: Tile[] = [];
  for (let r = 0; r < values.length; r++)
    for (let c = 0; c < values[r].length; c++)
      if (values[r][c]) tiles.push({ id: nextTileId(), value: values[r][c], row: r, col: c });
  return tiles;
}

function slideRowLeft(row: number[]): { row: number[]; gained: number; produced: number[] } {
  const compact = row.filter((v) => v !== 0);
  const out: number[] = [];
  const produced: number[] = [];
  let gained = 0;
  for (let i = 0; i < compact.length; i++) {
    if (i + 1 < compact.length && compact[i] === compact[i + 1]) {
      const v = compact[i] * 2;
      out.push(v);
      produced.push(v);
      gained += v;
      i++;
    } else {
      out.push(compact[i]);
    }
  }
  while (out.length < row.length) out.push(0);
  return { row: out, gained, produced };
}

function rotateCW(g: Grid): Grid {
  const n = g.length;
  const out = emptyGrid(n);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) out[c][n - 1 - r] = g[r][c];
  return out;
}
function rotateCCW(g: Grid): Grid {
  const n = g.length;
  const out = emptyGrid(n);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) out[n - 1 - c][r] = g[r][c];
  return out;
}
function flipH(g: Grid): Grid {
  return g.map((r) => [...r].reverse());
}

/** 返回移动后的 grid、得分增量、是否有效移动、本次合出的数值列表 */
export function moveValues(
  values: Grid,
  dir: Direction
): { next: Grid; gained: number; moved: boolean; produced: number[] } {
  let working = cloneGrid(values);
  // 统一转成向左
  if (dir === "up") working = rotateCCW(working);
  else if (dir === "down") working = rotateCW(working);
  else if (dir === "right") working = flipH(working);

  let gained = 0;
  const produced: number[] = [];
  const next = working.map((row) => {
    const r = slideRowLeft(row);
    gained += r.gained;
    produced.push(...r.produced);
    return r.row;
  });

  let out = next;
  if (dir === "up") out = rotateCW(next);
  else if (dir === "down") out = rotateCCW(next);
  else if (dir === "right") out = flipH(next);

  const moved = JSON.stringify(out) !== JSON.stringify(values);
  return { next: out, gained, moved, produced };
}

/** 高级移动：返回带 id 的 tiles（用于动画：尽量复用旧 tile id） */
export function moveTiles(
  tiles: Tile[],
  dir: Direction,
  size = SIZE
): { tiles: Tile[]; gained: number; moved: boolean; merges: Array<[number, number]>; produced: number[] } {
  const values = valuesFromTiles(tiles, size);
  const { next, gained, moved, produced } = moveValues(values, dir);
  if (!moved) return { tiles, gained: 0, moved: false, merges: [], produced: [] };

  // 为动画重建 tiles：策略——按目标格匹配旧 tile，能复用则复用 id。
  // 先把旧 tiles 按值分组，移动后按顺序消费，保证滑动观感连续。
  const byValue = new Map<number, Tile[]>();
  for (const t of tiles) {
    if (!byValue.has(t.value)) byValue.set(t.value, []);
    byValue.get(t.value)!.push(t);
  }

  // 计算每个目标格是由哪些源值合并而来的（逆向推导简化版：直接复用/新建）
  const result: Tile[] = [];
  const merges: Array<[number, number]> = [];
  const used = new Set<number>();

  // 将 next 的每个格子与旧 tile 做贪心匹配
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const v = next[r][c];
      if (!v) continue;
      let picked: Tile | undefined;
      // 优先找同值未使用的旧 tile
      const pool = byValue.get(v)?.filter((t) => !used.has(t.id));
      if (pool && pool.length) {
        picked = pool[0];
        used.add(picked.id);
        result.push({ ...picked, row: r, col: c, isNew: false, merged: true });
        merges.push([r, c]);
      } else {
        // 合并产生的新 tile（值为 sum），找两个一半值的旧 tile 标记已用
        const half = v / 2;
        const halfPool = byValue.get(half)?.filter((t) => !used.has(t.id)) ?? [];
        halfPool.slice(0, 2).forEach((t) => used.add(t.id));
        result.push({ id: nextTileId(), value: v, row: r, col: c, merged: true });
        merges.push([r, c]);
      }
    }
  }
  return { tiles: result, gained, moved: true, merges, produced };
}

export function spawnRandomTile(tiles: Tile[], size = SIZE): Tile | null {
  const values = valuesFromTiles(tiles, size);
  const empties = emptyCells(values);
  if (!empties.length) return null;
  const [row, col] = empties[Math.floor(Math.random() * empties.length)];
  const value = Math.random() < 0.9 ? 2 : 4;
  return { id: nextTileId(), value, row, col, isNew: true };
}

export function canMove(values: Grid): boolean {
  if (emptyCells(values).length > 0) return true;
  const n = values.length;
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      const v = values[r][c];
      if (c + 1 < n && values[r][c + 1] === v) return true;
      if (r + 1 < n && values[r + 1][c] === v) return true;
    }
  return false;
}

export function hasWon(values: Grid, target = 2048): boolean {
  return values.flat().some((v) => v >= target);
}
