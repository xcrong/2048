// 通知系统：多条堆叠、分类着色、自动消失、可点击关闭。
// 用法：const notifier = createNotifier(); notifier.notify("…", "success");
import { For, createSignal } from "solid-js";

export type NotifyKind = "info" | "success" | "warn";

export interface Notice {
  id: number;
  msg: string;
  kind: NotifyKind;
}

let nextId = 1;
const DEFAULT_MS = 2400;
const MAX_STACK = 4;

export function createNotifier() {
  const [items, setItems] = createSignal<Notice[]>([]);

  function dismiss(id: number) {
    setItems((list) => list.filter((n) => n.id !== id));
  }

  function notify(msg: string, kind: NotifyKind = "info", ms = DEFAULT_MS) {
    const id = nextId++;
    setItems((list) => [...list.slice(-(MAX_STACK - 1)), { id, msg, kind }]);
    if (ms > 0) window.setTimeout(() => dismiss(id), ms);
  }

  return { items, notify, dismiss };
}

export function NotifyStack(props: { items: Notice[]; onClose: (id: number) => void }) {
  return (
    <div class="toast-stack" role="status" aria-live="polite">
      <For each={props.items}>
        {(n) => (
          <div class={`toast toast-${n.kind}`} onClick={() => props.onClose(n.id)}>
            {n.msg}
          </div>
        )}
      </For>
    </div>
  );
}
