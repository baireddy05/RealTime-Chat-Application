import { computeOppositeBubblePalette, cssToHex } from "./uiCustomColors.js";

// WhatsApp-style doodle wallpaper: a dense hand-drawn tile (chat bubbles,
// smileys, camera, mic, hearts, stars, music notes, pins, planes...) rendered
// as a repeating background. Two variants so doodles stay visible on both
// dark and light chat backgrounds. Single quotes inside the SVG keep the
// CSS url("...") wrapper valid; '#' must stay %23-encoded.
const buildDoodleSvg = (stroke) => `data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='400' height='400' fill='none' viewBox='0 0 400 400'><g stroke='${stroke}' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'><g transform='translate(58,64)'><circle r='20'/><path d='M-7,-6 v5 M7,-6 v5'/><path d='M-10,6 Q0,15 10,6'/></g><g transform='translate(190,52) rotate(-8)'><rect x='-26' y='-20' width='52' height='34' rx='9'/><path d='M-12,14 l-4,12 l14,-10'/></g><g transform='translate(318,60)'><path d='M0,14 C-14,4 -26,-4 -26,-14 C-26,-22 -20,-27 -13,-27 C-7,-27 -2,-23 0,-20 C2,-23 7,-27 13,-27 C20,-27 26,-22 26,-14 C26,-4 14,4 0,14 Z'/></g><g transform='translate(70,170) rotate(12)'><path d='M0,-16 L4.7,-5.5 L16,-5.5 L7,1.5 L10.5,12.5 L0,6 L-10.5,12.5 L-7,1.5 L-16,-5.5 L-4.7,-5.5 Z'/></g><g transform='translate(190,160)'><ellipse cx='-8' cy='12' rx='7' ry='5' transform='rotate(-20 -8 12)'/><path d='M-1,12 V-14'/><path d='M-1,-14 C8,-12 14,-6 13,2'/></g><g transform='translate(312,164) rotate(-6)'><rect x='-22' y='-12' width='44' height='30' rx='7'/><circle r='8'/><path d='M-8,-12 v-5 h16 v5'/></g><g transform='translate(64,272)'><rect x='-9' y='-22' width='18' height='32' rx='9'/><path d='M-16,-2 a16,16 0 0 0 32,0 M0,14 v10 M-9,28 h18'/></g><g transform='translate(185,268) rotate(18)'><path d='M6,-20 v26 a10,10 0 0 1 -20,0 v-30 a6,6 0 0 1 12,0 v24'/></g><g transform='translate(310,272)'><path d='M0,18 C-12,4 -18,-4 -18,-12 A18,18 0 0 1 18,-12 C18,-4 12,4 0,18 Z'/><circle cy='-11' r='6'/></g><g transform='translate(60,360)'><rect x='-22' y='-14' width='44' height='32' rx='6'/><circle cx='-10' cy='-4' r='3.5'/><path d='M-22,12 L-8,-2 L0,6 L8,-4 L22,10'/></g><g transform='translate(180,356)'><circle r='18'/><path d='M-5,-9 L9,0 L-5,9 Z'/></g><g transform='translate(300,356) rotate(-15)'><path d='M6,-14 A17,17 0 1,0 6,14 A13,13 0 1,1 6,-14 Z'/></g><g transform='translate(250,110) rotate(10)'><path d='M-20,-10 L20,-2 L-4,14 L-8,2 Z'/></g><g transform='translate(130,228)'><circle r='9'/><path d='M0,-16 v-6 M0,16 v6 M-16,0 h-6 M16,0 h6 M-11,-11 l-4,-4 M11,-11 l4,-4 M-11,11 l-4,4 M11,11 l4,4'/></g><g transform='translate(252,222)'><path d='M0,-12 V12 M-12,0 H12'/><circle cx='19' cy='-15' r='2.4'/></g><circle cx='128' cy='120' r='2.6'/><circle cx='352' cy='120' r='2.6'/><circle cx='120' cy='322' r='2.6'/><circle cx='250' cy='322' r='2.6'/><circle cx='24' cy='220' r='2.6'/><circle cx='362' cy='232' r='2.6'/></g></svg>`;

// White doodles for dark chat backgrounds, dark-slate for light ones.
export const CHAT_DOODLE_SVG = buildDoodleSvg('%23ffffff');
export const CHAT_DOODLE_SVG_LIGHT = buildDoodleSvg('%232b3440');

