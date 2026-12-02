// Whole-UI custom color layer. Users pick colors with native color inputs;
// this module maps each editable control to its CSS variable(s) and converts
// between the picker's #rrggbb and whatever format the variable uses
// (hex, rgb()/rgba(), or "r g b" triplets). Overrides are stored by
// useThemeStore, persisted to localStorage, and applied on top of whichever
// preset theme is active (switching presets keeps your custom colors).

// Groups shown in the Settings appearance tab, in order. Covers every plain
// color variable in the theme set (gradients and shadows are derived from
// presets and intentionally excluded).
export const CUSTOM_COLOR_GROUPS = [
  {
    id: "backgrounds",
    label: "Backgrounds",
    fields: [
      { id: "bg-app", label: "App background", vars: ["--bg-app-rgb"] },
      { id: "bg-rail", label: "Activity rail", vars: ["--bg-rail-rgb"] },
      { id: "bg-sidebar", label: "Chats sidebar", vars: ["--bg-sidebar-rgb"] },
      { id: "bg-chat", label: "Chat area", vars: ["--bg-chat-rgb"] },
      { id: "bg-surface", label: "Cards / surfaces", vars: ["--bg-surface-rgb"] },
      { id: "bg-surface-bright", label: "Raised surfaces", vars: ["--bg-surface-bright-rgb"] },
      { id: "bg-card", label: "Menu cards", vars: ["--bg-card-rgb"] },
      { id: "bg-card-hover", label: "Menu cards (hover)", vars: ["--bg-card-hover-rgb"] },
      { id: "bg-input", label: "Input fields", vars: ["--bg-input-rgb"] },
    ],
  },
  {
    id: "text",
    label: "Text",
    fields: [
      { id: "text-main", label: "Primary text", vars: ["--text-main-rgb"] },
      { id: "text-secondary", label: "Secondary text", vars: ["--txt-secondary-rgb"] },
      { id: "text-muted", label: "Muted text", vars: ["--text-muted-rgb"] },
      { id: "txt-primary", label: "Body text", vars: ["--txt-primary-rgb"] },
      { id: "txt-muted", label: "Faint text", vars: ["--txt-muted-rgb"] },
      { id: "txt-dim", label: "Dim hints", vars: ["--txt-dim-rgb"] },
    ],
  },
  {
    id: "outgoing",
    label: "My message bubbles",
    fields: [
      { id: "out-bg", label: "Bubble color", vars: ["--bubble-outgoing-bg"], gradient: "--bubble-outgoing-gradient" },
      { id: "out-text", label: "Message text", vars: ["--bubble-outgoing-text"] },
      { id: "out-subtext", label: "Time / caption", vars: ["--bubble-outgoing-subtext"] },
      { id: "out-ticks", label: "Read ticks", vars: ["--bubble-outgoing-ticks"] },
      { id: "out-border", label: "Bubble border", vars: ["--bubble-outgoing-border"] },
    ],
  },
  {
    id: "incoming",
    label: "Their message bubbles",
    fields: [
      { id: "in-bg", label: "Bubble color", vars: ["--bubble-incoming-bg", "--bubble-incoming-surface"] },
      { id: "in-text", label: "Message text", vars: ["--bubble-incoming-text"] },
      { id: "in-subtext", label: "Time / caption", vars: ["--bubble-incoming-subtext"] },
      { id: "in-ticks", label: "Read ticks", vars: ["--bubble-incoming-ticks"] },
      { id: "in-border", label: "Bubble border", vars: ["--bubble-incoming-border"] },
    ],
  },
  {
    id: "accent",
    label: "Accent",
    fields: [
      { id: "accent-1", label: "Primary accent", vars: ["--accent-primary-rgb"] },
      { id: "accent-2", label: "Secondary accent", vars: ["--accent-secondary-rgb"] },
      { id: "accent-3", label: "Emerald accent", vars: ["--accent-emerald-rgb"] },
    ],
  },
  {
    id: "presence",
    label: "Presence",
    fields: [
      { id: "online", label: "Online dot", vars: ["--status-online-rgb"] },
      { id: "offline", label: "Offline dot", vars: ["--status-offline-rgb"] },
    ],
  },
  {
    id: "surfaces",
    label: "Panels & overlays",
    fields: [
      { id: "glass-panel", label: "Floating panels", vars: ["--glass-panel"] },
      { id: "glass-sidebar", label: "Sidebar panel", vars: ["--glass-sidebar"] },
      { id: "glass-chat", label: "Chat panel", vars: ["--glass-chat"] },
      { id: "glass-header", label: "Headers", vars: ["--glass-header"] },
      { id: "glass-heavy", label: "Modals", vars: ["--glass-heavy"] },
      { id: "glass-input", label: "Input pills", vars: ["--glass-input"] },
      { id: "glass-surface", label: "Glass surface", vars: ["--glass-surface"] },
      { id: "glass-hover", label: "Hover wash", vars: ["--glass-hover"] },
      { id: "glass-active", label: "Pressed wash", vars: ["--glass-active"] },
      { id: "modal-backdrop", label: "Backdrop dim", vars: ["--modal-backdrop"] },
    ],
  },
  {
    id: "borders",
    label: "Borders & dividers",
    fields: [
      { id: "glass-border", label: "Glass border", vars: ["--glass-border"] },
      { id: "glass-divider", label: "Dividers", vars: ["--glass-divider"] },
    ],
  },
  {
    id: "pills",
    label: "Filter pills & badges",
    fields: [
      { id: "pill-bg", label: "Active pill", vars: ["--pill-active-bg"] },
      { id: "pill-text", label: "Pill text", vars: ["--pill-active-text"] },
      { id: "pill-border", label: "Pill border", vars: ["--pill-active-border"] },
    ],
  },
  {
    id: "senders",
    label: "Group sender colors",
    fields: [
      { id: "sender-1", label: "Sender 1", vars: ["--sender-1"] },
      { id: "sender-2", label: "Sender 2", vars: ["--sender-2"] },
      { id: "sender-3", label: "Sender 3", vars: ["--sender-3"] },
      { id: "sender-4", label: "Sender 4", vars: ["--sender-4"] },
      { id: "sender-5", label: "Sender 5", vars: ["--sender-5"] },
      { id: "sender-6", label: "Sender 6", vars: ["--sender-6"] },
    ],
  },
];

