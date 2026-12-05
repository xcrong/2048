# LESSONS.md — 踩坑记录

> 每条记录：现象 → 根因 → 修法。下次遇到同类问题先查这里。

## 1. 移动端底栏按钮长文本溢出（法语 / 西语）

**现象**：`Nouvelle partie` 在移动端按钮里左侧被裁（`N` 显示为 `ouvelle partie`）；
改成省略号方案后，西语 `Nueva partida` 在自适应字号逻辑已上线的情况下仍显示 `Nueva parti…`。

**根因（共三层）**：

1. `display: inline-flex + justify-content: center + overflow: hidden + white-space: nowrap`
   直接放在按钮文本上时，超长文本**左右同时溢出**，左侧被裁且没有省略号。
   省略号只对块级容器内的文本生效，flex item 吃不到。
   → 修法：文本包一层 `span.btn-label`（块级、可收缩），省略/测量都在它身上做。
   相关：`src/styles/hud.css` `.controls .btn-label` 必须 `text-align: start`
   （居中会对称溢出，左裁重现；短文本靠按钮的 `justify-content: center` 居中即可）。
2. `el.scrollWidth / el.clientWidth` 返回的是**取整后的整数**。
   文本 76.x px vs 可用宽 76.25 px 时，两边都取整成 76，收缩循环误判“放得下”提前退出，
   但渲染时多出的零点几个像素照样触发 `text-overflow: ellipsis`。
   → 修法：用 `Range.selectNodeContents + getBoundingClientRect()` 拿小数级真实文本宽，
   再留 0.5px 余量做比较。见 `src/components/FitLabel.tsx`。
3. 排查时截图可能来自**中间态 bundle**（多轮编辑之间刷新页面），先确认 DOM 上有无
   新逻辑标记（如 `.btn-label[data-fit]` 内联字号），再下结论，避免在旧包上查半天。

**附带教训**：给文件追加代码行时漏了函数结尾的 `}`，导致整文件语法错误、dev 跑的还是旧逻辑。
每次编辑后跑一遍 `pnpm typecheck` 再让用户验证。
