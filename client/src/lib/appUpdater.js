import { create } from "zustand";
import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { CapacitorUpdater } from "@capgo/capacitor-updater";
import { getSocketBaseUrl } from "./apiConfig";
import { PulseBackground } from "./backgroundSync";
import { isNewerBundle } from "./updateVersion";
import { APP_VERSION, NATIVE_VERSION_CODE } from "./appVersion";

const AUTO_CHECK_COOLDOWN_MS = 3 * 60 * 1000;

let appReadyCalled = false;
let updaterInitialized = false;
let appStateHandle = null;
let inFlightCheck = null;
let lastAutoCheckAt = 0;

/**
 * Must run as early as possible on native launch so @capgo/capacitor-updater
 * confirms the loaded OTA bundle is healthy and never rolls back.
 */
export function notifyNativeAppReadyImmediate() {
  if (appReadyCalled || !Capacitor.isNativePlatform()) return;
  appReadyCalled = true;
  try {
    CapacitorUpdater.notifyAppReady().catch(() => {});
  } catch {}
}

export const useAppUpdateStore = create((set, get) => ({
  nativeVersion: APP_VERSION,
  nativeBuild: NATIVE_VERSION_CODE,
  otaVersion: null,
  checking: false,
  otaDownloading: false,
  otaProgress: 0,
  otaReadyBundle: null, // { id, version }
  apkUpdate: null, // { versionCode, versionName, apkUrl, sha256, size, notes }
  apkDownloading: false,
  apkProgress: 0,
  permissionRequired: false,
  dismissedApkCode: null,
  dismissedOtaVersion: null,
  statusText: "",
  error: "",
  lastCheckedAt: null,

  dismissApkBanner: () => {
    const code = get().apkUpdate?.versionCode || null;
    set({ dismissedApkCode: code });
  },

  dismissOtaBanner: () => {
    const ver = get().otaReadyBundle?.version || null;
    set({ dismissedOtaVersion: ver });
  },
}));

async function readInstalledVersions() {
  let nativeVersion = APP_VERSION;
  let nativeBuild = NATIVE_VERSION_CODE;
  let otaVersion = null;

  if (!Capacitor.isNativePlatform()) {
    return { nativeVersion, nativeBuild, otaVersion };
  }

  try {
    const info = await CapApp.getInfo();
    if (info?.version) nativeVersion = String(info.version);
    const parsedBuild = parseInt(info?.build, 10);
    if (Number.isFinite(parsedBuild) && parsedBuild > 0) nativeBuild = parsedBuild;
  } catch {}

  try {
    const cur = await CapacitorUpdater.current();
    const b = cur?.bundle;
    if (b && b.id !== "builtin" && b.status !== "builtin" && b.version && b.version !== "builtin") {
      otaVersion = String(b.version);
    }
  } catch {}

  useAppUpdateStore.setState({ nativeVersion, nativeBuild, otaVersion });
  return { nativeVersion, nativeBuild, otaVersion };
}

// Socket announcements can arrive while a startup or manual check is
// downloading. Compare each release against the bundle staged by its predecessor.
let pendingManifest = Promise.resolve();
function processManifest(manifest, options) {
  const update = pendingManifest.then(() => applyManifest(manifest, options));
  pendingManifest = update.catch(() => {});
  return update;
}

