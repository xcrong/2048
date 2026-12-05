import { For, Show, createEffect, createSignal, onCleanup, onMount } from "solid-js";
import {
  SIZE,
  canMove,
  moveTiles,
  spawnRandomTile,
  tilesFromValues,
  valuesFromTiles,
  type Direction,
  type Snapshot,
  type Tile,
} from "./game/engine";
import {
  AI_DEPTH_DEFAULT,
  AI_DEPTH_MAX,
  AI_DEPTH_MIN,
  MAX_HISTORY,
  formatTime,
  loadAiDepth,
  loadAuto,
  loadBest,
  loadSaves,
  persistSaves,
  saveAiDepth,
  saveAuto,
  saveBest,
  uid,
  type SaveSlot,
} from "./game/storage";
import {
  ensureAudio,
  isMuted,
  playClick,
  playInvalid,
  playMerges,
  playMove,
  playOver,
  playUndo,
  playWin,
  setMuted,
} from "./game/sound";
import { loadTheme, saveTheme, type Theme } from "./game/theme";
import { chooseMove } from "./game/ai";
import { NotifyStack, createNotifier } from "./components/Notify";
import type { AiRequest, AiResponse } from "./game/ai.worker";

const DIRS: Record<string, Direction> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  w: "up",
  W: "up",
  s: "down",
  S: "down",
  a: "left",
  A: "left",
  d: "right",
  D: "right",
};

/** AI 托管步速：固定每秒 2 步，看海节奏 */
const AI_STEP_MS = 500;

function maxTile(tiles: Tile[]) {
  return tiles.reduce((m, t) => Math.max(m, t.value), 0);
}

