import { create } from "zustand";
import { UI_THEMES, getUiTheme } from "../lib/uiThemes";
import { CUSTOM_COLOR_STORAGE_KEY, loadCustomVars } from "../lib/uiCustomColors";

const UI_THEME_KEY = "pulse-ui-theme";
const LEGACY_THEME_KEY = "pulse-theme";
const OLED_MODE_KEY = "pulse-oled-mode";
const REDUCED_BLUR_KEY = "pulse-reduced-blur";

const DEFAULT_BY_SCHEME = { dark: "midnight", light: "daylight" };

const OLED_OVERRIDES = {
  "--bg-app-rgb": "0 0 0",
  "--bg-rail-rgb": "0 0 0",
  "--bg-chat-rgb": "0 0 0",
  "--bg-sidebar-rgb": "8 8 10",
  "--bg-surface-rgb": "10 10 12",
  "--bg-surface-bright-rgb": "20 20 24",
  "--bg-card-rgb": "10 10 12",
  "--bg-card-hover-rgb": "20 20 24",
  "--bg-input-rgb": "18 18 22",
  "--bg-main": "#000000",
  "--bg-secondary": "#0a0a0c",
  "--bg-gradient": "linear-gradient(145deg, #000000, #000000)",
  "--glass-chat": "rgba(0, 0, 0, 0.96)",
  "--glass-sidebar": "rgba(8, 8, 10, 0.94)",
  "--glass-surface": "rgba(10, 10, 12, 0.95)",
  "--glass-panel": "rgba(10, 10, 12, 0.92)",
  "--glass-header": "rgba(8, 8, 10, 0.94)",
  "--glass-heavy": "rgba(10, 10, 12, 0.98)",
  "--glass-heavy-opaque": "rgba(10, 10, 12, 0.99)",
};

export const applyUiThemeToDOM = (theme, customVars, oledMode = false, reducedBlur = false) => {
  if (typeof document === "undefined" || !theme) return;
  const root = document.documentElement;
  const isOled = Boolean(oledMode && theme.scheme === "dark");
  root.setAttribute("data-theme", theme.scheme);
  root.setAttribute("data-ui-theme", theme.id);
  root.toggleAttribute("data-oled", isOled);
  root.toggleAttribute("data-reduced-blur", Boolean(reducedBlur));
  root.toggleAttribute("data-custom-colors", !!Object.keys(customVars || {}).length);
  root.classList.toggle("dark", theme.scheme === "dark");
  root.classList.toggle("light", theme.scheme === "light");
  root.style.colorScheme = theme.scheme;
  // Custom colors live outside the preset so switching presets never loses
  // them; clear any previous override keys first so removed keys reset.
  // Snapshot prev before overwriting to avoid interleaved-call staleness.
  const prev = [...(applyUiThemeToDOM._customKeys || [])];
  const nextKeys = customVars ? Object.keys(customVars) : [];
  applyUiThemeToDOM._customKeys = nextKeys;
  prev.forEach((key) => {
    if (!customVars || !(key in customVars)) root.style.removeProperty(key);
  });
  Object.entries(theme.vars).forEach(([key, value]) => {
    root.style.setProperty(key, value);
  });
  if (isOled) {
    Object.entries(OLED_OVERRIDES).forEach(([key, value]) => {
      root.style.setProperty(key, value);
    });
  }
  const keys = [];
  if (customVars) {
    Object.entries(customVars).forEach(([key, value]) => {
      root.style.setProperty(key, value);
      keys.push(key);
    });
  }
  // Keep tracked keys in sync with what was actually painted.
  applyUiThemeToDOM._customKeys = keys;

  // Update mobile meta theme color
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute("content", isOled ? "#000000" : theme.meta);
  }
};

const resolveInitialUiThemeId = () => {
  if (typeof window === "undefined") return "midnight";
  try {
    const saved = localStorage.getItem(UI_THEME_KEY);
    if (saved && UI_THEMES.some((t) => t.id === saved)) return saved;
    // Migrate legacy dark/light preference
    if (localStorage.getItem(LEGACY_THEME_KEY) === "light") return "daylight";
  } catch {}
  return "midnight";
};

