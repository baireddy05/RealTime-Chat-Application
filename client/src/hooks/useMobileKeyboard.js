import { useLayoutEffect, useRef } from "react";

// Let the browser's keyboard animation drive both the transcript and the
// composer. Some browsers resize the layout, others just the visual viewport.
export function useMobileKeyboard(locked, themeStyles) {
  const paneRef = useRef(null);
  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (!pane || locked) return;
    const viewport = window.visualViewport;
    const mobile = window.matchMedia("(max-width: 767px), (pointer: coarse)");
    const art = pane.querySelectorAll(":scope > .pulse-backdrop, :scope > [data-chat-wallpaper]");
    let frame = 0;
    let inset = 0;
    let offset = 0;
    let width = 0;
    let fullHeight = 0;

    const fitViewport = () => {
      frame = 0;
      if (!viewport || viewport.scale !== 1) return;
      const active = document.activeElement;
      const focused = pane.contains(active) && active.matches("textarea, input, [contenteditable=true]");
      const covered = mobile.matches && (inset || focused)
        ? Math.max(0, Math.round(window.innerHeight - viewport.height)) : 0;
      const top = covered ? Math.min(covered, Math.max(0, Math.round(viewport.offsetTop))) : 0;
      if (covered !== inset) {
        inset = covered;
        pane.style.maxHeight = covered ? "calc(100% - " + covered + "px)" : "";
      }
      if (top !== offset) {
        offset = top;
        pane.style.top = top ? top + "px" : "";
      }
    };

    // Scroll and resize can both fire for one keyboard frame.
    const scheduleFit = () => {
      if (!frame) frame = requestAnimationFrame(fitViewport);
    };

    // Pin only the artwork. An inherited height variable on the pane
    // would invalidate styles on every message when the keyboard toggles.
    const observer = new ResizeObserver(([entry]) => {
      const { height, width: nextWidth } = entry.contentRect;
      if (!height || !nextWidth) return;
      if (width !== nextWidth || !mobile.matches) {
        width = nextWidth;
        fullHeight = height;
      }
      fullHeight = Math.max(fullHeight, height);
      const size = height < fullHeight ? fullHeight + "px" : "";
      for (const layer of art) {
        if (layer.style.height !== size) layer.style.height = size;
      }
    });
    if (art.length) observer.observe(pane);
    viewport?.addEventListener("resize", scheduleFit, { passive: true });
    viewport?.addEventListener("scroll", scheduleFit, { passive: true });
    pane.addEventListener("focusin", scheduleFit);
    fitViewport();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      viewport?.removeEventListener("resize", scheduleFit);
      viewport?.removeEventListener("scroll", scheduleFit);
      pane.removeEventListener("focusin", scheduleFit);
      for (const layer of art) layer.style.removeProperty("height");
      pane.style.removeProperty("max-height");
      pane.style.removeProperty("top");
    };
  }, [locked, themeStyles]);

  return paneRef;
}