async function applyManifest(manifest, { silent = true } = {}) {
  if (!manifest || typeof manifest !== "object") return;
  if (!Capacitor.isNativePlatform()) {
    useAppUpdateStore.setState({
      lastCheckedAt: Date.now(),
      statusText: "Web app updates automatically on reload",
    });
    return;
  }

  const { nativeVersion, nativeBuild, otaVersion } = await readInstalledVersions();
  const state = useAppUpdateStore.getState();

  // 1. Check Native APK Update
  const apkMeta = manifest.apk;
  if (Number(apkMeta?.versionCode) > nativeBuild && typeof apkMeta.apkUrl === "string" &&
      apkMeta.apkUrl.startsWith("https://") && /^[a-f0-9]{64}$/i.test(apkMeta.sha256)) {
    const isNewerNotice = state.apkUpdate?.versionCode !== apkMeta.versionCode;
    useAppUpdateStore.setState({
      apkUpdate: apkMeta,
      dismissedApkCode: isNewerNotice ? null : state.dismissedApkCode,
      error: "",
      statusText: `Update v${apkMeta.versionName || apkMeta.versionCode} available`,
    });
  } else if (state.apkUpdate) {
    useAppUpdateStore.setState({ apkUpdate: null, dismissedApkCode: null });
  }

  // 2. Check Silent OTA Web Bundle Update
  const webMeta = manifest.web;
  const webUrl = webMeta?.bundleUrl || webMeta?.url;
  const webVersion = webMeta?.version ? String(webMeta.version) : "";
  const webChecksum = webMeta?.sha256 ? String(webMeta.sha256) : "";
  const minNative = Number(webMeta?.minNativeVersionCode || 0);

  if (
    webVersion &&
    typeof webUrl === "string" &&
    webUrl.startsWith("https://") &&
    /^[a-f0-9]{64}$/i.test(webChecksum) &&
    minNative <= nativeBuild
  ) {
    if (!state.otaDownloading && isNewerBundle(webVersion, nativeVersion, otaVersion, state.otaReadyBundle?.version)) {
      useAppUpdateStore.setState({ otaDownloading: true, otaProgress: 0, error: "" });
      let dlListener = null;
      try {
        const staged = await CapacitorUpdater.getNextBundle().catch(() => null);
        if (staged?.id && staged.id !== "builtin" && staged.status !== "error" &&
            isNewerBundle(staged.version, nativeVersion, otaVersion) &&
            !isNewerBundle(webVersion, staged.version)) {
          useAppUpdateStore.setState({
            otaDownloading: false,
            otaReadyBundle: { id: staged.id, version: staged.version },
            statusText: 'UI v' + staged.version + ' ready on restart',
          });
          return;
        }
        // Reuse if already downloaded locally
        const listed = await CapacitorUpdater.list().catch(() => ({ bundles: [] }));
        const existing = (listed?.bundles || []).find(
          (b) => b.version === webVersion && b.status === "success"
        );

        if (existing) {
          await CapacitorUpdater.next({ id: existing.id });
          useAppUpdateStore.setState({
            otaDownloading: false,
            otaReadyBundle: { id: existing.id, version: existing.version },
            statusText: `UI v${existing.version} ready on restart`,
          });
          return;
        }

        dlListener = await CapacitorUpdater.addListener("download", (ev) => {
          if (typeof ev?.percent === "number") {
            useAppUpdateStore.setState({ otaProgress: Math.min(100, Math.max(0, ev.percent)) });
          }
        });

        const downloaded = await CapacitorUpdater.download({
          url: webUrl,
          version: webVersion,
          checksum: webChecksum,
        });

        await CapacitorUpdater.next({ id: downloaded.id });
        useAppUpdateStore.setState({
          otaDownloading: false,
          otaProgress: 100,
          otaReadyBundle: { id: downloaded.id, version: downloaded.version || webVersion },
          dismissedOtaVersion: null,
          statusText: `UI v${downloaded.version || webVersion} ready`,
        });
      } catch (err) {
        useAppUpdateStore.setState({
          otaDownloading: false,
          otaProgress: 0,
          error: silent ? "" : err?.message || "Failed downloading UI update",
        });
      } finally {
        try {
          await dlListener?.remove();
        } catch {}
      }
      return;
    }
  }

  useAppUpdateStore.setState((s) => ({
    lastCheckedAt: Date.now(),
    statusText: s.apkUpdate
      ? s.statusText
      : s.otaReadyBundle
      ? `UI v${s.otaReadyBundle.version} ready`
      : "Up to date",
  }));
}

