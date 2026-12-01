import { useState, useEffect, useRef } from "react";
import { getCaretCoordinates } from "../lib/pulseShockwave";
import { KeystrokeShape } from "./KeystrokePreview";

const MOBILE_BREAKPOINT = 768;
const MOBILE_RIPPLE_THROTTLE_MS = 90;
const DESKTOP_FORE_THROTTLE_MS = 75;
const MOBILE_MAX_PULSES = 4;
const DESKTOP_MAX_PULSES = 10;

export default function TypingPulseBackground({
  showAmbient = true,
  showRipples = true,
  animationStyle = "ripple",
}) {
  const [pulses, setPulses] = useState([]);
  const pulseIdRef = useRef(0);
  const timeoutsRef = useRef(new Set());
  const lastMobilePulseRef = useRef(0);
  const lastDesktopForeRef = useRef(0);

  const ripplesActive = showRipples && animationStyle !== "minimal";

  useEffect(() => {
    if (!ripplesActive) return undefined;

    const pending = timeoutsRef.current;
    const spawnPulse = (x, y, variant = "key") => {
      const isMobile = typeof window !== "undefined" && window.innerWidth < MOBILE_BREAKPOINT;
      const now = performance.now();

      if (isMobile && variant !== "send") {
        if (now - lastMobilePulseRef.current < MOBILE_RIPPLE_THROTTLE_MS) return;
        lastMobilePulseRef.current = now;
      }

      // Desktop also emits crisp caret-level accents (essential for sparks/sonic/wallpapers)
      const showForegroundOnDesktop =
        !isMobile &&
        (variant === "send" ||
          animationStyle === "sparks" ||
          animationStyle === "sonic" ||
          now - lastDesktopForeRef.current >= DESKTOP_FORE_THROTTLE_MS);
      if (!isMobile && showForegroundOnDesktop && variant !== "send") {
        lastDesktopForeRef.current = now;
      }

      const id = ++pulseIdRef.current;
      const limit = isMobile ? MOBILE_MAX_PULSES : DESKTOP_MAX_PULSES;
      const ttl = isMobile ? 840 : animationStyle === "ripple" ? 2200 : 880;

      setPulses((prev) => [
        ...prev.slice(-(limit - 1)),
        { id, x, y, isMobile, variant, showDesktopFore: showForegroundOnDesktop },
      ]);

      const t = setTimeout(() => {
        pending.delete(t);
        setPulses((prev) => prev.filter((p) => p.id !== id));
      }, ttl);
      pending.add(t);
    };

    const handleInput = (e) => {
      const target = e.target;
      if (!target || target.dataset?.noGlobalRipple === "true") return;
      if (typeof e.inputType === "string" && e.inputType.startsWith("delete")) return;

      const isInput =
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable ||
        target.getAttribute?.("contenteditable") === "true";

      if (isInput) {
        const coords = getCaretCoordinates(target);
        spawnPulse(coords.x, coords.y, "key");
      }
    };

    const handleCustomPulse = (e) => {
      if (e.detail && typeof e.detail.x === "number" && typeof e.detail.y === "number") {
        spawnPulse(e.detail.x, e.detail.y, e.detail.variant || "key");
      }
    };

    // Passive bubbling listener so React controlled inputs never pay synchronous capture overhead
    window.addEventListener("input", handleInput, { passive: true });
    window.addEventListener("pulse-shockwave", handleCustomPulse);

    return () => {
      pending.forEach((t) => clearTimeout(t));
      pending.clear();
      setPulses([]);
      window.removeEventListener("input", handleInput);
      window.removeEventListener("pulse-shockwave", handleCustomPulse);
    };
  }, [ripplesActive, animationStyle]);

  return (
    <>
      {/* Desktop Ambient Canvas + Behind-Panel Atmospheric Waves */}
      {(showAmbient || ripplesActive) && (
        <div
          className={`hidden md:block fixed inset-0 pointer-events-none z-0 overflow-hidden select-none ${
            showAmbient ? "bg-background transition-colors duration-300" : ""
          }`}
        >
          {showAmbient && (
            <>
              <div className="absolute inset-0 bg-gradient-to-b from-background via-[rgb(var(--bg-surface-rgb))] to-background opacity-95 transition-colors duration-300" />
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[900px] h-[900px] rounded-full bg-[radial-gradient(circle,rgba(0,0,0,0.03)_0%,transparent_70%)] dark:bg-[radial-gradient(circle,rgba(0,240,255,0.06)_0%,transparent_70%)] pointer-events-none" />
            </>
          )}

          {ripplesActive &&
            animationStyle !== "sparks" &&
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
        <div className="fixed inset-0 pointer-events-none z-[35] overflow-hidden select-none">
          {pulses.map((pulse) => {
            if (!pulse.isMobile && !pulse.showDesktopFore) return null;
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