export const CUSTOM_COLOR_STORAGE_KEY = "pulse-ui-custom-vars";

const clampByte = (n) => {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(255, v));
};

export const hexToRgb = (hex) => {
  if (typeof hex !== "string") return null;
  let h = hex.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(h)) h = h.split("").map((c) => c + c).join("");
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};

export const rgbToHex = (r, g, b) =>
  `#${[r, g, b].map((v) => clampByte(v).toString(16).padStart(2, "0")).join("")}`;

/** Parse any supported CSS color value into { hex, alpha }. */
export const cssToHex = (value) => {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!v || v === "transparent" || v.startsWith("var(") || v.startsWith("linear-gradient")) return null;
  // 8-digit hex #rrggbbaa
  const hex8 = v.match(/^#([0-9a-fA-F]{8})$/);
  if (hex8) {
    const h = hex8[1];
    return {
      hex: `#${h.slice(0, 6)}`,
      alpha: parseInt(h.slice(6, 8), 16) / 255,
    };
  }
  const hex = hexToRgb(v);
  if (hex) return { hex: rgbToHex(...hex), alpha: 1 };
  // comma syntax + space/slash syntax: rgb(1 2 3 / 0.5)
  const m = v.match(/rgba?\(\s*(\d+)\s*[,\s]\s*(\d+)\s*[,\s]\s*(\d+)\s*(?:[,/]\s*([\d.]+)\s*)?\)/i);
  if (m) {
    return {
      hex: rgbToHex(Number(m[1]), Number(m[2]), Number(m[3])),
      alpha: m[4] === undefined ? 1 : Number(m[4]),
    };
  }
  const t = v.match(/^(\d+)\s+(\d+)\s+(\d+)$/);
  if (t) {
    return { hex: rgbToHex(Number(t[1]), Number(t[2]), Number(t[3])), alpha: 1 };
  }
  return null;
};

