const BOUNCE_TARGET_SELECTOR =
  "button, [role='button'], .bouncy-card, .bouncy-pill, .bouncy-icon, .reaction-pill";

const MIN_PRESS_MS = 58;
const DRAG_CANCEL_PX = 10;

let initialized = false;

/**
 * Mobile WebViews delay/suppress CSS `:active` during quick taps inside
 * scrollable lists (`overflow-y-auto`). This lightweight global listener gives
 * immediate squish feedback on touchstart/pointerdown and holds it briefly so
 * even a 30ms tap still has a brief, visible release.
 */
export function initTouchSpringFeedback() {
  if (initialized || typeof window === "undefined" || typeof document === "undefined") {
    return;
  }
  initialized = true;

  let activeTarget = null;
  let startX = 0;
  let startY = 0;
  let downAt = 0;
  let dragCancelled = false;
  const releaseTimers = new WeakMap();

  const clearPendingTimer = (el) => {
    const t = releaseTimers.get(el);
    if (t) {
      clearTimeout(t);
      releaseTimers.delete(el);
    }
  };

  const releaseTarget = (el, immediate = false) => {
    if (!el) return;
    clearPendingTimer(el);
    if (immediate) {
      el.classList.remove("is-touch-pressing");
      return;
    }
    const elapsed = performance.now() - downAt;
    const waitMs = Math.max(0, MIN_PRESS_MS - elapsed);
    if (waitMs === 0) {
      el.classList.remove("is-touch-pressing");
      return;
    }
    const timer = setTimeout(() => {
      el.classList.remove("is-touch-pressing");
      releaseTimers.delete(el);
    }, waitMs);
    releaseTimers.set(el, timer);
  };

  window.addEventListener(
    "pointerdown",
    (e) => {
      if (!e.isPrimary || (e.pointerType !== "touch" && e.pointerType !== "pen")) return;
      const target = e.target?.closest?.(BOUNCE_TARGET_SELECTOR);
      if (
        !target ||
        target.disabled ||
        target.getAttribute("aria-disabled") === "true" ||
        target.classList.contains("no-bounce") ||
        target.classList.contains("transition-none")
      ) {
        return;
      }

      if (activeTarget && activeTarget !== target) {
        releaseTarget(activeTarget, true);
      }

      clearPendingTimer(target);
      activeTarget = target;
      startX = e.clientX;
      startY = e.clientY;
      downAt = performance.now();
      dragCancelled = false;
      target.classList.add("is-touch-pressing");
    },
    { passive: true, capture: true }
  );

  window.addEventListener(
    "pointermove",
    (e) => {
      if (!activeTarget || dragCancelled) return;
      if (e.pointerType !== "touch" && e.pointerType !== "pen") return;
      const dist = Math.hypot(e.clientX - startX, e.clientY - startY);
      if (dist > DRAG_CANCEL_PX) {
        dragCancelled = true;
        releaseTarget(activeTarget, true);
        activeTarget = null;
      }
    },
    { passive: true, capture: true }
  );

  const handleRelease = (e) => {
    if (!activeTarget) return;
    if (e.pointerType && e.pointerType !== "touch" && e.pointerType !== "pen") return;
    const target = activeTarget;
    activeTarget = null;
    releaseTarget(target, dragCancelled);
  };

  window.addEventListener("pointerup", handleRelease, { passive: true, capture: true });
  window.addEventListener("pointercancel", (e) => {
    dragCancelled = true;
    handleRelease(e);
  }, { passive: true, capture: true });
}
