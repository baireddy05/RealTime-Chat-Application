import { Capacitor } from "@capacitor/core";
import { Download, RefreshCw, ShieldAlert, X, Sparkles } from "lucide-react";
import {
  useAppUpdateStore,
  installNativeApkUpdate,
  openApkInstallPermission,
  reloadToApplyOta,
} from "../lib/appUpdater";

export default function AppUpdateBanner() {
  const apkUpdate = useAppUpdateStore((s) => s.apkUpdate);
  const apkDownloading = useAppUpdateStore((s) => s.apkDownloading);
  const apkProgress = useAppUpdateStore((s) => s.apkProgress);
  const permissionRequired = useAppUpdateStore((s) => s.permissionRequired);
  const dismissedApkCode = useAppUpdateStore((s) => s.dismissedApkCode);
  const otaReadyBundle = useAppUpdateStore((s) => s.otaReadyBundle);
  const dismissedOtaVersion = useAppUpdateStore((s) => s.dismissedOtaVersion);
  const error = useAppUpdateStore((s) => s.error);
  const dismissApkBanner = useAppUpdateStore((s) => s.dismissApkBanner);
  const dismissOtaBanner = useAppUpdateStore((s) => s.dismissOtaBanner);

  if (!Capacitor.isNativePlatform()) return null;

  const showApk = Boolean(apkUpdate && dismissedApkCode !== apkUpdate.versionCode);
  const showOta = Boolean(!showApk && otaReadyBundle && dismissedOtaVersion !== otaReadyBundle.version);

  if (!showApk && !showOta) return null;

  if (showApk) {
    return (
      <div className="update-notice fixed top-[max(0.75rem,env(safe-area-inset-top))] left-3 right-3 sm:left-auto sm:right-5 sm:w-[360px] z-[95] animate-slideDown select-none">
        <div className="rounded-2xl bg-[var(--glass-heavy-opaque)] border border-accent-primary/35 shadow-2xl p-3.5 text-zinc-900 dark:text-white space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-accent-primary/15 text-accent-primary flex items-center justify-center shrink-0 mt-0.5">
                {permissionRequired ? <ShieldAlert size={16} /> : <Download size={16} />}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold leading-tight">
                  Pulse Update v{apkUpdate.versionName || apkUpdate.versionCode}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 line-clamp-2">
                  {error || apkUpdate.notes || "A new native Android version is ready to install."}
                </p>
              </div>
            </div>
            {!apkDownloading && (
              <button
                type="button"
                onClick={dismissApkBanner}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                title="Later"
               aria-label="Later">
                <X size={14} />
              </button>
            )}
          </div>

          {apkDownloading && (
            <div className="space-y-1">
              <div className="w-full h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-accent-primary origin-left transition-transform duration-150"
                  style={{ transform: `scaleX(${Math.max(4, apkProgress) / 100})` }}
                />
              </div>
              <p className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400 text-right">
                Downloading APK... {apkProgress}%
              </p>
            </div>
          )}

          {!apkDownloading && (
            <div className="flex items-center justify-end gap-2">
              {permissionRequired ? (
                <>
                  <button
                    type="button"
                    onClick={openApkInstallPermission}
                    className="px-3 py-1.5 rounded-xl text-[11px] font-semibold bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30 active:scale-95 transition-transform"
                  >
                    Allow Installs
                  </button>
                  <button
                    type="button"
                    onClick={installNativeApkUpdate}
                    className="px-3.5 py-1.5 rounded-xl text-[11px] font-bold bg-[var(--mobile-action)] text-white active:scale-95 transition-transform"
                  >
                    Retry Install
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={installNativeApkUpdate}
                  className="px-3.5 py-1.5 rounded-xl text-[11px] font-bold bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 shadow-sm active:scale-95 transition-transform"
                >
                  Download & Update
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="update-notice fixed top-[max(0.75rem,env(safe-area-inset-top))] left-3 right-3 sm:left-auto sm:right-5 sm:w-[340px] z-[95] animate-slideDown select-none">
      <div className="rounded-2xl bg-[var(--glass-heavy-opaque)] border border-emerald-500/35 shadow-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-zinc-900 dark:text-white">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
            <Sparkles size={14} />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold truncate">Update ready</p>
            <p className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
              v{otaReadyBundle.version} on restart
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={reloadToApplyOta}
            className="px-2.5 py-1.5 rounded-xl bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1 active:scale-95 transition-transform"
          >
            <RefreshCw size={11} />
            <span>Restart</span>
          </button>
          <button
            type="button"
            onClick={dismissOtaBanner}
            className="p-1 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
            title="Apply next time"
           aria-label="Apply next time">
            <X size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