/** Rebuild a CSS value in the same format as `current`, with a new hex color. */
export const hexToCssValue = (hex, current, varName = "") => {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const parsed = typeof current === "string" ? cssToHex(current) : null;
  const alpha = parsed ? parsed.alpha : 1;
  const src = (current || "").trim();
  if (/^rgba?\(/i.test(src)) {
    return alpha < 1
      ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`
      : `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
  }
  if (/^\d+\s+\d+\s+\d+$/.test(src) || !src || /-rgb$/.test(varName)) {
    // Triplet vars (e.g. --bg-app-rgb) must stay "r g b" so rgb(var(--x)) keeps working.
    return `${rgb[0]} ${rgb[1]} ${rgb[2]}`;
  }
  return rgbToHex(...rgb);
};

const clampUnit = (n) => Math.max(0, Math.min(1, n));

const rgbToHsl = (r, g, b) => {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
};

const hslToRgb = (h, s, l) => {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
};

const relativeLuminance = ([r, g, b]) => {
  const linearize = (v) => {
    const n = v / 255;
    return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
};

const contrastRatio = (rgbA, rgbB) => {
  const lumA = relativeLuminance(rgbA);
  const lumB = relativeLuminance(rgbB);
  return (Math.max(lumA, lumB) + 0.05) / (Math.min(lumA, lumB) + 0.05);
};

const extractBubbleStops = (bubbleCss, backdropHex = "#0a1220") => {
  const backRgb = hexToRgb(backdropHex) || [10, 18, 32];
  if (typeof bubbleCss !== "string" || !bubbleCss.trim()) return [backRgb];
  const tokens = bubbleCss.match(/#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)/g) || [];
  const stops = [];
  for (const token of tokens) {
    const parsed = cssToHex(token);
    if (!parsed) continue;
    const rgb = hexToRgb(parsed.hex);
    if (!rgb) continue;
    const alpha = clampUnit(parsed.alpha ?? 1);
    if (alpha < 0.99) {
      stops.push([
        Math.round(rgb[0] * alpha + backRgb[0] * (1 - alpha)),
        Math.round(rgb[1] * alpha + backRgb[1] * (1 - alpha)),
        Math.round(rgb[2] * alpha + backRgb[2] * (1 - alpha)),
      ]);
    } else {
      stops.push(rgb);
    }
  }
  return stops.length > 0 ? stops : [backRgb];
};

/**
 * Compute colorful complementary text, subtext, and delivery-tick colors
 * opposite in hue and high-contrast against a bubble's background or gradient
 * (never falling back to flat black or white).
 */
export const computeOppositeBubblePalette = (bubbleCss, backdropHex = "#0a1220") => {
  const stops = extractBubbleStops(bubbleCss, backdropHex);
  const avg = stops
    .reduce((acc, c) => [acc[0] + c[0], acc[1] + c[1], acc[2] + c[2]], [0, 0, 0])
    .map((sum) => Math.round(sum / stops.length));

  const delta = Math.max(...avg) - Math.min(...avg);
  const [h, s] = rgbToHsl(...avg);
  const avgLum = relativeLuminance(avg);
  const isChromatic = delta >= 14 || (s >= 0.25 && delta >= 2);
  const oppositeHue = isChromatic ? (h + 180) % 360 : avgLum > 0.45 ? 215 : 196;
  const textSat = isChromatic ? (s >= 0.30 ? clampUnit(s * 0.92) : 0.80) : 0.72;
  const finalTextSat = isChromatic ? Math.max(0.65, Math.min(0.92, textSat)) : 0.72;
  const ticksSat = Math.max(0.80, Math.min(0.96, finalTextSat + 0.14));

  const pickBest = (sat, targetContrast) => {
    let bestDark = null;
    let bestLight = null;
    for (let l = 0.28; l >= 0.12; l -= 0.015) {
      const rgb = hslToRgb(oppositeHue, sat, l);
      const minC = Math.min(...stops.map((st) => contrastRatio(rgb, st)));
      if (!bestDark || minC > bestDark.mc) bestDark = { rgb, mc: minC };
      if (minC >= targetContrast) {
        bestDark = { rgb, mc: minC };
        break;
      }
    }
    for (let l = 0.76; l <= 0.92; l += 0.015) {
      const rgb = hslToRgb(oppositeHue, sat, l);
      const minC = Math.min(...stops.map((st) => contrastRatio(rgb, st)));
      if (!bestLight || minC > bestLight.mc) bestLight = { rgb, mc: minC };
      if (minC >= targetContrast) {
        bestLight = { rgb, mc: minC };
        break;
      }
    }
    let chosen = bestDark.mc >= bestLight.mc ? bestDark : bestLight;
    // Widen slightly on saturated mid-luminance gradients (e.g. bright emerald/crimson)
    // to keep crisp legibility without collapsing to flat black or pure white.
    if (chosen.mc < 3.8) {
      for (const l of [0.105, 0.095]) {
        const rgb = hslToRgb(oppositeHue, sat, l);
        const minC = Math.min(...stops.map((st) => contrastRatio(rgb, st)));
        if (minC > chosen.mc) chosen = { rgb, mc: minC };
      }
      for (const l of [0.93, 0.945]) {
        const rgb = hslToRgb(oppositeHue, sat, l);
        const minC = Math.min(...stops.map((st) => contrastRatio(rgb, st)));
        if (minC > chosen.mc) chosen = { rgb, mc: minC };
      }
    }
    return chosen.rgb;
  };

  const textRgb = pickBest(finalTextSat, 5.5);
  const ticksRgb = pickBest(ticksSat, 5.0);

  return {
    text: rgbToHex(...textRgb),
    subtext: `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, 0.78)`,
    ticks: rgbToHex(...ticksRgb),
  };
};

/** Derive opposite message text, subtext, and tick colors for a complete theme vars map. */
export const applyOppositeBubbleVars = (vars) => {
  if (!vars || typeof vars !== "object") return vars;
  const chatBackdrop = cssToHex(vars["--bg-chat-rgb"])?.hex || "#0a1220";
  const outgoingSource = vars["--bubble-outgoing-gradient"] || vars["--bubble-outgoing-bg"];
  const incomingSource = vars["--bubble-incoming-surface"] || vars["--bubble-incoming-bg"];
  const outPalette = computeOppositeBubblePalette(outgoingSource, chatBackdrop);
  const inPalette = computeOppositeBubblePalette(incomingSource, chatBackdrop);
  return {
    ...vars,
    "--bubble-outgoing-text": outPalette.text,
    "--bubble-outgoing-subtext": outPalette.subtext,
    "--bubble-outgoing-ticks": outPalette.ticks,
    "--bubble-incoming-text": inPalette.text,
    "--bubble-incoming-subtext": inPalette.subtext,
    "--bubble-incoming-ticks": inPalette.ticks,
  };
};

/** Darken a hex color by `amount` (0-1) for gradient depth. */
export const darkenHex = (hex, amount = 0.18) => {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  return rgbToHex(rgb[0] * (1 - amount), rgb[1] * (1 - amount), rgb[2] * (1 - amount));
};

/** Read the live value of a CSS variable from <html> (inline, optional computed snapshot, or fallback). */
export const readLiveVar = (name, computedStyle = null) => {
  try {
    const inline = document.documentElement.style.getPropertyValue(name).trim();
    if (inline) return inline;
    const cs = computedStyle || getComputedStyle(document.documentElement);
    return cs.getPropertyValue(name).trim();
  } catch {
    return "";
  }
};

/** Capture a single CSSStyleDeclaration snapshot so callers can read many vars without repeated lookups. */
export const getRootComputedStyle = () => {
  try {
    return getComputedStyle(document.documentElement);
  } catch {
    return null;
  }
};

/** Resolve a field's current color as #rrggbb for the picker input. */
export const fieldCurrentHex = (field, fallback = "#888888", computedStyle = null) => {
  if (!field || !Array.isArray(field.vars)) return fallback;
  for (const name of field.vars) {
    const parsed = cssToHex(readLiveVar(name, computedStyle));
    if (parsed) return parsed.hex;
  }
  return fallback;
};

/** Build the { var: value } map a field selection produces, including derived
 *  bubble gradients and matching opposite text/subtext/tick colors. */
export const fieldToVars = (field, hex) => {
  const out = {};
  if (!field || !Array.isArray(field.vars) || !hexToRgb(hex)) return out;
  for (const name of field.vars) {
    out[name] = hexToCssValue(hex, readLiveVar(name), name);
  }
  if (field.gradient) {
    out[field.gradient] = `linear-gradient(135deg, ${hex} 0%, ${darkenHex(hex)} 100%)`;
  }
  if (field.id === "out-bg") {
    const opp = computeOppositeBubblePalette(out[field.gradient] || hex);
    out["--bubble-outgoing-text"] = opp.text;
    out["--bubble-outgoing-subtext"] = opp.subtext;
    out["--bubble-outgoing-ticks"] = opp.ticks;
  } else if (field.id === "in-bg") {
    const backdropHex = cssToHex(readLiveVar("--bg-chat-rgb"))?.hex || "#0a1220";
    const opp = computeOppositeBubblePalette(out["--bubble-incoming-surface"] || out["--bubble-incoming-bg"] || hex, backdropHex);
    out["--bubble-incoming-text"] = opp.text;
    out["--bubble-incoming-subtext"] = opp.subtext;
    out["--bubble-incoming-ticks"] = opp.ticks;
  }
  return out;
};

/** Validate a persisted CSS value looks like a real color (not junk). */
const isPlausibleCssColor = (v) => {
  if (typeof v !== "string" || !v.trim() || v.length > 300) return false;
  const s = v.trim();
  if (/^linear-gradient|var\(|calc\(|url\(/i.test(s)) return s.length < 300 && s.startsWith("linear-gradient");
  return cssToHex(s) !== null || /^#[0-9a-fA-F]{3,8}$/.test(s);
};

/** Read persisted overrides from localStorage (validated shape). */
export const loadCustomVars = () => {
  try {
    const raw = localStorage.getItem(CUSTOM_COLOR_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const clean = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof k === "string" && k.startsWith("--") && isPlausibleCssColor(v)) {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
};
