import { contrastRatio, hexToRgb, rgbToHex } from "./uiCustomColors.js";

// Each preset defines a crisp, high-contrast material, vivid accent, bold
// action color (white-text safe), and two rich message colors. Derive the
// other surfaces from these so dialogs and menus stay punchy and cohesive.
const palettes = [
  {
    id: "midnight", name: "Midnight Pulse", tagline: "Obsidian and amber", scheme: "dark",
    chat: "#0c0c0f", surface: "#16161b", ink: "#f8fafc", accent: "#fb923c",
    secondary: "#f59e0b", action: "#c2410c", outgoing: ["#c2410c", "#9a3412"], incoming: "#23232b",
  },
  {
    id: "daylight", name: "Arctic Daylight", tagline: "Ice and cobalt", scheme: "light",
    chat: "#edf2f7", surface: "#ffffff", ink: "#0f172a", accent: "#1d4ed8",
    secondary: "#0284c7", action: "#1d4ed8", outgoing: ["#1d4ed8", "#0369a1"], incoming: "#ffffff",
  },
  {
    id: "abyss", name: "Deep Abyss", tagline: "Navy and electric cyan", scheme: "dark",
    chat: "#050e17", surface: "#0c1b29", ink: "#f0f9ff", accent: "#22d3ee",
    secondary: "#3b82f6", action: "#0369a1", outgoing: ["#0369a1", "#1d4ed8"], incoming: "#122a3f",
  },
  {
    id: "ember", name: "Sunset Ember", tagline: "Espresso and coral", scheme: "dark",
    chat: "#12080a", surface: "#1f1012", ink: "#fff5f2", accent: "#ff7a45",
    secondary: "#fb7185", action: "#c23616", outgoing: ["#c23616", "#be123c"], incoming: "#31181a",
  },
  {
    id: "paper", name: "Paper & Pine", tagline: "Cream and pine green", scheme: "light",
    chat: "#f1efe4", surface: "#ffffff", ink: "#132219", accent: "#15803d",
    secondary: "#0f766e", action: "#15803d", outgoing: ["#15803d", "#166534"], incoming: "#ffffff",
  },
  {
    id: "royal", name: "Royal Velvet", tagline: "Indigo and electric violet", scheme: "dark",
    chat: "#0c0716", surface: "#181028", ink: "#faf5ff", accent: "#c084fc",
    secondary: "#f472b6", action: "#7e22ce", outgoing: ["#7e22ce", "#a21caf"], incoming: "#271a40",
  },
  {
    id: "crimson", name: "Crimson Dusk", tagline: "Wine and ruby", scheme: "dark",
    chat: "#13060a", surface: "#210d13", ink: "#fff1f2", accent: "#fb7185",
    secondary: "#ef4444", action: "#be123c", outgoing: ["#be123c", "#9f1239"], incoming: "#34161f",
  },
  {
    id: "forest", name: "Verdant Forest", tagline: "Pine and emerald", scheme: "dark",
    chat: "#06120c", surface: "#0e2017", ink: "#ecfdf5", accent: "#34d399",
    secondary: "#a3e635", action: "#047857", outgoing: ["#047857", "#0f766e"], incoming: "#173425",
  },
  {
    id: "sakura", name: "Sakura Mist", tagline: "Blush and berry", scheme: "light",
    chat: "#fceff3", surface: "#ffffff", ink: "#2f111c", accent: "#be185d",
    secondary: "#db2777", action: "#be185d", outgoing: ["#be185d", "#9d174d"], incoming: "#ffffff",
  },
  {
    id: "mint", name: "Mint Frost", tagline: "Glacier and teal", scheme: "light",
    chat: "#e5f6f1", surface: "#ffffff", ink: "#0b2e28", accent: "#0f766e",
    secondary: "#047857", action: "#0f766e", outgoing: ["#0f766e", "#047857"], incoming: "#ffffff",
  },
];

const triplet = hex => hexToRgb(hex).join(" ");
const rgba = (hex, alpha) => `rgba(${hexToRgb(hex).join(", ")}, ${alpha})`;

function mix(base, tint, amount) {
  const channels = hexToRgb(tint);
  return rgbToHex(...hexToRgb(base).map((v, i) => v + (channels[i] - v) * amount));
}

