import { ensurePushTransports, disablePushTransports } from "../lib/push";
import { useFriendStore } from "./useFriendStore";
import { useCallStore } from "./useCallStore";
import { useGroupCallStore } from "./useGroupCallStore";
import { useChatStore } from "./useChatStore";
import { create } from "zustand";
import { axiosInstance } from "../lib/axios";
import { safeStorageGet, safeStorageRemove, safeStorageSet } from "../lib/storage";
import { io } from "socket.io-client";
import { getSocketBaseUrl } from "../lib/apiConfig";
import { syncNativeBackgroundService, stopNativeBackgroundService } from "../lib/backgroundSync";
import { normalizeLegacyBio } from "../lib/bio";
import { handleServerUpdateAnnouncement } from "../lib/appUpdater";
import { registerMyE2eeDevice, clearE2eeClientState } from "../lib/e2eeClient";

const stripToken = (data) => {
  if (!data || typeof data !== "object") return data;
  const { token: _token, ...user } = data;
  if (typeof user.bio === "string") {
    user.bio = normalizeLegacyBio(user.bio);
  }
  return user;
};

let visibilityHandler = null;
let lastVisibilityHidden = null;
let lastForegroundResyncAt = 0;

const triggerForegroundResync = (force = false) => {
  const now = Date.now();
  if (!force && now - lastForegroundResyncAt < 8000) return;
  lastForegroundResyncAt = now;
  const cs = useChatStore.getState();
  cs.resyncCurrentChat();
  cs.getUsers();
  cs.getRooms();
  cs.getChannels();
  cs.getLabels();
  cs.refreshMySyncState();
  useFriendStore.getState().getFriends?.();
};

