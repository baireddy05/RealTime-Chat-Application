import { create } from "zustand";
import { axiosInstance } from "../lib/axios";
import { io } from "socket.io-client";
import { getSocketBaseUrl } from "../lib/apiConfig";
import { syncNativeBackgroundService, stopNativeBackgroundService } from "../lib/backgroundSync";
import { normalizeLegacyBio } from "../lib/bio";
import { handleServerUpdateAnnouncement } from "../lib/appUpdater";

const stripToken = (data) => {
  if (!data || typeof data !== "object") return data;
  const { token: _token, ...user } = data;
  if (typeof user.bio === "string") {
    user.bio = normalizeLegacyBio(user.bio);
  }
  return user;
};

let visibilityHandler = null;
let lastForegroundResyncAt = 0;

const triggerForegroundResync = (force = false) => {
  const now = Date.now();
  if (!force && now - lastForegroundResyncAt < 1000) return;
  lastForegroundResyncAt = now;
  import("./useChatStore").then(({ useChatStore }) => {
    const cs = useChatStore.getState();
    cs.resyncCurrentChat?.();
    cs.getUsers?.();
    cs.getRooms?.();
    cs.getChannels?.();
    // Converge anything whose live event was missed while hidden:
    // stars/labels/pins/preferences/Saved Messages are self-synced live, this is the backstop.
    cs.getLabels?.();
    cs.refreshMySyncState?.();
  }).catch(() => {});
  import("./useFriendStore").then(({ useFriendStore }) => {
    useFriendStore.getState().getFriends?.();
  }).catch(() => {});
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
        try {
          localStorage.setItem("pulse-token", res.data.token);
        } catch {}
      }
      set({ authUser: stripToken(res.data) });
      get().connectSocket();
      syncNativeBackgroundService(res.data._id || res.data.id);
      // Best-effort: (re)register push transports if permission was granted
      import("../lib/push").then(({ ensurePushTransports }) => ensurePushTransports().catch(() => {}));
    } catch (error) {
      // Only discard saved token when the server explicitly rejects it; keep it across transient offline errors.
      const status = error?.response?.status;
      if (status === 401 || status === 403) {
        try {
          localStorage.removeItem("pulse-token");
        } catch {}
      }
      get().disconnectSocket();
      set({ authUser: null });
    } finally {
      set({ isCheckingAuth: false });
    }
  },

  signup: async (data) => {
    set({ isSigningUp: true });
    try {
      const res = await axiosInstance.post("/auth/signup", data);
      if (res.data.token) {
        try {
          localStorage.setItem("pulse-token", res.data.token);
        } catch {}
      }
      set({ authUser: stripToken(res.data) });
      get().connectSocket();
      syncNativeBackgroundService(res.data._id || res.data.id);
      import("../lib/push").then(({ ensurePushTransports }) => ensurePushTransports().catch(() => {}));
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
        try {
          localStorage.setItem("pulse-token", res.data.token);
        } catch {}
      }
      set({ authUser: stripToken(res.data) });
      get().connectSocket();
      syncNativeBackgroundService(res.data._id || res.data.id);
      import("../lib/push").then(({ ensurePushTransports }) => ensurePushTransports().catch(() => {}));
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
    const logoutId = Date.now();
    try {
      await axiosInstance.post("/auth/logout");
    } catch (error) {
      console.error(error.response?.data?.message || "Logout failed");
    } finally {
      try {
        localStorage.removeItem("pulse-token");
      } catch {}
      // Capture id to avoid a fast re-login being wiped by this stale logout.
      const currentUserAtLogout = get().authUser;
      set({ authUser: null });
      get().disconnectSocket();
      stopNativeBackgroundService();
      // Stop push delivery to this device (best effort, never blocks logout)
      import("../lib/push").then(({ disablePushTransports }) => disablePushTransports().catch(() => {}));
      // Clear chat + friend + call state so next login starts fresh — only if still logged out.
      try {
        const { useChatStore } = await import("./useChatStore");
        if (get().authUser === null) {
          useChatStore.setState({
            selectedChat: null,
            messages: [],
            users: [],
            rooms: [],
            channels: [],
            publicChannels: [],
            networkStatuses: [],
            myStatuses: [],
            starredMessages: [],
            reminders: [],
            scheduledMessages: [],
            unreadCounts: {},
            lastMessages: {},
            typingUsers: {},
            joinRequestPing: null,
            replyingTo: null,
            editingMessage: null,
            forwardingMessage: null,
            activeThreadMessage: null,
            threadReplies: [],
            isThreadOpen: false,
            unlockedChats: [],
          });
        }
      } catch {}
      try {
        const { useFriendStore } = await import("./useFriendStore");
        if (get().authUser === null) {
          useFriendStore.setState({
            friends: [],
            incomingRequests: [],
            outgoingRequests: [],
            searchResults: [],
          });
        }
      } catch {}
      try {
        const { useCallStore } = await import("./useCallStore");
        if (get().authUser === null) useCallStore.getState().cleanupCall?.();
      } catch {}
      try {
        const { useGroupCallStore } = await import("./useGroupCallStore");
        if (get().authUser === null) useGroupCallStore.getState().leaveGroupCall?.();
      } catch {}
      void logoutId;
      void currentUserAtLogout;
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
      if (socket.connected) return;
      try {
        socket.removeAllListeners();
        socket.disconnect();
      } catch {}
      set({ socket: null });
    }

    let token = null;
    try {
      token = localStorage.getItem("pulse-token");
    } catch {}
    const newSocket = io(getSocketBaseUrl(), {
      withCredentials: true,
      auth: { token },
    });
    
    newSocket.connect();
    set({ socket: newSocket });

    newSocket.on("getOnlineUsers", (userIds) => {
      set({ onlineUsers: (userIds || []).map((id) => id?.toString()) });
    });

    newSocket.on("app:update-available", (manifest) => {
      handleServerUpdateAnnouncement(manifest);
    });

    newSocket.on("connect", () => {
      newSocket.emit("userVisibilityChange", { isHidden: document.hidden });
    });

    if (visibilityHandler) {
      document.removeEventListener("visibilitychange", visibilityHandler);
      window.removeEventListener("focus", visibilityHandler);
    }
    visibilityHandler = () => {
      if (newSocket.connected) {
        newSocket.emit("userVisibilityChange", { isHidden: document.hidden });
      }
      if (!document.hidden) {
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
    }
  },
}));

// Global 401 handler (dispatched from lib/axios.js to avoid a static+dynamic import cycle)
if (typeof window !== "undefined" && !window.__pulseUnauthorizedWired) {
  window.__pulseUnauthorizedWired = true;
  window.addEventListener("pulse:unauthorized", () => {
    try {
      useAuthStore.setState({ authUser: null });
      useAuthStore.getState().disconnectSocket?.();
    } catch {}
  });
}
