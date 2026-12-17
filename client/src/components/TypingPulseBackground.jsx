import { prefersReducedMotion } from "../lib/motion";
import { useState, useEffect, useRef } from "react";
import { getCaretCoordinates } from "../lib/pulseShockwave";
import { KeystrokeShape } from "./KeystrokePreview";

const MOBILE_BREAKPOINT = 768;
const MOBILE_MAX_PULSES = 3;
const DESKTOP_MAX_PULSES = 6;

export default function TypingPulseBackground({
  animationStyle = "ripple",
}) {
  const [pulses, setPulses] = useState([]);
  const pulseIdRef = useRef(0);
  const timeoutsRef = useRef(new Set());
  const lastPulseRef = useRef(-Infinity);

  const ripplesActive = animationStyle !== "minimal";

  useEffect(() => {
    if (!ripplesActive) return undefined;

    const pending = timeoutsRef.current;
    const spawnPulse = (position, variant = "key") => {
      if (document.hidden || prefersReducedMotion()) return;
      const isMobile = window.innerWidth < MOBILE_BREAKPOINT;
      const now = performance.now();
      // Measuring the caret can force a layout. Drop excess input events first.
      if (variant !== "send" && now - lastPulseRef.current < (isMobile ? 130 : 105)) return;
      lastPulseRef.current = now;
      const { x, y } = position.nodeType ? getCaretCoordinates(position) : position;

      const id = ++pulseIdRef.current;
      const limit = isMobile ? MOBILE_MAX_PULSES : DESKTOP_MAX_PULSES;
      const ttl = !isMobile && (animationStyle === "ripple" || variant === "send") ? 1350 : 820;

      setPulses((prev) => [
        ...prev.slice(-(limit - 1)),
        { id, x, y, isMobile, variant },
      ]);

      const t = setTimeout(() => {
        pending.delete(t);
        setPulses((prev) => prev.filter((p) => p.id !== id));
      }, ttl);
      pending.add(t);
    };

    let frame;
    const handleInput = (e) => {
      const target = e.target;
      if (!target || e.isComposing || target.type === "password" || target.dataset?.noGlobalRipple === "true") return;
      if (typeof e.inputType === "string" && e.inputType.startsWith("delete")) return;

      // The compact composer already emits a local echo for the default style.
      // Avoid measuring the caret and compositing a second full-screen effect.
      if (animationStyle === "ripple" && window.innerWidth < MOBILE_BREAKPOINT &&
          target.closest?.(".composer-field")) return;

      const isInput =
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable ||
        target.getAttribute?.("contenteditable") === "true";

      if (isInput && !frame) {
        frame = requestAnimationFrame(() => {
          frame = null;
          if (target.isConnected) spawnPulse(target);
        });
      }
    };

    const handleCustomPulse = (e) => {
      if (e.detail && typeof e.detail.x === "number" && typeof e.detail.y === "number") {
        spawnPulse(e.detail, e.detail.variant || "key");
      }
    };

    // Passive bubbling listener so React controlled inputs never pay synchronous capture overhead
    window.addEventListener("input", handleInput, { passive: true });
    window.addEventListener("pulse-shockwave", handleCustomPulse);

    return () => {
      cancelAnimationFrame(frame);
      pending.forEach((t) => clearTimeout(t));
      pending.clear();
      setPulses([]);
      window.removeEventListener("input", handleInput);
      window.removeEventListener("pulse-shockwave", handleCustomPulse);
    };
  }, [ripplesActive, animationStyle]);

  return (
    <>
      {ripplesActive && (
        <div aria-hidden="true" className="typing-fx hidden md:block fixed inset-0 pointer-events-none z-0 overflow-hidden select-none">
          {animationStyle !== "sparks" &&
            pulses.map(
              (pulse) =>
                !pulse.isMobile && (
                  <div
                    key={pulse.id}
                    className="absolute pointer-events-none select-none"
                    style={{ left: `${pulse.x}px`, top: `${pulse.y}px` }}
                  >
                    <KeystrokeShape styleId={animationStyle} variant={pulse.variant} size="desktop" />
                  </div>
                )
            )}
        </div>
      )}

      {/* Foreground Caret Layer (Mobile: all non-minimal effects; Desktop: crisp sparks & caret micro-accents over wallpapers/glass) */}
      {ripplesActive && (
        <div aria-hidden="true" className="typing-fx fixed inset-0 pointer-events-none z-[35] overflow-hidden select-none">
          {pulses.map((pulse) => {
            return (
              <div
                key={`fg-${pulse.id}`}
                className="absolute pointer-events-none"
                style={{ left: `${pulse.x}px`, top: `${pulse.y}px` }}
              >
                <KeystrokeShape styleId={animationStyle} variant={pulse.variant} size="compact" />
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
