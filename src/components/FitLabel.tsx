// 自适应按钮标签：单行完整显示，长文本自动缩小字号，保底 10px，极限才省略。
// 用法：<FitLabel text={t("controls.new")} />，文本/按钮宽度变化时自动重算。
import { createEffect, onCleanup, onMount } from "solid-js";

const MIN_PX = 10;
const STEP_PX = 0.5;

export function FitLabel(props: { text: string }) {
  let el!: HTMLSpanElement;
  let ro: ResizeObserver | null = null;

  function fit() {
    if (!el) return;
    const btn = el.parentElement as HTMLElement | null;
    if (!btn || btn.clientWidth === 0) {
      el.dataset.fit = "hidden";
      return;
    }
    // 隐藏按钮（redo-btn/移动端 more-btn/桌面端）宽度为 0，直接跳过，等显示时 RO 重算
    el.style.fontSize = "";
    // 以按钮内容宽为基准：即使 span 因某些浏览器 flex 特性没收缩，也能照出溢出并缩小。
    // 注意 scrollWidth/clientWidth 都是取整后的整数，卡在边界时差零点几个像素也会误判为
    // “放得下”而提前停住，但渲染照样打省略号；所以用 Range 拿小数级真实文本宽，并留 0.5px 余量。
    const cs = getComputedStyle(btn);
    const avail =
      btn.getBoundingClientRect().width -
      (parseFloat(cs.paddingLeft) || 0) -
      (parseFloat(cs.paddingRight) || 0);
    if (avail <= 0) return;
    const range = document.createRange();
    const contentW = () => {
      range.selectNodeContents(el);
      return range.getBoundingClientRect().width;
    };
    const base = parseFloat(getComputedStyle(el).fontSize) || 13;
    let size = base;
    let guard = 0;
    while (size > MIN_PX && contentW() > avail - 0.5 && guard < 32) {
      size = Math.max(MIN_PX, size - STEP_PX);
      el.style.fontSize = `${size}px`;
      guard++;
    }
    // 诊断用：新包跑起来后 DOM 上可见，便于区分“旧包”还是“缩不动”
    el.dataset.fit = String(Math.round(size * 10) / 10);
  }

  onMount(() => {
    fit();
    if (typeof ResizeObserver !== "undefined" && el.parentElement) {
      ro = new ResizeObserver(() => fit());
      ro.observe(el.parentElement);
    }
    try {
      document.fonts?.ready.then(() => fit()).catch(() => {
        /* 忽略 */
      });
    } catch {
      /* 忽略 */
    }
  });

  createEffect(() => {
    props.text;
    requestAnimationFrame(() => fit());
  });

  onCleanup(() => ro?.disconnect());

  return (
    <span ref={el} class="btn-label">
      {props.text}
    </span>
  );
}
