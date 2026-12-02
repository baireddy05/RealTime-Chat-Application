import { Capacitor } from "@capacitor/core";
import { triggerNativeHaptic } from "./backgroundSync";

export const TYPING_HAPTIC_MODES = [
  {
    id: "off",
    name: "Off (Keyboard Default)",
    tagline: "Zero extra buzz — let your system keyboard handle keystrokes cleanly",
  },
  {
    id: "cadence",
    name: "Word Rhythm",
    tagline: "Crisp micro-tick on spaces, punctuation, and new lines (Android app)",
  },
  {
    id: "crisp",
    name: "Crisp Key Tick",
    tagline: "Throttled hardware micro-tick per typed letter (Android app)",
  },
];

const VALID_MODES = new Set(TYPING_HAPTIC_MODES.map((m) => m.id));
export const DEFAULT_TYPING_HAPTICS_MODE = "off";

export const normalizeTypingHapticsMode = (value) =>
  VALID_MODES.has(value) ? value : DEFAULT_TYPING_HAPTICS_MODE;

let lastTypingHapticAt = 0;

/**
 * Trigger a discrete tactile haptic. On Android APK this uses Android's
 * calibrated hardware HapticFeedbackConstants (0ms lag, no Vibrator buzz).
 */
export const triggerHaptic = (style = "tick", { webDuration = 0 } = {}) => {
  if (typeof window === "undefined") return;
  if (Capacitor.isNativePlatform()) {
    triggerNativeHaptic(style);
    return;
  }
  if (webDuration > 0 && window.navigator?.vibrate) {
    try {
      window.navigator.vibrate(webDuration);
    } catch {}
  }
};

/**
 * Refined typing haptic:
 * - Never triggers coarse WebView `navigator.vibrate(6)` buzzing.
 * - Never fires during IME composition/glide/paste/backspace.
 * - Strictly throttled via hardware CLOCK_TICK on Capacitor native Android.
 */
export const triggerTypingHaptic = ({
  mode = DEFAULT_TYPING_HAPTICS_MODE,
  prevText = "",
  nextText = "",
  isComposing = false,
} = {}) => {
  if (mode === "off" || isComposing || !Capacitor.isNativePlatform()) return;
  if (typeof nextText !== "string" || typeof prevText !== "string") return;

  // Skip backspace, multi-character paste, and autocorrect replacements
  if (nextText.length !== prevText.length + 1) return;

  const addedChar = nextText.slice(-1);
  if (mode === "cadence" && !/[\s.,!?;:\n]/.test(addedChar)) return;

  const now = typeof performance !== "undefined" ? performance.now() : Date.now();
  const minInterval = mode === "cadence" ? 95 : 60;
  if (now - lastTypingHapticAt < minInterval) return;

  lastTypingHapticAt = now;
  triggerNativeHaptic("tick");
};
