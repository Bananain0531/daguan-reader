import {installMobileViewportGuard} from './mobile-viewport';
import {handleMobileBack} from '@reader/components/mobile-back';
import {isAndroidNative} from './native-folder';

type AndroidBookSelectionBridge = {
  setBookSelectionContext: (enabled: boolean) => void;
};

const bookProse = ':is(.paged-reader[data-phone="true"], .mobile-scroll-reader[data-scroll-phone="true"]) p[data-paged-paragraph]';

function installAndroidBookSelection() {
  const androidWindow = window as Window & {transightAndroidBookSelection?: AndroidBookSelectionBridge};
  const setContext = (enabled: boolean) => androidWindow.transightAndroidBookSelection?.setBookSelectionContext(enabled);
  const editable = (target: Element | null) => target?.matches('input, textarea') ||
    (target instanceof HTMLElement && target.isContentEditable);
  const inBookProse = (node: EventTarget | null) => {
    const target = node instanceof Element ? node : node instanceof Node ? node.parentElement : null;
    return !!target?.closest(bookProse) && !editable(target);
  };
  const reset = () => setContext(false);

  // Mark prose before WebView handles a long press. Also recognize ranges selected by WebView.
  const start = (event: Event) => setContext(inBookProse(event.target));
  document.addEventListener('touchstart', start, {capture: true, passive: true});
  document.addEventListener('pointerdown', start, {capture: true, passive: true});
  document.addEventListener('focusin', event => {
    if (event.target instanceof Element && editable(event.target)) reset();
  }, {capture: true});
  document.addEventListener('selectionchange', () => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return;
    setContext(!editable(document.activeElement) &&
      inBookProse(selection.anchorNode) && inBookProse(selection.focusNode));
  });
  window.addEventListener('transight:native-route', reset);
  window.addEventListener('popstate', reset);
  reset();
}

export function installMobileLayout() {
  const root = document.documentElement;
  const android = isAndroidNative();
  const viewportMeta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  const defaultViewport = viewportMeta?.content || 'width=device-width, initial-scale=1.0, viewport-fit=cover';
  installMobileViewportGuard();
  if (android) installAndroidBookSelection();
  const windows = '__TAURI_INTERNALS__' in window && /\bWindows\b/i.test(navigator.userAgent);
  const touch = window.matchMedia('(max-width: 1024px) and (pointer: coarse)');
  function syncLayout() {
    const mobile = touch.matches || root.hasAttribute('data-mobile-preview');
    root.toggleAttribute('data-mobile-layout', android || (!windows && mobile));
    root.toggleAttribute('data-mobile-native', android);
    if (viewportMeta) viewportMeta.content = root.hasAttribute('data-mobile-layout')
      ? 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover'
      : defaultViewport;
    window.dispatchEvent(new Event('transight:mobile-layout-change'));
  }
  let nativeImeVisible = false;
  function syncKeyboard() {
    const viewport = window.visualViewport;
    const occluded = !android && viewport && viewport.scale === 1
      ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
      : 0;
    root.style.setProperty('--mobile-keyboard', occluded + 'px');
    const el = document.activeElement;
    const editing = el instanceof HTMLElement && (el.matches('input, textarea') || el.isContentEditable);
    root.toggleAttribute('data-mobile-keyboard-open', android ? nativeImeVisible : !!editing && occluded > 60);
  }
  syncLayout();
  syncKeyboard();
  touch.addEventListener('change', syncLayout);
  window.addEventListener('transight:native-ime', event => {
    nativeImeVisible = (event as CustomEvent<boolean>).detail === true;
    syncKeyboard();
  });
  window.visualViewport?.addEventListener('resize', syncKeyboard);
  window.visualViewport?.addEventListener('scroll', syncKeyboard);
  Object.assign(window, {transightHandleAndroidBack: handleMobileBack});
}
