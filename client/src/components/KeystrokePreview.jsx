import { prefersReducedMotion } from "../lib/motion";
import PulseBackdrop from "./PulseBackdrop";
import { useState, useEffect, useRef, useCallback } from "react";
import ChatAvatar from "./ChatAvatar";
import { Send, CheckCheck } from "lucide-react";
import { getCaretCoordinates } from "../lib/pulseShockwave";
import { KEYSTROKE_ANIMATIONS } from "../lib/keystrokeAnimations";

const DEMO_CARET_X = [24, 34, 45, 57, 42, 66, 30, 51];

/**
 * Shared GPU keystroke effect nodes so TypingPulseBackground and Live Previews
 * render identical animation visuals without duplicating keyframe shapes.
 */
export function KeystrokeShape({ styleId, variant = "key", size = "compact" }) {
  const isDesktop = size === "desktop";
  const isMini = size === "mini";

  if (variant === "send") {
    return isDesktop ? (
      <div
        className="absolute -top-[250px] -left-[250px] w-[500px] h-[500px] rounded-full border-2 animate-single-typing-wave"
        style={{ borderColor: "rgb(var(--accent-primary-rgb) / 0.72)" }}
      />
    ) : (
      <span
        className={`absolute top-0 left-0 ${isMini ? "w-20 h-20" : "w-32 h-32"} rounded-full border-2 animate-mobile-send-ripple`}
        style={{ borderColor: "rgb(var(--accent-primary-rgb) / 0.9)" }}
      />
    );
  }

  switch (styleId) {
    case "aurora": {
      const sizeClass = isDesktop ? "w-[480px] h-[480px]" : isMini ? "w-24 h-24" : "w-36 h-36";
      const alphaCenter = isDesktop ? 0.28 : isMini ? 0.42 : 0.32;
      const alphaMid = isDesktop ? 0.18 : isMini ? 0.24 : 0.22;
      return (
        <span
          className={`absolute top-0 left-0 ${sizeClass} rounded-full animate-keystroke-aurora`}
          style={{
            background: `radial-gradient(circle, rgb(var(--accent-primary-rgb) / ${alphaCenter}) 0%, rgb(var(--accent-secondary-rgb) / ${alphaMid}) 46%, transparent 72%)`,
          }}
        />
      );
    }

    case "sparks": {
      const mainDot = isDesktop ? "w-2.5 h-2.5" : isMini ? "w-1.5 h-1.5" : "w-2 h-2";
      const subDot = isDesktop ? "w-2 h-2" : isMini ? "w-1.5 h-1.5" : "w-1.5 h-1.5";
      const sparkBgPrimary =
        "radial-gradient(circle, #ffffff 10%, rgb(var(--accent-primary-rgb)) 65%, rgb(var(--accent-primary-rgb) / 0) 100%)";
      const sparkBgSecondary =
        "radial-gradient(circle, #ffffff 10%, rgb(var(--accent-secondary-rgb)) 65%, rgb(var(--accent-secondary-rgb) / 0) 100%)";
      const glowPrimary = "0 0 6px rgb(var(--accent-primary-rgb) / 0.55)";
      const glowSecondary = "0 0 4px rgb(var(--accent-secondary-rgb) / 0.5)";
      const glintSize = isDesktop ? "w-14 h-14" : isMini ? "w-9 h-9" : "w-12 h-12";
      return (
        <>
          <span
            className={`absolute top-0 left-0 ${glintSize} rounded-full animate-mobile-key-glow`}
            style={{
              background:
                "radial-gradient(circle, rgb(var(--accent-primary-rgb) / 0.36) 0%, transparent 72%)",
            }}
          />
          <span
            className={`absolute top-0 left-0 ${mainDot} rounded-full animate-keystroke-spark-a`}
            style={{ background: sparkBgPrimary, boxShadow: glowPrimary }}
          />
          <span
            className={`absolute top-0 left-0 ${mainDot} rounded-full animate-keystroke-spark-b`}
            style={{ background: sparkBgPrimary, boxShadow: glowPrimary }}
          />
          <span
            className={`absolute top-0 left-0 ${mainDot} rounded-full animate-keystroke-spark-c`}
            style={{ background: sparkBgSecondary, boxShadow: glowSecondary }}
          />
          <span
            className={`absolute top-0 left-0 ${subDot} rounded-full animate-keystroke-spark-d`}
            style={{ background: sparkBgSecondary, boxShadow: glowSecondary }}
          />
          <span
            className={`absolute top-0 left-0 ${subDot} rounded-full animate-keystroke-spark-e`}
            style={{ background: sparkBgPrimary, boxShadow: glowPrimary }}
          />
        </>
      );
    }

    case "sonic": {
      const outerClass = isDesktop
        ? "w-[420px] h-[420px] border-2 animate-mobile-key-ripple"
        : isMini
        ? "w-[72px] h-[72px] border-[1.5px] animate-mobile-key-ripple"
        : "w-[116px] h-[116px] border-2 animate-mobile-key-ripple";
      const innerClass = isDesktop
        ? "w-[260px] h-[260px] border-2 animate-keystroke-sonic-inner"
        : isMini
        ? "w-11 h-11 border-[1.5px] animate-keystroke-sonic-inner"
        : "w-[74px] h-[74px] border-[1.5px] animate-keystroke-sonic-inner";
      return (
        <>
          <span
            className={`absolute top-0 left-0 rounded-full ${outerClass}`}
            style={{ borderColor: "rgb(var(--accent-primary-rgb) / 0.85)" }}
          />
          <span
            className={`absolute top-0 left-0 rounded-full ${innerClass}`}
            style={{ borderColor: "rgb(var(--accent-primary-rgb) / 0.68)" }}
          />
        </>
      );
    }

    case "minimal":
      return null;

    case "ripple":
    default:
      return isDesktop ? (
        <div
          className="absolute -top-[250px] -left-[250px] w-[500px] h-[500px] rounded-full border-2 animate-single-typing-wave"
          style={{
            borderColor: "rgb(var(--accent-primary-rgb) / 0.55)",
            boxShadow: "inset 0 0 12px rgb(var(--accent-primary-rgb) / 0.12)",
          }}
        />
      ) : (
        <>
          <span
            className={`absolute top-0 left-0 ${isMini ? "w-11 h-11" : "w-16 h-16"} rounded-full animate-mobile-key-glow`}
            style={{
              background:
                "radial-gradient(circle, rgb(var(--accent-primary-rgb) / 0.42) 0%, transparent 72%)",
            }}
          />
          <span
            className={`absolute top-0 left-0 ${isMini ? "w-[68px] h-[68px]" : "w-[110px] h-[110px]"} rounded-full border-2 animate-mobile-key-ripple`}
            style={{ borderColor: "rgb(var(--accent-primary-rgb) / 0.86)" }}
          />
        </>
      );
  }
}

