#!/usr/bin/env node
/**
 * 构建时按语言自动子集 MC 像素字体（package.json prebuild 钩子调用）。
 *
 * 输入：locales 目录的各语言 JSON 文案＋ src 下的 ts/tsx（兜底文案、数字、符号）
 * 输出：public/fonts/mc-latin.woff2（ASCII/拉丁）＋ public/fonts/mc-cjk.woff2（CJK/全角）
 *   CSS 中 font-display:swap + unicode-range 分包保持不变，按需取用。
 *
 * 原字体（均为 OFL 授权，大文件不进仓，见 scripts/FONT-SOURCES.md）：
 *   assets/fonts-src/PressStart2P-Regular.ttf（拉丁，CodeMan38）
 *   assets/fonts-src/ 下的缝合像素 12px 中文 ttf（CJK，TakWolf）
 * 缺源文件时自动下载；缺 pyftsubset/fonttools 或下载失败时警告并跳过，
 * exit 0，不断构建（离线/最小环境可照常用系统字体回退）。
 */
import { readdir, readFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOCALES_DIR = path.join(ROOT, "locales");
const SRC_DIR = path.join(ROOT, "src");
const FONTS_SRC = path.join(ROOT, "assets", "fonts-src");
const OUT_DIR = path.join(ROOT, "public", "fonts");
const CHECKSUMS_FILE = path.join(FONTS_SRC, "SHA256SUMS");

/** 原字体来源：file 为本地文件名（assets/fonts-src 下），urls 为下载候选（按序尝试） */
const FONT_SOURCES = {
  latin: {
    file: "PressStart2P-Regular.ttf",
    license: "OFL-1.1",
    urls: [
      "https://raw.githubusercontent.com/google/fonts/main/ofl/pressstart2p/PressStart2P-Regular.ttf",
      "https://github.com/google/fonts/raw/main/ofl/pressstart2p/PressStart2P-Regular.ttf",
    ],
  },
  cjk: {
    // 缝合像素：12px 等宽中文版；若 releases latest 资产改名，脚本自动走 GitHub API 取同名资产
    file: "fusion-pixel-12px-monospaced-zh_hans.ttf",
    license: "OFL-1.1",
    urls: [
      "https://github.com/TakWolf/fusion-pixel-font/releases/latest/download/fusion-pixel-12px-monospaced-zh_hans.ttf",
    ],
    apiFallback: {
      api: "https://api.github.com/repos/TakWolf/fusion-pixel-font/releases/latest",
      namePattern: "12px.*monospaced.*zh_hans.*\\.ttf$",
    },
  },
};

/** latin 输出固定覆盖 CSS unicode-range 的拉丁部分 */
const LATIN_BASE_RANGES = [
  [0x20, 0x7e],
  [0xb7, 0xb7],
  [0x2013, 0x2014],
  [0x2026, 0x2026],
  [0x2190, 0x2193],
];

/** 递归收集目录下指定后缀文件的文本 */
async function collectTexts(dir, exts) {
  const out = [];
  let entries = [];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await collectTexts(p, exts)));
    else if (exts.some((x) => e.name.endsWith(x))) {
      try {
        out.push(await readFile(p, "utf8"));
      } catch {
        /* 忽略单个文件读取失败 */
      }
    }
  }
  return out;
}

/** 码点数组 → pyftsubset  unicodes 参数（合并连续区间） */
function toUnicodes(codes) {
  const sorted = [...new Set(codes)].sort((a, b) => a - b);
  const parts = [];
  let s = -1,
    p = -2;
  const flush = (a, b) => {
    if (a < 0) return;
    parts.push(
      a === b
        ? `U+${a.toString(16).toUpperCase().padStart(4, "0")}`
        : `U+${a.toString(16).toUpperCase().padStart(4, "0")}-${b.toString(16).toUpperCase().padStart(4, "0")}`
    );
  };
  for (const c of sorted) {
    if (c === p + 1) p = c;
    else {
      flush(s, p);
      s = p = c;
    }
  }
  flush(s, p);
  return parts.join(",");
}

function inRanges(cp, ranges) {
  return ranges.some(([a, b]) => cp >= a && cp <= b);
}

function findSubsetter() {
  let r = spawnSync("pyftsubset", ["--version"], { stdio: "ignore" });
  if (r.status === 0) return { cmd: "pyftsubset", extra: [] };
  r = spawnSync("python3", ["-m", "fontTools.subset", "--version"], { stdio: "ignore" });
  if (r.status === 0) return { cmd: "python3", extra: ["-m", "fontTools.subset"] };
  return null;
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

async function loadChecksums() {
  const map = new Map();
  try {
    const text = await readFile(CHECKSUMS_FILE, "utf8");
    for (const line of text.split("\n")) {
      const m = line.trim().match(/^([0-9a-f]{64})\s+(.+)$/i);
      if (m) map.set(m[2].trim(), m[1].toLowerCase());
    }
  } catch {
    /* 无校验文件则不校验 */
  }
  return map;
}

async function download(url, dest) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 10_000) throw new Error(`文件过小(${buf.length}B)，疑似错误页`);
  await mkdir(path.dirname(dest), { recursive: true });
  await (await import("node:fs/promises")).then((fs) => fs.writeFile(dest, buf));
  return buf;
}

