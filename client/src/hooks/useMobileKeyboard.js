import { useLayoutEffect, useRef } from "react";
import { prefersReducedMotion } from "../lib/motion";

// Android keeps the larger viewport during a timed IME transition. Move
// only the bottom controls and the anchored message list over that surface.
// A real resize commits the final geometry. Interactive gestures, older APKs
// and browsers continue through the regular viewport path below.
function followAndroidKeyboard(pane, atBottom) {
  let motion;
  let animations = [];
  let expiry;
  const reset = () => {
    clearTimeout(expiry);
    motion = null;
    for (const animation of animations) animation.cancel();
    animations = [];
  };
  const fit = () => {
    if (!motion) return;
    const { from, to, duration, started, curve } = motion;
    const ratio = window.devicePixelRatio;
    const height = window.innerHeight * ratio;
    // On open the native shrink ends the motion. On close, wait for the
    // expanded surface so the first transform offsets the layout change.
    if (to < from && height <= to + ratio) return reset();
    if (to > from && height < to - ratio) return;
    if (animations.length) return;
    const targets = [...pane.querySelectorAll(":scope > .composer-dock-wrapper, :scope > [data-scheduled-banner]")];
    const content = pane.querySelector("[data-thread-scroll] > div");
    if (atBottom.current && content) targets.push(content);
    const frames = curve.map(t => ({
      translate: "0 " + Math.min(0, (from + (to - from) * t - height) / ratio) + "px",
    }));
    const elapsed = Math.max(0, Math.min(duration, Date.now() - started));
    animations = targets.map(target => target.animate(frames, {
      duration, delay: -elapsed, fill: to < from ? "forwards" : "none", easing: "linear",
    }));
  };
  const begin = ({ detail }) => {
    reset();
    if (!detail || detail.cancel || !Array.isArray(detail.curve) ||
        !Number.isFinite(detail.duration) || detail.duration <= 0 ||
        window.visualViewport?.scale !== 1 || prefersReducedMotion()) return;
    motion = detail;
    fit();
    // Safety net for a detached activity or a cancelled IME without a resize.
    expiry = setTimeout(reset, detail.duration + 250);
  };
  window.addEventListener("pulse:keyboard-motion", begin);
  window.addEventListener("resize", fit);
  return () => {
    window.removeEventListener("pulse:keyboard-motion", begin);
    window.removeEventListener("resize", fit);
    reset();
  };
}

// Let the browser's keyboard animation drive both the transcript and the
// composer. Some browsers resize the layout, others just the visual viewport.
export function useMobileKeyboard(locked, themeStyles, atBottom) {
  const paneRef = useRef(null);
  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (!pane || locked) return;
    const stopMotion = followAndroidKeyboard(pane, atBottom);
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
      stopMotion();
      cancelAnimationFrame(frame);
      observer.disconnect();
      viewport?.removeEventListener("resize", scheduleFit);
      viewport?.removeEventListener("scroll", scheduleFit);
      pane.removeEventListener("focusin", scheduleFit);
      for (const layer of art) layer.style.removeProperty("height");
      pane.style.removeProperty("max-height");
      pane.style.removeProperty("top");
    };
  }, [locked, themeStyles, atBottom]);

  return paneRef;
}