// IDs are stored with conversations, so palette changes keep the same keys.
function chatPreset(id, name, description, start, end, incoming) {
  const gradient = `linear-gradient(125deg, ${start}, ${end})`;
  return {
    id, name, description,
    accentColor: start,
    bubbleOutgoing: gradient,
    bubbleOutgoingDark: id === "default" ? "linear-gradient(125deg, #c2410c, #9a3412)" : gradient,
    bubbleIncoming: "#ffffff",
    bubbleIncomingDark: incoming,
    wallpaperGradient: id === "default" ? "transparent" : `linear-gradient(145deg, ${start}22, ${end}44)`,
    hasDoodles: id !== "oled-minimal",
    previewGradient: id === "default" ? "var(--bubble-outgoing-gradient)" : gradient,
  };
}

export const CHAT_THEME_PRESETS = [
  chatPreset("default", "Pulse Glass", "Follows the app theme", "#1d4ed8", "#0369a1", "#23232b"),
  chatPreset("emerald-glow", "Emerald", "Vibrant emerald and teal", "#047857", "#065f46", "#133126"),
  chatPreset("midnight-navy", "Midnight Navy", "Cobalt and deep sapphire", "#1d4ed8", "#1e3a8a", "#172646"),
  chatPreset("crimson-velvet", "Crimson Velvet", "Ruby and deep garnet", "#be123c", "#881337", "#361421"),
  chatPreset("lavender-amethyst", "Amethyst", "Royal violet and plum", "#7e22ce", "#581c87", "#2a173c"),
  chatPreset("sunset-amber", "Burnt Amber", "Tangerine and copper", "#c2410c", "#9a3412", "#36190f"),
  chatPreset("cyber-cyan", "Sea Glass", "Electric cyan and deep teal", "#0e7490", "#155e75", "#112f3a"),
  chatPreset("coffee-mocha", "Mocha", "Caramel and dark espresso", "#854d0e", "#713f12", "#2f2014"),
  chatPreset("oled-minimal", "OLED Black", "Pure black and slate", "#2e2e36", "#18181c", "#111114"),
];

export const getThemeById = (themeId) => {
  const normalizedId = themeId && themeId.includes("emerald") ? "emerald-glow" : themeId;
  return CHAT_THEME_PRESETS.find((t) => t.id === normalizedId) || CHAT_THEME_PRESETS[0];
};

// Read a live UI-theme CSS variable (set by useThemeStore). Used so the
// "default" chat theme always matches the active whole-app UI theme instead
// of hardcoding bubble colors that clash with it.
const readUiVar = (name, fallback) => {
  try {
    if (typeof document === "undefined") return fallback;
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  } catch {
    return fallback;
  }
};

const getActiveChatBackdropHex = (isDark) => {
  const fallback = isDark ? "#191816" : "#edeae5";
  const raw = readUiVar("--bg-chat-rgb", "");
  return cssToHex(raw)?.hex || fallback;
};

const resolveDefaultPreset = (preset, isDark) => {
  const backdropHex = getActiveChatBackdropHex(isDark);
  const bubbleOutgoingGradient = readUiVar(
    "--bubble-outgoing-gradient",
    isDark ? preset.bubbleOutgoingDark : preset.bubbleOutgoing
  );
  const bubbleIncomingSurface = readUiVar(
    "--bubble-incoming-surface",
    isDark ? preset.bubbleIncomingDark : preset.bubbleIncoming
  );
  const outOpp = computeOppositeBubblePalette(bubbleOutgoingGradient, backdropHex);
  const inOpp = computeOppositeBubblePalette(bubbleIncomingSurface, backdropHex);

  return {
    id: preset.id,
    name: preset.name,
    accentColor: readUiVar("--mobile-action", preset.accentColor),
    bubbleOutgoingGradient,
    bubbleOutgoingText: readUiVar("--bubble-outgoing-text", outOpp.text),
    bubbleOutgoingSubtext: readUiVar("--bubble-outgoing-subtext", outOpp.subtext),
    bubbleOutgoingTicks: readUiVar("--bubble-outgoing-ticks", outOpp.ticks),
    bubbleIncomingSurface,
    bubbleIncomingText: readUiVar("--bubble-incoming-text", inOpp.text),
    bubbleIncomingSubtext: readUiVar("--bubble-incoming-subtext", inOpp.subtext),
    bubbleIncomingTicks: readUiVar("--bubble-incoming-ticks", inOpp.ticks),
    wallpaperGradient: preset.wallpaperGradient || "transparent",
    hasDoodles: preset.hasDoodles ?? true,
    doodleSvg: isDark ? CHAT_DOODLE_SVG : CHAT_DOODLE_SVG_LIGHT,
    customWallpaperUrl: null,
    wallpaperOpacity: 0.25,
  };
};

