import { useEffect, useRef, useState } from "react";

const KEYBOARD_THRESHOLD_PX = 110;

/**
 * Tracks mobile virtual keyboard open/closing/height across Android Capacitor
 * (`pulse:ime` native WindowInsetsAnimationCompat events) and mobile browsers
 * (`window.visualViewport` + focus fallback) without layout thrashing.
 */
export function useMobileKeyboard() {
  const [state, setState] = useState({
    isOpen: false,
    isAnimating: false,
    height: 0,
  });

  const baselineHeightRef = useRef(
    typeof window !== "undefined" ? window.innerHeight : 0
  );
  const lastWidthRef = useRef(
    typeof window !== "undefined" ? window.innerWidth : 0
  );

  useEffect(() => {
    if (typeof window === "undefined") return undefined;

    const vv = window.visualViewport;
    baselineHeightRef.current = Math.max(
      baselineHeightRef.current,
      vv ? vv.height : window.innerHeight,
      window.innerHeight
    );
    lastWidthRef.current = vv ? vv.width : window.innerWidth;

    const applyRootClasses = (open, animating, height) => {
      try {
        const root = document.documentElement;
        root.classList.toggle("ime-open", Boolean(open));
        root.classList.toggle("ime-animating", Boolean(animating));
        if (typeof height === "number") {
          root.style.setProperty("--ime-height", `${Math.max(0, Math.round(height))}px`);
        }
      } catch {}
    };

    const syncFromNative = (detail) => {
      if (!detail || typeof detail !== "object") return;
      const open = Boolean(detail.open);
      const animating = Boolean(detail.animating);
      const height = Math.max(0, Number(detail.height) || 0);
      applyRootClasses(open, animating, height);
      setState((prev) =>
        prev.isOpen === open &&
        prev.isAnimating === animating &&
        Math.abs(prev.height - height) < 2
          ? prev
          : { isOpen: open, isAnimating: animating, height }
      );
    };

    // Hydrate if native event already fired before mount
    if (window.__PULSE_IME__) {
      syncFromNative(window.__PULSE_IME__);
    }

    const onNativeIme = (ev) => syncFromNative(ev?.detail);

    let animTimer = null;
    const onViewportResize = () => {
      // Skip if Android native bridge already drives IME animation directly
      if (window.__PULSE_NATIVE_IME__) return;
      const currentH = vv ? vv.height : window.innerHeight;
      const currentW = vv ? vv.width : window.innerWidth;
      // Reset baseline on orientation flip so landscape height isn't mistaken for an open keyboard
      if (Math.abs(currentW - lastWidthRef.current) > 100) {
        lastWidthRef.current = currentW;
        baselineHeightRef.current = currentH;
      } else if (currentH > baselineHeightRef.current) {
        baselineHeightRef.current = currentH;
      }
      const delta = Math.max(0, baselineHeightRef.current - currentH);
      const open = delta > KEYBOARD_THRESHOLD_PX && window.innerWidth < 900;
      const height = open ? Math.round(delta) : 0;

      applyRootClasses(open, true, height);
      setState({ isOpen: open, isAnimating: true, height });

      if (animTimer) clearTimeout(animTimer);
      animTimer = setTimeout(() => {
        applyRootClasses(open, false, height);
        setState((prev) => (prev.isAnimating ? { ...prev, isAnimating: false } : prev));
      }, 240);
    };

    window.addEventListener("pulse:ime", onNativeIme);
    if (vv) {
      vv.addEventListener("resize", onViewportResize, { passive: true });
    } else {
      window.addEventListener("resize", onViewportResize, { passive: true });
    }

    return () => {
      if (animTimer) clearTimeout(animTimer);
      window.removeEventListener("pulse:ime", onNativeIme);
      if (vv) {
        vv.removeEventListener("resize", onViewportResize);
      } else {
        window.removeEventListener("resize", onViewportResize);
      }
    };
  }, []);

  return state;
}
