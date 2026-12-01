// Shared presets for interactive keystroke animations across mobile & desktop.
export const KEYSTROKE_ANIMATIONS = [
  {
    id: "ripple",
    name: "Liquid Ripple",
    tagline: "Crisp accent ring radiating from caret + composer echo",
  },
  {
    id: "aurora",
    name: "Soft Aurora",
    tagline: "Borderless accent light bloom expanding gently behind text",
  },
  {
    id: "sparks",
    name: "Firefly Sparks",
    tagline: "Minimal rising accent motes drifting upward as you type",
  },
  {
    id: "sonic",
    name: "Sonic Echo",
    tagline: "Dual concentric hairline pings for rapid rhythmic typing",
  },
  {
    id: "minimal",
    name: "Composer Glow Only",
    tagline: "Illuminated capsule border & dot without floating particles",
  },
];

const VALID_IDS = new Set(KEYSTROKE_ANIMATIONS.map((a) => a.id));

export const DEFAULT_KEYSTROKE_ANIMATION = "ripple";

export const normalizeKeystrokeAnimation = (value) =>
  VALID_IDS.has(value) ? value : DEFAULT_KEYSTROKE_ANIMATION;