function buildTheme({ id, name, tagline, scheme, chat, surface, ink, accent, secondary, action, outgoing, incoming }) {
  const dark = scheme === "dark";
  const raised = mix(surface, ink, dark ? .08 : .04);
  const muted = mix(ink, surface, dark ? .24 : .28);
  const outgoingInk = "#ffffff";
  const subCandidate = mix(outgoingInk, outgoing[0], .08);
  const subRatio = Math.min(...outgoing.map((stop) => contrastRatio(hexToRgb(subCandidate), hexToRgb(stop))));
  const outgoingSubtext = subRatio >= 4.5 ? subCandidate : outgoingInk;
  const border = rgba(ink, dark ? .16 : .13);
  const shadow = rgba("#050508", dark ? .45 : .14);
  const vars = {
    "--bg-app-rgb": triplet(chat),
    "--bg-rail-rgb": triplet(chat),
    "--bg-sidebar-rgb": triplet(surface),
    "--bg-chat-rgb": triplet(chat),
    "--bg-surface-rgb": triplet(surface),
    "--bg-surface-bright-rgb": triplet(raised),
    "--bg-card-rgb": triplet(surface),
    "--bg-card-hover-rgb": triplet(raised),
    "--bg-input-rgb": triplet(raised),
    "--txt-primary-rgb": triplet(ink),
    "--txt-secondary-rgb": triplet(mix(ink, surface, .14)),
    "--txt-muted-rgb": triplet(muted),
    "--txt-dim-rgb": triplet(mix(ink, surface, .34)),
    "--border-glass": border,
    "--border-glass-hover": rgba(ink, dark ? .28 : .24),
    "--border-specular": rgba("#ffffff", dark ? .32 : .98),
    "--accent-primary-rgb": triplet(accent),
    "--accent-secondary-rgb": triplet(secondary),
    "--accent-emerald-rgb": dark ? "52 211 153" : "5 150 105",
    "--theme-action": action,
    "--bg-gradient": `linear-gradient(145deg, ${mix(surface, accent, dark ? .06 : .04)}, ${chat})`,
    "--glass-surface": rgba(surface, dark ? .88 : .94),
    "--glass-border": border,
    "--glass-border-top": rgba("#ffffff", dark ? .22 : .95),
    "--glass-border-specular": rgba("#ffffff", dark ? .34 : 1),
    "--glass-divider": rgba(ink, dark ? .12 : .10),
    "--glass-shadow": `0 14px 38px ${shadow}`,
    "--text-main-rgb": triplet(ink),
    "--text-muted-rgb": triplet(muted),
    "--status-online-rgb": dark ? "52 211 153" : "5 150 105",
    "--status-offline-rgb": triplet(muted),
    "--glass-panel": rgba(surface, dark ? .82 : .9),
    "--glass-sidebar": rgba(surface, dark ? .86 : .94),
    "--glass-chat": rgba(chat, dark ? .82 : .88),
    "--glass-header": rgba(surface, dark ? .86 : .92),
    "--glass-heavy": rgba(surface, dark ? .93 : .96),
    "--glass-input": rgba(raised, dark ? .88 : .95),
    "--glass-hover": rgba(ink, dark ? .09 : .06),
    "--glass-active": rgba(ink, dark ? .15 : .11),
    "--modal-backdrop": rgba("#050508", dark ? .68 : .42),
    "--glass-heavy-opaque": rgba(surface, .99),
    "--bg-main": chat,
    "--bg-secondary": surface,
    "--pill-active-bg": action,
    "--pill-active-border": action,
    "--pill-active-text": "#ffffff",
    "--pill-active-shadow": `0 4px 14px ${rgba(action, .35)}`,
    "--spot-1": `radial-gradient(circle, ${rgba(accent, dark ? .2 : .14)}, transparent 70%)`,
    "--spot-2": `radial-gradient(circle, ${rgba(secondary, dark ? .16 : .11)}, transparent 70%)`,
    "--bubble-outgoing-bg": outgoing[0],
    "--bubble-outgoing-gradient": `linear-gradient(125deg, ${outgoing.join(", ")})`,
    "--bubble-outgoing-text": outgoingInk,
    "--bubble-outgoing-subtext": outgoingSubtext,
    "--bubble-outgoing-ticks": outgoingInk,
    "--bubble-outgoing-border": rgba("#ffffff", dark ? .16 : .14),
    "--bubble-incoming-bg": incoming,
    "--bubble-incoming-surface": incoming,
    "--bubble-incoming-border": border,
    "--bubble-incoming-text": ink,
    "--bubble-incoming-subtext": mix(ink, incoming, dark ? .2 : .24),
    "--bubble-incoming-ticks": ink,
    "--sender-1": accent,
    "--sender-2": secondary,
    "--sender-3": dark ? "#60a5fa" : "#1d4ed8",
    "--sender-4": dark ? "#34d399" : "#047857",
    "--sender-5": dark ? "#f472b6" : "#be185d",
    "--sender-6": dark ? "#fbbf24" : "#b45309",
  };
  return {
    id, name, tagline, scheme, meta: chat, vars,
    preview: vars["--bubble-outgoing-gradient"],
    swatches: [chat, accent, secondary],
  };
}

export const UI_THEMES = palettes.map(buildTheme);
export const getUiTheme = id => UI_THEMES.find(theme => theme.id === id) || UI_THEMES[0];