const resolveInitialOledMode = () => {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(OLED_MODE_KEY) === "true";
  } catch {
    return false;
  }
};

const resolveInitialReducedBlur = () => {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(REDUCED_BLUR_KEY) === "true";
  } catch {
    return false;
  }
};

const initialUiThemeId = resolveInitialUiThemeId();
const initialCustomVars = loadCustomVars();
const initialOledMode = resolveInitialOledMode();
const initialReducedBlur = resolveInitialReducedBlur();
applyUiThemeToDOM(getUiTheme(initialUiThemeId), initialCustomVars, initialOledMode, initialReducedBlur);

export const useThemeStore = create((set, get) => ({
  uiThemeId: initialUiThemeId,
  oledMode: initialOledMode,
  reducedBlur: initialReducedBlur,
  // User color overrides applied on top of the active preset (persisted).
  customVars: initialCustomVars,
  // Legacy dark/light scheme of the active UI theme (kept for all consumers)
  theme: getUiTheme(initialUiThemeId).scheme,
  setUiTheme: (id) => {
    const theme = getUiTheme(id);
    try {
      localStorage.setItem(UI_THEME_KEY, theme.id);
      localStorage.setItem(LEGACY_THEME_KEY, theme.scheme);
    } catch {}
    applyUiThemeToDOM(theme, get().customVars, get().oledMode, get().reducedBlur);
    set({ uiThemeId: theme.id, theme: theme.scheme });
  },
  setOledMode: (enabled) => {
    const next = Boolean(enabled);
    try {
      localStorage.setItem(OLED_MODE_KEY, String(next));
    } catch {}
    applyUiThemeToDOM(getUiTheme(get().uiThemeId), get().customVars, next, get().reducedBlur);
    set({ oledMode: next });
  },
  toggleOledMode: () => {
    get().setOledMode(!get().oledMode);
  },
  setReducedBlur: (enabled) => {
    const next = Boolean(enabled);
    try {
      localStorage.setItem(REDUCED_BLUR_KEY, String(next));
    } catch {}
    applyUiThemeToDOM(getUiTheme(get().uiThemeId), get().customVars, get().oledMode, next);
    set({ reducedBlur: next });
  },
  toggleReducedBlur: () => {
    get().setReducedBlur(!get().reducedBlur);
  },
  // Merge color overrides, persist, and paint immediately (live preview).
  setCustomVars: (patch) => {
    const next = { ...get().customVars, ...patch };
    try {
      localStorage.setItem(CUSTOM_COLOR_STORAGE_KEY, JSON.stringify(next));
    } catch {}
    applyUiThemeToDOM(getUiTheme(get().uiThemeId), next, get().oledMode, get().reducedBlur);
    set({ customVars: next });
  },
  // Drop all overrides and repaint the bare preset.
  resetCustomVars: () => {
    try {
      localStorage.removeItem(CUSTOM_COLOR_STORAGE_KEY);
    } catch {}
    applyUiThemeToDOM(getUiTheme(get().uiThemeId), {}, get().oledMode, get().reducedBlur);
    set({ customVars: {} });
  },
  // Back-compat: map legacy mode switches onto matching-scheme theme.
  // Preserves current preset family when possible instead of forcing midnight/daylight.
  setTheme: (newTheme) => {
    const current = getUiTheme(get().uiThemeId);
    if (current.scheme === newTheme) return;
    const candidate = UI_THEMES.find((t) => t.scheme === newTheme);
    get().setUiTheme(candidate?.id || DEFAULT_BY_SCHEME[newTheme] || "midnight");
  },
  toggleTheme: () => {
    const current = getUiTheme(get().uiThemeId);
    const nextScheme = current.scheme === "dark" ? "light" : "dark";
    // Prefer staying in same family is impossible across schemes; pick first of target scheme.
    const candidate = UI_THEMES.find((t) => t.scheme === nextScheme);
    get().setUiTheme(candidate?.id || DEFAULT_BY_SCHEME[nextScheme]);
  },
}));