/**
 * Interactive + auto-looping live keystroke animation preview.
 * Used inline inside SettingsModal and inside the docked Live Preview panel.
 */
export default function KeystrokePreview({
  styleId = "ripple",
  enabled = true,
  variant = "sandbox", // "sandbox" | "mini" | "conversation"
  autoDemo = true,
}) {
  const isChat = variant === "conversation";
  const [reply, setReply] = useState("I’ll bring the camera!");
  const [sampleText, setSampleText] = useState("");
  const [pulses, setPulses] = useState([]);
  const [echoes, setEchoes] = useState([]);
  const [isActive, setIsActive] = useState(false);

  const stageRef = useRef(null);
  const inputRef = useRef(null);
  const sendBtnRef = useRef(null);
  const pulseIdRef = useRef(0);
  const echoIdRef = useRef(0);
  const demoStepRef = useRef(0);
  const timeoutsRef = useRef(new Set());
  const activeTimeoutRef = useRef(null);

  const activeMeta = KEYSTROKE_ANIMATIONS.find((a) => a.id === styleId) || KEYSTROKE_ANIMATIONS[0];
  const isMini = variant === "mini";

  const triggerPreviewPulse = useCallback(
    (xPctOrPx, yPx, pulseVariant = "key", isPercent = true) => {
      if (!enabled || prefersReducedMotion()) return;

      setIsActive(true);
      if (activeTimeoutRef.current) clearTimeout(activeTimeoutRef.current);
      activeTimeoutRef.current = setTimeout(() => setIsActive(false), 300);

      if (
        pulseVariant === "key" &&
        (styleId === "ripple" || styleId === "minimal")
      ) {
        const echoId = ++echoIdRef.current;
        setEchoes((prev) => [...prev.slice(-1), echoId]);
        const echoTimer = setTimeout(() => {
          timeoutsRef.current.delete(echoTimer);
          setEchoes((prev) => prev.filter((item) => item !== echoId));
        }, 460);
        timeoutsRef.current.add(echoTimer);
      }

      if (styleId === "minimal" && pulseVariant !== "send") return;

      const id = ++pulseIdRef.current;
      setPulses((prev) => [
        ...prev.slice(-3),
        { id, x: xPctOrPx, y: yPx, isPercent, variant: pulseVariant },
      ]);

      const t = setTimeout(() => {
        timeoutsRef.current.delete(t);
        setPulses((prev) => prev.filter((p) => p.id !== id));
      }, 820);
      timeoutsRef.current.add(t);
    },
    [enabled, styleId]
  );

  // Clean up timers on unmount
  useEffect(() => {
    const pending = timeoutsRef.current;
    return () => {
      pending.forEach((t) => clearTimeout(t));
      pending.clear();
      if (activeTimeoutRef.current) clearTimeout(activeTimeoutRef.current);
    };
  }, []);

  const [inView, setInView] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (!enabled || !autoDemo || !stageRef.current) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    observer.observe(stageRef.current);
    return () => observer.disconnect();
  }, [enabled, autoDemo, isMini]);

  // Play immediate sample burst when switching styles + gentle periodic auto-demo while idle
  useEffect(() => {
    if (!enabled || !autoDemo || !inView || prefersReducedMotion()) return undefined;

    const yAnchor = isMini ? "calc(100% - 14px)" : "74%";
    const kick = setTimeout(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      const xPct = DEMO_CARET_X[demoStepRef.current % DEMO_CARET_X.length];
      demoStepRef.current += 1;
      triggerPreviewPulse(xPct, yAnchor, "key", true);
    }, 60);

    const interval = setInterval(() => {
      if (typeof document !== "undefined") {
        if (document.hidden || document.activeElement === inputRef.current) return;
      }
      const xPct = DEMO_CARET_X[demoStepRef.current % DEMO_CARET_X.length];
      demoStepRef.current += 1;
      triggerPreviewPulse(xPct, yAnchor, "key", true);
    }, isMini ? 920 : 880);

    return () => {
      clearTimeout(kick);
      clearInterval(interval);
    };
  }, [enabled, autoDemo, inView, styleId, isMini, triggerPreviewPulse]);

  const fireFromElement = (el, pulseVariant = "key") => {
    const stage = stageRef.current;
    if (!stage || !el) {
      triggerPreviewPulse(50, isMini ? "calc(100% - 14px)" : "74%", pulseVariant, true);
      return;
    }
    const stageRect = stage.getBoundingClientRect();
    const coords =
      pulseVariant === "send"
        ? (() => {
            const r = el.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          })()
        : getCaretCoordinates(el);

    const localX = Math.max(16, Math.min(stageRect.width - 16, coords.x - stageRect.left));
    const localY = Math.max(16, Math.min(stageRect.height - 14, coords.y - stageRect.top));
    triggerPreviewPulse(localX, localY, pulseVariant, false);
  };

  if (isMini) {
    return (
      <div ref={stageRef} className="relative overflow-visible">
        <div
          className={`pointer-events-none absolute -top-12 inset-x-0 bottom-0 z-10 overflow-hidden transition-opacity ${
            enabled ? "opacity-100" : "opacity-0"
          }`}
        >
          {pulses.map((p) => (
            <div
              key={p.id}
              className="absolute pointer-events-none"
              style={{
                left: p.isPercent ? `${p.x}%` : `${p.x}px`,
                top: typeof p.y === "string" ? p.y : `${p.y}px`,
              }}
            >
              <KeystrokeShape styleId={styleId} variant={p.variant} size="mini" />
            </div>
          ))}
        </div>

        <div className="relative">
          {enabled &&
            echoes.map((echoId) => (
              <span
                key={echoId}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full border-[1.5px] animate-composer-echo"
                style={{ borderColor: "rgb(var(--accent-primary-rgb) / 0.72)" }}
              />
            ))}
          <div
            onClick={() => triggerPreviewPulse(46, "calc(100% - 14px)", "key", true)}
            className={`relative flex items-center justify-between gap-1.5 rounded-full px-2.5 py-1 cursor-pointer capsule-typing-pulse ${
              isActive && enabled ? "active" : ""
            }`}
            style={{
              background: "var(--glass-input)",
              color: "rgb(var(--text-muted-rgb))",
              border: "1px solid var(--glass-border)",
              fontSize: 8,
            }}
          >
            <span className="truncate">Type a message...</span>
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 transition-transform duration-200 ${
                isActive && enabled ? "scale-125 opacity-95" : "opacity-30 scale-90"
              }`}
              style={{
                backgroundColor:
                  isActive && enabled ? "rgb(var(--accent-primary-rgb))" : "rgb(var(--text-muted-rgb))",
              }}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-preview-chat={isChat || undefined}
      data-conversation={isChat ? "default" : undefined}
      className="relative rounded-2xl border border-black/10 dark:border-white/10 overflow-hidden select-none transition-colors"
      style={{ background: "rgb(var(--bg-chat-rgb))" }}
    >
      {isChat && <PulseBackdrop />}
      {isChat ? (
        <header>
          <ChatAvatar name="Ava Roy" />
          <div><strong>Ava Roy</strong><small>Online</small></div>
          <span>Sample chat</span>
        </header>
      ) : (
      <div className="relative z-10 flex items-center justify-between px-3 py-2 border-b border-black/5 dark:border-white/5 bg-black/[0.03] dark:bg-white/[0.03]">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${enabled ? "animate-pulse" : ""}`}
            style={{
              backgroundColor: enabled ? "rgb(var(--accent-primary-rgb))" : "rgb(var(--text-muted-rgb))",
            }}
          />
          <span className="text-[11px] font-bold truncate" style={{ color: "rgb(var(--text-main-rgb))" }}>
            Live Preview · {activeMeta.name}
          </span>
        </div>
        <span className="text-[10px] font-medium shrink-0" style={{ color: "rgb(var(--text-muted-rgb))" }}>
          {enabled ? "Tap or type below" : "Paused"}
        </span>
      </div>

      )}
      <div ref={stageRef} className="relative px-3 pt-7 pb-3.5">
        {/* Keystroke particles & rings overlay */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden z-20">
          {enabled &&
            pulses.map((p) => (
              <div
                key={p.id}
                className="absolute pointer-events-none"
                style={{
                  left: p.isPercent ? `${p.x}%` : `${p.x}px`,
                  top: typeof p.y === "string" ? p.y : `${p.y}px`,
                }}
              >
                <KeystrokeShape styleId={styleId} variant={p.variant} size="compact" />
              </div>
            ))}
        </div>

        {isChat ? (
          <div className="preview-transcript">
            <small>Today</small>
            <p>Sunrise walk tomorrow?<time>9:41</time></p>
            <p data-out="">Count me in.<time>9:42 <CheckCheck /></time></p>
            <p>Meet by the lake at six?<time>9:43</time></p>
            <p data-out="" aria-live="polite"><span>{reply}</span><time>9:44 <CheckCheck /></time></p>
          </div>
        ) : (
        <div className="flex justify-end mb-3">
          <div
            className="px-2.5 py-1 rounded-2xl rounded-tr-sm text-[10.5px] font-medium shadow-xs"
            style={{
              background: "var(--bubble-outgoing-gradient)",
              color: "var(--bubble-outgoing-text)",
              border: "1px solid var(--bubble-outgoing-border)",
            }}
          >
            Watch how each keystroke feels
          </div>
        </div>

        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            fireFromElement(sendBtnRef.current, "send");
            if (isChat && sampleText.trim()) setReply(sampleText.trim());
            setSampleText("");
          }}
          className="relative"
        >
          {enabled &&
            echoes.map((echoId) => (
              <span
                key={echoId}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full border-2 animate-composer-echo"
                style={{ borderColor: "rgb(var(--accent-primary-rgb) / 0.72)" }}
              />
            ))}
          <div
            className={`relative flex items-center gap-2 pl-3.5 pr-1.5 py-1.5 rounded-full border shadow-sm capsule-typing-pulse ${
              isActive && enabled ? "active" : ""
            }`}
            style={{
              background: "var(--glass-input)",
              borderColor: "var(--glass-border)",
            }}
          >
            <input
              ref={inputRef}
              type="text"
              data-no-global-ripple="true"
              value={sampleText}
              onChange={(e) => {
                setSampleText(e.target.value);
                fireFromElement(e.target, "key");
              }}
              onClick={(e) => fireFromElement(e.target, "key")}
              aria-label={isChat ? "Preview message" : "Try typing"}
              maxLength={isChat ? 100 : undefined}
              placeholder={isChat ? "Try a message…" : "Type here to test keystroke animation..."}
              className="flex-1 min-w-0 bg-transparent text-xs focus:outline-none"
              style={{ color: "rgb(var(--text-main-rgb))" }}
            />
            <span
              aria-hidden="true"
              className={`w-1.5 h-1.5 rounded-full shrink-0 transition-[background-color,border-color,color,opacity,transform] duration-200 ${
                isActive && enabled ? "scale-125 opacity-95" : "scale-90 opacity-30"
              }`}
              style={{
                backgroundColor:
                  isActive && enabled ? "rgb(var(--accent-primary-rgb))" : "rgb(var(--text-muted-rgb))",
              }}
            />
            <button
              ref={sendBtnRef}
              type="submit"
              title={isChat ? "Send preview" : "Trigger send burst"}
              className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-white active:scale-95 transition-transform cursor-pointer"
              style={{ backgroundColor: "rgb(var(--accent-primary-rgb))" }}
             aria-label={isChat ? "Send preview" : "Trigger send burst"}>
              <Send size={12} />
            </button>
          </div>
        </form>
      </div>
      {isChat && <footer>Typing effect · {enabled ? activeMeta.name : "Off"}<br />Messages stay in this preview.</footer>}
    </div>
  );
}
