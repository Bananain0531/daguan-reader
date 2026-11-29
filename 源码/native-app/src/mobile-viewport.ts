/** Block browser/WebView magnification of the app chrome, not document zoom. */
export function installMobileViewportGuard() {
  const root = document.documentElement;
  const preventNativePinch = (event: TouchEvent) => {
    if (root.hasAttribute('data-mobile-layout') && event.touches.length > 1 && event.cancelable) {
      event.preventDefault();
    }
    // Do not stop propagation: the research viewport owns its own pinch handler.
  };
  const preventGesture = (event: Event) => {
    if (root.hasAttribute('data-mobile-layout') && event.cancelable) event.preventDefault();
  };
  document.addEventListener('touchstart', preventNativePinch, {capture: true, passive: false});
  document.addEventListener('touchmove', preventNativePinch, {capture: true, passive: false});
  document.addEventListener('gesturestart', preventGesture, {capture: true, passive: false});
  document.addEventListener('gesturechange', preventGesture, {capture: true, passive: false});
}
