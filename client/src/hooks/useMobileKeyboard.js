import { useEffect, useState } from "react";

const KEYBOARD_THRESHOLD_PX = 110;

// Older native builds report every animation frame. Only a visibility change
// affects the composer. The thread observes its own viewport independently.
export function useMobileKeyboard() {
  const [isOpen, setIsOpen] = useState(() => Boolean(window.__PULSE_IME__?.open));

  useEffect(() => {
    const viewport = window.visualViewport;
    const target = viewport ?? window;
    let width = viewport?.width ?? window.innerWidth;
    let baseline = Math.max(viewport?.height ?? 0, window.innerHeight);
    let native = Boolean(window.__PULSE_NATIVE_IME__);
    let open = Boolean(window.__PULSE_IME__?.open);
    const update = next => {
      if (open === next) return;
      open = next;
      setIsOpen(next);
    };
    const onNative = event => {
      native = true;
      update(Boolean(event.detail?.open));
    };
    const onResize = () => {
      if (native) return;
      const nextWidth = viewport?.width ?? window.innerWidth;
      const height = viewport?.height ?? window.innerHeight;
      baseline = Math.abs(nextWidth - width) > 100 ? height : Math.max(baseline, height);
      width = nextWidth;
      update(width < 900 && baseline - height > KEYBOARD_THRESHOLD_PX);
    };

    window.addEventListener("pulse:ime", onNative);
    target.addEventListener("resize", onResize, { passive: true });
    onResize();
    return () => {
      window.removeEventListener("pulse:ime", onNative);
      target.removeEventListener("resize", onResize);
    };
  }, []);

  return { isOpen };
}
