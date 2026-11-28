import {useLayoutEffect, useRef} from 'react';

const handlers: Array<() => boolean> = [];

export function useMobileBack(handler?: () => boolean) {
  const latest = useRef(handler);
  useLayoutEffect(() => {latest.current = handler;}, [handler]);
  useLayoutEffect(() => {
    const dispatch = () => latest.current?.() ?? false;
    handlers.push(dispatch);
    return () => {
      const index = handlers.indexOf(dispatch);
      if (index >= 0) handlers.splice(index, 1);
    };
  }, []);
}

export function handleMobileBack(): boolean {
  if (!document.documentElement.hasAttribute('data-mobile-layout')) return false;
  const layers = document.querySelectorAll<HTMLElement>(
    'dialog[open], [role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"]',
  );
  const layer = Array.from(layers).at(-1);
  if (layer instanceof HTMLDialogElement) {
    layer.close();
    return true;
  }
  if (layer) {
    layer.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', code: 'Escape', bubbles: true, cancelable: true}));
    return true;
  }
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) {
    selection.removeAllRanges();
    return true;
  }
  return [...handlers].reverse().some(handler => handler());
}
