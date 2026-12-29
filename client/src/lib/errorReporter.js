import { Capacitor } from "@capacitor/core";
import { getApiBaseUrl } from "./apiConfig.js";
import { APP_VERSION } from "./appVersion.js";

const MAX_REPORTS_PER_SESSION = 5;
const IGNORED_PATTERN = /ResizeObserver loop|Script error\.?|AbortError/i;
const sentKeys = new Set();

export function shouldReportClientError(message) {
  if (typeof message !== "string" || !message.trim()) return false;
  if (IGNORED_PATTERN.test(message)) return false;
  if (sentKeys.size >= MAX_REPORTS_PER_SESSION) return false;
  const key = message.trim().slice(0, 120);
  if (sentKeys.has(key)) return false;
  sentKeys.add(key);
  return true;
}

export function resetClientErrorReporterForTest() {
  sentKeys.clear();
}

export function reportClientError(error, context = "") {
  try {
    if (import.meta.env?.DEV) return;
    const raw = error instanceof Error ? error.message : String(error ?? "");
    const message = (context ? `[${context}] ${raw}` : raw).slice(0, 300);
    if (!shouldReportClientError(message)) return;
    const base = getApiBaseUrl();
    const payload = JSON.stringify({
      message,
      path: typeof window !== "undefined" ? window.location.pathname.slice(0, 160) : "",
      version: APP_VERSION,
      platform: Capacitor.isNativePlatform() ? Capacitor.getPlatform() : "web",
    });
    if (typeof fetch === "function") {
      fetch(`${base}/client-errors`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        keepalive: true,
      }).catch(() => {});
    }
  } catch {}
}

export function installGlobalErrorReporter() {
  if (typeof window === "undefined" || window.__pulseErrorReporterInstalled) return;
  window.__pulseErrorReporterInstalled = true;
  window.addEventListener("error", (event) => {
    reportClientError(event?.error || event?.message, "window.error");
  });
  window.addEventListener("unhandledrejection", (event) => {
    reportClientError(event?.reason, "unhandledrejection");
  });
}
