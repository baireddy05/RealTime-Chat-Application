import { memo, useEffect, useId, useRef } from "react";
import {
  consumeMessageTickJustSent,
  getSettledTickRank,
  getTickStatusRank,
  setSettledTickRank,
} from "../lib/tickState";

// Hand-drawn SVG delivery ticks.
// Animations play strictly once per live status transition (sent / delivered / read)
// when visible — never on initial chat load, chat switch, or back navigation.
const SINGLE_PATH = "M4 7.8 L8 11.8 L16 3.8";
const DOUBLE_PATH_1 = "M1.5 7.8 L5.2 11.5 L11 4.2";
const DOUBLE_PATH_2 = "M7.5 7.8 L11.2 11.5 L17 4.2";

const ANIM_CLASSES = ["tick-anim-sent", "tick-anim-delivered", "tick-anim-read"];

const MessageTicks = memo(({
  status = "sent",
  size = 14,
  title,
  className = "",
  animated = true,
  messageId = null,
  scope = "chat",
  bubbleSide = null,
}) => {
  const gradientId = `tick-grad-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const spanRef = useRef(null);
  const prevRankRef = useRef(null);
  const timerRef = useRef(null);

  const isRead = status === "read";
  const isDouble = status === "delivered" || isRead;
  const bubbleTickColor =
    bubbleSide === "outgoing"
      ? "var(--bubble-outgoing-ticks, var(--bubble-outgoing-text, currentColor))"
      : bubbleSide === "incoming"
      ? "var(--bubble-incoming-ticks, var(--bubble-incoming-text, currentColor))"
      : null;
  const stroke = isRead && !bubbleTickColor ? `url(#${gradientId})` : "currentColor";

  useEffect(() => {
    const el = spanRef.current;
    if (!el) return undefined;

    const currentRank = getTickStatusRank(status);
    const rawId = messageId ? String(messageId) : null;
    const storeKey = rawId ? `${scope}:${rawId}` : null;

    if (!animated) {
      setSettledTickRank(storeKey, currentRank);
      prevRankRef.current = currentRank;
      return undefined;
    }

    const storedRank = getSettledTickRank(storeKey);
    const prevRank = prevRankRef.current !== null ? prevRankRef.current : storedRank;
    const classesToAdd = [];

    if (prevRank === undefined) {
      // Initial mount of this message in this scope: animate ONLY if it literally
      // just transitioned out of the optimistic sending state right now.
      if (rawId && consumeMessageTickJustSent(rawId)) {
        if (currentRank === 1) classesToAdd.push("tick-anim-sent");
        else if (currentRank === 2) classesToAdd.push("tick-anim-sent", "tick-anim-delivered");
        else if (currentRank === 3) classesToAdd.push("tick-anim-delivered", "tick-anim-read");
      }
    } else if (currentRank > prevRank) {
      // Live upgrade while already known and visible: draw 2nd tick and/or ignite read
      if (prevRank === 1 && currentRank >= 2) {
        classesToAdd.push("tick-anim-delivered");
      }
      if (currentRank === 3) {
        classesToAdd.push("tick-anim-read");
      }
    }

    setSettledTickRank(storeKey, currentRank);
    prevRankRef.current = currentRank;

    // Historical rows need no layout read. Each live upgrade draws a
    // different path, so there is no need to force a reflow to restart it.
    if (classesToAdd.length === 0 || el.offsetParent === null) return undefined;

    if (timerRef.current) clearTimeout(timerRef.current);
    el.classList.remove(...ANIM_CLASSES);
    el.classList.add(...classesToAdd);

    timerRef.current = setTimeout(() => {
      el.classList.remove(...ANIM_CLASSES);
      timerRef.current = null;
    }, 520);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [status, messageId, scope, animated]);

  const pathProps = {
    strokeWidth: bubbleTickColor ? (isRead ? 2.25 : 1.85) : 2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    pathLength: 1,
  };
  const haloProps = {
    stroke: "currentColor",
    strokeWidth: bubbleTickColor ? 3.5 : 4.5,
    opacity: bubbleTickColor ? 0.24 : 0.8,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    pathLength: 1,
  };

  return (
    <span
      ref={spanRef}
      title={title}
      style={
        bubbleTickColor
          ? { color: bubbleTickColor, opacity: isRead ? 1 : 0.66 }
          : undefined
      }
      className={`inline-flex items-center shrink-0 ${title ? "cursor-help" : ""} ${isRead ? "tick-read" : ""} ${className}`}
    >
      <svg
        width={size}
        height={Math.round(size * 0.7)}
        viewBox="0 0 20 14"
        fill="none"
        aria-hidden="true"
        className="tick-svg"
      >
        {isRead && !bubbleTickColor && (
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="20" y2="14" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="var(--mobile-accent)" />
              <stop offset="100%" stopColor="rgb(var(--accent-secondary-rgb))" />
            </linearGradient>
          </defs>
        )}
        {isDouble ? (
          <>
            {isRead && (
              <>
                <path d={DOUBLE_PATH_1} className="tick-draw-1" {...haloProps} />
                <path d={DOUBLE_PATH_2} className="tick-draw-2" {...haloProps} />
              </>
            )}
            <path d={DOUBLE_PATH_1} stroke={stroke} className="tick-draw-1" {...pathProps} />
            <path d={DOUBLE_PATH_2} stroke={stroke} className="tick-draw-2" {...pathProps} />
          </>
        ) : (
          <path d={SINGLE_PATH} stroke={stroke} className="tick-draw-1" {...pathProps} />
        )}
      </svg>
    </span>
  );
});

export default MessageTicks;
