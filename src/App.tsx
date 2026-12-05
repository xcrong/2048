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
import { applyTheme, loadTheme, saveTheme, type Theme } from "./game/theme";
import { chooseMove } from "./game/ai";
import { NotifyStack, createNotifier } from "./components/Notify";
import { FitLabel } from "./components/FitLabel";
import { LANGS, formatSaveTime, initLang, lang, langName, setLang, t } from "./i18n";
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
  const [sheet, setSheet] = createSignal<SheetKind | null>(null);
  /** 右上设置菜单：当前展开的是主题还是语言下拉，Esc/点外部关闭 */
  const [openMenu, setOpenMenu] = createSignal<"theme" | "lang" | null>(null);
  const sheetTitle = () => (sheet() ? t(`sheet.${sheet()}`) : "");
  const [aiOn, setAiOn] = createSignal(false);
  const [aiDepth, setAiDepth] = createSignal(AI_DEPTH_DEFAULT);
  /** 主题：classic 米色原版 / mc 像素方块风，顶栏与更多抽屉共用切换，持久到 localStorage */
  const [theme, setThemeState] = createSignal<Theme>("classic");
  function setTheme(th: Theme) {
    if (th === theme()) return;
    setThemeState(th);
    saveTheme(th);
    applyTheme(th);
    playClick();
    notify(t(th === "mc" ? "notify.themeMc" : "notify.themeClassic"), "success");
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
      notify(t("notify.win"), "success");
    }
    if (!canMove(values)) {
      setOver(true);
      if (!quiet) playOver();
      notify(t("notify.over"), "warn");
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
      notify(t("notify.aiEndOver"), "warn");
      return;
    }
    if (!e.data.dir) {
      setAiOn(false);
      notify(t("notify.aiEndNoMove"), "warn");
      return;
    }
    // 拼出 2048 不再弹窗：只响一声 + 发条通知，棋局不断
    applyMove(e.data.dir);
  }

  function aiStep() {
    if (!aiOn()) return;
    if (over()) {
      setAiOn(false);
      notify(t("notify.aiEndOver"), "warn");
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
        notify(t("notify.aiEndNoMove"), "warn");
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
      notify(t("notify.aiStopped"));
      return;
    }
    if (over()) {
      notify(t("notify.aiOverNew"));
      return;
    }
    ensureAudio();
    setAiOn(true);
    playClick();
    notify(t("notify.aiStarted"), "success");
    aiStep();
  }

  function undo() {
    const p = past();
    if (!p.length) {
      notify(t("notify.noUndo"));
      return;
    }    const prev = p[p.length - 1];
    setPast(p.slice(0, -1));
    setFuture((f) => [...f, snapshot()]);
    restore(prev, { keepHistory: true });
    playUndo();
    notify(t("notify.undone", { left: p.length - 1 }));
  }

  function redo() {
    const f = future();
    if (!f.length) {
      notify(t("notify.noRedo"));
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
    notify(t("notify.redone"));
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
    notify(t("notify.jumped", { step: target.moveCount, fwd: forward.length }));
  }

  // ---- 手动存档 ----
  function createSave() {
    const name =
      saveName().trim() ||
      t("saves.defaultName", { i: saves().length + 1, score: score(), max: maxTile(tiles()) });
    const slot: SaveSlot = { id: uid(), name, createdAt: Date.now(), snapshot: snapshot() };
    const list = [slot, ...saves()].slice(0, 20);
    setSaves(list);
    persistSaves(list);
    saveAuto(snapshot());
    setSaveName("");
    playClick();
    notify(t("notify.saved", { name }), "success");
  }

  function loadSave(slot: SaveSlot) {
    pushPast();
    setFuture([]);
    restore(slot.snapshot, { keepHistory: true });
    setSheet(null);
    playClick();
    notify(t("notify.loaded", { name: slot.name }), "success");
  }

  function overwriteSave(slot: SaveSlot) {
    const list = saves().map((s) =>
      s.id === slot.id ? { ...s, createdAt: Date.now(), snapshot: snapshot() } : s
    );
    setSaves(list);
    persistSaves(list);
    notify(t("notify.overwrote", { name: slot.name }), "success");
  }

  function deleteSave(id: string) {
    const target = saves().find((s) => s.id === id);
    setSaves(saves().filter((s) => s.id !== id));
    persistSaves(saves());
    notify(target ? t("notify.deleted", { name: target.name }) : t("notify.deletedGeneric"));
  }

  function exportAll() {
    const blob = new Blob([JSON.stringify(saves(), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${t("saves.filePrefix")}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify(t("notify.exported"), "success");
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
      notify(t("notify.imported", { n: cleaned.length }), "success");
    } catch {
      notify(t("notify.importFail"), "warn");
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
      notify(t("notify.installTip"));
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
    initLang();
    setBest(loadBest());
    setAiDepth(loadAiDepth());
    setSaves(loadSaves());
    const initial = loadTheme();
    setThemeState(initial);
    applyTheme(initial);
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

  // 右上设置菜单：Esc 关闭
  createEffect(() => {
    if (openMenu() === null) return;
    const onDocKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    window.addEventListener("keydown", onDocKey);
    onCleanup(() => window.removeEventListener("keydown", onDocKey));
  });

  // 标题跟随语言
  createEffect(() => {
    try {
      document.title = t("app.titleNum");
    } catch {
      /* 忽略 */
    }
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

  // 主题变化即同步到 <html>（挂载点上移后 .page 不再带 data-theme）
  createEffect(() => applyTheme(theme()));

  return (
    <div class="page">
      <header class="topbar">
        <div class="top-title">
          <h1 class="title"><span class="title-num">{t("app.titleNum")}</span></h1>
          <p class="subtitle">{t("app.subtitle")}</p>
        </div>
        <div class="top-actions">
          <div class="menu-wrap">
            <button
              class="btn ghost sm menu-btn"
              aria-haspopup="true"
              aria-expanded={openMenu() === "theme"}
              aria-label={t("more.themeLabel")}
              title={t("more.themeLabel")}
              onClick={() => {
                setOpenMenu(openMenu() === "theme" ? null : "theme");
                playClick();
              }}
            >
              <span class="menu-ico" aria-hidden="true">
                {theme() === "mc" ? "⛏" : "🌾"}
              </span>
            </button>
            <Show when={openMenu() === "theme"}>
              <div class="menu-backdrop" onClick={() => setOpenMenu(null)} />
              <div class="menu-pop menu-pop-right" role="menu" aria-label={t("more.themeLabel")}>
                <button
                  class={theme() === "classic" ? "btn sm pop-item theme-on" : "btn sm ghost pop-item"}
                  aria-pressed={theme() === "classic"}
                  onClick={() => {
                    setTheme("classic");
                    setOpenMenu(null);
                  }}
                >
                  {t("more.classic")}
                </button>
                <button
                  class={theme() === "mc" ? "btn sm pop-item theme-on" : "btn sm ghost pop-item"}
                  aria-pressed={theme() === "mc"}
                  onClick={() => {
                    setTheme("mc");
                    setOpenMenu(null);
                  }}
                >
                  {t("more.mc")}
                </button>
              </div>
            </Show>
          </div>
          <div class="menu-wrap">
            <button
              class="btn ghost sm menu-btn"
              aria-haspopup="true"
              aria-expanded={openMenu() === "lang"}
              aria-label={t("more.langLabel")}
              title={t("more.langLabel")}
              onClick={() => {
                setOpenMenu(openMenu() === "lang" ? null : "lang");
                playClick();
              }}
            >
              <span class="menu-ico" aria-hidden="true">
                🌐
              </span>
            </button>
            <Show when={openMenu() === "lang"}>
              <div class="menu-backdrop" onClick={() => setOpenMenu(null)} />
              <div class="menu-pop menu-pop-right" role="menu" aria-label={t("more.langLabel")}>
                <For each={LANGS}>
                  {(l) => (
                    <button
                      class={lang() === l ? "btn sm pop-item theme-on" : "btn sm ghost pop-item"}
                      aria-pressed={lang() === l}
                      onClick={() => {
                        setOpenMenu(null);
                        if (l === lang()) return;
                        setLang(l);
                        playClick();
                        notify(t("notify.langChanged", { lang: langName(l) }), "success");
                      }}
                    >
                      {langName(l)}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>
          <button
            class="btn ghost sm icon-btn"
            aria-label={mutedUi() ? t("top.unmute") : t("top.mute")}
            title={mutedUi() ? t("top.unmute") : t("top.mute")}
            onClick={() => {
              const next = !mutedUi();
              setMuted(next);
              setMutedUi(next);
              if (!next) playClick();
              notify(t(next ? "notify.muted" : "notify.unmuted"));
            }}
          >
            <span class="top-ico" aria-hidden="true">
              {mutedUi() ? "🔇" : "🔊"}
            </span>
            <span class="top-btn-text">{mutedUi() ? t("top.muted") : t("top.sound")}</span>
          </button>
          <Show when={installEvt()}>
            <button class="btn ghost install-top" onClick={installApp}>
              {t("top.install")}
            </button>
          </Show>
          <button
            class="btn ghost sm icon-btn"
            aria-label={t("top.help")}
            title={t("top.help")}
            onClick={() => gotoCard("help", "card-help")}
          >
            <span class="top-ico" aria-hidden="true">
              ⓘ
            </span>
            <span class="top-btn-text">{t("top.help")}</span>
          </button>
        </div>
      </header>

      <main class="layout">
        {/* 左：棋盘区 */}
        <section class="board-col">
          <div class="stats">
            <div class="stat">
              <span class="stat-label">{t("stats.score")}</span>
              <strong class="stat-num">{score()}</strong>
            </div>
            <div class="stat">
              <span class="stat-label">{t("stats.best")}</span>
              <strong class="stat-num gold">{best()}</strong>
            </div>
            <div class="stat">
              <span class="stat-label">{t("stats.moves")}</span>
              <strong class="stat-num">{moves()}</strong>
            </div>
            <div class="stat">
              <span class="stat-label">{t("stats.undoable")}</span>
              <strong class="stat-num jade">
                {past().length}
                <span class="stat-max">/{MAX_HISTORY}</span>
              </strong>
            </div>
          </div>

          <div
            class="history-bar"
            title={t("historyBar.label", { n: past().length, max: MAX_HISTORY })}
          >
            <div class="history-fill" style={{ width: `${historyPct()}%` }} />
            <span class="history-text">
              {past().length === 0
                ? t("historyBar.start")
                : past().length >= MAX_HISTORY
                  ? t("historyBar.full", { max: MAX_HISTORY })
                  : t("historyBar.recorded", { n: past().length, max: MAX_HISTORY })}
            </span>
          </div>

          <div ref={wrapRef} class="board-wrap">
          <div
            ref={boardRef}
            class="board"
            tabindex={0}
            role="application"
            aria-label="2048"
            style={boardPx() > 0 ? { width: `${boardPx()}px` } : undefined}
          >
            <div class="cells">
              <For each={Array.from({ length: SIZE * SIZE })}>
                {(_) => <div class="cell" />}
              </For>
            </div>
            <div class="tiles">
              <For each={tiles()}>
                {(tile) => (
                  <div
                    class="tile-slot"
                    style={{
                      left: `${(tile.col * 100) / SIZE}%`,
                      top: `${(tile.row * 100) / SIZE}%`,
                      width: `${100 / SIZE}%`,
                      height: `${100 / SIZE}%`,
                    }}
                  >
                    <div class={`tile v${tile.value}${tile.isNew ? " is-new" : ""}${tile.merged ? " is-merged" : ""}`} data-len={String(tile.value).length}>
                      {tile.value}
                    </div>
                  </div>
                )}
              </For>
            </div>

            <Show when={over()}>
              <div class="overlay">
                <div class="overlay-card">
                  <div class="overlay-seal dim">{t("overlay.gameOver")}</div>
                  <p>
                    {t("overlay.scoreLabel")} <strong>{score()}</strong> ·{" "}
                    {t("overlay.movesLabel", { moves: moves() })}
                  </p>
                  <div class="overlay-btns">
                    <button class="btn primary" onClick={() => startFresh(true)}>
                      {t("overlay.again")}
                    </button>
                    <button class="btn" disabled={!canUndo()} onClick={undo}>
                      {t("overlay.undoBack")}
                    </button>
                  </div>
                </div>
              </div>
            </Show>
          </div>
          </div>

          <div class="controls">
            <button class="btn primary" onClick={() => startFresh(true)} title={t("controls.newTitle")} aria-keyshortcuts="n">
              <FitLabel text={t("controls.new")} />
            </button>
            <button class="btn" disabled={!canUndo()} onClick={undo} title={t("controls.undoTitle")} aria-keyshortcuts="z">
              <FitLabel text={t("controls.undo")} />
            </button>
            <button
              class="btn redo-btn"
              disabled={!canRedo()}
              onClick={redo}
              title={t("controls.redoTitle")}
              aria-keyshortcuts="y"
            >
              <FitLabel text={t("controls.redo")} />
            </button>
            <button
              class={aiOn() ? "btn ai-on" : "btn"}
              onClick={toggleAi}
              title={t("controls.aiTitle")}
              aria-keyshortcuts="g"
              aria-pressed={aiOn()}
            >
              <FitLabel text={aiOn() ? t("controls.aiStop") : t("controls.aiStart")} />
            </button>
            <button
              class="btn more-btn"
              onClick={() => setSheet("more")}
              aria-label={t("controls.moreLabel")}
              title={t("controls.moreLabel")}
            >
              <FitLabel text={t("controls.more")} />
            </button>
          </div>

          <p class="hint">{t("hint.text")}</p>
        </section>

        {/* 右：功能区（桌面端侧栏 / 移动端独立弹窗） */}
        <aside class={sheet() ? `side-col open show-${sheet()}` : "side-col"}>
          <div class="sheet-bar">
            <strong>{sheetTitle()}</strong>
            <button class="mini" onClick={() => setSheet(null)}>
              {t("sheet.close")}
            </button>
          </div>
          <section class="card" id="card-saves">
            <div class="card-head">
              <h2>{t("saves.title")}</h2>
              <span class="count">{saves().length}/20</span>
            </div>
            <div class="save-new">
              <input
                class="input"
                placeholder={t("saves.placeholder")}
                value={saveName()}
                onInput={(e) => setSaveName(e.currentTarget.value)}
                maxlength={24}
              />
              <button class="btn primary" onClick={createSave}>
                {t("saves.save")}
              </button>
            </div>
            <Show
              when={saves().length > 0}
              fallback={<p class="empty">{t("saves.empty")}</p>}
            >
              <ul class="save-list">
                <For each={saves()}>
                  {(s) => (
                    <li class="save-item">
                      <div class="save-meta">
                        <strong class="save-name">{s.name}</strong>
                        <span class="save-sub">
                          {formatSaveTime(s.createdAt)} ·{" "}
                          {t("saves.meta", { score: s.snapshot.score, moves: s.snapshot.moveCount })}
                        </span>
                      </div>
                      <div class="save-btns">
                        <button class="mini" onClick={() => loadSave(s)}>
                          {t("saves.load")}
                        </button>
                        <button class="mini" onClick={() => overwriteSave(s)} title={t("saves.overwriteTitle")}>
                          {t("saves.overwrite")}
                        </button>
                        <button class="mini danger" onClick={() => deleteSave(s.id)}>
                          {t("saves.delete")}
                        </button>
                      </div>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <div class="save-io">
              <button class="btn ghost sm" onClick={exportAll} disabled={saves().length === 0}>
                {t("saves.export")}
              </button>
              <label class="btn ghost sm file">
                {t("saves.import")}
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
              <h2>{t("history.title")}</h2>
              <span class="count">
                {past().length}/{MAX_HISTORY}
              </span>
            </div>
            <p class="muted">{t("history.desc", { max: MAX_HISTORY })}</p>
            <div class="row-btns">
              <button class="btn sm" disabled={!canUndo()} onClick={undo}>
                {t("history.undo")}
              </button>
              <button class="btn sm" disabled={!canRedo()} onClick={redo}>
                {t("history.redo")}
              </button>
              <button
                class="btn ghost sm"
                disabled={past().length === 0 && future().length === 0}
                onClick={() => {
                  setPast([]);
                  setFuture([]);
                  persist();
                  notify(t("notify.historyCleared"));
                }}
              >
                {t("history.clear")}
              </button>
            </div>
            <Show when={future().length > 0}>
              <p class="muted">{t("history.redoable", { n: future().length })}</p>
            </Show>
            <Show when={past().length > 0}>
              <p class="muted" style="margin-bottom:6px">
                {t("history.timeline")}
              </p>
              <ol class="history-list">
                <For each={[...past()].map((s, i) => ({ s, i })).reverse()}>
                  {({ s, i }) => (
                    <li>
                      <button class="hist-item" onClick={() => jumpTo(i)}>
                        <span class="hist-step">{t("history.step", { n: s.moveCount })}</span>
                        <span>{t("history.score", { score: s.score })}</span>
                        <span>{t("history.max", { v: Math.max(...s.values.flat()) })}</span>
                      </button>
                    </li>
                  )}
                </For>
              </ol>
            </Show>
          </section>

          <section class="card" id="card-ai">
            <div class="card-head">
              <h2>{t("ai.title")}</h2>
              <span class="count">{t("ai.layers", { n: aiDepth() })}</span>
            </div>
            <p class="muted">{t("ai.desc", { def: AI_DEPTH_DEFAULT, max: AI_DEPTH_MAX })}</p>
            <div class="ai-setting">
              <span class="ai-range-min">{AI_DEPTH_MIN}</span>
              <input
                type="range"
                class="ai-range"
                min={AI_DEPTH_MIN}
                max={AI_DEPTH_MAX}
                step={1}
                value={aiDepth()}
                onInput={(e) => changeAiDepth(Number(e.currentTarget.value))}
                aria-label={t("ai.depthA11y")}
              />
              <span class="ai-range-max">{AI_DEPTH_MAX}</span>
              <button
                class="mini"
                onClick={() => {
                  changeAiDepth(AI_DEPTH_DEFAULT);
                  notify(t("notify.aiReset", { n: AI_DEPTH_DEFAULT }));
                }}
              >
                {t("ai.restore")}
              </button>
            </div>
          </section>

          <section class="card" id="card-more">
            <div class="card-head">
              <h2>{t("more.title")}</h2>
            </div>
            <div class="more-list">
              <button
                class="btn"
                disabled={!canRedo()}
                onClick={() => {
                  redo();
                  setSheet(null);
                }}
                title={t("controls.redoTitle")}
              >
                {future().length > 0
                  ? t("more.redoCount", { n: future().length })
                  : t("more.redo")}
              </button>
              <button
                class="btn"
                onClick={() => {
                  const next = !mutedUi();
                  setMuted(next);
                  setMutedUi(next);
                  if (!next) playClick();
                  notify(t(next ? "notify.muted" : "notify.unmuted"));
                }}
              >
                {mutedUi() ? t("more.unmute") : t("more.mute")}
              </button>
              <button class="btn" onClick={() => setSheet("saves")}>
                {t("more.saves", { n: saves().length })}
              </button>
              <button class="btn" onClick={() => setSheet("history")}>
                {t("more.history", { n: past().length, max: MAX_HISTORY })}
              </button>
              <button class="btn" onClick={() => setSheet("ai")}>
                {t("more.ai", { n: aiDepth() })}
              </button>
              <button class="btn ghost" onClick={() => setSheet("help")}>
                {t("more.help")}
              </button>
              <button
                class="btn ghost"
                disabled={past().length === 0 && future().length === 0}
                onClick={() => {
                  setPast([]);
                  setFuture([]);
                  persist();
                  setSheet(null);
                  notify(t("notify.historyCleared"));
                }}
              >
                {t("more.clear")}
              </button>
              <Show when={installEvt()}>
                <button class="btn ghost" onClick={installApp}>
                  {t("more.install")}
                </button>
              </Show>
            </div>
          </section>

          <section class="card" id="card-help">
            <div class="card-head">
              <h2>{t("help.title")}</h2>
            </div>
            <p class="muted">{t("help.lead")}</p>
            <h3 class="help-h">{t("help.howH")}</h3>
            <p class="muted">
              {t("help.howP1")} <strong>2048</strong> {t("help.howP2")}
            </p>
            <h3 class="help-h">{t("help.keysH")}</h3>
            <p class="muted">
              <kbd>←↑↓→</kbd> {t("help.kMove")} · <kbd>Z</kbd> {t("help.kUndo")} ·{" "}
              <kbd>Shift+Z</kbd>/<kbd>Y</kbd> {t("help.kRedo")} · <kbd>G</kbd> {t("help.kAi")} ·{" "}
              <kbd>N</kbd> {t("help.kNew")}
            </p>
            <h3 class="help-h">{t("help.aiH")}</h3>
            <p class="muted">{t("help.aiP")}</p>
            <h3 class="help-h">{t("help.saveH")}</h3>
            <p class="muted">
              {t("help.saveP1")} {MAX_HISTORY} {t("help.saveP2")}
            </p>
          </section>
        </aside>
      </main>

      <Show when={sheet() !== null}>
        <div class="sheet-backdrop" onClick={() => setSheet(null)} />
      </Show>

      <footer class="foot">
        <span>{t("foot.note")}</span>
        <span class="dot">·</span>
        <span>
          {t("foot.maxTile")} <strong>{maxTile(tiles()) || "—"}</strong>
        </span>
      </footer>

      {/* 通知：右上角弹出堆叠， transient 悬浮，不挤布局 */}
      <NotifyStack items={notifier.items()} onClose={notifier.dismiss} />
    </div>
  );
}
