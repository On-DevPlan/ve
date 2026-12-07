// src/hooks/useDialogA11y.ts —— 弹窗无障碍基础能力(焦点圈定 + Esc 关闭 + 焦点归还)。
//
// 组件的弹窗渲染在 ShadowRoot 内,不使用 portal(避免样式与事件跨影子边界失效)。
// 不引入 ui 库的 dialog 也够用:
//   - 打开时把焦点移进弹窗,关闭时还给触发元素
//   - Tab / Shift+Tab 在弹窗内循环,不会跑到背后的页面
//   - Esc 关闭(统一入口,避免每个弹窗各写一份 keydown)
//
// 注意:keydown 是 composed 事件,在 shadow 内按下的键也会冒泡到 document,
// 所以监听 document 即可,不需要监听 shadowRoot。

import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function focusableItems(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) =>
      // 排除 display:none / visibility:hidden / hidden 的元素
      !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length),
  );
}

export function useDialogA11y<T extends HTMLElement>(onClose: () => void) {
  const ref = useRef<T | null>(null);
  // onClose 通常是父组件内联箭头函数(每次 render 新身份)。放进 ref,
  // 让下面的挂载 effect 只在弹窗首次出现时执行一次 —— 否则父组件每重渲染
  // 一次就会「归还焦点 → 重新圈定焦点」,正在输入的控件会被打断。
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const node = ref.current;
    // Shadow DOM 内 document.activeElement 只会返回宿主元素,拿不到影子树里
    // 真正获得焦点的按钮。优先从最近的 ShadowRoot 取 activeElement。
    const focusRoot: Document | ShadowRoot =
      node && node.getRootNode() instanceof ShadowRoot
        ? (node.getRootNode() as ShadowRoot)
        : document;
    const previouslyFocused = focusRoot.activeElement as HTMLElement | null;

    if (node) {
      // 首选带 autofocus 的元素,其次第一个可聚焦元素,最后容器本身
      const preferred =
        node.querySelector<HTMLElement>('[autofocus]') ?? focusableItems(node)[0] ?? node;
      preferred.focus();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !ref.current) return;

      const items = focusableItems(ref.current);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = focusRoot.activeElement;

      if (e.shiftKey && (active === first || active === ref.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      // 归还焦点(触发弹窗的按钮可能已被卸载 → 忽略)
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus();
      }
    };
  }, []);

  return ref;
}
