import { hexToRgb, rgbToHex } from "./uiCustomColors.js";

// Each preset defines the material, ink and two message colors. Derive the
// other surfaces from these so dialogs and menus follow the active palette.
const palettes = [
  {
    id: "midnight", name: "Midnight Pulse", tagline: "Graphite and copper", scheme: "dark",
    chat: "#191816", surface: "#22211f", ink: "#faf7f2", accent: "#f3bf96",
    secondary: "#c3987b", outgoing: ["#f5d3b5", "#e9b893"], incoming: "#41403d",
  },
  {
    id: "daylight", name: "Arctic Daylight", tagline: "Porcelain and chestnut", scheme: "light",
    chat: "#edeae5", surface: "#faf9f6", ink: "#25221f", accent: "#884420",
    secondary: "#98664b", outgoing: ["#894527", "#76391d"], incoming: "#fffefa",
  },
  {
    id: "abyss", name: "Deep Abyss", tagline: "Navy and sea mist", scheme: "dark",
    chat: "#121d23", surface: "#1b292f", ink: "#f2f7f8", accent: "#a8cfd7",
    secondary: "#8dabb9", outgoing: ["#c3dde0", "#a7c9d3"], incoming: "#324650",
  },
  {
    id: "ember", name: "Sunset Ember", tagline: "Cocoa and apricot", scheme: "dark",
    chat: "#251917", surface: "#301f1c", ink: "#fff6ef", accent: "#ffb495",
    secondary: "#d69777", outgoing: ["#ffccb1", "#f4ae90"], incoming: "#503931",
  },
  {
    id: "paper", name: "Paper & Pine", tagline: "Parchment and spruce", scheme: "light",
    chat: "#eeeadd", surface: "#fcf9f1", ink: "#252e26", accent: "#325844",
    secondary: "#58664a", outgoing: ["#365b47", "#254735"], incoming: "#fffdf7",
  },
  {
    id: "royal", name: "Royal Velvet", tagline: "Aubergine and damask", scheme: "dark",
    chat: "#221a22", surface: "#2d232b", ink: "#faf4f6", accent: "#e6bacc",
    secondary: "#b592a3", outgoing: ["#edd0dc", "#dcbbcb"], incoming: "#493845",
  },
  {
    id: "crimson", name: "Crimson Dusk", tagline: "Oxblood and rose", scheme: "dark",
    chat: "#24181b", surface: "#301f23", ink: "#fff3f4", accent: "#f7acae",
    secondary: "#c18584", outgoing: ["#facac6", "#eeb1ae"], incoming: "#503339",
  },
  {
    id: "forest", name: "Verdant Forest", tagline: "Juniper and lichen", scheme: "dark",
    chat: "#151e19", surface: "#202a23", ink: "#f5f9f1", accent: "#b5d3af",
    secondary: "#91ad87", outgoing: ["#d3e2bf", "#afcfa4"], incoming: "#35463b",
  },
  {
    id: "sakura", name: "Sakura Mist", tagline: "Rice paper and mulberry", scheme: "light",
    chat: "#f2e7e6", surface: "#fffaf8", ink: "#3e2628", accent: "#8c394c",
    secondary: "#965866", outgoing: ["#8c394c", "#783344"], incoming: "#fffafa",
  },
  {
    id: "mint", name: "Mint Frost", tagline: "Sea salt and eucalyptus", scheme: "light",
    chat: "#e3eeea", surface: "#f8fcf9", ink: "#15312b", accent: "#225e50",
    secondary: "#3c6a63", outgoing: ["#235d50", "#174b43"], incoming: "#fbfffd",
  },
];

const triplet = hex => hexToRgb(hex).join(" ");
const rgba = (hex, alpha) => `rgba(${hexToRgb(hex).join(", ")}, ${alpha})`;

function mix(base, tint, amount) {
  const channels = hexToRgb(tint);
  return rgbToHex(...hexToRgb(base).map((v, i) => v + (channels[i] - v) * amount));
}