const resolvePresetColors = (preset, isDark, customBubbleColor = null) => {
  const backdropHex = getActiveChatBackdropHex(isDark);
  const bubbleOutgoingGradient =
    customBubbleColor || (isDark ? preset.bubbleOutgoingDark : preset.bubbleOutgoing);
  const bubbleIncomingSurface = isDark ? preset.bubbleIncomingDark : preset.bubbleIncoming;
  const outOpp = computeOppositeBubblePalette(bubbleOutgoingGradient, backdropHex);
  const inOpp = computeOppositeBubblePalette(bubbleIncomingSurface, backdropHex);
  return {
    bubbleOutgoingGradient,
    bubbleOutgoingText: outOpp.text,
    bubbleOutgoingSubtext: outOpp.subtext,
    bubbleOutgoingTicks: outOpp.ticks,
    bubbleIncomingSurface,
    bubbleIncomingText: inOpp.text,
    bubbleIncomingSubtext: inOpp.subtext,
    bubbleIncomingTicks: inOpp.ticks,
  };
};

export const resolveThemeStyles = (themeConfigOrId, isDark = true) => {
  if (!themeConfigOrId) {
    return resolveThemeStyles("default", isDark);
  }

  // If it's a string matching a preset ID
  if (typeof themeConfigOrId === "string") {
    const preset = getThemeById(themeConfigOrId);
    // "default" follows the active whole-app UI theme (all 10 UI themes)
    if (preset.id === "default") {
      return resolveDefaultPreset(preset, isDark);
    }
    return {
      id: preset.id,
      name: preset.name,
      accentColor: preset.accentColor,
      ...resolvePresetColors(preset, isDark),
      wallpaperGradient: preset.wallpaperGradient || "transparent",
      hasDoodles: preset.hasDoodles ?? true,
      doodleSvg: isDark ? CHAT_DOODLE_SVG : CHAT_DOODLE_SVG_LIGHT,
      customWallpaperUrl: null,
      wallpaperOpacity: 0.25,
    };
  }

  // If it's a custom theme object
  const preset = getThemeById(themeConfigOrId?.presetId || "default");
  // A "default"-based custom theme inherits incoming/outgoing defaults from the active
  // whole-app UI theme, while choosing readable ink whenever a custom bubble gradient is set.
  if (preset.id === "default") {
    const base = resolveDefaultPreset(preset, isDark);
    const customBubble = themeConfigOrId?.customBubbleColor || null;
    const customOut = customBubble
      ? computeOppositeBubblePalette(customBubble, getActiveChatBackdropHex(isDark))
      : null;
    return {
      ...base,
      id: "custom",
      name: themeConfigOrId?.name || preset.name,
      accentColor: themeConfigOrId?.accentColor || base.accentColor,
      bubbleOutgoingGradient: customBubble || base.bubbleOutgoingGradient,
      bubbleOutgoingText: customOut ? customOut.text : base.bubbleOutgoingText,
      bubbleOutgoingSubtext: customOut ? customOut.subtext : base.bubbleOutgoingSubtext,
      bubbleOutgoingTicks: customOut ? customOut.ticks : base.bubbleOutgoingTicks,
      wallpaperGradient: preset.wallpaperGradient || "transparent",
      hasDoodles: themeConfigOrId?.hasDoodles ?? preset.hasDoodles,
      doodleSvg: isDark ? CHAT_DOODLE_SVG : CHAT_DOODLE_SVG_LIGHT,
      customWallpaperUrl: themeConfigOrId?.customWallpaperUrl || null,
      wallpaperOpacity: themeConfigOrId?.wallpaperOpacity ?? 0.35,
    };
  }
  return {
    id: themeConfigOrId?.presetId || "custom",
    name: themeConfigOrId?.name || preset.name,
    accentColor: themeConfigOrId?.accentColor || preset.accentColor,
    ...resolvePresetColors(preset, isDark, themeConfigOrId?.customBubbleColor || null),
    wallpaperGradient: preset.wallpaperGradient || "transparent",
    hasDoodles: themeConfigOrId?.hasDoodles ?? preset.hasDoodles,
    doodleSvg: isDark ? CHAT_DOODLE_SVG : CHAT_DOODLE_SVG_LIGHT,
    customWallpaperUrl: themeConfigOrId?.customWallpaperUrl || null,
    wallpaperOpacity: themeConfigOrId?.wallpaperOpacity ?? 0.35,
  };
};