export const useAuthStore = create((set, get) => ({
  authUser: null,
  isCheckingAuth: true,
  isLoggingIn: false,
  isSigningUp: false,
  onlineUsers: [],
  socket: null,

  checkAuth: async () => {
    try {
      const res = await axiosInstance.get("/auth/check", { timeout: 8000 });
      if (res.data.token) {
        safeStorageSet("pulse-token", res.data.token);
      }
      set({ authUser: stripToken(res.data) });
      useChatStore.getState().loadDrafts(res.data._id, true);
      get().connectSocket();
      syncNativeBackgroundService(res.data._id || res.data.id);
      registerMyE2eeDevice(res.data._id || res.data.id).catch(() => {});
      // Best-effort: (re)register push transports if permission was granted
      ensurePushTransports().catch((err) => {
        if (import.meta.env.DEV) console.warn("[Push] Background registration failed:", err);
      });
    } catch (error) {
      // Only discard saved token when the server explicitly rejects it; keep it across transient offline errors.
      const status = error?.response?.status;
      if (status === 401 || status === 403) {
        safeStorageRemove("pulse-token");
      }
      const signedIn = !!get().authUser;
      get().disconnectSocket();
      set({ authUser: null });
      if (signedIn) clearConversationState();
    } finally {
      set({ isCheckingAuth: false });
    }
  },

  signup: async (data) => {
    set({ isSigningUp: true });
    try {
      const res = await axiosInstance.post("/auth/signup", data);
      if (res.data.token) {
        safeStorageSet("pulse-token", res.data.token);
      }
      set({ authUser: stripToken(res.data) });
      useChatStore.getState().loadDrafts(res.data._id);
      get().connectSocket();
      syncNativeBackgroundService(res.data._id || res.data.id);
      registerMyE2eeDevice(res.data._id || res.data.id).catch(() => {});
      ensurePushTransports().catch((err) => {
        if (import.meta.env.DEV) console.warn("[Push] Signup registration failed:", err);
      });
      return true;
    } catch (error) {
      console.error(error.response?.data?.message || "Signup failed");
      throw error;
    } finally {
      set({ isSigningUp: false });
    }
  },

  login: async (data) => {
    set({ isLoggingIn: true });
    try {
      const res = await axiosInstance.post("/auth/login", data);
      if (res.data.token) {
        safeStorageSet("pulse-token", res.data.token);
      }
      set({ authUser: stripToken(res.data) });
      useChatStore.getState().loadDrafts(res.data._id);
      get().connectSocket();
      syncNativeBackgroundService(res.data._id || res.data.id);
      registerMyE2eeDevice(res.data._id || res.data.id).catch(() => {});
      ensurePushTransports().catch((err) => {
        if (import.meta.env.DEV) console.warn("[Push] Login registration failed:", err);
      });
      return true;
    } catch (error) {
      console.error(error.response?.data?.message || "Login failed");
      throw error;
    } finally {
      set({ isLoggingIn: false });
    }
  },

  requestPasswordResetOtp: async (identifier) => {
    try {
      const res = await axiosInstance.post("/auth/forgot-password", { identifier });
      return res.data;
    } catch (error) {
      console.error(error.response?.data?.message || "Failed to send reset OTP");
      throw error;
    }
  },

  verifyPasswordResetOtp: async (email, otp) => {
    try {
      const res = await axiosInstance.post("/auth/verify-otp", { email, otp });
      return res.data;
    } catch (error) {
      console.error(error.response?.data?.message || "OTP verification failed");
      throw error;
    }
  },

  resetPasswordWithOtp: async (email, otp, newPassword) => {
    try {
      const res = await axiosInstance.post("/auth/reset-password", { email, otp, newPassword });
      return res.data;
    } catch (error) {
      console.error(error.response?.data?.message || "Password reset failed");
      throw error;
    }
  },

  logout: async () => {
    // Unregister while both cookie and bearer credentials are still valid.
    try {
      await disablePushTransports();
    } catch {}
    try {
      await axiosInstance.post("/auth/logout");
    } catch (error) {
      console.error(error.response?.data?.message || "Logout failed");
    } finally {
      safeStorageRemove("pulse-token");
      set({ authUser: null });
      get().disconnectSocket();
      stopNativeBackgroundService();
      clearConversationState();
    }
  },

  updateProfile: async (profileData) => {
    try {
      const res = await axiosInstance.put("/auth/update-profile", profileData);
      set({ authUser: stripToken(res.data) });
      return { success: true, data: res.data };
    } catch (error) {
      console.error("Update profile failed", error);
      return { success: false, message: error.response?.data?.message || "Failed to update profile" };
    }
  },

  connectSocket: () => {
    const { authUser, socket } = get();
    if (!authUser) return;
    // Reuse healthy socket; tear down stale/disconnected one before creating a new one.
    if (socket) {
      if (socket.connected || socket.active) return;
      try {
        socket.removeAllListeners();
        socket.disconnect();
      } catch {}
      set({ socket: null });
    }

    const token = safeStorageGet("pulse-token");
    const newSocket = io(getSocketBaseUrl(), {
      autoConnect: false,
      withCredentials: true,
      auth: { token },
    });
    
    // Incoming calls can be replayed before the lazy HomePage chunk has mounted.
    useCallStore.getState().initSocketListeners(newSocket);
    useGroupCallStore.getState().initSocketListeners(newSocket);
    set({ socket: newSocket });

    newSocket.on("getOnlineUsers", (userIds) => {
      set({ onlineUsers: (userIds || []).map((id) => id?.toString()) });
    });

    newSocket.on("app:update-available", (manifest) => {
      handleServerUpdateAnnouncement(manifest);
    });

    newSocket.on("disconnect", () => {
      const call = useCallStore.getState();
      if (call.activeSocket !== newSocket) return;
      // The server cancels outgoing rings and replays only still-pending incoming calls.
      // Connected media can survive a brief signaling interruption.
      if (call.callState === "incoming") call.cleanupCall();
      if (call.callState === "calling") {
        call.finishCallWithBanner({ title: "Connection lost", subtitle: "Please try again", tone: "warning" });
      }
    });

    newSocket.on("connect", () => {
      useGroupCallStore.getState().rejoin();
      newSocket.emit("userVisibilityChange", { isHidden: document.hidden });
    });

    newSocket.connect();
    if (visibilityHandler) {
      document.removeEventListener("visibilitychange", visibilityHandler);
      window.removeEventListener("focus", visibilityHandler);
    }
    lastVisibilityHidden = document.hidden;
    visibilityHandler = () => {
      const hidden = document.hidden;
      if (newSocket.connected && hidden !== lastVisibilityHidden) {
        lastVisibilityHidden = hidden;
        newSocket.emit("userVisibilityChange", { isHidden: hidden });
      }
      if (!hidden) {
        triggerForegroundResync();
      }
    };
    document.addEventListener("visibilitychange", visibilityHandler);
    window.addEventListener("focus", visibilityHandler);
  },

  resyncAppState: (force = false) => {
    const s = get().socket;
    const isHidden = typeof document !== "undefined" ? document.hidden : false;
    if (s?.connected) {
      s.emit("userVisibilityChange", { isHidden });
    }
    if (!isHidden) {
      triggerForegroundResync(force);
    }
  },

  disconnectSocket: () => {
    const s = get().socket;
    if (s) {
      try {
        s.removeAllListeners();
      } catch {}
      try {
        s.disconnect();
      } catch {}
      set({ socket: null, onlineUsers: [] });
    }
    if (visibilityHandler) {
      try {
        document.removeEventListener("visibilitychange", visibilityHandler);
        window.removeEventListener("focus", visibilityHandler);
      } catch {}
      visibilityHandler = null;
      lastVisibilityHidden = null;
    }
  },
}));

function clearConversationState() {
  useCallStore.getState().cleanupCall();
  useGroupCallStore.getState().leaveGroupCall();
  useCallStore.setState(useCallStore.getInitialState(), true);
  useGroupCallStore.setState(useGroupCallStore.getInitialState(), true);
  useChatStore.getState().setSelectedChat(null);
  const chat = useChatStore.getState();
  chat.endWatch(chat.liveShare?.messageId);
  chat.clearTypingTimers?.();
  useChatStore.setState(useChatStore.getInitialState(), true);
  useFriendStore.setState(useFriendStore.getInitialState(), true);
  clearE2eeClientState();
}

// Global 401 handler (dispatched from lib/axios.js to avoid a static+dynamic import cycle)
if (typeof window !== "undefined" && !window.__pulseUnauthorizedWired) {
  window.__pulseUnauthorizedWired = true;
  window.addEventListener("pulse:unauthorized", () => {
    try {
      useAuthStore.setState({ authUser: null });
      useAuthStore.getState().disconnectSocket?.();
      stopNativeBackgroundService();
      clearConversationState();
    } catch {}
  });
}
