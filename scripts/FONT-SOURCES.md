# MC 像素字体原 sources（均为 SIL Open Font License，不进仓）

构建脚本 `scripts/subset-fonts.mjs`（`prebuild` 自动跑）会按 `locales/*.json +
src/**/*.{ts,tsx}` 的实际字符集，用 `pyftsubset`（fonttools）从下列**原字体**
切出 `public/fonts/mc-latin.woff2` / `mc-cjk.woff2`。原大字体只放
`assets/fonts-src/`（gitignore），或由脚本自动下载；缺工具/断网时警告跳过，
不断构建（回退系统字体）。

## 拉丁：Press Start 2P（CodeMan38，OFL-1.1）

- 仓库：https://github.com/google/fonts/tree/main/ofl/pressstart2p
- 直链：https://raw.githubusercontent.com/google/fonts/main/ofl/pressstart2p/PressStart2P-Regular.ttf
- 授权：https://github.com/google/fonts/blob/main/ofl/pressstart2p/OFL.txt
- 本地文件名：`assets/fonts-src/PressStart2P-Regular.ttf`

## 中文：缝合像素字体 Fusion Pixel Font 12px 等宽简体中文（TakWolf，高徳，OFL-1.1）

- 仓库：https://github.com/TakWolf/fusion-pixel-font
- 发布页（取 latest 中 `12px … monospaced … zh_hans … .ttf` 资产）：
  https://github.com/TakWolf/fusion-pixel-font/releases/latest
- 授权：随仓库 `OFL.txt`（SIL Open Font License 1.1）
- 本地文件名：`assets/fonts-src/fusion-pixel-12px-monospaced-zh_hans.ttf`

## 校验

`assets/fonts-src/SHA256SUMS`（格式同 `sha256sum`：`<sha256>  <文件名>`，
只记 tracked 的小文本文件）若存在，脚本下载后比对，不一致只警告。下次手工
拿到原字体后可执行：

```sh
cd assets/fonts-src && sha256sum *.ttf > SHA256SUMS
pip install fonttools brotli
pnpm build   # prebuild 会重新切出 public/fonts/mc-*.woff2
```
