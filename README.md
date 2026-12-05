# 从容 2048

经典 2048 风格的纯前端 PWA（SolidJS）：**手动存档**、**500 步回退/重做**、响应式布局（桌面 + 移动端），首屏加载后即可离线游玩。

## 功能

- **经典 2048**：4×4 棋盘，相同数字合并，拼出 2048 即胜利，可继续挑战更高分
- **AI 托管（看海模式）**：Expectimax 搜索 + 启发式评估（α-β 剪枝、置换表、走法排序），计算放在 Web Worker 里不卡界面，固定每秒 2 步自动游玩；拼出 2048 自动继续、终局自动停；高级设置里可调搜索层数（1–8，默认 5）
- **500 步回退**：每次有效移动记 1 步，最多保留最近 500 步，支持撤销（`Z`）/ 重做（`Y`），历史时间线可点任意一步直接跳回
- **手动存档**：最多 20 个命名档位，支持载入 / 覆盖 / 删除 / 导出 JSON / 导入恢复
- **自动恢复**：刷新页面自动回到上次局面；最高分保存在本机
- **代码合成音效**：Web Audio API 实时生成，无音频文件；移动、合并（数值越大音调越高）、无效移动、胜利、结束各有音效，右上可开关并持久记忆
- **多端输入**：桌面方向键 / WASD，移动端滑动棋盘
- **PWA**：可安装到桌面/主屏幕，Service Worker 预缓存，离线可玩

## 开发

```bash
pnpm install
pnpm dev      # 本地开发 http://localhost:3000
pnpm build    # 类型检查 + 生产构建（含 Service Worker）
pnpm preview  # 预览生产包 http://localhost:4173
```

## 部署到 Cloudflare Worker

本项目是纯静态前端，通过 Workers Static Assets 发布（`wrangler.toml` 已配好，`dist` 为发布目录，SPA 回退到 `index.html`）：

- **Dashboard 绑定（推荐）**：Cloudflare → Workers → 创建 → 导入 Git 仓库 `xcrong/2048`，构建命令填 `pnpm build`，保存后每次 push 自动部署
- **命令行**：`pnpm deploy`（需先 `wrangler login`）

> `pnpm-workspace.yaml` 里已放行 `esbuild` 的构建脚本，CI 上 `pnpm install` 不会被拦截。

## 目录

```
public/                 # favicon、PWA 图标
src/
  game/engine.ts        # 纯函数 2048 引擎（移动/合并/生成/胜负判定）
  game/storage.ts       # localStorage：自动存档、最高分、手动存档
  game/sound.ts         # Web Audio 代码合成音效
  App.tsx               # 主界面与对局状态（历史栈、存档、输入、PWA 安装）
  styles.css            # 经典 2048 主题 + 一屏响应式布局
  index.tsx             # 入口
vite.config.ts          # Vite + Solid + vite-plugin-pwa 配置
wrangler.toml           # Cloudflare Worker 静态托管配置
```

## 数据说明

- 全部数据只存于浏览器 `localStorage`（`mofang2048.*`），无后端、不联网
- 导出存档为 JSON 文件，可在不同设备间手动迁移
