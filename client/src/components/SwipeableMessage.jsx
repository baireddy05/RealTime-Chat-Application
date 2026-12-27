import { useState, useRef, useEffect } from "react";
import { Reply } from "lucide-react";
import { triggerHaptic } from "../lib/haptics";

/**
 * WhatsApp / Telegram-Style Swipe-Right-to-Reply Component
 * 
 * High-performance, gesture-accurate swipe-to-reply:
 * - Passive touch handling keeps vertical scrolling native
 * - Direction-locking to preserve fluid vertical chat scrolling
 * - Unified desktop mouse/pointer drag support with window tracking
 * - Interactive element exclusion (buttons, 3-dots menu, links, reactions)
 * - Code blocks opt out: a swipe starting inside a horizontally scrollable
 *   <pre> belongs to the code (scroll it), never triggers reply
 * - Spring snap-back animation + haptic vibration feedback
 */
const SwipeableMessage = ({ children, onReply, disabled = false }) => {
  const [showBadge, setShowBadge] = useState(false);
  const [isThresholdMet, setIsThresholdMet] = useState(false);

  const containerRef = useRef(null);
  const contentRef = useRef(null);
  const badgeRef = useRef(null);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const currentOffsetRef = useRef(0);
  const pendingOffsetRef = useRef(0);
  const isHorizontalRef = useRef(null);
  const hasVibratedRef = useRef(false);
  const thresholdMetRef = useRef(false);
  const isPointerDownRef = useRef(false);
  const pointerCleanupRef = useRef(null);
  const rafIdRef = useRef(null);
  const resetTimerRef = useRef(null);
  // True while the active gesture started inside horizontally scrollable
  // content (e.g. a code block). Such gestures belong to that content —
  // the browser scrolls it natively and reply stays out of the way.
  const onScrollableRef = useRef(false);

  const THRESHOLD = 38;
  const MAX_SWIPE = 75;

  // A second horizontal drag can catch a bubble on its way back.
  // Read its painted offset once, only on that interrupted gesture.
  const beginDrag = () => {
    const content = contentRef.current;
    let pickup = 0;
    if (resetTimerRef.current && content) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
      const transform = getComputedStyle(content).transform;
      if (transform !== "none") pickup = Math.max(0, new DOMMatrixReadOnly(transform).m41);
    }
    isHorizontalRef.current = true;
    setShowBadge(true);
    return pickup;
  };

  const dragOffset = (distance, pickup) => {
    const x = Math.max(0, distance + pickup);
    const limit = Math.max(THRESHOLD, pickup);
    return Math.min(x > limit ? limit + (x - limit) * .35 : x, MAX_SWIPE);
  };

  const applySwipeDOM = (offset) => {
    const contentEl = contentRef.current;
    const badgeEl = badgeRef.current;
    const met = currentOffsetRef.current >= THRESHOLD;
    if (contentEl) {
      contentEl.style.transition = "none";
      contentEl.style.transform = `translate3d(${offset}px, 0, 0)`;
    }
    if (badgeEl) {
      badgeEl.style.transition = "none";
      badgeEl.style.opacity = String(Math.min(1, Math.max(0, (offset - 6) / 28)));
      const scale = .7 + .34 * Math.min(1, offset / THRESHOLD);
      badgeEl.style.transform = `translate3d(${Math.min(offset * 0.6, 26)}px, -50%, 0) scale(${scale})`;
    }
    if (met !== thresholdMetRef.current) {
      thresholdMetRef.current = met;
      setIsThresholdMet(met);
    }
  };

  const scheduleSwipeFrame = (offset) => {
    pendingOffsetRef.current = offset;
    if (rafIdRef.current) return;
    rafIdRef.current = requestAnimationFrame(() => {
      rafIdRef.current = null;
      applySwipeDOM(pendingOffsetRef.current);
    });
  };

  const snapBackDOM = () => {
    if (rafIdRef.current) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    const contentEl = contentRef.current;
    const badgeEl = badgeRef.current;
    if (contentEl) {
      contentEl.style.transition = "transform 195ms var(--ease-surface)";
      contentEl.style.transform = "translate3d(0, 0, 0)";
    }
    if (badgeEl) {
      badgeEl.style.transition = "transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease";
      badgeEl.style.opacity = "0";
      badgeEl.style.transform = "translate3d(0, -50%, 0) scale(0.65)";
    }
    if (thresholdMetRef.current) {
      thresholdMetRef.current = false;
      setIsThresholdMet(false);
    }
    resetTimerRef.current = setTimeout(() => {
      resetTimerRef.current = null;
      setShowBadge(false);
      if (contentRef.current) {
        contentRef.current.style.transition = "";
        contentRef.current.style.transform = "";
      }
      if (badgeRef.current) {
        badgeRef.current.style.transition = "";
      }
    }, 210);
  };

  // Explicit scroll containers opt out without forcing layout on touchstart.
  const startsInHorizontalScroller = (target) => {
    const el = target instanceof Element ? target : target?.parentElement;
    const scroller = el?.closest(
      "pre, code, [data-code-block], [data-no-swipe], .code-snippet-block, .code-scroll-chain, table, .overflow-x-auto, .overflow-x-scroll, .overflow-auto"
    );
    return scroller && containerRef.current?.contains(scroller);
  };

  // touch-pan-y reserves horizontal swipes for reply. Keep vertical scrolling
  // on the browser compositor even while JavaScript is busy.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let pickup = 0;
    const onTouchStart = (e) => {
      if (e.touches.length > 1 && isHorizontalRef.current) {
        snapBackDOM();
        isHorizontalRef.current = null;
        currentOffsetRef.current = 0;
      }
      onScrollableRef.current = true;
      if (disabled || e.touches.length > 1) return;

      const targetEl = e.target instanceof Element ? e.target : e.target?.parentElement;

      // Do not initiate swipe if touching an interactive element (3-dots, buttons, links, etc.)
      if (targetEl?.closest("button, a, input, textarea, select, [role='button'], .quick-reaction-btn")) {
        return;
      }

      // Gestures starting in horizontally scrollable content (code blocks)
      // scroll that content natively — never hijack them as reply.
      if (startsInHorizontalScroller(e.target)) return;
      onScrollableRef.current = false;

      const touch = e.touches[0];
      startXRef.current = touch.clientX;
      startYRef.current = touch.clientY;
      currentOffsetRef.current = 0;
      isHorizontalRef.current = null;
      hasVibratedRef.current = false;
    };

    const onTouchMove = (e) => {
      if (disabled || e.touches.length > 1) return;
      // Scrollable content (code blocks) handles its own gestures natively.
      if (onScrollableRef.current || isHorizontalRef.current === false) return;
      const touch = e.touches[0];
      const deltaX = touch.clientX - startXRef.current;
      const deltaY = touch.clientY - startYRef.current;

      // Lock direction after initial movement
      if (isHorizontalRef.current === null) {
        const absX = Math.abs(deltaX);
        const absY = Math.abs(deltaY);
        if (absX > 6 || absY > 6) {
          // If swiping right with clear horizontal dominance
          if (deltaX > 6 && deltaX > absY * 0.85) {
            pickup = beginDrag();
          } else {
            isHorizontalRef.current = false;
          }
        }
      }

      if (isHorizontalRef.current === true) {
        const finalOffset = dragOffset(deltaX, pickup);

        // Momentum from a cancelled swipe must not trigger a new reply.
        currentOffsetRef.current = Math.max(0, deltaX);
        scheduleSwipeFrame(finalOffset);

        const met = currentOffsetRef.current >= THRESHOLD;
        if (met && !hasVibratedRef.current) {
          hasVibratedRef.current = true;
          triggerHaptic("tick", { webDuration: 12 });
        } else if (!met && hasVibratedRef.current) {
          hasVibratedRef.current = false;
        }
      }
    };

    const onTouchEnd = (event) => {
      if (onScrollableRef.current) {
        onScrollableRef.current = event.touches.length > 0;
        return;
      }
      const didTrigger = event.type !== "touchcancel" && isHorizontalRef.current === true && currentOffsetRef.current >= THRESHOLD;
      if (didTrigger) {
        onReply?.();
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("pulse:focus-input"));
        }
      }

      if (isHorizontalRef.current === true || currentOffsetRef.current > 0) {
        snapBackDOM();
      }
      isHorizontalRef.current = null;
      hasVibratedRef.current = false;
      currentOffsetRef.current = 0;
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });

    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [disabled, onReply, THRESHOLD, MAX_SWIPE]);

  // --- Desktop Mouse / Pointer Drag Support ---
  const handlePointerDown = (e) => {
    if (disabled || e.pointerType === "touch" || e.button !== 0) return;
    if (startsInHorizontalScroller(e.target)) return;
    const targetEl = e.target instanceof Element ? e.target : e.target?.parentElement;
    if (targetEl?.closest("button, a, input, textarea, select, img, [role='button'], .quick-reaction-btn")) return;

    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    currentOffsetRef.current = 0;
    isHorizontalRef.current = null;
    isPointerDownRef.current = true;
    hasVibratedRef.current = false;

    let pickup = 0;
    const onWindowPointerMove = (ev) => {
      if (!isPointerDownRef.current || ev.pointerId !== e.pointerId) return;
      const deltaX = ev.clientX - startXRef.current;
      const deltaY = ev.clientY - startYRef.current;

      if (isHorizontalRef.current === null) {
        const absX = Math.abs(deltaX);
        const absY = Math.abs(deltaY);
        if (absX > 7 || absY > 7) {
          if (deltaX > 7 && deltaX > absY * 0.85) {
            pickup = beginDrag();
          } else {
            isHorizontalRef.current = false;
            isPointerDownRef.current = false;
          }
        }
      }

      if (isHorizontalRef.current === true) {
        const finalOffset = dragOffset(deltaX, pickup);

        currentOffsetRef.current = Math.max(0, deltaX);
        scheduleSwipeFrame(finalOffset);
      }
    };

    const onWindowPointerUp = event => {
      if (event.pointerId !== e.pointerId) return;
      if (event.type === "pointerup" && isPointerDownRef.current && isHorizontalRef.current === true && currentOffsetRef.current >= THRESHOLD) {
        onReply?.();
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("pulse:focus-input"));
        }
      }

      const moved = isHorizontalRef.current === true || currentOffsetRef.current > 0;
      isPointerDownRef.current = false;
      isHorizontalRef.current = null;
      currentOffsetRef.current = 0;
      if (moved) snapBackDOM();

      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", onWindowPointerUp);
      window.removeEventListener("pointercancel", onWindowPointerUp);
      pointerCleanupRef.current = null;
    };

    pointerCleanupRef.current?.();
    pointerCleanupRef.current = () => {
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", onWindowPointerUp);
      window.removeEventListener("pointercancel", onWindowPointerUp);
    };

    window.addEventListener("pointermove", onWindowPointerMove);
    window.addEventListener("pointerup", onWindowPointerUp);
    window.addEventListener("pointercancel", onWindowPointerUp);
  };

  useEffect(() => {
    return () => {
      pointerCleanupRef.current?.();
      pointerCleanupRef.current = null;
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    };
  }, []);

  return (
    <div 
      ref={containerRef}
      className="relative w-full overflow-visible touch-pan-y group/swipe select-none"
      onPointerDown={handlePointerDown}
    >
      {/* WhatsApp / Telegram Reply Icon Badge */}
      <div 
        ref={badgeRef}
        className="absolute left-1.5 sm:left-3 top-1/2 z-20 pointer-events-none flex items-center justify-center"
        style={{
          opacity: 0,
          transform: "translateY(-50%) scale(0.65)",
        }}
      >
        {showBadge && <div
          className={`w-8 h-8 rounded-full flex items-center justify-center transition-[transform,background-color] duration-150 shadow-md ${
            isThresholdMet
              ? "bg-[var(--mobile-action)] text-white shadow-accent-primary/40 ring-2 ring-accent-primary/30 scale-105"
              : "bg-[var(--glass-heavy)] border border-[var(--glass-border)] text-theme-muted"
          }`}
        >
          <Reply 
            size={15} 
            className={`transition-transform duration-150 ${
              isThresholdMet ? "scale-110" : "scale-90 opacity-80"
            }`} 
          />
        </div>}
      </div>

      {/* Swipeable Message Row Content */}
      <div
        ref={contentRef}
        className="w-full flex flex-col"
      >
        {children}
      </div>
    </div>
  );
};

export default SwipeableMessage;
