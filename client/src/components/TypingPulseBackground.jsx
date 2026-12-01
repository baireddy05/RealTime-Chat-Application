import { useState, useEffect, useRef } from "react";
import { getCaretCoordinates } from "../lib/pulseShockwave";

const MOBILE_BREAKPOINT = 768;
const MOBILE_RIPPLE_THROTTLE_MS = 90;
const MOBILE_MAX_PULSES = 4;
const DESKTOP_MAX_PULSES = 10;

function renderPulseShape(pulse, animationStyle, isDesktop) {
  if (pulse.variant === "send") {
    return isDesktop ? (
      <div className="absolute -top-[250px] -left-[250px] w-[500px] h-[500px] rounded-full border-2 border-[rgba(var(--accent-primary-rgb),0.55)] animate-single-typing-wave" />
    ) : (
      <span
        className="absolute top-0 left-0 w-28 h-28 rounded-full border-2 animate-mobile-send-ripple"
        style={{ borderColor: "rgba(var(--accent-primary-rgb), 0.78)" }}
      />
    );
  }

  switch (animationStyle) {
    case "aurora": {
      const sizeClass = isDesktop ? "w-[420px] h-[420px]" : "w-32 h-32";
      const alphaCenter = isDesktop ? 0.24 : 0.34;
      const alphaMid = isDesktop ? 0.08 : 0.12;
      return (
        <span
          className={`absolute top-0 left-0 ${sizeClass} rounded-full animate-keystroke-aurora`}
          style={{
            background: `radial-gradient(circle, rgba(var(--accent-primary-rgb), ${alphaCenter}) 0%, rgba(var(--accent-secondary-rgb), ${alphaMid}) 46%, transparent 72%)`,
          }}
        />
      );
    }

    case "sparks": {
      const dotSize = isDesktop ? "w-2 h-2" : "w-1.5 h-1.5";
      const color = "rgb(var(--accent-primary-rgb))";
      return (
        <>
          <span
            className={`absolute top-0 left-0 ${dotSize} rounded-full animate-keystroke-spark-a`}
            style={{ backgroundColor: color }}
          />
          <span
            className={`absolute top-0 left-0 ${dotSize} rounded-full animate-keystroke-spark-b`}
            style={{ backgroundColor: color }}
          />
          <span
            className={`absolute top-0 left-0 ${dotSize} rounded-full animate-keystroke-spark-c`}
            style={{ backgroundColor: color }}
          />
        </>
      );
    }

    case "sonic": {
      const outerClass = isDesktop
        ? "w-[360px] h-[360px] border animate-mobile-key-ripple"
        : "w-[100px] h-[100px] border-[1.5px] animate-mobile-key-ripple";
      const innerClass = isDesktop
        ? "w-[220px] h-[220px] border animate-keystroke-sonic-inner"
        : "w-16 h-16 border animate-keystroke-sonic-inner";
      return (
        <>
          <span
            className={`absolute top-0 left-0 rounded-full ${outerClass}`}
            style={{ borderColor: "rgba(var(--accent-primary-rgb), 0.65)" }}
          />
          <span
            className={`absolute top-0 left-0 rounded-full ${innerClass}`}
            style={{ borderColor: "rgba(var(--accent-primary-rgb), 0.45)" }}
          />
        </>
      );
    }

    case "ripple":
    default:
      return isDesktop ? (
        <div className="absolute -top-[250px] -left-[250px] w-[500px] h-[500px] rounded-full border-2 border-cyan-500/30 dark:border-cyan-400/50 shadow-[0_0_40px_rgba(0,240,255,0.15)] dark:shadow-[0_0_40px_rgba(0,255,157,0.30)] animate-single-typing-wave" />
      ) : (
        <>
          <span
            className="absolute top-0 left-0 w-14 h-14 rounded-full animate-mobile-key-glow"
            style={{
              background:
                "radial-gradient(circle, rgba(var(--accent-primary-rgb), 0.28) 0%, transparent 72%)",
            }}
          />
          <span
            className="absolute top-0 left-0 w-[92px] h-[92px] rounded-full border-[1.5px] animate-mobile-key-ripple"
            style={{ borderColor: "rgba(var(--accent-primary-rgb), 0.65)" }}
          />
        </>
      );
  }
}

export default function TypingPulseBackground({
  showAmbient = true,
  showRipples = true,
  animationStyle = "ripple",
}) {
  const [pulses, setPulses] = useState([]);
  const pulseIdRef = useRef(0);
  const timeoutsRef = useRef(new Set());
  const lastMobilePulseRef = useRef(0);

  const ripplesActive = showRipples && animationStyle !== "minimal";

  useEffect(() => {
    if (!ripplesActive) return undefined;

    const pending = timeoutsRef.current;
    const spawnPulse = (x, y, variant = "key") => {
      const isMobile = typeof window !== "undefined" && window.innerWidth < MOBILE_BREAKPOINT;
      if (isMobile && variant !== "send") {
        const now = performance.now();
        if (now - lastMobilePulseRef.current < MOBILE_RIPPLE_THROTTLE_MS) return;
        lastMobilePulseRef.current = now;
      }

      const id = ++pulseIdRef.current;
      const limit = isMobile ? MOBILE_MAX_PULSES : DESKTOP_MAX_PULSES;
      const ttl = isMobile ? 660 : animationStyle === "ripple" ? 2200 : 750;

      setPulses((prev) => [...prev.slice(-(limit - 1)), { id, x, y, isMobile, variant }]);

      const t = setTimeout(() => {
        pending.delete(t);
        setPulses((prev) => prev.filter((p) => p.id !== id));
      }, ttl);
      pending.add(t);
    };

    const handleInput = (e) => {
      const target = e.target;
      if (!target) return;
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
      {/* Desktop Ambient Canvas + Behind-Panel Keystroke Effects */}
      {(showAmbient || ripplesActive) && (
        <div className="hidden md:block fixed inset-0 pointer-events-none z-0 overflow-hidden select-none bg-background transition-colors duration-300">
          {showAmbient && (
            <>
              <div className="absolute inset-0 bg-gradient-to-b from-background via-[rgb(var(--bg-surface-rgb))] to-background opacity-95 transition-colors duration-300" />
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[900px] h-[900px] rounded-full bg-[radial-gradient(circle,rgba(0,0,0,0.03)_0%,transparent_70%)] dark:bg-[radial-gradient(circle,rgba(0,240,255,0.06)_0%,transparent_70%)] pointer-events-none" />
            </>
          )}

          {ripplesActive &&
            pulses.map(
              (pulse) =>
                !pulse.isMobile && (
                  <div
                    key={pulse.id}
                    className="absolute pointer-events-none select-none"
                    style={{ left: `${pulse.x}px`, top: `${pulse.y}px` }}
                  >
                    {renderPulseShape(pulse, animationStyle, true)}
                  </div>
                )
            )}
        </div>
      )}

      {/* Mobile Keystroke Effects (GPU transform + opacity, theme accent-tinted, rendered cleanly above wallpaper) */}
      {ripplesActive && (
        <div className="md:hidden fixed inset-0 pointer-events-none z-[35] overflow-hidden select-none">
          {pulses.map(
            (pulse) =>
              pulse.isMobile && (
                <div
                  key={pulse.id}
                  className="absolute pointer-events-none"
                  style={{ left: `${pulse.x}px`, top: `${pulse.y}px` }}
                >
                  {renderPulseShape(pulse, animationStyle, false)}
                </div>
              )
          )}
        </div>
      )}
    </>
  );
}
