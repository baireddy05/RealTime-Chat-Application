import { useState, useRef, useEffect } from "react";
import { Reply } from "lucide-react";

/**
 * WhatsApp / Telegram-Style Swipe-Right-to-Reply Component
 * 
 * High-performance, gesture-accurate swipe-to-reply:
 * - Native non-passive touch handling for 100% reliable mobile swipe prevention
 * - Direction-locking to preserve fluid vertical chat scrolling
 * - Unified desktop mouse/pointer drag support with window tracking
 * - Interactive element exclusion (buttons, 3-dots menu, links, reactions)
 * - Code blocks opt out: a swipe starting inside a horizontally scrollable
 *   <pre> belongs to the code (scroll it), never triggers reply
 * - Spring snap-back animation + haptic vibration feedback
 */
const SwipeableMessage = ({ children, onReply, disabled = false }) => {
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

  const applySwipeDOM = (offset) => {
    const contentEl = contentRef.current;
    const badgeEl = badgeRef.current;
    const met = offset >= THRESHOLD;
    if (contentEl) {
      contentEl.style.transition = "none";
      contentEl.style.willChange = "transform";
      contentEl.style.transform = `translate3d(${offset}px, 0, 0)`;
    }
    if (badgeEl) {
      badgeEl.style.transition = "none";
      badgeEl.style.willChange = "transform, opacity";
      badgeEl.style.opacity = String(Math.min(1, Math.max(0, (offset - 6) / 28)));
      const scale = met ? 1.15 : Math.max(0.65, offset / THRESHOLD);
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
      contentEl.style.transition = "transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)";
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
      if (contentRef.current) {
        contentRef.current.style.transition = "";
        contentRef.current.style.transform = "";
        contentRef.current.style.willChange = "auto";
      }
      if (badgeRef.current) {
        badgeRef.current.style.transition = "";
        badgeRef.current.style.willChange = "auto";
      }
    }, 260);
  };

  // Does the gesture start inside something that scrolls horizontally?
  // Walks up to (not including) the swipe container so nested scrollers
  // like code blocks are found but the chat scroller itself is ignored.
  const startsInHorizontalScroller = (target) => {
    if (!containerRef.current || !target) return false;
    // Normalize target: if target is a text node (nodeType === 3), walk to parentElement
    const el = target instanceof Element ? target : target.parentElement;
    if (!el || !(el instanceof Element)) return false;

    // Fast-path: any code block (container, header, pre, code), markdown table, or explicit opt-out
    if (
      el.closest(
        "pre, code, [data-code-block], [data-no-swipe], .code-snippet-block, .code-scroll-chain, table, .overflow-x-auto"
      )
    ) {
      return true;
    }

    let curr = el;
    while (curr && curr !== containerRef.current) {
      try {
        if (curr.scrollWidth > curr.clientWidth + 2) {
          const style = window.getComputedStyle(curr);
          const ox = style.overflowX;
          if (ox === "auto" || ox === "scroll") {
            return true;
          }
        }
      } catch {}
      curr = curr.parentElement;
    }
    return false;
  };

  // --- Touch Event Handlers (Attached natively with { passive: false }) ---
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onTouchStart = (e) => {
      if (disabled || e.touches.length > 1) return;

      const targetEl = e.target instanceof Element ? e.target : e.target?.parentElement;

      // Do not initiate swipe if touching an interactive element (3-dots, buttons, links, etc.)
      if (targetEl?.closest("button, a, input, textarea, select, [role='button'], .quick-reaction-btn")) {
        return;
      }

      // Gestures starting in horizontally scrollable content (code blocks)
      // scroll that content natively — never hijack them as reply.
      if (startsInHorizontalScroller(e.target)) {
        onScrollableRef.current = true;
        return;
      }
      onScrollableRef.current = false;

      const touch = e.touches[0];
      startXRef.current = touch.clientX;
      startYRef.current = touch.clientY;
      currentOffsetRef.current = 0;
      isHorizontalRef.current = null;
      hasVibratedRef.current = false;
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    };

    const onTouchMove = (e) => {
      if (disabled || e.touches.length > 1) return;
      // Scrollable content (code blocks) handles its own gestures natively.
      if (onScrollableRef.current || startsInHorizontalScroller(e.target)) {
        onScrollableRef.current = true;
        return;
      }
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
            isHorizontalRef.current = true;
          } else {
            isHorizontalRef.current = false;
          }
        }
      }

      if (isHorizontalRef.current === true) {
        // Crucial: non-passive listener allows preventing browser gesture cancellations
        if (e.cancelable) {
          e.preventDefault();
        }

        const clampedX = Math.max(0, deltaX);
        const damped = clampedX > THRESHOLD 
          ? THRESHOLD + (clampedX - THRESHOLD) * 0.35 
          : clampedX;
        const finalOffset = Math.min(damped, MAX_SWIPE);

        currentOffsetRef.current = finalOffset;
        scheduleSwipeFrame(finalOffset);

        const met = finalOffset >= THRESHOLD;
        if (met && !hasVibratedRef.current) {
          hasVibratedRef.current = true;
          if (typeof window !== "undefined" && window.navigator?.vibrate) {
            try {
              window.navigator.vibrate(12);
            } catch {}
          }
        } else if (!met && hasVibratedRef.current) {
          hasVibratedRef.current = false;
        }
      }
    };

    const onTouchEnd = () => {
      if (onScrollableRef.current) {
        onScrollableRef.current = false;
        return;
      }
      const didTrigger = isHorizontalRef.current === true && currentOffsetRef.current >= THRESHOLD;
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
    el.addEventListener("touchmove", onTouchMove, { passive: false });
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

    const onWindowPointerMove = (ev) => {
      if (!isPointerDownRef.current) return;
      const deltaX = ev.clientX - startXRef.current;
      const deltaY = ev.clientY - startYRef.current;

      if (isHorizontalRef.current === null) {
        const absX = Math.abs(deltaX);
        const absY = Math.abs(deltaY);
        if (absX > 7 || absY > 7) {
          if (deltaX > 7 && deltaX > absY * 0.85) {
            isHorizontalRef.current = true;
          } else {
            isHorizontalRef.current = false;
            isPointerDownRef.current = false;
          }
        }
      }

      if (isHorizontalRef.current === true) {
        const clampedX = Math.max(0, deltaX);
        const damped = clampedX > THRESHOLD 
          ? THRESHOLD + (clampedX - THRESHOLD) * 0.35 
          : clampedX;
        const finalOffset = Math.min(damped, MAX_SWIPE);

        currentOffsetRef.current = finalOffset;
        scheduleSwipeFrame(finalOffset);
      }
    };

    const onWindowPointerUp = () => {
      if (isPointerDownRef.current && isHorizontalRef.current === true && currentOffsetRef.current >= THRESHOLD) {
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
        className="absolute left-1.5 sm:left-3 top-1/2 -translate-y-1/2 z-20 pointer-events-none flex items-center justify-center"
        style={{
          opacity: 0,
          transform: "translate3d(0, -50%, 0) scale(0.65)",
        }}
      >
        <div 
          className={`w-8 h-8 rounded-full flex items-center justify-center transition-[transform,background-color,box-shadow] duration-150 shadow-md ${
            isThresholdMet
              ? "bg-accent-primary text-white shadow-accent-primary/40 ring-2 ring-accent-primary/30 scale-105"
              : "bg-[var(--glass-heavy)] border border-[var(--glass-border)] text-theme-muted"
          }`}
        >
          <Reply 
            size={15} 
            className={`transition-transform duration-150 ${
              isThresholdMet ? "scale-110" : "scale-90 opacity-80"
            }`} 
          />
        </div>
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