/** 取 cjk 的 GitHub API 兜底下载地址 */
async function apiFallbackUrl(cfg) {
  if (!cfg.apiFallback) return null;
  try {
    const res = await fetch(cfg.apiFallback.api, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "2048-subset-script" },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const re = new RegExp(cfg.apiFallback.namePattern, "i");
    const hit = (data.assets || []).find((a) => re.test(a.name || ""));
    return hit ? hit.browser_download_url : null;
  } catch {
    return null;
  }
}

/** 确保原字体就位：本地已有直接用，否则按序下载；失败返回 null（调用方跳过） */
async function ensureSource(key, cfg, checksums) {
  const dest = path.join(FONTS_SRC, cfg.file);
  if (existsSync(dest)) return dest;
  const urls = [...cfg.urls];
  const viaApi = await apiFallbackUrl(cfg);
  if (viaApi) urls.push(viaApi);
  for (const url of urls) {
    try {
      console.warn(`[subset-fonts] 下载原字体 ${cfg.file} ← ${url}`);
      const buf = await download(url, dest);
      const sum = sha256(buf);
      console.warn(`[subset-fonts] sha256(${cfg.file}) = ${sum}`);
      const pinned = checksums.get(cfg.file);
      if (pinned && pinned !== sum)
        console.warn(`[subset-fonts] 警告：${cfg.file} 与 SHA256SUMS 记录不一致，继续使用下载件`);
      return dest;
    } catch (e) {
      console.warn(`[subset-fonts] 下载失败：${url}（${e.message}），换下一个源`);
    }
  }
  return null;
}

function subset(subsetter, src, unicodes, out) {
  const args = [
    ...subsetter.extra,
    src,
    `--output-file=${out}`,
    "--flavor=woff2",
    `--unicodes=${unicodes}`,
    "--layout-features=*",
  ];
  const r = spawnSync(subsetter.cmd, args, { stdio: "pipe", encoding: "utf8" });
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || "pyftsubset 失败").slice(0, 500));
}

async function main() {
  // 1) 抓各语言字符集
  const localeTexts = await collectTexts(LOCALES_DIR, [".json"]);
  const srcTexts = await collectTexts(SRC_DIR, [".ts", ".tsx"]);
  const chars = new Set();
  for (const t of [...localeTexts, ...srcTexts]) for (const ch of t) chars.add(ch);
  const cps = [...chars].map((c) => c.codePointAt(0)).filter((c) => c && c >= 0x20);

  // 按输出文件分包：latin 固定基底 + 扫描到的拉丁/符号；cjk 取扫描到的非 ASCII
  const latinCps = cps.filter(
    (c) => c < 0x2500 || inRanges(c, LATIN_BASE_RANGES)
  );
  for (const [a, b] of LATIN_BASE_RANGES) for (let c = a; c <= b; c++) latinCps.push(c);
  const cjkCps = cps.filter((c) => c >= 0x80);
  const latinUnicodes = toUnicodes(latinCps);
  const cjkUnicodes = toUnicodes(cjkCps);
  console.warn(
    `[subset-fonts] 字符统计：去重 ${cps.length} 个（latin 候选 ${new Set(latinCps).size}，cjk 候选 ${new Set(cjkCps).size}）`
  );

  // 2) 子集工具
  const subsetter = findSubsetter();
  if (!subsetter) {
    console.warn("[subset-fonts] 警告：未找到 pyftsubset/fonttools，跳过字体子集（构建继续）");
    console.warn("[subset-fonts] 安装：pip install fonttools brotli");
    return;
  }

  // 3) 原字体
  const checksums = await loadChecksums();
  const jobs = [];
  const latinSrc = await ensureSource("latin", FONT_SOURCES.latin, checksums);
  if (latinSrc) jobs.push(["latin", latinSrc, latinUnicodes, "mc-latin.woff2"]);
  else console.warn("[subset-fonts] 警告：拉丁原字体缺失且下载失败，跳过 mc-latin.woff2");
  const cjkSrc = await ensureSource("cjk", FONT_SOURCES.cjk, checksums);
  if (cjkSrc) jobs.push(["cjk", cjkSrc, cjkUnicodes, "mc-cjk.woff2"]);
  else console.warn("[subset-fonts] 警告：CJK 原字体缺失且下载失败，跳过 mc-cjk.woff2");
  if (!jobs.length) return;

  // 4) 切子集
  await mkdir(OUT_DIR, { recursive: true });
  for (const [name, src, unicodes, file] of jobs) {
    try {
      const out = path.join(OUT_DIR, file);
      subset(subsetter, src, unicodes, out);
      const { size } = await import("node:fs/promises").then((fs) => fs.stat(out));
      console.warn(`[subset-fonts] ${name}: ${file} ${(size / 1024).toFixed(1)}KB`);
    } catch (e) {
      console.warn(`[subset-fonts] 警告：${name} 子集失败（${e.message}），构建继续`);
    }
  }
}

main().catch((e) => {
  console.warn(`[subset-fonts] 警告：${e?.message ?? e}，跳过字体子集（构建继续）`);
});
