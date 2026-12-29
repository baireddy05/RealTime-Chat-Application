import { confirmAction } from "../lib/prompts";
import ActiveDevicesSection from "./ActiveDevicesSection";
import { memo, useState, useEffect, useRef } from "react";
import {
  X,
  Volume2,
  VolumeX,
  Palette,
  Bell,
  Activity,
  Sliders,
  Check,
  Shield,
  Lock,
  Pipette,
  RotateCcw,
  Undo2,
  Eye,
  EyeOff,
  PanelLeft,
  PanelRight,
  Download,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { useChatStore } from "../store/useChatStore";
import { ensurePushTransports } from "../lib/push";
import { hasChatPin, setChatPin, clearChatPin, verifyChatPin, getLockedChats } from "../lib/chatLock";
import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { useBackHandler } from "../lib/backNavigation";
import { useThemeStore } from "../store/useThemeStore";
import { useAuthStore } from "../store/useAuthStore";
import { UI_THEMES } from "../lib/uiThemes";
import { KEYSTROKE_ANIMATIONS } from "../lib/keystrokeAnimations";
import { TYPING_HAPTIC_MODES, triggerHaptic } from "../lib/haptics";
import {
  CUSTOM_COLOR_GROUPS,
  fieldCurrentHex,
  fieldToVars,
  getRootComputedStyle,
} from "../lib/uiCustomColors";
import CustomColorsPreview from "./CustomColorsPreview";
import KeystrokePreview from "./KeystrokePreview";
import {
  useAppUpdateStore,
  checkForAppUpdates,
  installNativeApkUpdate,
  openApkInstallPermission,
  reloadToApplyOta,
} from "../lib/appUpdater";

// Chat Lock PIN management (device-local, Privacy tab)
const ChatLockSettings = () => {
  const [pinSet, setPinSet] = useState(() => hasChatPin());
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [saving, setSaving] = useState(false);
  const lockedCount = getLockedChats().length;

  const reset = () => {
    setCurrent("");
    setNext("");
    setConfirm("");
  };

  const handleSave = async () => {
    setError("");
    setDone("");
    if (!/^\d{4}$/.test(next)) {
      setError("PIN must be exactly 4 digits.");
      return;
    }
    if (next !== confirm) {
      setError("New PIN entries do not match.");
      return;
    }
    setSaving(true);
    if (pinSet) {
      const ok = await verifyChatPin(current);
      if (!ok) {
        setSaving(false);
        setError("Current PIN is incorrect.");
        return;
      }
    }
    await setChatPin(next);
    setPinSet(true);
    reset();
    setSaving(false);
    setDone(pinSet ? "PIN changed." : "PIN set. Lock chats from any chat's ⋮ menu.");
  };

  const handleRemove = async () => {
    if (!(await confirmAction("Remove the chat lock PIN? All locked chats will be unlocked on this device.", "Remove PIN"))) return;
    clearChatPin();
    setPinSet(false);
    reset();
    setDone("PIN removed — locked chats are now open.");
  };

  const pinInput = (value, onChange, label) => (
    <label className="flex flex-col gap-1 flex-1 min-w-0 text-xs text-theme-muted">
      {label}
      <input
        type="password"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={4}
        value={value}
        onChange={(e) => setValue(onChange, e.target.value.replace(/\D/g, "").slice(0, 4))}
        placeholder="••••"
        className="w-full min-w-0 bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 rounded-xl px-3 py-2 text-xs text-center tracking-[0.5em] font-mono text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none"
      />
    </label>
  );

  const setValue = (fn, v) => {
    setError("");
    setDone("");
    fn(v);
  };

  return (
    <div className="rounded-2xl border border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] p-3.5 sm:p-4 space-y-2.5">
      <div className="flex items-center gap-1.5">
        <Lock size={15} />
        <span className="text-xs font-bold text-zinc-900 dark:text-white">Chat Lock PIN</span>
        {pinSet && (
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
            {lockedCount > 0 ? `${lockedCount} locked` : "Active"}
          </span>
        )}
      </div>
      <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400">
        Lock any chat behind a 4-digit PIN on this device. Locked chats hide previews until unlocked, per session.
      </p>
      {pinSet && pinInput(current, setCurrent, "Current PIN")}
      <div className="flex items-center gap-2">
        {pinInput(next, setNext, "New PIN")}
        {pinInput(confirm, setConfirm, "Confirm PIN")}
      </div>
      {error && <p className="text-[11px] text-red-500">{error}</p>}
      {done && <p className="text-[11px] text-emerald-600 dark:text-emerald-400">{done}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="px-4 py-2 rounded-xl bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 text-xs font-bold hover:opacity-90 disabled:opacity-50 transition-[background-color,border-color,color,opacity,transform]"
        >
          {saving ? "Saving…" : pinSet ? "Change PIN" : "Set PIN"}
        </button>
        {pinSet && (
          <button
            type="button"
            onClick={handleRemove}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-red-500 hover:bg-red-500/10 transition-colors"
          >
            Remove PIN
          </button>
        )}
      </div>
    </div>
  );
};

// One custom-color row: live swatch (native picker) + field label + hex value.
// Reads the live DOM value at render; SettingsModal re-renders on every
// theme/customVars change, so the swatch always matches what is painted.
const CustomColorRow = ({ field, computedStyle }) => {
  const setCustomVars = useThemeStore((s) => s.setCustomVars);
  const hex = fieldCurrentHex(field, undefined, computedStyle);
  return (
    <label
      className="flex items-center gap-3 p-2 rounded-xl hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
      title={`Customize ${field.label}`}
    >
      <span
        className="relative w-9 h-9 rounded-xl overflow-hidden border border-black/15 dark:border-white/15 shadow-inner shrink-0"
        style={{ background: hex }}
      >
        <input
          type="color"
          value={hex}
          onChange={(e) => setCustomVars(fieldToVars(field, e.target.value))}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-xs font-semibold text-zinc-900 dark:text-white truncate">
          {field.label}
        </span>
        <span className="block text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
          {hex.toUpperCase()}
        </span>
      </span>
    </label>
  );
};

const KEYSTROKE_ACCENT = "rgb(var(--accent-primary-rgb))";

const KeystrokePresetIcon = ({ styleId }) => (
  <span
    aria-hidden="true"
    className="relative w-8 h-8 rounded-lg flex items-center justify-center shrink-0 overflow-hidden bg-black/[0.04] dark:bg-white/[0.05] border border-black/5 dark:border-white/10"
  >
    {styleId === "ripple" && (
      <>
        <span
          className="w-5 h-5 rounded-full border-[1.5px]"
          style={{ borderColor: "rgb(var(--accent-primary-rgb) / 0.78)" }}
        />
        <span className="absolute w-2 h-2 rounded-full" style={{ backgroundColor: KEYSTROKE_ACCENT }} />
      </>
    )}
    {styleId === "aurora" && (
      <span
        className="w-6 h-6 rounded-full"
        style={{
          background: "radial-gradient(circle, rgb(var(--accent-primary-rgb) / 0.85) 0%, transparent 72%)",
        }}
      />
    )}
    {styleId === "sparks" && (
      <>
        <span
          className="w-2 h-2 rounded-full -translate-x-1.5 translate-y-0.5"
          style={{
            backgroundColor: KEYSTROKE_ACCENT,
            boxShadow: "0 0 6px rgb(var(--accent-primary-rgb) / 0.8)",
          }}
        />
        <span
          className="w-2 h-2 rounded-full -translate-y-1.5"
          style={{
            backgroundColor: KEYSTROKE_ACCENT,
            boxShadow: "0 0 6px rgb(var(--accent-primary-rgb) / 0.8)",
          }}
        />
        <span
          className="w-1.5 h-1.5 rounded-full translate-x-1.5 translate-y-1"
          style={{ backgroundColor: "rgb(var(--accent-primary-rgb) / 0.85)" }}
        />
      </>
    )}
    {styleId === "sonic" && (
      <>
        <span
          className="w-6 h-6 rounded-full border-[1.5px]"
          style={{ borderColor: "rgb(var(--accent-primary-rgb) / 0.7)" }}
        />
        <span
          className="absolute w-3.5 h-3.5 rounded-full border-[1.5px]"
          style={{ borderColor: "rgb(var(--accent-primary-rgb) / 0.95)" }}
        />
      </>
    )}
    {styleId === "minimal" && (
      <span
        className="w-5 h-2.5 rounded-full border-[1.5px]"
        style={{
          borderColor: KEYSTROKE_ACCENT,
          backgroundColor: "rgb(var(--accent-primary-rgb) / 0.25)",
        }}
      />
    )}
  </span>
);


// The four equal columns already define the indicator's size and position.
// Avoid forcing layout of the entire sheet just to read its tab rectangles.
function SettingsTabs({ activeTab, children }) {
  const index = ["appearance", "sound", "privacy", "updates"].indexOf(activeTab);
  return (
    <div
      aria-label="Settings categories" role="group"
      className="relative grid grid-cols-4 items-stretch border-b border-black/5 dark:border-white/5 shrink-0"
    >
      <span aria-hidden="true"
        className="sliding-indicator pointer-events-none absolute col-start-1 col-end-2 inset-x-0 bottom-0 h-[2px] rounded-full z-20"
        style={{ transform: `translateX(${index * 100}%)` }} />
      {children}
    </div>
  );
}

const SettingsModal = ({ onClose, layerRef }) => {
  const backgroundAnimationsEnabled = useChatStore(s => s.backgroundAnimationsEnabled);
  const setBackgroundAnimationsEnabled = useChatStore(s => s.setBackgroundAnimationsEnabled);
  const typingShockwavesEnabled = useChatStore(s => s.typingShockwavesEnabled);
  const setTypingShockwavesEnabled = useChatStore(s => s.setTypingShockwavesEnabled);
  const typingAnimationStyle = useChatStore(s => s.typingAnimationStyle);
  const setTypingAnimationStyle = useChatStore(s => s.setTypingAnimationStyle);
  const typingHapticsMode = useChatStore(s => s.typingHapticsMode);
  const setTypingHapticsMode = useChatStore(s => s.setTypingHapticsMode);
  const soundMuted = useChatStore(s => s.soundMuted);
  const toggleSound = useChatStore(s => s.toggleSound);
  const uiThemeId = useThemeStore((s) => s.uiThemeId);
  const setUiTheme = useThemeStore((s) => s.setUiTheme);
  const oledMode = useThemeStore((s) => s.oledMode);
  const setOledMode = useThemeStore((s) => s.setOledMode);
  const reducedBlur = useThemeStore((s) => s.reducedBlur);
  const setReducedBlur = useThemeStore((s) => s.setReducedBlur);
  const themeScheme = useThemeStore((s) => s.theme);
  const customVars = useThemeStore((s) => s.customVars);
  const resetCustomVars = useThemeStore((s) => s.resetCustomVars);
  const customCount = Object.keys(customVars || {}).length;
  const authUser = useAuthStore(s => s.authUser);
  const updateProfile = useAuthStore(s => s.updateProfile);
  const nativeVersion = useAppUpdateStore((s) => s.nativeVersion);
  const nativeBuild = useAppUpdateStore((s) => s.nativeBuild);
  const otaVersion = useAppUpdateStore((s) => s.otaVersion);
  const checkingUpdates = useAppUpdateStore((s) => s.checking);
  const otaDownloading = useAppUpdateStore((s) => s.otaDownloading);
  const otaProgress = useAppUpdateStore((s) => s.otaProgress);
  const otaReadyBundle = useAppUpdateStore((s) => s.otaReadyBundle);
  const apkUpdate = useAppUpdateStore((s) => s.apkUpdate);
  const apkDownloading = useAppUpdateStore((s) => s.apkDownloading);
  const apkProgress = useAppUpdateStore((s) => s.apkProgress);
  const permissionRequired = useAppUpdateStore((s) => s.permissionRequired);
  const updateStatusText = useAppUpdateStore((s) => s.statusText);
  const updateError = useAppUpdateStore((s) => s.error);

  const settingsTab = useChatStore((s) => s.settingsTab);
  const clearSettingsTab = useChatStore((s) => s.clearSettingsTab);
  const [activeTab, setActiveTab] = useState(() => settingsTab || "appearance");
  const [previewVisible, setPreviewVisible] = useState(true);
  const [previewSide, setPreviewSide] = useState("right"); // "left" | "right"
  const [previewMobileOpen, setPreviewMobileOpen] = useState(false);
  const [isDesktopLg, setIsDesktopLg] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(min-width: 1024px)").matches : true
  );
  const palette = useRef(null);
  const [customColorsReady, setCustomColorsReady] = useState(typeof IntersectionObserver === "undefined");
  const [hasSwitchedTab, setHasSwitchedTab] = useState(false);

  useEffect(() => {
    if (!settingsTab) return;
    queueMicrotask(() => {
      setActiveTab((prev) => {
        if (settingsTab !== prev) setHasSwitchedTab(true);
        return settingsTab;
      });
      if (settingsTab === "updates") {
        checkForAppUpdates({ force: true, silent: false });
      }
      clearSettingsTab();
    });
  }, [settingsTab, clearSettingsTab]);

  const handleSelectTab = (tab) => {
    if (tab !== activeTab) {
      setHasSwitchedTab(true);
      setActiveTab(tab);
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const mq = window.matchMedia("(min-width: 1024px)");
    const onChange = (e) => setIsDesktopLg(e.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  useEffect(() => {
    if (activeTab !== "appearance" || typeof IntersectionObserver === "undefined") return undefined;
    // The palette contains dozens of native pickers. Prepare them just
    // before the user reaches this section, then keep their focus intact.
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      setCustomColorsReady(true);
    }, { rootMargin: "320px 0px" });
    observer.observe(palette.current);
    return () => {
      observer.disconnect();
      setCustomColorsReady(false);
    };
  }, [activeTab]);

  useBackHandler(previewMobileOpen, () => setPreviewMobileOpen(false), "settings-preview-mobile");
  const [notificationsAllowed, setNotificationsAllowed] = useState(
    typeof Notification !== "undefined" && Notification.permission === "granted"
  );
  const [pushStatus, setPushStatus] = useState(null); // null | "on" | "off" | "unsupported" | "unconfigured"
  const [pushError, setPushError] = useState("");

  const refreshPushStatus = async () => {
    if (Capacitor.isNativePlatform()) {
      try {
        const perm = await PushNotifications.checkPermissions();
        const granted = perm.receive === "granted";
        setNotificationsAllowed(granted);
        setPushStatus(granted ? "on" : "off");
      } catch (err) {
        if (import.meta.env.DEV) console.warn("[FCM] Permission check failed:", err);
        setNotificationsAllowed(false);
        setPushStatus("off");
      }
      return;
    }

    try {
      const { axiosInstance } = await import("../lib/axios");
      const { data } = await axiosInstance.get("/push/config");
      if (!data?.vapidPublicKey) {
        setPushStatus("unconfigured");
        return;
      }
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
        setPushStatus("unsupported");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      setPushStatus(sub ? "on" : "off");
    } catch (err) {
      if (import.meta.env.DEV) console.warn("[Push] Status refresh failed:", err);
      setPushStatus("off");
    }
  };

  useEffect(() => {
    if (activeTab !== "sound") return;
    const timer = setTimeout(refreshPushStatus, 180);
    return () => clearTimeout(timer);
  }, [activeTab]);

  const handleRequestNotification = async () => {
    setPushError("");
    if (Capacitor.isNativePlatform()) {
      try {
        let perm = await PushNotifications.checkPermissions();
        if (perm.receive !== "granted") {
          perm = await PushNotifications.requestPermissions();
        }
        const granted = perm.receive === "granted";
        setNotificationsAllowed(granted);
        setPushStatus(granted ? "on" : "off");
        if (granted) {
          await ensurePushTransports();
        } else {
          setPushError("Notification permission is turned off in Android settings.");
        }
      } catch (err) {
        console.warn("[FCM] Permission request error:", err);
        setPushError("Could not enable notifications right now. Please try again.");
      }
      return;
    }

    if (typeof Notification !== "undefined") {
      try {
        const perm = await Notification.requestPermission();
        setNotificationsAllowed(perm === "granted");
        if (perm === "granted") {
          await ensurePushTransports();
          refreshPushStatus();
        } else if (perm === "denied") {
          setPushError("Notifications are blocked by your browser site settings.");
        }
      } catch (err) {
        console.warn("[Push] Permission/registration error:", err);
        setPushError("Could not enable notifications right now. Please try again.");
      }
    }
  };

  const handleEnablePush = async () => {
    setPushError("");
    if (Capacitor.isNativePlatform()) {
      await handleRequestNotification();
      return;
    }

    try {
      if (typeof Notification !== "undefined" && Notification.permission !== "granted") {
        const perm = await Notification.requestPermission();
        setNotificationsAllowed(perm === "granted");
        if (perm !== "granted") {
          setPushError("Allow notifications in your browser to turn on background alerts.");
          return;
        }
      }
      await ensurePushTransports();
      refreshPushStatus();
    } catch (err) {
      console.warn("[Push] Enable background alerts failed:", err);
      setPushError("Could not register background alerts. Check your connection and retry.");
    }
  };

  const isAppearance = activeTab === "appearance";
  const showSidePreview = isAppearance && previewVisible && isDesktopLg;
  const rootComputedStyle = isAppearance && customColorsReady ? getRootComputedStyle() : null;

  const previewName = (UI_THEMES.find(t => t.id === uiThemeId)?.name || "Theme") + (customCount ? " · Custom" : "");
  const previewPanel = (
    <aside aria-label="Live preview" className="preview-panel hidden lg:flex w-[380px] xl:w-[400px] shrink-0 bg-white dark:bg-[#121118] border border-black/10 dark:border-white/10 rounded-3xl shadow-2xl overflow-hidden flex-col max-h-[90vh]">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] shrink-0">
        <div className="min-w-0">
          <p className="text-xs font-bold text-zinc-900 dark:text-white leading-tight">Live preview</p>
          <p className="text-[10px] text-zinc-500 dark:text-zinc-400">{previewName}</p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setPreviewSide("left")}
            aria-pressed={previewSide === "left"} title="Dock preview on the left"
            className={`p-1.5 rounded-lg transition-colors ${previewSide === "left" ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900" : "text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10"}`}
           aria-label="Dock preview on the left">
            <PanelLeft size={14} />
          </button>
          <button
            type="button"
            onClick={() => setPreviewSide("right")}
            aria-pressed={previewSide === "right"} title="Dock preview on the right"
            className={`p-1.5 rounded-lg transition-colors ${previewSide === "right" ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900" : "text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10"}`}
           aria-label="Dock preview on the right">
            <PanelRight size={14} />
          </button>
          <button
            type="button"
            onClick={() => setPreviewVisible(false)}
            title="Hide preview"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
           aria-label="Hide preview">
            <EyeOff size={14} />
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-4 select-none">
        <CustomColorsPreview />
      </div>
    </aside>
  );

  return (
    <>

      {/* Settings + standalone preview — preview docks left / right on desktop */}
      <div ref={layerRef} className={`settings-layout relative z-10 w-full flex flex-col lg:flex-row items-stretch justify-center gap-4 max-h-[92dvh] sm:max-h-[90vh] animate-slideUp ${isAppearance ? "lg:max-w-6xl" : "lg:max-w-xl"}`}>
        {showSidePreview && previewSide === "left" && previewPanel}
        {/* Main Modal Card — bottom sheet on mobile, centered dialog on desktop */}
        <div data-panel="Settings" role="dialog" aria-modal="true" aria-label="Settings" className="relative w-full lg:flex-1 lg:min-w-0 bg-white dark:bg-[#121118] border border-black/10 dark:border-white/10 rounded-t-3xl sm:rounded-3xl rounded-b-none sm:rounded-b-3xl lg:rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 border-b border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] shrink-0">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 flex items-center justify-center font-bold shadow-sm shrink-0">
              <Sliders size={16} />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-zinc-900 dark:text-white leading-tight">Settings</h2>
            </div>
          </div>
          <button type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors shrink-0"
            title="Close"
           aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {/* Tab navigation */}
        <SettingsTabs activeTab={activeTab}>
          <button type="button"
            data-settings-tab="appearance" aria-pressed={activeTab === "appearance"}
            onClick={() => handleSelectTab("appearance")}
            className={`relative z-10 flex items-center gap-1.5 pb-2.5 px-2 text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === "appearance"
                ? "text-zinc-900 dark:text-white"
                : "text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300"
            }`}
          >
            <Palette size={14} className="shrink-0" />
            <span>Appearance</span>
          </button>
          <button type="button"
            data-settings-tab="sound" aria-pressed={activeTab === "sound"}
            onClick={() => handleSelectTab("sound")}
            className={`relative z-10 flex items-center gap-1.5 pb-2.5 px-2 text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === "sound"
                ? "text-zinc-900 dark:text-white"
                : "text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300"
            }`}
          >
            <Volume2 size={14} className="shrink-0" />
            <span>Sound<span className="hidden md:inline"> & Alerts</span></span>
          </button>
          <button type="button"
            data-settings-tab="privacy" aria-pressed={activeTab === "privacy"}
            onClick={() => handleSelectTab("privacy")}
            className={`relative z-10 flex items-center gap-1.5 pb-2.5 px-2 text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === "privacy"
                ? "text-zinc-900 dark:text-white"
                : "text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300"
            }`}
          >
            <Lock size={14} className="shrink-0" />
            <span>Privacy</span>
          </button>
          <button type="button"
            data-settings-tab="updates" aria-pressed={activeTab === "updates"}
            onClick={() => handleSelectTab("updates")}
            className={`relative z-10 flex items-center gap-1.5 pb-2.5 px-2 text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === "updates"
                ? "text-zinc-900 dark:text-white"
                : "text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300"
            }`}
          >
            <Download size={14} className="shrink-0" />
            <span>Updates</span>
            {(apkUpdate || otaReadyBundle) && (
              <span className="w-1.5 h-1.5 rounded-full bg-accent-primary" />
            )}
          </button>
        </SettingsTabs>

        {/* Body Content */}
        <div key={activeTab} className="settings-body flex-1 overflow-y-auto p-4 sm:p-6 select-none">
          <div className={`min-w-0 space-y-5 sm:space-y-6 ${hasSwitchedTab ? "animate-tab-flow" : ""}`}>
          {activeTab === "appearance" && (
            <div className="min-w-0 space-y-5 sm:space-y-6">
              {!showSidePreview && (
              <div className="theme-preview flex items-center justify-between gap-2 rounded-2xl border border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] px-3 py-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Eye size={14} className="text-zinc-500 dark:text-zinc-400 shrink-0" />
                  <p className="text-[11px] font-semibold text-zinc-600 dark:text-zinc-300 truncate">
                    Live preview
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPreviewMobileOpen(true)}
                    className="lg:hidden text-[11px] font-bold px-2.5 py-1.5 rounded-xl bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 hover:opacity-90 transition-[background-color,border-color,color,opacity,transform]"
                  >
                    Open preview
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewVisible((v) => !v)}
                    className="hidden lg:flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-xl border border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                    title={previewVisible ? "Hide standalone preview" : "Show standalone preview"}
                   aria-label={previewVisible ? "Hide standalone preview" : "Show standalone preview"}>
                    {previewVisible ? <EyeOff size={13} /> : <Eye size={13} />}
                    <span>{previewVisible ? "Hide" : "Show"}</span>
                  </button>
                  <div className="hidden lg:flex items-center rounded-xl border border-black/10 dark:border-white/10 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => { setPreviewSide("left"); setPreviewVisible(true); }}
                      aria-pressed={previewSide === "left"} title="Dock preview on the left"
                      className={`p-1.5 transition-colors ${previewSide === "left" ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900" : "text-zinc-400 hover:text-zinc-900 dark:hover:text-white"}`}
                     aria-label="Dock preview on the left">
                      <PanelLeft size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => { setPreviewSide("right"); setPreviewVisible(true); }}
                      aria-pressed={previewSide === "right"} title="Dock preview on the right"
                      className={`p-1.5 transition-colors ${previewSide === "right" ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900" : "text-zinc-400 hover:text-zinc-900 dark:hover:text-white"}`}
                     aria-label="Dock preview on the right">
                      <PanelRight size={13} />
                    </button>
                  </div>
                </div>
              </div>
              )}
              {/* App themes */}
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Palette size={15} className="text-zinc-500 dark:text-zinc-400" />
                  <h3 className="text-xs font-bold text-zinc-900 dark:text-white uppercase tracking-wider">
                    App Theme
                  </h3>
                </div>

                <div className="theme-options grid grid-cols-1 min-[420px]:grid-cols-2 gap-2.5 sm:gap-3">
                  {UI_THEMES.map((t) => {
                    const isActive = uiThemeId === t.id;
                    return (
                      <button
                        key={t.id} aria-pressed={isActive}
                        type="button"
                        onClick={() => setUiTheme(t.id)}
                        className={`flex items-center gap-3 p-3 rounded-2xl border transition-transform text-left cursor-pointer active:scale-[0.98] ${
                          isActive
                            ? "border-accent-primary bg-accent-primary/10 shadow-sm ring-1 ring-accent-primary/40"
                            : "border-black/5 dark:border-white/5 hover:border-black/10 dark:hover:border-white/10 bg-black/[0.01] dark:bg-white/[0.01]"
                        }`}
                      >
                        <span
                          className="w-10 h-10 rounded-xl shrink-0 border border-black/10 dark:border-white/10 shadow-inner"
                          style={{ background: t.preview }}
                        />
                        <span aria-hidden="true" className="theme-sample" style={{
                          backgroundColor: t.swatches[0],
                          color: t.vars["--bubble-outgoing-bg"],
                          "--sample-accent": t.swatches[2],
                          "--sample-incoming": t.vars["--bubble-incoming-surface"],
                        }}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="text-xs font-bold text-zinc-900 dark:text-white flex items-center gap-1.5">
                            {t.name}
                            <span className="text-[9px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                              {t.scheme}
                            </span>
                          </span>
                          <span className="text-[11px] text-zinc-500 block truncate">{t.tagline}</span>
                        </span>
                        <span
                          className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-[background-color,border-color,color,opacity,transform] ${
                            isActive
                              ? "border-[var(--mobile-action)] bg-[var(--mobile-action)] text-white"
                              : "border-black/15 dark:border-white/15"
                          }`}
                        >
                          {isActive && <Check size={12} strokeWidth={3} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400">
                  Applies instantly across chats, calls, and menus on this device.
                </p>

                <div className={`rounded-2xl border border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] p-3.5 sm:p-4 flex items-center justify-between gap-3 ${themeScheme === "light" ? "opacity-60" : ""}`}>
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="text-xs font-bold text-zinc-900 dark:text-white flex items-center gap-1.5">
                      <span>OLED true black</span>
                      {oledMode && themeScheme === "dark" && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                          Active
                        </span>
                      )}
                    </div>
                    <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                      {themeScheme === "light"
                        ? "Switch to a dark theme to enable pure #000000 backgrounds."
                        : "Use pure #000000 backgrounds for maximum contrast and OLED battery savings."}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={themeScheme === "light"}
                    onClick={() => setOledMode(!oledMode)}
                    role="switch"
                    aria-label="OLED true black"
                    aria-checked={oledMode && themeScheme === "dark"}
                    className={`relative inline-flex h-6 w-11 flex-shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                      themeScheme === "light" ? "cursor-not-allowed bg-zinc-300 dark:bg-zinc-700" : "cursor-pointer"
                    } ${oledMode && themeScheme === "dark" ? "bg-[var(--mobile-action)]" : "bg-zinc-300 dark:bg-zinc-700"}`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-lg ring-0 transition-transform duration-200 ${
                        oledMode && themeScheme === "dark" ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                <div className="rounded-2xl border border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] p-3.5 sm:p-4 flex items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="text-xs font-bold text-zinc-900 dark:text-white flex items-center gap-1.5">
                      <span>Reduced blur (performance mode)</span>
                      {reducedBlur && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                          Active
                        </span>
                      )}
                    </div>
                    <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                      Disables heavy frosted-glass blur passes for smoother 120 Hz scrolling and lower battery use.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReducedBlur(!reducedBlur)}
                    role="switch"
                    aria-label="Reduced blur performance mode"
                    aria-checked={reducedBlur}
                    className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                      reducedBlur ? "bg-[var(--mobile-action)]" : "bg-zinc-300 dark:bg-zinc-700"
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-lg ring-0 transition-transform duration-200 ${
                        reducedBlur ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Background animations */}
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Activity size={15} className="text-zinc-500 dark:text-zinc-400" />
                  <h3 className="text-xs font-bold text-zinc-900 dark:text-white uppercase tracking-wider">
                    Background Animations
                  </h3>
                </div>

                <div className="rounded-2xl border border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] p-3.5 sm:p-4 space-y-4">
                  {/* Ambient motion is independent of typing effects. */}
                  <div className="flex items-start sm:items-center justify-between gap-3 sm:gap-4">
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <div className="text-xs font-bold text-zinc-900 dark:text-white flex items-center gap-1.5">
                        <span>Ambient pulse</span>
                        {backgroundAnimationsEnabled && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                            Active
                          </span>
                        )}
                      </div>
                      <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                        Let light travel through the background waves in chats, calls and menus.
                      </p>
                    </div>

                    {/* Switch button */}
                    <button
                      type="button"
                      onClick={() => setBackgroundAnimationsEnabled(!backgroundAnimationsEnabled)}
                      role="switch" aria-label="Ambient pulse" aria-checked={backgroundAnimationsEnabled}
                      className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        backgroundAnimationsEnabled ? "bg-zinc-900 dark:bg-white" : "bg-zinc-300 dark:bg-zinc-700"
                      }`}
                      title={backgroundAnimationsEnabled ? "Disable animations" : "Enable animations"}
                    >
                      <span
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white dark:bg-[#121118] shadow-lg ring-0 transition-transform duration-300 ease-bounce-soft ${
                          backgroundAnimationsEnabled ? "translate-x-5" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  <div className="w-full h-[1px] bg-black/5 dark:bg-white/5" />

                  {/* Toggle: Keystroke Ripple Shockwaves */}
                  <div className="flex items-start sm:items-center justify-between gap-3 sm:gap-4">
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <div className="text-xs font-bold text-zinc-900 dark:text-white flex items-center gap-1.5">
                        <span>Typing ripples</span>
                        {typingShockwavesEnabled && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                            Active
                          </span>
                        )}
                      </div>
                      <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                        Show a ripple with each keystroke in a chat.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setTypingShockwavesEnabled(!typingShockwavesEnabled)}
                      role="switch" aria-label="Typing ripples" aria-checked={typingShockwavesEnabled}
                      className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        typingShockwavesEnabled ? "bg-zinc-900 dark:bg-white" : "bg-zinc-300 dark:bg-zinc-700"
                      }`}
                      title={typingShockwavesEnabled ? "Disable typing ripples" : "Enable typing ripples"}
                    >
                      <span
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white dark:bg-[#121118] shadow-lg ring-0 transition-transform duration-300 ease-bounce-soft ${
                          typingShockwavesEnabled ? "translate-x-5" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {/* Style Selector for Keystroke Animations (Mobile & Desktop) */}
                  <div className="pt-2 border-t border-black/5 dark:border-white/5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                        Ripple style
                      </span>
                      {!typingShockwavesEnabled && (
                        <span className="text-[10px] text-amber-500 font-medium">
                          Select a style to enable
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-2">
                      {KEYSTROKE_ANIMATIONS.map((anim) => {
                        const isSelected = typingAnimationStyle === anim.id;
                        return (
                          <button
                            key={anim.id}
                            type="button"
                            onClick={() => {
                              setTypingAnimationStyle(anim.id);
                              if (!typingShockwavesEnabled) {
                                setTypingShockwavesEnabled(true);
                              }
                            }}
                            className={`flex items-center gap-2.5 p-2.5 rounded-xl border text-left transition-[background-color,border-color,color,opacity,transform] active:scale-[0.98] cursor-pointer ${
                              isSelected && typingShockwavesEnabled
                                ? "border-accent-primary bg-accent-primary/10 ring-1 ring-accent-primary/35"
                                : "border-black/5 dark:border-white/5 hover:border-black/15 dark:hover:border-white/15 bg-black/[0.015] dark:bg-white/[0.02]"
                            }`}
                          >
                            <KeystrokePresetIcon styleId={anim.id} />

                            <span className="min-w-0 flex-1">
                              <span className="block text-[11.5px] font-bold text-zinc-900 dark:text-white truncate">
                                {anim.name}
                              </span>
                              <span className="block text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                                {anim.tagline}
                              </span>
                            </span>

                            <span
                              className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                                isSelected && typingShockwavesEnabled
                                  ? "border-[var(--mobile-action)] bg-[var(--mobile-action)] text-white"
                                  : "border-black/15 dark:border-white/15"
                              }`}
                            >
                              {isSelected && typingShockwavesEnabled && <Check size={10} strokeWidth={3} />}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Inline live keystroke preview when side preview panel is hidden or on mobile */}
                    {!showSidePreview && (
                      <div className="pt-1">
                        <KeystrokePreview
                          styleId={typingAnimationStyle}
                          enabled={typingShockwavesEnabled}
                          variant="sandbox"
                          autoDemo={!previewMobileOpen}
                        />
                      </div>
                    )}

                    {/* Typing Haptics Mode Selector */}
                    <div className="pt-3 mt-2 border-t border-black/5 dark:border-white/5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                          Typing vibration
                        </span>
                        <span className="text-[10px] text-zinc-500 dark:text-zinc-400">
                          {typingHapticsMode === "off" ? "Keyboard handles keystrokes" : "Hardware tick"}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {TYPING_HAPTIC_MODES.map((mode) => {
                          const active = typingHapticsMode === mode.id;
                          return (
                            <button
                              key={mode.id}
                              type="button"
                              onClick={() => {
                                setTypingHapticsMode(mode.id);
                                if (mode.id !== "off") triggerHaptic("tick", { webDuration: 0 });
                              }}
                              className={`flex items-start justify-between gap-2 p-2.5 rounded-xl border text-left transition-[background-color,border-color,color,opacity,transform] bouncy-card cursor-pointer ${
                                active
                                  ? "border-accent-primary bg-accent-primary/10 ring-1 ring-accent-primary/35"
                                  : "border-black/5 dark:border-white/5 hover:border-black/15 dark:hover:border-white/15 bg-black/[0.015] dark:bg-white/[0.02]"
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="text-[11.5px] font-bold text-zinc-900 dark:text-white truncate">
                                  {mode.name}
                                </p>
                                <p className="text-[10px] text-zinc-500 dark:text-zinc-400 leading-snug mt-0.5">
                                  {mode.tagline}
                                </p>
                              </div>
                              <span
                                className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 mt-0.5 ${
                                  active
                                    ? "border-[var(--mobile-action)] bg-[var(--mobile-action)] text-white"
                                    : "border-black/15 dark:border-white/15"
                                }`}
                              >
                                {active && <Check size={10} strokeWidth={3} />}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 3: Custom Colors (full UI control) */}
              <div ref={palette} className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Pipette size={15} className="text-zinc-500 dark:text-zinc-400 shrink-0" />
                    <h3 className="text-xs font-bold text-zinc-900 dark:text-white uppercase tracking-wider truncate">
                      Custom Colors
                    </h3>
                    {customCount > 0 && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-accent-primary/10 text-accent-primary border border-accent-primary/20 shrink-0">
                        {customCount} set
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                  {customCount > 0 && (
                    <button
                      type="button"
                      onClick={resetCustomVars}
                      className="text-[11px] font-semibold text-zinc-500 hover:text-red-500 dark:hover:text-red-400 flex items-center gap-1 transition-colors"
                      title="Remove all custom colors and restore the preset">
                      <RotateCcw size={12} />
                      <span>Reset</span>
                    </button>
                  )}
                  {(customCount > 0 || uiThemeId !== "midnight") && (
                    <button
                      type="button"
                      onClick={() => {
                        resetCustomVars();
                        setUiTheme("midnight");
                      }}
                      className="text-[11px] font-semibold text-zinc-500 hover:text-zinc-900 dark:hover:text-white flex items-center gap-1 transition-colors"
                      title="Clear custom colors and restore the default Midnight theme"
                     aria-label="Clear custom colors and restore the default Midnight theme">
                      <Undo2 size={12} />
                      <span>Default theme</span>
                    </button>
                  )}
                  </div>
                </div>

                <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400">
                  Tap any swatch to recolor the whole interface - backgrounds, text, both message bubbles, ticks, accents, and presence dots. Applies live and survives preset switches.
                </p>


                <div className="rounded-2xl border border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] p-3 sm:p-4 space-y-4">
                  {customColorsReady ? (
                    <div className="space-y-4 animate-fadeIn">
                      {CUSTOM_COLOR_GROUPS.map((group) => (
                        <div key={group.id} className="space-y-1">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 px-2">
                            {group.label}
                          </p>
                          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-x-3 gap-y-0.5">
                            {group.fields.map((field) => (
                              <CustomColorRow key={field.id} field={field} computedStyle={rootComputedStyle} />
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="min-h-[120px] flex items-center justify-center text-[11px] text-zinc-400 dark:text-zinc-500">
                      Loading custom palette...
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === "sound" && (
            <div className="space-y-4">
              {/* Audio Chimes */}
              <div className="rounded-2xl border border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] p-3.5 sm:p-4 flex items-start sm:items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div className="text-xs font-bold text-zinc-900 dark:text-white flex items-center gap-1.5">
                    {soundMuted ? <VolumeX size={15} className="text-red-400" /> : <Volume2 size={15} className="text-emerald-400" />}
                    <span>Sound effects</span>
                  </div>
                  <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400">
                    Play audio cues for incoming messages, reactions, and call invites.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={toggleSound}
                  role="switch" aria-label="Sound effects" aria-checked={!soundMuted}
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                    !soundMuted ? "bg-zinc-900 dark:bg-white" : "bg-zinc-300 dark:bg-zinc-700"
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white dark:bg-[#121118] shadow-lg ring-0 transition-transform duration-300 ease-bounce-soft ${
                      !soundMuted ? "translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>

              {/* Desktop / Device Notifications */}
              <div className="rounded-2xl border border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] p-3.5 sm:p-4 flex items-start sm:items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div className="text-xs font-bold text-zinc-900 dark:text-white flex items-center gap-1.5">
                    <Bell size={15} />
                    <span>{Capacitor.isNativePlatform() ? "Device Notifications" : "Browser notifications"}</span>
                  </div>
                  <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400">
                    {Capacitor.isNativePlatform()
                      ? "Receive heads-up banners and alerts when new messages arrive."
                      : "Receive background notifications when new direct messages or mentions arrive."}
                  </p>
                </div>

                {!notificationsAllowed ? (
                  <button type="button"
                    onClick={handleRequestNotification}
                    className="text-xs font-bold px-3 py-1.5 rounded-xl bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 hover:opacity-90 active:scale-95 transition-[background-color,border-color,color,opacity,transform] shadow-sm shrink-0"
                  >
                    Enable
                  </button>
                ) : (
                  <span className="text-xs font-semibold text-emerald-500 shrink-0">Allowed</span>
                )}
              </div>

              {/* Background Push (phone-off / app-closed notifications) */}
              <div className="rounded-2xl border border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] p-3.5 sm:p-4 flex items-start sm:items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div className="text-xs font-bold text-zinc-900 dark:text-white flex items-center gap-1.5">
                    <Bell size={15} />
                    <span>{Capacitor.isNativePlatform() ? "Background alerts" : "Background alerts"}</span>
                  </div>
                  <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400">
                    {Capacitor.isNativePlatform()
                      ? "Instant background delivery even when the app is completely closed."
                      : "Get message and call alerts even when the browser tab is closed."}
                  </p>
                  {!Capacitor.isNativePlatform() && pushStatus === "unconfigured" && (
                    <p className="text-[11px] text-amber-500">
                      Server push is not configured yet (missing VAPID keys).
                    </p>
                  )}
                  {!Capacitor.isNativePlatform() && pushStatus === "unsupported" && (
                    <p className="text-[11px] text-amber-500">
                      This browser does not support background push.
                    </p>
                  )}
                  {pushError && (
                    <p role="alert" className="text-[11px] text-red-500">
                      {pushError}
                    </p>
                  )}
                </div>

                {pushStatus === "on" ? (
                  <span className="text-xs font-semibold text-emerald-500 shrink-0">On</span>
                ) : (
                  <button type="button"
                    onClick={handleEnablePush}
                    className="text-xs font-bold px-3 py-1.5 rounded-xl bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 hover:opacity-90 active:scale-95 transition-[background-color,border-color,color,opacity,transform] shadow-sm shrink-0"
                  >
                    Enable
                  </button>
                )}
              </div>

            </div>
          )}

          {activeTab === "privacy" && (
            <div className="space-y-4">
              {/* Message privacy */}
              <div className="rounded-2xl border border-black/5 dark:border-white/5 bg-black/[0.01] dark:bg-white/[0.01] p-4 flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-accent-primary/10 text-accent-primary flex items-center justify-center shrink-0">
                  <Shield size={16} />
                </div>
                <div>
                  <div className="text-xs font-bold text-zinc-900 dark:text-white">Message privacy</div>
                  <div className="text-[11px] text-zinc-500">1:1 and group messages and new media uploads are end-to-end encrypted with on-device notification previews. Channels, legacy history, and scheduled sends are not yet upgraded.</div>
                </div>
              </div>

              <div className="rounded-2xl border border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] p-3.5 sm:p-4 flex items-start sm:items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div className="text-xs font-bold text-zinc-900 dark:text-white flex items-center gap-1.5">
                    <Lock size={15} />
                    <span>Read receipts</span>
                  </div>
                  <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400">
                    If turned off, you won't send or receive read receipts. Read receipts are always sent for group chats.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => updateProfile({ readReceipts: authUser?.readReceipts === false ? true : false })}
                  role="switch" aria-label="Read receipts" aria-checked={authUser?.readReceipts !== false}
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                    authUser?.readReceipts !== false ? "bg-zinc-900 dark:bg-white" : "bg-zinc-300 dark:bg-zinc-700"
                  }`}
                  title={authUser?.readReceipts !== false ? "Disable read receipts" : "Enable read receipts"}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white dark:bg-[#121118] shadow-lg ring-0 transition-transform duration-300 ease-bounce-soft ${
                      authUser?.readReceipts !== false ? "translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>

              <ChatLockSettings />
              <ActiveDevicesSection />
            </div>
          )}

          {activeTab === "updates" && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-zinc-900 dark:text-white flex items-center gap-1.5">
                      <Download size={15} className="text-accent-primary shrink-0" />
                      <span>App & UI Updates</span>
                    </div>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                      {Capacitor.isNativePlatform()
                        ? "UI changes update silently in the background; native Android updates download right inside Pulse."
                        : "Web version updates automatically when reloaded."}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={checkingUpdates || apkDownloading || otaDownloading}
                    onClick={() => checkForAppUpdates({ force: true, silent: false })}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 text-[11px] font-bold hover:opacity-90 active:scale-95 disabled:opacity-50 transition-[background-color,border-color,color,opacity,transform] shrink-0 cursor-pointer"
                  >
                    <RefreshCw size={12} className={checkingUpdates ? "animate-spin" : ""} />
                    <span>{checkingUpdates ? "Checking..." : "Check Now"}</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div className="rounded-xl bg-black/[0.03] dark:bg-white/[0.04] px-3 py-2 border border-black/5 dark:border-white/5">
                    <div className="text-[10px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">App Version</div>
                    <div className="text-xs font-mono font-bold text-zinc-900 dark:text-white mt-0.5">
                      v{nativeVersion} (Build {nativeBuild})
                    </div>
                  </div>
                  <div className="rounded-xl bg-black/[0.03] dark:bg-white/[0.04] px-3 py-2 border border-black/5 dark:border-white/5">
                    <div className="text-[10px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">UI Bundle</div>
                    <div className="text-xs font-mono font-bold text-zinc-900 dark:text-white mt-0.5 truncate">
                      {otaVersion ? `OTA v${otaVersion}` : "Built-in"}
                    </div>
                  </div>
                </div>

                {(updateStatusText || updateError) && (
                  <p className={`text-[11px] ${updateError ? "text-rose-500" : "text-zinc-500 dark:text-zinc-400"}`}>
                    {updateError || updateStatusText}
                  </p>
                )}
              </div>

              {otaDownloading && (
                <div className="rounded-2xl border border-accent-primary/25 bg-accent-primary/5 p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-zinc-900 dark:text-white">
                    <span>Downloading UI update in background...</span>
                    <span className="font-mono text-[11px]">{otaProgress}%</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-accent-primary origin-left transition-transform duration-150"
                      style={{ transform: `scaleX(${Math.max(5, otaProgress) / 100})` }}
                    />
                  </div>
                </div>
              )}

              {otaReadyBundle && (
                <div className="rounded-2xl border border-accent-primary/30 bg-accent-primary/10 p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-zinc-900 dark:text-white">
                      UI Update v{otaReadyBundle.version} Ready
                    </div>
                    <div className="text-[11px] text-zinc-600 dark:text-zinc-300">
                      Applies automatically on next open, or restart now.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={reloadToApplyOta}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--mobile-action)] text-white text-[11px] font-bold active:scale-95 transition-transform shrink-0 cursor-pointer"
                  >
                    <RefreshCw size={12} />
                    <span>Restart</span>
                  </button>
                </div>
              )}

              {apkUpdate && (
                <div className="rounded-2xl border border-accent-primary/35 bg-accent-primary/10 p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-zinc-900 dark:text-white flex items-center gap-1.5">
                        {permissionRequired ? (
                          <ShieldAlert size={14} className="text-amber-500 shrink-0" />
                        ) : (
                          <Download size={14} className="text-accent-primary shrink-0" />
                        )}
                        <span>
                          New APK Available: v{apkUpdate.versionName || apkUpdate.versionCode} (Build {apkUpdate.versionCode})
                        </span>
                      </div>
                      {apkUpdate.notes && (
                        <p className="text-[11px] text-zinc-600 dark:text-zinc-300 mt-1">{apkUpdate.notes}</p>
                      )}
                      {apkUpdate.size > 0 && (
                        <p className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400 mt-0.5">
                          Size: {(apkUpdate.size / (1024 * 1024)).toFixed(1)} MB
                        </p>
                      )}
                    </div>
                  </div>

                  {apkDownloading && (
                    <div className="space-y-1">
                      <div className="w-full h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-accent-primary origin-left transition-transform duration-150"
                          style={{ transform: `scaleX(${Math.max(4, apkProgress) / 100})` }}
                        />
                      </div>
                      <p className="text-[10px] font-mono text-zinc-600 dark:text-zinc-300 text-right">
                        Downloading APK... {apkProgress}%
                      </p>
                    </div>
                  )}

                  {!apkDownloading && (
                    <div className="flex items-center justify-end gap-2">
                      {permissionRequired && (
                        <button
                          type="button"
                          onClick={openApkInstallPermission}
                          className="px-3 py-1.5 rounded-xl text-[11px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 active:scale-95 transition-transform cursor-pointer"
                        >
                          Allow Installs
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={installNativeApkUpdate}
                        className="px-3.5 py-1.5 rounded-xl text-[11px] font-bold bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 shadow-sm active:scale-95 transition-transform cursor-pointer"
                      >
                        {permissionRequired ? "Retry Install" : "Download & Update APK"}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          </div>
        </div>

        {/* Footer */}
        <div className="settings-footer flex items-center justify-between px-4 sm:px-6 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:pb-3.5 border-t border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] shrink-0">
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono">
            Pulse v{otaVersion || nativeVersion} <span className="opacity-60">(Build {nativeBuild})</span>
          </div>
          <button type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 text-xs font-bold hover:opacity-90 active:scale-95 transition-[background-color,border-color,color,opacity,transform] shadow-md cursor-pointer"
          >
            Done
          </button>
        </div>
        </div>
        {showSidePreview && previewSide === "right" && previewPanel}
      </div>

      {/* Mobile standalone preview popup */}
      {isAppearance && previewMobileOpen && (
        <div className="preview-overlay fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-4 bg-black/60 animate-backdropIn lg:hidden">
          <div className="fixed inset-0" onClick={() => setPreviewMobileOpen(false)} />
          <div className="preview-panel relative w-full max-w-md bg-white dark:bg-[#121118] border border-black/10 dark:border-white/10 rounded-t-3xl sm:rounded-3xl rounded-b-none sm:rounded-b-3xl shadow-2xl z-10 overflow-hidden flex flex-col max-h-[85dvh] animate-scaleIn">
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] shrink-0">
              <div className="min-w-0">
                <p className="text-sm font-bold text-zinc-900 dark:text-white leading-tight">Live preview</p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{previewName}</p>
              </div>
              <button type="button"
                onClick={() => setPreviewMobileOpen(false)}
                className="p-2 rounded-xl text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors shrink-0"
                title="Close preview"
               aria-label="Close preview">
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 select-none">
              <CustomColorsPreview />
            </div>
            <div className="flex items-center justify-end px-4 py-3 border-t border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] shrink-0">
              <button type="button"
                onClick={() => setPreviewMobileOpen(false)}
                className="px-5 py-2 rounded-xl bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 text-xs font-bold hover:opacity-90 active:scale-95 transition-[background-color,border-color,color,opacity,transform] shadow-md cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default memo(SettingsModal);