export async function checkForAppUpdates({ force = false, silent = true } = {}) {
  const now = Date.now();
  if (!force && lastAutoCheckAt && now - lastAutoCheckAt < AUTO_CHECK_COOLDOWN_MS) {
    return;
  }
  if (inFlightCheck) return inFlightCheck;

  lastAutoCheckAt = now;
  inFlightCheck = (async () => {
    useAppUpdateStore.setState({ checking: true, error: silent ? useAppUpdateStore.getState().error : "" });
    try {
      const origin = getSocketBaseUrl();
      const res = await fetch(`${origin}/api/updates/manifest`, {
        method: "GET",
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error(`Server returned ${res.status}`);
      }
      const manifest = await res.json();
      await processManifest(manifest, { silent });
      useAppUpdateStore.setState({ lastCheckedAt: Date.now() });
    } catch (err) {
      if (!silent) {
        useAppUpdateStore.setState({
          error: err?.message || "Could not check for updates",
          statusText: "Update check failed",
        });
      }
    } finally {
      useAppUpdateStore.setState({ checking: false });
      inFlightCheck = null;
    }
  })();

  return inFlightCheck;
}

export async function handleServerUpdateAnnouncement(manifest) {
  try {
    if (manifest && typeof manifest === "object") {
      await processManifest(manifest, { silent: true });
      useAppUpdateStore.setState({ lastCheckedAt: Date.now() });
    } else {
      await checkForAppUpdates({ force: true, silent: true });
    }
  } catch {}
}

export async function reloadToApplyOta() {
  const ready = useAppUpdateStore.getState().otaReadyBundle;
  if (!ready?.id || !Capacitor.isNativePlatform()) return;
  try {
    await CapacitorUpdater.set({ id: ready.id });
  } catch (err) {
    useAppUpdateStore.setState({ error: err?.message || "Could not reload update" });
  }
}

export async function installNativeApkUpdate() {
  if (!Capacitor.isNativePlatform() || !PulseBackground) return;
  const apkMeta = useAppUpdateStore.getState().apkUpdate;
  if (!apkMeta?.apkUrl) return;

  let progHandle = null;
  try {
    const perm = await PulseBackground.canRequestPackageInstalls();
    if (perm && !perm.allowed) {
      useAppUpdateStore.setState({
        permissionRequired: true,
        error: "Enable 'Install unknown apps' for Pulse Chat, then tap Install again.",
      });
      await PulseBackground.openInstallPermissionSettings();
      return;
    }

    useAppUpdateStore.setState({
      apkDownloading: true,
      apkProgress: 0,
      permissionRequired: false,
      error: "",
    });

    progHandle = await PulseBackground.addListener("apkDownloadProgress", (ev) => {
      if (typeof ev?.progress === "number") {
        useAppUpdateStore.setState({ apkProgress: Math.min(100, Math.max(0, ev.progress)) });
      }
    });

    const result = await PulseBackground.downloadAndInstallApk({
      url: apkMeta.apkUrl,
      sha256: apkMeta.sha256 || "",
      versionCode: apkMeta.versionCode,
    });

    if (result?.permissionRequired) {
      useAppUpdateStore.setState({
        apkDownloading: false,
        permissionRequired: true,
        error: "Enable 'Install unknown apps' for Pulse Chat, then tap Install again.",
      });
      await PulseBackground.openInstallPermissionSettings();
      return;
    }

    useAppUpdateStore.setState({ apkDownloading: false, apkProgress: 100 });
  } catch (err) {
    useAppUpdateStore.setState({
      apkDownloading: false,
      error: err?.message || "Failed downloading APK update",
    });
  } finally {
    try {
      await progHandle?.remove();
    } catch {}
  }
}

export async function openApkInstallPermission() {
  if (!Capacitor.isNativePlatform() || !PulseBackground) return;
  try {
    await PulseBackground.openInstallPermissionSettings();
  } catch {}
}

export function initAppUpdater() {
  if (updaterInitialized) return () => {};
  updaterInitialized = true;

  readInstalledVersions().catch(() => {});

  if (!Capacitor.isNativePlatform()) {
    return () => {};
  }

  let disposed = false;
  const bootTimer = setTimeout(() => {
    if (!disposed) checkForAppUpdates({ force: false, silent: true });
  }, 600);

  CapApp.addListener("appStateChange", async ({ isActive }) => {
    if (disposed || !isActive) return;

    // If user returned after enabling 'Install unknown apps', clear warning automatically
    if (useAppUpdateStore.getState().permissionRequired && PulseBackground) {
      try {
        const perm = await PulseBackground.canRequestPackageInstalls();
        if (perm?.allowed) {
          useAppUpdateStore.setState({ permissionRequired: false, error: "" });
        }
      } catch {}
    }

    checkForAppUpdates({ force: false, silent: true });
  })
    .then((handle) => {
      if (disposed) {
        handle?.remove?.();
      } else {
        appStateHandle = handle;
      }
    })
    .catch(() => {});

  return () => {
    disposed = true;
    clearTimeout(bootTimer);
    try {
      appStateHandle?.remove();
    } catch {}
    appStateHandle = null;
    updaterInitialized = false;
  };
}

