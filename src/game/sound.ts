// 代码合成音效 v3：清脆悦耳的音乐盒质感，无音频文件。
// 音色 = 正弦泛音列（基音 + 2f + 3f 递减）+ 高频通透 + 快速起音 + 干净衰减；
// 合并音走五声音阶（越大越高、永远和谐）；滑动=明亮气流声，无效=木质闷响。

const MUTE_KEY = "mofang2048.muted.v1";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = false;

try {
  muted = localStorage.getItem(MUTE_KEY) === "1";
} catch {
  muted = false;
}

export function isMuted() {
  return muted;
}

export function setMuted(m: boolean) {
  muted = m;
  try {
    localStorage.setItem(MUTE_KEY, m ? "1" : "0");
  } catch {
    /* 忽略 */
  }
}

function ac(): AudioContext | null {
  try {
    if (!ctx) {
      const AC =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.9;
      master.connect(ctx.destination);
    }
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** 预热：在用户手势中调用以解锁自动播放限制 */
export function ensureAudio() {
  ac();
}

interface BellOpts {
  freq: number;
  dur?: number;
  gain?: number;
  delay?: number;
  cutoff?: number;
  partials?: number;
}

/** 音乐盒式铃声：泛音列 + 高频通透 + 干脆起音 */
function bell({ freq, dur = 0.32, gain = 0.1, delay = 0, cutoff = 5200, partials = 3 }: BellOpts) {
  if (muted) return;
  const c = ac();
  if (!c || !master) return;
  try {
    const t0 = c.currentTime + delay;
    const filter = c.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = cutoff;
    filter.connect(master);

    // 泛音列：1f : 2f : 3f = 1 : 0.32 : 0.1，高频衰减更快更显清脆
    const amps = [1, 0.32, 0.1];
    for (let i = 0; i < partials; i++) {
      const osc = c.createOscillator();
      osc.type = "sine";
      osc.frequency.value = Math.max(30, freq * (i + 1));
      const env = c.createGain();
      const d = dur / (1 + i * 0.9);
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(gain * amps[i], t0 + 0.004);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
      osc.connect(env);
      env.connect(filter);
      osc.start(t0);
      osc.stop(t0 + d + 0.05);
    }

    // 起音"叮"：6ms 高频点缀，制造清脆感
    const tick = c.createOscillator();
    tick.type = "sine";
    tick.frequency.value = Math.min(8000, freq * 4);
    const tg = c.createGain();
    tg.gain.setValueAtTime(0.0001, t0);
    tg.gain.linearRampToValueAtTime(gain * 0.35, t0 + 0.002);
    tg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.03);
    tick.connect(tg);
    tg.connect(master);
    tick.start(t0);
    tick.stop(t0 + 0.08);
  } catch {
    /* 忽略 */
  }
}

/** 明亮气流声：棋子滑动 */
function swish(delay = 0) {
  if (muted) return;
  const c = ac();
  if (!c || !master) return;
  try {
    const t0 = c.currentTime + delay;
    const dur = 0.08;
    const len = Math.max(1, Math.floor(c.sampleRate * dur));
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = c.createBufferSource();
    src.buffer = buf;
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(1500, t0);
    bp.frequency.exponentialRampToValueAtTime(750, t0 + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.055, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(bp);
    bp.connect(g);
    g.connect(master);
    src.start(t0);
  } catch {
    /* 忽略 */
  }
}

// 五声音阶（G A B D E），合并 tile 越大顺阶而上
const PENTA = [0, 2, 4, 7, 9];
const PENTA_BASE = 523.25; // C5，整体提高一度更明亮
function penta(degree: number): number {
  const d = Math.max(0, degree);
  const semis = PENTA[d % 5] + 12 * Math.floor(d / 5);
  return PENTA_BASE * Math.pow(2, semis / 12);
}

/** 普通滑动 */
export function playMove() {
  swish();
}

/** 合并：数值越大音阶越高，清脆铃声 */
export function playMerge(value: number) {
  playMerges([value]);
}

/**
 * 一步内的所有合并逐个发声（从小到大、间隔 70ms，最多 4 个）；
 * 不同量级配器不同：小数字=单铃，中数字=加五度，大数字(≥512)=加五度+高八度的小和弦。
 */
export function playMerges(values: number[]) {
  if (!values.length) {
    playMove();
    return;
  }
  const vs = [...values].sort((a, b) => a - b).slice(0, 4);
  vs.forEach((v, i) => {
    const steps = Math.max(2, Math.round(Math.log2(Math.max(4, v))));
    const f = penta(steps - 2);
    const delay = i * 0.07;
    if (v >= 512) {
      bell({ freq: f, dur: 0.55, gain: 0.1, delay });
      bell({ freq: f * 1.5, dur: 0.4, gain: 0.04, delay });
      bell({ freq: f * 2, dur: 0.45, gain: 0.05, delay: delay + 0.02 });
    } else if (v >= 64) {
      bell({ freq: f, dur: 0.38, gain: 0.1, delay });
      bell({ freq: f * 1.5, dur: 0.3, gain: 0.035, delay });
    } else {
      bell({ freq: f, dur: 0.3, gain: 0.095, delay });
    }
  });
}

/** 无效移动：木质闷响（短促、不刺耳） */
export function playInvalid() {
  if (muted) return;
  const c = ac();
  if (!c || !master) return;
  try {
    const t0 = c.currentTime;
    const osc = c.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(190, t0);
    osc.frequency.exponentialRampToValueAtTime(95, t0 + 0.09);
    const filter = c.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 900;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.09, t0 + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
    osc.connect(filter);
    filter.connect(g);
    g.connect(master);
    osc.start(t0);
    osc.stop(t0 + 0.16);
  } catch {
    /* 忽略 */
  }
}

/** 按钮 / 存档：玻璃轻点 */
export function playClick() {
  bell({ freq: 880, dur: 0.1, gain: 0.05, cutoff: 6500, partials: 2 });
}

/** 撤销 / 重做：清脆上行两音 */
export function playUndo() {
  bell({ freq: 659.25, dur: 0.2, gain: 0.07 });
  bell({ freq: 783.99, dur: 0.24, gain: 0.07, delay: 0.06 });
}

/** 胜利：音乐盒上行琶音 */
export function playWin() {
  [0, 1, 2, 3, 4, 5].forEach((d, i) =>
    bell({ freq: penta(d), dur: 0.5, gain: 0.085, delay: i * 0.09 })
  );
}

/** 结束：柔和下行三音，仍保持通透 */
export function playOver() {
  [392.0, 329.63, 261.63].forEach((f, i) =>
    bell({ freq: f, dur: 0.5, gain: 0.08, delay: i * 0.15, cutoff: 3600 })
  );
}
