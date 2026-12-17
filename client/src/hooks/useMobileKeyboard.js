import { useLayoutEffect, useRef } from "react";
import { prefersReducedMotion } from "../lib/motion";

const KEYBOARD_THRESHOLD = 110;

// WebView can resize the layout itself, while a browser can shrink just
// the visual viewport. Use the space actually left on screen, once.
export function useMobileKeyboard(atBottom, messages, locked) {
  const paneRef = useRef(null);
  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (!pane || locked) return;
    const viewport = window.visualViewport;
    const mobile = window.matchMedia("(max-width: 767px), (pointer: coarse)");
    let width = 0;
    let fullHeight = 0;
    let previousHeight = 0;
    let lastResize = -Infinity;
    let animations = [];
    let overlay = false;

    const cancelMotion = () => {
      for (const animation of animations) animation.cancel();
      animations = [];
    };

    const fitViewport = () => {
      // Never fight pinch zoom or subtract an IME inset from an already
      // resized layout. Leave room for the safe-area padding on the parent.
      if (!viewport || viewport.scale !== 1) return;
      const covered = Math.round(window.innerHeight - viewport.height);
      const focused = pane.contains(document.activeElement) && document.activeElement.matches("textarea, input, [contenteditable=true]");
      if (mobile.matches && covered > 0 && (overlay || focused)) {
        overlay = true;
        pane.style.maxHeight = "calc(100% - " + covered + "px)";
        pane.style.top = Math.round(viewport.offsetTop) + "px";
      } else if (overlay) {
        overlay = false;
        pane.style.removeProperty("max-height");
        pane.style.removeProperty("top");
      }
    };

    const observer = new ResizeObserver(([entry]) => {
      const { height, width: nextWidth } = entry.contentRect;
      if (!height || !nextWidth) return;
      if (nextWidth !== width || !mobile.matches) {
        cancelMotion();
        width = nextWidth;
        fullHeight = previousHeight = height;
        lastResize = -Infinity;
        pane.style.removeProperty("--chat-art-height");
        return;
      }
      if (height === previousHeight) return;
      const delta = previousHeight - height;
      previousHeight = height;
      const now = performance.now();
      const continuous = now - lastResize < 80;
      lastResize = now;
      fullHeight = Math.max(fullHeight, height);
      // Keep the wallpaper crop still as the visible chat area shrinks.
      if (height < fullHeight) {
        const size = fullHeight + "px";
        if (pane.style.getPropertyValue("--chat-art-height") !== size) {
          pane.style.setProperty("--chat-art-height", size);
        }
      } else {
        pane.style.removeProperty("--chat-art-height");
      }

      // Follow frame-by-frame IME motion directly. For WebViews that deliver
      // a single large jump, ease only the visible edge into place. Moving
      // the full keyboard distance would hide the input behind the keyboard.
      cancelMotion();
      if (continuous || Math.abs(delta) < KEYBOARD_THRESHOLD || prefersReducedMotion() ||
          (viewport && viewport.scale !== 1)) return;
      const targets = [...pane.querySelectorAll(":scope > .composer-dock-wrapper, :scope > [data-scheduled-banner]")];
      if (atBottom.current && messages.current) targets.push(messages.current);
      const offset = Math.sign(delta) * Math.min(36, Math.abs(delta) * .12);
      animations = targets.map(target => target.animate(
        [{ translate: "0 " + offset + "px" }, { translate: "0 0" }],
        { duration: 165, easing: "cubic-bezier(.18,.78,.25,1)" }
      ));
    });
    observer.observe(pane);
    viewport?.addEventListener("resize", fitViewport, { passive: true });
    viewport?.addEventListener("scroll", fitViewport, { passive: true });
    pane.addEventListener("pointerdown", cancelMotion, { passive: true });
    fitViewport();
    return () => {
      observer.disconnect();
      viewport?.removeEventListener("resize", fitViewport);
      viewport?.removeEventListener("scroll", fitViewport);
      pane.removeEventListener("pointerdown", cancelMotion);
      cancelMotion();
      pane.style.removeProperty("--chat-art-height");
      pane.style.removeProperty("max-height");
      pane.style.removeProperty("top");
    };
  }, [atBottom, messages, locked]);

  return paneRef;
}
