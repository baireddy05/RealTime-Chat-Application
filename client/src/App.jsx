import { Suspense, useEffect } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { useAuthStore } from "./store/useAuthStore";
import { useChatStore } from "./store/useChatStore";
import { Loader } from "lucide-react";
import { lazyWithRetry, preloadLazyComponents } from "./lib/lazyWithRetry";
import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";
import { SplashScreen } from "@capacitor/splash-screen";
import { App as CapApp } from "@capacitor/app";
import { notificationManager } from "./lib/notification";
import { syncNativeBackgroundService, getPendingNativeChat, clearPendingNativeChat } from "./lib/backgroundSync";
import { ensurePushTransports } from "./lib/push";
import { initAppUpdater, notifyNativeAppReadyImmediate } from "./lib/appUpdater";
import AppUpdateBanner from "./components/AppUpdateBanner";
import ErrorBoundary from "./components/ErrorBoundary";

function SafeRoute({ children }) {
  useEffect(() => {
    // Only confirm native OTA readiness after the destination route renders
    // without throwing, preserving automatic rollback on any broken bundle.
    const raf = requestAnimationFrame(() => {
      notifyNativeAppReadyImmediate();
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  return children;
}

// Lazy load pages to drastically reduce the initial JS bundle size
const HomePage = lazyWithRetry(() => import("./pages/HomePage"));
const SignUpPage = lazyWithRetry(() => import("./pages/SignUpPage"));
const LoginPage = lazyWithRetry(() => import("./pages/LoginPage"));
const WelcomePage = lazyWithRetry(() => import("./pages/WelcomePage"));
const ForgotPasswordPage = lazyWithRetry(() => import("./pages/ForgotPasswordPage"));

function App() {
  const { authUser, checkAuth, isCheckingAuth } = useAuthStore();

  useEffect(() => {
    if (Capacitor.isNativePlatform()) {
      StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
      StatusBar.setBackgroundColor({ color: "#00000000" }).catch(() => {});
      StatusBar.setOverlaysWebView({ overlay: true }).catch(() => {});
      SplashScreen.hide().catch(() => {});
      notificationManager.initNative().then(() => {
        notificationManager.requestPermission().catch(() => {});
      }).catch(() => {});

      const sub = CapApp.addListener("appStateChange", ({ isActive }) => {
        if (isActive && useAuthStore.getState().authUser) {
          useAuthStore.getState().connectSocket();
          useAuthStore.getState().resyncAppState?.();
          // Check if notification or deep link opened the app while in background
          getPendingNativeChat().then((pending) => {
            if (pending && pending.chatId) {
              useChatStore.getState().openChatById(pending.chatId, pending.chatType || "user", pending);
              clearPendingNativeChat().catch(() => {});
            }
          }).catch(() => {});
        }
      });

      const urlSub = CapApp.addListener("appUrlOpen", (data) => {
        try {
          const urlStr = data?.url || "";
          if (urlStr.startsWith("pulse://chat/")) {
            const raw = urlStr.replace("pulse://chat/", "");
            const parts = raw.split("/");
            const chatType = parts[0] || "user";
            let rawChatId = parts[1] || "";
            let senderName = "";
            if (rawChatId.includes("?")) {
              const qIdx = rawChatId.indexOf("?");
              const q = new URLSearchParams(rawChatId.substring(qIdx));
              senderName = q.get("senderName") || "";
              rawChatId = rawChatId.substring(0, qIdx);
            }
            if (rawChatId) {
              useChatStore.getState().openChatById(rawChatId, chatType, { senderName });
            }
          } else if (urlStr.startsWith("pulse://call/")) {
            const callerId = urlStr.replace("pulse://call/", "").split("?")[0];
            if (callerId) {
              useChatStore.getState().openChatById(callerId, "user");
            }
          }
        } catch {}
      });

      return () => {
        sub.then((h) => h.remove()).catch(() => {});
        urlSub.then((h) => h.remove()).catch(() => {});
      };
    }
  }, []);

  useEffect(() => {
    if (authUser && Capacitor.isNativePlatform()) {
      notificationManager.requestPermission().catch(() => {});
      ensurePushTransports().catch(() => {});
      syncNativeBackgroundService(authUser._id || authUser.id).catch(() => {});

      // On cold boot when authentication finishes, open pending notification chat if present
      getPendingNativeChat().then((pending) => {
        if (pending && pending.chatId) {
          useChatStore.getState().openChatById(pending.chatId, pending.chatType || "user", pending);
          clearPendingNativeChat().catch(() => {});
        }
      }).catch(() => {});
    }
  }, [authUser]);

  // Handle web push notification clicks when app window is already open
  useEffect(() => {
    if (!authUser || typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return undefined;
    }
    const onSwMessage = (event) => {
      const msg = event?.data;
      if (msg?.type !== "pulse:push-open") return;
      if (msg?.data?.chatId) {
        useChatStore.getState().openChatById(
          msg.data.chatId,
          msg.data.chatType || "user",
          msg.data
        );
      } else if (msg?.data?.callerId) {
        useChatStore.getState().openChatById(
          msg.data.callerId,
          "user",
          msg.data
        );
      } else if (msg?.url) {
        try {
          const parsed = new URL(msg.url, window.location.origin);
          const chat = parsed.searchParams.get("chat");
          if (chat && chat.includes(":")) {
            const idx = chat.indexOf(":");
            const chatId = chat.slice(idx + 1);
            if (chatId) {
              useChatStore.getState().openChatById(
                chatId,
                chat.slice(0, idx) || "user",
                msg?.data || {}
              );
            }
          } else {
            const callFrom = parsed.searchParams.get("callFrom");
            if (callFrom) {
              useChatStore.getState().openChatById(callFrom, "user", msg?.data || {});
            }
          }
        } catch {}
      }
    };
    navigator.serviceWorker.addEventListener("message", onSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener("message", onSwMessage);
    };
  }, [authUser]);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    const cleanup = initAppUpdater();
    return cleanup;
  }, []);

  useEffect(() => {
    if (authUser || isCheckingAuth) return;
    // Warm up auth route chunks immediately when unauthenticated so Sign In / Create Account open instantaneously
    preloadLazyComponents([LoginPage, SignUpPage, ForgotPasswordPage]);
  }, [authUser, isCheckingAuth]);

  if (isCheckingAuth && !authUser)
    return (
      <div className="flex items-center justify-center h-full apple-ambient-bg">
        <Loader className="size-8 animate-spin text-palette-mint" />
      </div>
    );

  return (
    <div className="h-full apple-ambient-bg flex flex-col overflow-hidden no-focus-scroll">
      <AppUpdateBanner />
      <ErrorBoundary>
        <Suspense fallback={<div className="flex items-center justify-center h-full"><Loader className="size-8 animate-spin text-palette-mint" /></div>}>
          <Routes>
            <Route path="/" element={authUser ? <SafeRoute><HomePage /></SafeRoute> : <Navigate to="/welcome" replace />} />
            <Route path="/welcome" element={!authUser ? <SafeRoute><WelcomePage /></SafeRoute> : <Navigate to="/" replace />} />
            <Route path="/signup" element={!authUser ? <SafeRoute><SignUpPage /></SafeRoute> : <Navigate to="/" replace />} />
            <Route path="/login" element={!authUser ? <SafeRoute><LoginPage /></SafeRoute> : <Navigate to="/" replace />} />
            <Route path="/forgot-password" element={!authUser ? <SafeRoute><ForgotPasswordPage /></SafeRoute> : <Navigate to="/" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}

export default App;