function buildTheme({ id, name, tagline, scheme, chat, surface, ink, accent, secondary, outgoing, incoming }) {
  const dark = scheme === "dark";
  const raised = mix(surface, ink, .06);
  const muted = mix(ink, surface, .26);
  const outgoingInk = dark ? "#221d19" : "#ffffff";
  const border = rgba(ink, .12);
  const shadow = rgba("#120f0c", dark ? .35 : .11);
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
    "--txt-secondary-rgb": triplet(mix(ink, surface, .15)),
    "--txt-muted-rgb": triplet(muted),
    "--txt-dim-rgb": triplet(mix(ink, surface, .36)),
    "--border-glass": border,
    "--border-glass-hover": rgba(ink, .24),
    "--border-specular": rgba("#ffffff", dark ? .3 : .95),
    "--accent-primary-rgb": triplet(accent),
    "--accent-secondary-rgb": triplet(secondary),
    "--accent-emerald-rgb": dark ? "136 202 163" : "36 106 72",
    "--bg-gradient": `linear-gradient(145deg, ${surface}, ${chat})`,
    "--glass-surface": rgba(surface, .78),
    "--glass-border": border,
    "--glass-border-top": rgba("#ffffff", dark ? .19 : .92),
    "--glass-border-specular": rgba("#ffffff", dark ? .3 : .98),
    "--glass-divider": rgba(ink, .09),
    "--glass-shadow": `0 12px 36px ${shadow}`,
    "--text-main-rgb": triplet(ink),
    "--text-muted-rgb": triplet(muted),
    "--status-online-rgb": dark ? "136 202 163" : "36 106 72",
    "--status-offline-rgb": triplet(muted),
    "--glass-panel": rgba(surface, .68),
    "--glass-sidebar": rgba(surface, .72),
    "--glass-chat": rgba(chat, .68),
    "--glass-header": rgba(surface, .74),
    "--glass-heavy": rgba(surface, .84),
    "--glass-input": rgba(raised, .72),
    "--glass-hover": rgba(ink, .07),
    "--glass-active": rgba(ink, .12),
    "--modal-backdrop": rgba("#14110f", dark ? .64 : .38),
    "--glass-heavy-opaque": rgba(surface, .98),
    "--bg-main": chat,
    "--bg-secondary": surface,
    "--pill-active-bg": ink,
    "--pill-active-border": ink,
    "--pill-active-text": surface,
    "--pill-active-shadow": `0 3px 10px ${shadow}`,
    "--spot-1": `radial-gradient(circle, ${rgba(accent, .08)}, transparent 72%)`,
    "--spot-2": `radial-gradient(circle, ${rgba(secondary, .06)}, transparent 72%)`,
    "--bubble-outgoing-bg": outgoing[0],
    "--bubble-outgoing-gradient": `linear-gradient(125deg, ${outgoing.join(", ")})`,
    "--bubble-outgoing-text": outgoingInk,
    "--bubble-outgoing-subtext": mix(outgoingInk, outgoing[1], dark ? .18 : .12),
    "--bubble-outgoing-ticks": outgoingInk,
    "--bubble-outgoing-border": rgba(outgoingInk, .14),
    "--bubble-incoming-bg": incoming,
    "--bubble-incoming-surface": incoming,
    "--bubble-incoming-border": border,
    "--bubble-incoming-text": ink,
    "--bubble-incoming-subtext": mix(ink, incoming, .22),
    "--bubble-incoming-ticks": ink,
    "--sender-1": ink,
    "--sender-2": accent,
    "--sender-3": mix(ink, accent, .45),
    "--sender-4": mix(ink, secondary, .48),
    "--sender-5": dark ? "#c0d8ca" : "#375343",
    "--sender-6": dark ? "#edd0bd" : "#744b33",
  };
  return {
    id, name, tagline, scheme, meta: chat, vars,
    preview: vars["--bubble-outgoing-gradient"],
    swatches: [chat, accent, secondary],
  };
}

export const UI_THEMES = palettes.map(buildTheme);
export const getUiTheme = id => UI_THEMES.find(theme => theme.id === id) || UI_THEMES[0];