export default function App() {
  const [tiles, setTiles] = createSignal<Tile[]>([]);
  const [score, setScore] = createSignal(0);
  const [best, setBest] = createSignal(0);
  const [moves, setMoves] = createSignal(0);
  const [past, setPast] = createSignal<Snapshot[]>([]);
  const [future, setFuture] = createSignal<Snapshot[]>([]);
  const [won, setWon] = createSignal(false);
  const [over, setOver] = createSignal(false);
  const notifier = createNotifier();
  const notify = notifier.notify;
  const [saves, setSaves] = createSignal<SaveSlot[]>([]);
  const [saveName, setSaveName] = createSignal("");
  const [installEvt, setInstallEvt] = createSignal<any>(null);
  const [mutedUi, setMutedUi] = createSignal(false);
  /** 移动端底部抽屉：存档 / 历史 / AI 设置 / 帮助 / 更多各用独立弹窗，不共用 */
  type SheetKind = "saves" | "history" | "ai" | "help" | "more";
  const SHEET_TITLES: Record<SheetKind, string> = {
    saves: "手动存档",
    history: "回退历史",
    ai: "AI 设置",
    help: "玩法说明",
    more: "更多功能",
  };
  const [sheet, setSheet] = createSignal<SheetKind | null>(null);
  const [aiOn, setAiOn] = createSignal(false);
  const [aiDepth, setAiDepth] = createSignal(AI_DEPTH_DEFAULT);
  /** 主题：classic 米色原版 / mc 像素方块风，顶栏与更多抽屉共用切换，持久到 localStorage */
  const [theme, setThemeState] = createSignal<Theme>("classic");
  function setTheme(t: Theme) {
    if (t === theme()) return;
    setThemeState(t);
    saveTheme(t);
    playClick();
    notify(t === "mc" ? "已切换到 MC 主题" : "已切换到经典主题", "success");
  }

  /** 打开某张卡片：桌面端在侧栏内滚动，移动端打开该卡片的独立弹窗 */
  function gotoCard(kind: SheetKind, id: string) {
    if (window.matchMedia("(max-width: 899px)").matches) {
      setSheet(kind);
    } else {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  let boardRef: HTMLDivElement | undefined;
  let wrapRef: HTMLDivElement | undefined;
  const [boardPx, setBoardPx] = createSignal(0);

  /** 移动端棋盘自适应：实测 wrap 剩余空间，取 min(宽,高) 为边长，填满且不溢出 */
  function fitBoard() {
    const el = wrapRef;
    if (!el) return;
    if (!window.matchMedia("(max-width: 899px)").matches) {
      setBoardPx(0);
      return;
    }
    const r = el.getBoundingClientRect();
    setBoardPx(Math.max(0, Math.floor(Math.min(r.width, r.height))));
  }

  function snapshot(): Snapshot {
    return {
      values: valuesFromTiles(tiles(), SIZE),
      score: score(),
      best: best(),
      won: won(),
      over: over(),
      moveCount: moves(),
    };
  }

  function restore(s: Snapshot, opts?: { keepHistory?: boolean }) {
    const rebuilt = tilesFromValues(s.values);
    // 恢复后去掉动画标记，避免整盘弹跳
    rebuilt.forEach((t) => {
      t.isNew = false;
      t.merged = false;
    });
    setTiles(rebuilt);
    setScore(s.score);
    setBest(Math.max(s.best, loadBest()));
    setMoves(s.moveCount);
    setWon(s.won);
    setOver(s.over);
    if (!opts?.keepHistory) {
      /* 调用方已处理历史栈 */
    }
    persist();
  }

  function persist() {
    saveAuto(snapshot());
    saveBest(best());
    persistSaves(saves());
  }

  function pushPast() {
    setPast((p) => {
      const next = [...p, snapshot()];
      if (next.length > MAX_HISTORY) next.splice(0, next.length - MAX_HISTORY);
      return next;
    });
  }

  function startFresh(countAsHistory: boolean) {
    if (countAsHistory && tiles().length) pushPast();
    setFuture([]);
    const t1 = spawnRandomTile([], SIZE)!;
    const t2 = spawnRandomTile([t1], SIZE)!;
    // 首局不计回退？这里计入则撤销可回到开局前，按需求保留为一步历史
    setTiles([t1, t2]);
    setScore(0);
    setMoves(0);
    setWon(false);
    setOver(false);
    playClick();
    persist();
  }

  function applyMove(dir: Direction, opts?: { quiet?: boolean }) {
    if (over()) return;
    const quiet = opts?.quiet ?? false;
    const current = tiles();
    const res = moveTiles(current, dir, SIZE);
    if (!res.moved) {
      if (!quiet) playInvalid();
      return;
    }
    pushPast();
    setFuture([]);
    const gained = res.gained;
    const nextScore = score() + gained;
    setScore(nextScore);
    if (nextScore > best()) {
      setBest(nextScore);
      saveBest(nextScore);
    }
    const withSpawn: Tile[] = [...res.tiles.map((t) => ({ ...t, isNew: false }))];
    const spawned = spawnRandomTile(withSpawn, SIZE);
    if (spawned) withSpawn.push(spawned);
    setTiles(withSpawn);
    setMoves((m) => m + 1);

    const values = valuesFromTiles(withSpawn, SIZE);
    const reached = values.flat().some((v) => v >= 2048);
    if (!quiet) {
      if (res.produced.length > 0) {
        playMerges(res.produced);
      } else {
        playMove();
      }
    }
    if (reached && !won()) {
      setWon(true);
      if (!quiet) playWin();
      notify("你拼出了 2048！", "success");
    }
    if (!canMove(values)) {
      setOver(true);
      if (!quiet) playOver();
      notify("棋盘已满，对局结束", "warn");
    }
    persist();
  }

  // ---- AI 托管（看海模式）：计算在 Web Worker 里，主线程只管收结果走棋 ----
  let aiWorker: Worker | null = null;
  let aiJobId = 0;
  let aiPending: { jobId: number; fingerprint: string } | null = null;

  function getAiWorker(): Worker | null {
    if (aiWorker) return aiWorker;
    try {
      const w = new Worker(new URL("./game/ai.worker.ts", import.meta.url), {
        type: "module",
      });
      w.onmessage = onAiMessage;
      w.onerror = () => {
        // Worker 异常则丢弃，后续降级为同线程计算
        try {
          w.terminate();
        } catch {
          /* ignore */
        }
        if (aiWorker === w) aiWorker = null;
      };
      aiWorker = w;
    } catch {
      aiWorker = null;
    }
    return aiWorker;
  }

  function onAiMessage(e: MessageEvent<AiResponse>) {
    const pending = aiPending;
    aiPending = null;
    if (!pending || e.data.jobId !== pending.jobId) return;
    if (!aiOn()) return;
    // 思考期间棋盘变了（手动走棋 / 撤销 / 新开局），丢弃过期结果等下一拍
    if (JSON.stringify(valuesFromTiles(tiles(), SIZE)) !== pending.fingerprint) return;
    if (over()) {
      setAiOn(false);
      notify("AI 托管结束：棋局已终局", "warn");
      return;
    }
    if (!e.data.dir) {
      setAiOn(false);
      notify("AI 托管结束：没有可走的步骤了", "warn");
      return;
    }
    // 拼出 2048 不再弹窗：只响一声 + 发条通知，棋局不断
    applyMove(e.data.dir);
  }

  function aiStep() {
    if (!aiOn()) return;
    if (over()) {
      setAiOn(false);
      notify("AI 托管结束：棋局已终局", "warn");
      return;
    }
    if (aiPending) return; // 上一步还没算完，跳过这一拍，避免请求堆积
    const values = valuesFromTiles(tiles(), SIZE);
    const maxDepth = aiDepth();
    const w = getAiWorker();
    if (!w) {
      // 降级：不支持 Worker 的环境用同线程计算
      const pick = chooseMove(values, { timeBudgetMs: 250, maxDepth });
      if (!pick) {
        setAiOn(false);
        notify("AI 托管结束：没有可走的步骤了", "warn");
        return;
      }
      applyMove(pick.dir);
      return;
    }
    const jobId = ++aiJobId;
    aiPending = { jobId, fingerprint: JSON.stringify(values) };
    const req: AiRequest = { jobId, values, maxDepth, timeBudgetMs: 250 };
    w.postMessage(req);
  }

  /** 高级设置：调整 AI 搜索层数（1–8，默认 5），即时生效并持久保存 */
  function changeAiDepth(v: number) {
    const d = Math.min(AI_DEPTH_MAX, Math.max(AI_DEPTH_MIN, Math.round(v) || AI_DEPTH_DEFAULT));
    setAiDepth(d);
    saveAiDepth(d);
  }

  function toggleAi() {
    if (aiOn()) {
      setAiOn(false);
      notify("已停止 AI 托管");
      return;
    }
    if (over()) {
      notify("本局已结束，新开一局后再托管吧");
      return;
    }
    ensureAudio();
    setAiOn(true);
    playClick();
    notify("AI 托管开始（每秒 2 步），按 G 或按钮停止", "success");
    aiStep();
  }

  function undo() {
    const p = past();
    if (!p.length) {
      notify("没有可回退的步骤了");
      return;
    }    const prev = p[p.length - 1];
    setPast(p.slice(0, -1));
    setFuture((f) => [...f, snapshot()]);
    restore(prev, { keepHistory: true });
    playUndo();
    notify(`已回退 1 步（剩余可回退 ${p.length - 1} 步）`);
  }

  function redo() {
    const f = future();
    if (!f.length) {
      notify("没有可重做的步骤了");
      return;
    }
    const next = f[f.length - 1];
    setFuture(f.slice(0, -1));
    setPast((p) => {
      const np = [...p, snapshot()];
      if (np.length > MAX_HISTORY) np.splice(0, np.length - MAX_HISTORY);
      return np;
    });
    restore(next, { keepHistory: true });
    playUndo();
    notify("已重做 1 步");
  }

  /** 跳到历史中任意一步：之后的状态自动变为可重做 */
  function jumpTo(index: number) {
    const p = past();
    if (index < 0 || index >= p.length) return;
    const timeline = [...p, snapshot()];
    const target = timeline[index];
    const forward = timeline.slice(index + 1).reverse();
    setPast(timeline.slice(0, index));
    setFuture(forward);
    restore(target, { keepHistory: true });
    setSheet(null);
    playUndo();
    notify(`已回到第 ${target.moveCount} 步（之后 ${forward.length} 步可重做）`);
  }

  // ---- 手动存档 ----
  function createSave() {
    const name =
      saveName().trim() ||
      `存档 ${saves().length + 1} · ${score()} 分 · ${maxTile(tiles())}`;
    const slot: SaveSlot = { id: uid(), name, createdAt: Date.now(), snapshot: snapshot() };
    const list = [slot, ...saves()].slice(0, 20);
    setSaves(list);
    persistSaves(list);
    saveAuto(snapshot());
    setSaveName("");
    playClick();
    notify(`已保存「${name}」`, "success");
  }

  function loadSave(slot: SaveSlot) {
    pushPast();
    setFuture([]);
    restore(slot.snapshot, { keepHistory: true });
    setSheet(null);
    playClick();
    notify(`已载入「${slot.name}」`, "success");
  }

  function overwriteSave(slot: SaveSlot) {
    const list = saves().map((s) =>
      s.id === slot.id ? { ...s, createdAt: Date.now(), snapshot: snapshot() } : s
    );
    setSaves(list);
    persistSaves(list);
    notify(`已用当前棋局覆盖「${slot.name}」`, "success");
  }

  function deleteSave(id: string) {
    const target = saves().find((s) => s.id === id);
    setSaves(saves().filter((s) => s.id !== id));
    persistSaves(saves());
    notify(target ? `已删除「${target.name}」` : "已删除存档");
  }

  function exportAll() {
    const blob = new Blob([JSON.stringify(saves(), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `2048-存档-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify("已导出全部存档为 JSON", "success");
  }

  async function importFile(file: File | undefined) {
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text) as SaveSlot[];
      if (!Array.isArray(data)) throw new Error("bad file");
      const cleaned = data
        .filter((s) => s && s.snapshot && Array.isArray(s.snapshot.values))
        .map((s) => ({ ...s, id: s.id || uid() }))
        .slice(0, 20);
      setSaves(cleaned);
      persistSaves(cleaned);
      notify(`已导入 ${cleaned.length} 个存档`, "success");
    } catch {
      notify("导入失败：文件格式不正确", "warn");
    }
  }

  // ---- 输入：键盘 ----
  function onKey(e: KeyboardEvent) {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (e.key in DIRS || ["W", "A", "S", "D", "w", "a", "s", "d"].includes(e.key)) {
      e.preventDefault();
      applyMove(DIRS[e.key] ?? DIRS[e.key.toLowerCase()]);
    } else if (e.key === "z" || e.key === "Z") {
      if (e.shiftKey) redo();
      else undo();
    } else if (e.key === "y" || e.key === "Y") {
      redo();
    } else if (e.key === "g" || e.key === "G") {
      toggleAi();
    } else if (e.key === "Escape") {
      setSheet(null);
    } else if (e.key === "n" || e.key === "N") {
      startFresh(true);
    }
  }

  // ---- 输入：触摸滑动 ----
  let touchStart: { x: number; y: number } | null = null;
  function onTouchStart(e: TouchEvent) {
    const t = e.touches[0];
    touchStart = { x: t.clientX, y: t.clientY };
  }
  function onTouchEnd(e: TouchEvent) {
    if (!touchStart) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStart.x;
    const dy = t.clientY - touchStart.y;
    touchStart = null;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    if (Math.max(absX, absY) < 24) return;
    const dir: Direction = absX > absY ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
    e.preventDefault();
    applyMove(dir);
  }
  function onTouchMove(e: TouchEvent) {
    // 仅滑动进行中拦截：棋盘已有 touch-action:none，显式 preventDefault 防 iOS 橡皮筋；
    // 桌面鼠标无 touch 事件，不受影响；passive:false 才能生效
    if (touchStart) e.preventDefault();
  }

  // ---- PWA 安装 ----
  function onBeforeInstall(e: Event) {
    e.preventDefault();
    setInstallEvt(e);
  }

  async function installApp() {
    const evt = installEvt();
    if (!evt) {
      notify("已是独立应用，或浏览器暂不支持安装提示");
      return;
    }
    (evt as any).prompt();
    try {
      await (evt as any).userChoice;
    } finally {
      setInstallEvt(null);
    }
  }

  onMount(() => {
    setMutedUi(isMuted());
    setBest(loadBest());
    setAiDepth(loadAiDepth());
    setSaves(loadSaves());
    setThemeState(loadTheme());
    // 棋盘尺寸跟随剩余空间：弹窗徽标显隐、旋转、浏览器 chrome 伸缩都会触发
    const ro = new ResizeObserver(fitBoard);
    if (wrapRef) ro.observe(wrapRef);
    window.addEventListener("resize", fitBoard);
    onCleanup(() => {
      ro.disconnect();
      window.removeEventListener("resize", fitBoard);
    });
    const auto = loadAuto();
    if (auto && Array.isArray(auto.values) && auto.values.length === SIZE) {
      try {
        restore(auto, { keepHistory: true });
        if (!canMove(auto.values)) setOver(true);
        return;
      } catch {
        /* 回退到新开 */
      }
    }
    startFresh(false);
  });

  createEffect(() => {
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", ensureAudio);
    window.addEventListener("beforeinstallprompt", onBeforeInstall as EventListener);
    onCleanup(() => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", ensureAudio);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall as EventListener);
    });
  });

  createEffect(() => {
    const el = boardRef;
    if (!el) return;
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: false });
    onCleanup(() => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
    });
  });

  // AI 托管循环：固定每秒 2 步，开关变化时重建定时器
  createEffect(() => {
    if (!aiOn()) return;
    const timer = window.setInterval(aiStep, AI_STEP_MS);
    onCleanup(() => window.clearInterval(timer));
  });

  const canUndo = () => past().length > 0;
  const canRedo = () => future().length > 0;
  const historyPct = () => Math.min(100, Math.round((past().length / MAX_HISTORY) * 100));

  return (
    <div class="page" data-theme={theme()}>
      <header class="topbar">
        <div class="top-title">
          <h1 class="title">从容 2048</h1>
          <p class="subtitle">合并数字，拼出 2048！</p>
        </div>
        <div class="top-actions">
          <button
            class="btn ghost sm icon-btn"
            aria-label={mutedUi() ? "取消静音" : "静音"}
            title={mutedUi() ? "取消静音" : "静音"}
            onClick={() => {
              const next = !mutedUi();
              setMuted(next);
              setMutedUi(next);
              if (!next) playClick();
              notify(next ? "已静音" : "已开启音效");
            }}
          >
            <span class="top-ico" aria-hidden="true">
              {mutedUi() ? "🔇" : "🔊"}
            </span>
            <span class="top-btn-text">{mutedUi() ? "静音" : "音效"}</span>
          </button>
          <Show when={installEvt()}>
            <button class="btn ghost install-top" onClick={installApp}>
              ⬇ 安装应用
            </button>
          </Show>
          <button
            class="btn ghost sm icon-btn"
            aria-label={theme() === "mc" ? "切换到经典主题" : "切换到 MC 主题"}
            title={theme() === "mc" ? "切换到经典主题" : "切换到 MC 主题"}
            aria-pressed={theme() === "mc"}
            onClick={() => setTheme(theme() === "mc" ? "classic" : "mc")}
          >
            <span class="top-ico" aria-hidden="true">
              {theme() === "mc" ? "🌾" : "⛏"}
            </span>
            <span class="top-btn-text">{theme() === "mc" ? "经典" : "MC"}</span>
          </button>
          <button
            class="btn ghost sm icon-btn"
            aria-label="玩法说明"
            title="玩法说明"
            onClick={() => gotoCard("help", "card-help")}
          >
            <span class="top-ico" aria-hidden="true">
              ⓘ
            </span>
            <span class="top-btn-text">玩法说明</span>
          </button>
        </div>
      </header>

      <main class="layout">
        {/* 左：棋盘区 */}
        <section class="board-col">
          <div class="stats">
            <div class="stat">
              <span class="stat-label">分数</span>
              <strong class="stat-num">{score()}</strong>
            </div>
            <div class="stat">
              <span class="stat-label">最高</span>
              <strong class="stat-num gold">{best()}</strong>
            </div>
            <div class="stat">
              <span class="stat-label">步数</span>
              <strong class="stat-num">{moves()}</strong>
            </div>
            <div class="stat">
              <span class="stat-label">可回退</span>
              <strong class="stat-num jade">
                {past().length}
                <span class="stat-max">/{MAX_HISTORY}</span>
              </strong>
            </div>
          </div>

          <div class="history-bar" title={`历史记录 ${past().length}/${MAX_HISTORY}`}>
            <div class="history-fill" style={{ width: `${historyPct()}%` }} />
            <span class="history-text">
              {past().length === 0
                ? "走一步试试，历史从这里开始"
                : past().length >= MAX_HISTORY
                  ? `历史已满（保留最近 ${MAX_HISTORY} 步）`
                  : `已记录 ${past().length} 步 · 最多 ${MAX_HISTORY} 步`}
            </span>
          </div>

          <div ref={wrapRef} class="board-wrap">
          <div
            ref={boardRef}
            class="board"
            style={boardPx() > 0 ? { width: `${boardPx()}px` } : undefined}
          >
            <div class="cells">
              <For each={Array.from({ length: SIZE * SIZE })}>
                {(_) => <div class="cell" />}
              </For>
            </div>
            <div class="tiles">
              <For each={tiles()}>
                {(t) => (
                  <div
                    class="tile-slot"
                    style={{
                      left: `${(t.col * 100) / SIZE}%`,
                      top: `${(t.row * 100) / SIZE}%`,
                      width: `${100 / SIZE}%`,
                      height: `${100 / SIZE}%`,
                    }}
                  >
                    <div class={`tile v${t.value}`} data-len={String(t.value).length}>
                      {t.value}
                    </div>
                  </div>
                )}
              </For>
            </div>

            <Show when={over()}>
              <div class="overlay">
                <div class="overlay-card">
                  <div class="overlay-seal dim">游戏结束</div>
                  <p>
                    本局得分 <strong>{score()}</strong> · 共 <strong>{moves()}</strong> 步
                  </p>
                  <div class="overlay-btns">
                    <button class="btn primary" onClick={() => startFresh(true)}>
                      再来一局
                    </button>
                    <button class="btn" disabled={!canUndo()} onClick={undo}>
                      回退一步
                    </button>
                  </div>
                </div>
              </div>
            </Show>
          </div>
          </div>

          <div class="controls">
            <button class="btn primary" onClick={() => startFresh(true)} title="快捷键 N">
              新开一局
            </button>
            <button class="btn" disabled={!canUndo()} onClick={undo} title="快捷键 Z">
              ⟲ 撤销
            </button>
            <button
              class="btn redo-btn"
              disabled={!canRedo()}
              onClick={redo}
              title="快捷键 Y / Shift+Z"
            >
              ⟳ 重做
            </button>
            <button
              class={aiOn() ? "btn ai-on" : "btn"}
              onClick={toggleAi}
              title="快捷键 G：AI 自动游玩，每秒 2 步"
            >
              {aiOn() ? "⏸ 停止托管" : "🤖 AI 托管"}
            </button>
            <button
              class="btn more-btn"
              onClick={() => setSheet("more")}
              aria-label="更多功能：重做、存档、历史、AI 设置、帮助"
              title="更多功能"
            >
              ⋯更多
            </button>
          </div>

          <p class="hint">方向键 / WASD 或滑动棋盘移动 · Z 撤销 · Y 重做 · G 托管</p>
        </section>

        {/* 右：功能区（桌面端侧栏 / 移动端独立弹窗） */}
        <aside class={sheet() ? `side-col open show-${sheet()}` : "side-col"}>
          <div class="sheet-bar">
            <strong>{sheet() ? SHEET_TITLES[sheet()!] : ""}</strong>
            <button class="mini" onClick={() => setSheet(null)}>
              关闭
            </button>
          </div>
          <section class="card" id="card-saves">
            <div class="card-head">
              <h2>手动存档</h2>
              <span class="count">{saves().length}/20</span>
            </div>
            <div class="save-new">
              <input
                class="input"
                placeholder="给这个局面起个名字（可选）"
                value={saveName()}
                onInput={(e) => setSaveName(e.currentTarget.value)}
                maxlength={24}
              />
              <button class="btn primary" onClick={createSave}>
                保存当前
              </button>
            </div>
            <Show
              when={saves().length > 0}
              fallback={<p class="empty">还没有存档。打到关键局面时，点「保存当前」把它冻起来。</p>}
            >
              <ul class="save-list">
                <For each={saves()}>
                  {(s) => (
                    <li class="save-item">
                      <div class="save-meta">
                        <strong class="save-name">{s.name}</strong>
                        <span class="save-sub">
                          {formatTime(s.createdAt)} · {s.snapshot.score} 分 ·{" "}
                          {s.snapshot.moveCount} 步
                        </span>
                      </div>
                      <div class="save-btns">
                        <button class="mini" onClick={() => loadSave(s)}>
                          载入
                        </button>
                        <button class="mini" onClick={() => overwriteSave(s)} title="用当前局面覆盖此存档">
                          覆盖
                        </button>
                        <button class="mini danger" onClick={() => deleteSave(s.id)}>
                          删除
                        </button>
                      </div>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <div class="save-io">
              <button class="btn ghost sm" onClick={exportAll} disabled={saves().length === 0}>
                导出 JSON
              </button>
              <label class="btn ghost sm file">
                导入 JSON
                <input
                  type="file"
                  accept="application/json,.json"
                  hidden
                  onChange={(e) => {
                    importFile(e.currentTarget.files?.[0]);
                    e.currentTarget.value = "";
                  }}
                />
              </label>
            </div>
          </section>

          <section class="card" id="card-history">
            <div class="card-head">
              <h2>回退历史</h2>
              <span class="count">
                {past().length}/{MAX_HISTORY}
              </span>
            </div>
            <p class="muted">
              每次有效移动记 1 步，最多保留最近 {MAX_HISTORY}{" "}
              步。点下面任意一步可直接跳回，跳过的内容自动变为可重做；载入存档前当前局面也会自动记入历史，不怕丢。
            </p>
            <div class="row-btns">
              <button class="btn sm" disabled={!canUndo()} onClick={undo}>
                撤销一步
              </button>
              <button class="btn sm" disabled={!canRedo()} onClick={redo}>
                重做一步
              </button>
              <button
                class="btn ghost sm"
                disabled={past().length === 0 && future().length === 0}
                onClick={() => {
                  setPast([]);
                  setFuture([]);
                  persist();
                  notify("已清空回退历史");
                }}
              >
                清空历史
              </button>
            </div>
            <Show when={future().length > 0}>
              <p class="muted">另有 {future().length} 步可重做。</p>
            </Show>
            <Show when={past().length > 0}>
              <p class="muted" style="margin-bottom:6px">
                历史时间线（点任意一步直接回到）：
              </p>
              <ol class="history-list">
                <For each={[...past()].map((s, i) => ({ s, i })).reverse()}>
                  {({ s, i }) => (
                    <li>
                      <button class="hist-item" onClick={() => jumpTo(i)}>
                        <span class="hist-step">第 {s.moveCount} 步</span>
                        <span>{s.score} 分</span>
                        <span>最大 {Math.max(...s.values.flat())}</span>
                      </button>
                    </li>
                  )}
                </For>
              </ol>
            </Show>
          </section>

          <section class="card" id="card-ai">
            <div class="card-head">
              <h2>AI 设置</h2>
              <span class="count">{aiDepth()} 层</span>
            </div>
            <p class="muted">
              搜索层数越高 AI 看得越远，但单步思考越久（每步最多想
              250ms，超时用已算好的层数走）。默认 5 层，最高 8 层，改完即时生效。
            </p>
            <div class="ai-setting">
              <span class="ai-range-min">1</span>
              <input
                type="range"
                class="ai-range"
                min={AI_DEPTH_MIN}
                max={AI_DEPTH_MAX}
                step={1}
                value={aiDepth()}
                onInput={(e) => changeAiDepth(Number(e.currentTarget.value))}
                aria-label="AI 搜索层数"
              />
              <span class="ai-range-max">8</span>
              <button
                class="mini"
                onClick={() => {
                  changeAiDepth(AI_DEPTH_DEFAULT);
                  notify(`已恢复默认 ${AI_DEPTH_DEFAULT} 层`);
                }}
              >
                恢复默认
              </button>
            </div>
          </section>

          <section class="card" id="card-more">
            <div class="card-head">
              <h2>更多功能</h2>
            </div>
            <div class="more-list">
              <div class="theme-row" role="group" aria-label="主题切换">
                <button
                  class={theme() === "classic" ? "btn sm theme-on" : "btn sm ghost"}
                  aria-pressed={theme() === "classic"}
                  onClick={() => setTheme("classic")}
                >
                  🌾 经典
                </button>
                <button
                  class={theme() === "mc" ? "btn sm theme-on" : "btn sm ghost"}
                  aria-pressed={theme() === "mc"}
                  onClick={() => setTheme("mc")}
                >
                  ⛏ MC
                </button>
              </div>
              <button
                class="btn"
                disabled={!canRedo()}
                onClick={() => {
                  redo();
                  setSheet(null);
                }}
                title="快捷键 Y / Shift+Z"
              >
                ⟳ 重做{future().length > 0 ? `（${future().length} 步可重做）` : ""}
              </button>
              <button
                class="btn"
                onClick={() => {
                  const next = !mutedUi();
                  setMuted(next);
                  setMutedUi(next);
                  if (!next) playClick();
                  notify(next ? "已静音" : "已开启音效");
                }}
              >
                {mutedUi() ? "🔇 开启音效" : "🔊 静音"}
              </button>
              <button class="btn" onClick={() => setSheet("saves")}>
                存档管理（{saves().length}/20）
              </button>
              <button class="btn" onClick={() => setSheet("history")}>
                回退历史（{past().length}/{MAX_HISTORY}）
              </button>
              <button class="btn" onClick={() => setSheet("ai")}>
                AI 设置（{aiDepth()} 层）
              </button>
              <button class="btn ghost" onClick={() => setSheet("help")}>
                玩法说明
              </button>
              <button
                class="btn ghost"
                disabled={past().length === 0 && future().length === 0}
                onClick={() => {
                  setPast([]);
                  setFuture([]);
                  persist();
                  setSheet(null);
                  notify("已清空回退历史");
                }}
              >
                清空历史
              </button>
              <Show when={installEvt()}>
                <button class="btn ghost" onClick={installApp}>
                  ⬇ 安装应用
                </button>
              </Show>
            </div>
          </section>

          <section class="card" id="card-help">
            <div class="card-head">
              <h2>玩法说明</h2>
            </div>
            <p class="muted">合并数字，拼出 2048！方向键 / WASD 或滑动棋盘移动合并。</p>
            <h3 class="help-h">怎么玩</h3>
            <p class="muted">
              滑动棋盘或使用方向键 / WASD 移动方块，相同数字相撞即合并。拼出{" "}
              <strong>2048</strong> 会响一声庆祝，之后照玩不误，目标就是无止境地刷更高分。
            </p>
            <h3 class="help-h">快捷键</h3>
            <p class="muted">
              <kbd>←↑↓→</kbd> 移动 · <kbd>Z</kbd> 撤销 · <kbd>Shift+Z</kbd>/
              <kbd>Y</kbd> 重做 · <kbd>G</kbd> AI 托管 · <kbd>N</kbd> 新开一局
            </p>
            <h3 class="help-h">AI 托管</h3>
            <p class="muted">
              点「🤖 AI 托管」或按 <kbd>G</kbd> 让 AI 接管棋盘，每秒走 2
              步，适合泡杯茶慢慢看。托管中可随时手动走棋、撤销，或再按一次停止；终局时会自动停下。
            </p>
            <h3 class="help-h">存档与回退</h3>
            <p class="muted">
              每一次有效移动都会记入历史，最多保留 {MAX_HISTORY}{" "}
              步，可随时撤销 / 重做，也可在时间线点任意一步直接跳回。「手动存档」可把任意局面存成多个档位，支持覆盖、删除、导出
              JSON 与导入恢复。刷新页面会自动恢复上次进度。
            </p>
          </section>
        </aside>
      </main>

      <Show when={sheet() !== null}>
        <div class="sheet-backdrop" onClick={() => setSheet(null)} />
      </Show>

      <footer class="foot">
        <span>从容 2048 · 纯前端单机版 · 进度保存在本机浏览器</span>
        <span class="dot">·</span>
        <span>
          最大方块 <strong>{maxTile(tiles()) || "—"}</strong>
        </span>
      </footer>

      {/* 通知：右上角弹出堆叠， transient 悬浮，不挤布局 */}
      <NotifyStack items={notifier.items()} onClose={notifier.dismiss} />
    </div>
  );
}
