import { watchLiveLocation } from "../lib/liveLocation";
import { showNotice } from "../lib/prompts";
import { scrollBehavior } from "../lib/motion";
import { create } from "zustand";
import { axiosInstance } from "../lib/axios";
import { useAuthStore } from "./useAuthStore";
import { useFriendStore } from "./useFriendStore";
import { soundManager } from "../lib/sound";
import { notificationManager } from "../lib/notification";
import { setActiveNativeChat } from "../lib/backgroundSync";
import {
  encryptMessage,
  decryptMessage,
  isEncryptedMessage,
  getConversationKey,
} from "../lib/crypto";
import { imageSnippet } from "../lib/attachments";
import { normalizeKeystrokeAnimation } from "../lib/keystrokeAnimations";
import { normalizeTypingHapticsMode } from "../lib/haptics";
import { markMessageTickJustSent } from "../lib/tickState";
import {
  idStr,
  clearUnreadCount,
  mergeIdList,
  mergeReceiptEntries,
  mergeLastMessage,
  haveConversationMessagesChanged,
  reconcileHistory,
  confirmMessage,
  patchLastMessagesById,
  toggleReactionList,
} from "../lib/messageSync";

// Typing-indicator TTL timers (module scope: survives re-subscribes so a
// lost `stopTyping` can never leave a permanent ghost "typing..." badge).
const typingTimers = {};
const reactionRequestSeq = new Map();

const storyClock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const storyTime = value => {
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? "" : storyClock.format(time);
};

// Decrypt a single message doc with the key of ITS OWN conversation
// (not the currently open chat) — used for starred messages & reminders.
const decryptMessageDoc = async (m, authUserId) => {
  if (!m || (!m.isEncrypted && !isEncryptedMessage(m.text))) return m;
  try {
    let key = null;
    const roomIdStr = (m.roomId?._id || m.roomId)?.toString();
    if (roomIdStr) {
      key = `pulse-room-key-${roomIdStr}`;
    } else {
      const senderStr = (m.senderId?._id || m.senderId)?.toString();
      const receiverStr = (m.receiverId?._id || m.receiverId)?.toString();
      const otherId = senderStr === String(authUserId) ? receiverStr : senderStr;
      if (otherId) {
        const ids = [String(authUserId), String(otherId)].sort();
        key = `pulse-dm-key-${ids[0]}-${ids[1]}`;
      }
    }
    if (!key) return m;
    const dec = await decryptMessage(m.text, key);
    return { ...m, decryptedText: dec };
  } catch {
    return m;
  }
};

const sendKeyFor = chat => `sending:${chat.type}:${chat.id}`;
export const isSendingToSelectedChat = state =>
  Boolean(state.selectedChat && state[sendKeyFor(state.selectedChat)]);

// Text sends can be composed back-to-back. Keep attachment and scheduled
// actions exclusive until their send completes.
export const isComposerBusy = state =>
  Boolean(state.selectedChat && state[sendKeyFor(state.selectedChat)]?.blocking);

let historyRequest = 0;

export const useChatStore = create((set, get) => ({
  messages: [],
  users: [],
  rooms: [],
  joinRequestPing: null, // { roomId, at } — nudges GroupInfoModal to refetch requests
  selectedChat: null, // { id: string, type: 'user' | 'room', name: string, members?: [], description?: string }
  typingUsers: {}, // { [chatId]: [username1, username2] }
  isUsersLoading: false,
  isRoomsLoading: false,
  isMessagesLoading: false,
  soundMuted: soundManager.isMuted(),
  toggleSound: () => {
    const next = soundManager.toggleMuted();
    set({ soundMuted: next });
  },

  // 8 Enhanced Features state
  unreadCounts: {}, // { [chatId]: number }
  lastMessages: {}, // { [chatId]: messageObj }
  drafts: {},
  // If another draft owns the field, keep failed text separate for manual
  // recovery. Never sync it to other devices or send it automatically.
  unsentTexts: {},
  keepUnsentText: (id, text) => set(({ unsentTexts }) => ({
    unsentTexts: { ...unsentTexts, [id]: [...(unsentTexts[id] || []), text] },
  })),
  clearUnsentText: id => set(({ unsentTexts }) => ({
    unsentTexts: { ...unsentTexts, [id]: unsentTexts[id]?.slice(1) },
  })),
  loadDrafts: (userId, migrateLegacy = false) => {
    let drafts = {};
    try {
      const key = "pulse-chat-drafts:" + userId;
      const saved = localStorage.getItem(key);
      const legacy = migrateLegacy && !saved ? localStorage.getItem("pulse-chat-drafts") : null;
      drafts = JSON.parse(saved || legacy || "{}") || {};
      if (legacy) {
        localStorage.setItem(key, legacy);
        localStorage.removeItem("pulse-chat-drafts");
      }
    } catch {}
    set({ drafts, unsentTexts: {} });
  },
  archivedChats: (() => {
    try {
      return JSON.parse(localStorage.getItem("pulse-archived-chats") || "[]");
    } catch {
      return [];
    }
  })(), // [chatId]
  disappearingTimer: null, // null, 5, 60, 3600, 86400 (seconds)
  scheduledMessages: [],
  networkStatuses: [],
  myStatuses: [],
  isScheduledOpen: false,
  isChatThemeOpen: false,
  isSettingsOpen: false,
  // Primary tabs shared by mobile bottom nav and desktop activity rail
  // (Chats / Updates / Groups / Calls). The sidebar pager follows this.
  mobileTab: "chats",
  setMobileTab: (tab) => set({ mobileTab: tab }),
  backgroundAnimationsEnabled: (() => {
    try {
      const v = localStorage.getItem("pulse_bg_animations_enabled");
      return v !== null ? JSON.parse(v) : true;
    } catch {
      return true;
    }
  })(),
  typingShockwavesEnabled: (() => {
    try {
      const v = localStorage.getItem("pulse_typing_shockwaves_enabled");
      return v !== null ? JSON.parse(v) : true;
    } catch {
      return true;
    }
  })(),
  typingAnimationStyle: (() => {
    try {
      return normalizeKeystrokeAnimation(localStorage.getItem("pulse_typing_animation_style"));
    } catch {
      return "ripple";
    }
  })(),
  typingHapticsMode: (() => {
    try {
      return normalizeTypingHapticsMode(localStorage.getItem("pulse_typing_haptics_mode"));
    } catch {
      return "off";
    }
  })(),
  chatThemes: (() => {
    try {
      return JSON.parse(localStorage.getItem("pulse-chat-themes") || "{}");
    } catch {
      return {};
    }
  })(),
  globalChatTheme: (() => {
    try {
      const saved = localStorage.getItem("pulse-global-chat-theme");
      if (saved) {
        return saved.startsWith("{") ? JSON.parse(saved) : saved;
      }
    } catch {}
    return "default";
  })(),

  setDisappearingTimer: (seconds) => set({ disappearingTimer: seconds }),

  // Pull my own prefs/pins so a device that was offline converges with the
  // server (backstop for any live self-sync event missed while away).
  refreshMySyncState: async () => {
    try {
      const res = await axiosInstance.get("/chat/sync-state");
      const prefs = res.data?.chatPreferences || {};
      const pinnedChats = Array.isArray(res.data?.pinnedChats) ? res.data.pinnedChats : null;
      const authState = useAuthStore.getState();
      const myIdStr = idStr(authState?.authUser?._id);
      const rawSelfLast = res.data?.selfLastMessage;
      const decSelfLast =
        rawSelfLast && myIdStr ? await decryptMessageDoc(rawSelfLast, myIdStr) : rawSelfLast;

      if (authState?.authUser) {
        useAuthStore.setState({
          authUser: {
            ...authState.authUser,
            chatPreferences: { ...(authState.authUser.chatPreferences || {}), ...prefs },
            ...(pinnedChats ? { pinnedChats } : {}),
          },
        });
      }
      // Reconcile archived flags, per-chat themes, and Saved Messages lastMessage from server truth.
      set((state) => {
        const archived = Object.entries(prefs)
          .filter(([, p]) => p && p.archived)
          .map(([id]) => id);
        let changed = false;
        const cur = new Set(state.archivedChats || []);
        const srv = new Set([...cur, ...archived]);
        for (const [id, p] of Object.entries(prefs)) {
          if (p && !p.archived && srv.has(id) && !archived.includes(id)) {
            // Server says unarchived but local lists it: drop it only if the
            // server actually knows this chat (has any pref object for it).
            srv.delete(id);
            changed = true;
          }
        }
        const nextThemes = { ...(state.chatThemes || {}) };
        let themesChanged = false;
        for (const [id, p] of Object.entries(prefs)) {
          if (p && typeof p.theme === "string" && p.theme && nextThemes[id] === undefined) {
            try {
              nextThemes[id] = p.theme.startsWith("{") ? JSON.parse(p.theme) : p.theme;
              themesChanged = true;
            } catch {
              nextThemes[id] = p.theme;
              themesChanged = true;
            }
          }
        }

        let selfLastChanged = false;
        let nextLast = state.lastMessages;
        if (myIdStr && res.data && "selfLastMessage" in res.data) {
          const prevSelf = state.lastMessages?.[myIdStr];
          const mergedSelf = mergeLastMessage(prevSelf, decSelfLast || null);
          if (mergedSelf !== prevSelf) {
            nextLast = { ...(state.lastMessages || {}) };
            if (mergedSelf) nextLast[myIdStr] = mergedSelf;
            else delete nextLast[myIdStr];
            selfLastChanged = true;
          }
        }

        if (srv.size !== cur.size) changed = true;
        if (!changed && !themesChanged && !selfLastChanged) return state;
        const nextArchived = [...srv];
        try { localStorage.setItem("pulse-archived-chats", JSON.stringify(nextArchived)); } catch {}
        try { if (themesChanged) localStorage.setItem("pulse-chat-themes", JSON.stringify(nextThemes)); } catch {}
        return {
          ...(changed ? { archivedChats: nextArchived } : {}),
          ...(themesChanged ? { chatThemes: nextThemes } : {}),
          ...(selfLastChanged ? { lastMessages: nextLast } : {}),
        };
      });
      return true;
    } catch {
      return false;
    }
  },

  // Per-chat default disappearing timer (stored on the user profile).
  // Used when neither the message nor the session timer specifies one.
  getChatDefaultDisappearing: (chatId) => {
    if (!chatId) return null;
    const prefs = useAuthStore.getState().authUser?.chatPreferences?.[chatId];
    const v = prefs?.disappearing;
    return typeof v === "number" && v > 0 ? v : null;
  },

  setChatDisappearing: async (chatId, seconds) => {
    try {
      const res = await axiosInstance.put(`/chat/preferences/${chatId}`, { disappearing: seconds });
      const prefs = res.data?.preferences;
      const authState = useAuthStore.getState();
      if (authState?.authUser) {
        const prev = authState.authUser.chatPreferences || {};
        useAuthStore.setState({
          authUser: {
            ...authState.authUser,
            chatPreferences: { ...prev, [chatId]: { ...(prev[chatId] || {}), disappearing: prefs?.disappearing ?? seconds } },
          },
        });
      }
      return { success: true, preferences: prefs };
    } catch (error) {
      console.error("Error setting chat disappearing default:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  setChatTone: async (chatId, tone) => {
    try {
      const res = await axiosInstance.put(`/chat/preferences/${chatId}`, { tone });
      const prefs = res.data?.preferences;
      const authState = useAuthStore.getState();
      if (authState?.authUser) {
        const prev = authState.authUser.chatPreferences || {};
        useAuthStore.setState({
          authUser: {
            ...authState.authUser,
            chatPreferences: { ...prev, [chatId]: { ...(prev[chatId] || {}), tone: prefs?.tone ?? tone } },
          },
        });
      }
      return { success: true, preferences: prefs };
    } catch (error) {
      console.error("Error setting chat tone:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  // Cross-device lock flag: records THAT a chat is locked so the PIN gate
  // appears on this user's other devices too. The PIN hash never leaves a device.
  setChatLockedRemote: async (chatId, locked) => {
    try {
      const res = await axiosInstance.put(`/chat/preferences/${chatId}`, { locked: !!locked });
      const prefs = res.data?.preferences;
      const authState = useAuthStore.getState();
      if (authState?.authUser) {
        const prev = authState.authUser.chatPreferences || {};
        useAuthStore.setState({
          authUser: {
            ...authState.authUser,
            chatPreferences: { ...prev, [chatId]: { ...(prev[chatId] || {}), locked: prefs?.locked ?? !!locked } },
          },
        });
      }
      return { success: true, preferences: prefs };
    } catch (error) {
      console.error("Error syncing chat lock:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  // ---- Chat lock (PIN gate session state; locks themselves live in localStorage)
  unlockedChats: [],
  unlockChat: (chatId) =>
    set((state) =>
      state.unlockedChats.includes(chatId)
        ? state
        : { unlockedChats: [...state.unlockedChats, chatId] }
    ),
  relockChat: (chatId) =>
    set((state) => ({
      unlockedChats: state.unlockedChats.filter((id) => id !== chatId),
    })),
  setIsScheduledOpen: (val) => set({ isScheduledOpen: val }),
  setIsChatThemeOpen: (val) => set({ isChatThemeOpen: val }),
  setIsSettingsOpen: (val) => set({ isSettingsOpen: val }),
  setBackgroundAnimationsEnabled: (val) => {
    try {
      localStorage.setItem("pulse_bg_animations_enabled", JSON.stringify(val));
    } catch (e) {
      console.error(e);
    }
    set({ backgroundAnimationsEnabled: val });
  },
  setTypingShockwavesEnabled: (val) => {
    try {
      localStorage.setItem("pulse_typing_shockwaves_enabled", JSON.stringify(val));
    } catch (e) {
      console.error(e);
    }
    set({ typingShockwavesEnabled: val });
  },
  setTypingAnimationStyle: (styleId) => {
    const normalized = normalizeKeystrokeAnimation(styleId);
    try {
      localStorage.setItem("pulse_typing_animation_style", normalized);
    } catch (e) {
      console.error(e);
    }
    set({ typingAnimationStyle: normalized });
  },
  setTypingHapticsMode: (mode) => {
    const normalized = normalizeTypingHapticsMode(mode);
    try {
      localStorage.setItem("pulse_typing_haptics_mode", normalized);
    } catch (e) {
      console.error(e);
    }
    set({ typingHapticsMode: normalized });
  },

  setChatTheme: (chatId, themeConfigOrId) => {
    const { chatThemes } = get();
    const updated = { ...chatThemes, [chatId]: themeConfigOrId };
    try {
      localStorage.setItem("pulse-chat-themes", JSON.stringify(updated));
    } catch (e) {
      console.error(e);
    }
    set({ chatThemes: updated });
    // Sync lightweight themes to my other devices via chat preferences.
    // Oversized payloads (e.g. data-URL wallpapers) stay device-local.
    try {
      const serialized =
        typeof themeConfigOrId === "string" ? themeConfigOrId : JSON.stringify(themeConfigOrId ?? "default");
      if (serialized && serialized.length <= 4000 && chatId) {
        axiosInstance.put(`/chat/preferences/${chatId}`, { theme: serialized }).catch(() => {});
      }
    } catch {}
  },

  setGlobalChatTheme: (themeConfigOrId) => {
    try {
      const serialized =
        typeof themeConfigOrId === "object"
          ? JSON.stringify(themeConfigOrId)
          : themeConfigOrId;
      localStorage.setItem("pulse-global-chat-theme", serialized);
    } catch (e) {
      console.error(e);
    }
    set({ globalChatTheme: themeConfigOrId });
  },

  getEffectiveChatTheme: (chatId) => {
    const { chatThemes, globalChatTheme } = get();
    if (chatId && chatThemes[chatId]) {
      return chatThemes[chatId];
    }
    return globalChatTheme || "default";
  },

  // Feature states
  replyingTo: null, // message object { _id, senderId, text, image, file }
  editingMessage: null, // { _id, text }
  forwardingMessage: null, // message object to forward
  starredMessages: [],
  isStarredLoading: false,
  isStarredOpen: false,
  isGroupInfoOpen: false,

  // Feature 4: Slack-style Thread Drawer
  activeThreadMessage: null,
  threadReplies: [],
  isThreadOpen: false,
  isThreadLoading: false,

  // Message text encryption (server-derivable keys)
  isE2eeEnabled: true,
  toggleE2ee: () => {},
  setIsE2eeEnabled: () => {},

  openThread: (message) => {
    set({ activeThreadMessage: message, isThreadOpen: true, threadReplies: [] });
    get().getThreadReplies(message._id);
  },
  closeThread: () => {
    set({ activeThreadMessage: null, isThreadOpen: false, threadReplies: [], isThreadLoading: false });
  },

  setReplyingTo: (msg) => set({ replyingTo: msg }),
  setEditingMessage: (msg) => set({ editingMessage: msg }),
  setForwardingMessage: (msg) => set({ forwardingMessage: msg }),
  setIsStarredOpen: (val) => set({ isStarredOpen: val }),
  setIsGroupInfoOpen: (val) => set({ isGroupInfoOpen: val }),

  getStatuses: async () => {
    try {
      const res = await axiosInstance.get("/statuses");
      const authUser = useAuthStore.getState().authUser;
      const allStatuses = res.data;
      
      const myStatuses = allStatuses.filter((s) => (s.userId?._id || s.userId)?.toString() === authUser?._id?.toString());
      
      // Group network statuses by user
      const networkMap = {};
      allStatuses.forEach((s) => {
        const uId = (s.userId?._id || s.userId)?.toString();
        if (!uId || uId === authUser?._id?.toString()) return;
        
        if (!networkMap[uId]) {
          networkMap[uId] = {
            id: uId,
            user: s.userId?.username || "User",
            avatar: s.userId?.profilePic || "",
            stories: [],
          };
        }
        networkMap[uId].stories.push({
          id: s._id,
          time: storyTime(s.createdAt),
          text: s.text,
          bg: s.bg,
          mediaUrl: s.mediaUrl || null,
          mediaType: s.mediaType || null,
          viewersCount: (s.viewers || []).length,
        });
      });
      
      set({ 
        myStatuses: myStatuses.map(s => ({
          id: s._id,
          time: storyTime(s.createdAt),
          text: s.text,
          bg: s.bg,
          mediaUrl: s.mediaUrl || null,
          mediaType: s.mediaType || null,
          viewersCount: (s.viewers || []).length,
        })),
        networkStatuses: Object.values(networkMap) 
      });
    } catch (error) {
      console.error("Error fetching statuses:", error);
    }
  },

  uploadStatus: async (text, bg, media) => {
    try {
      const res = await axiosInstance.post("/statuses", {
        text,
        bg,
        mediaUrl: media?.mediaUrl || undefined,
        mediaType: media?.mediaType || undefined,
      });
      
      const newStory = {
        id: res.data._id,
        time: storyTime(res.data.createdAt),
        text: res.data.text,
        bg: res.data.bg,
        mediaUrl: res.data.mediaUrl || null,
        mediaType: res.data.mediaType || null,
        viewersCount: 0,
      };
      
      set((state) => ({
        myStatuses: [newStory, ...state.myStatuses]
      }));
      return res.data;
    } catch (error) {
      console.error("Error uploading status:", error);
      throw error;
    }
  },

  viewStatus: async (statusId) => {
    try {
      const res = await axiosInstance.post(`/statuses/${statusId}/view`);
      return { success: true, viewersCount: res.data?.viewersCount ?? 0 };
    } catch (error) {
      console.error("Error recording status view:", error);
      return { success: false };
    }
  },

  getStatusViewers: async (statusId) => {
    try {
      const res = await axiosInstance.get(`/statuses/${statusId}/viewers`);
      return res.data || [];
    } catch (error) {
      console.error("Error fetching status viewers:", error);
      return [];
    }
  },

  deleteStatus: async (statusId) => {
    try {
      await axiosInstance.delete(`/statuses/${statusId}`);
      set((state) => ({
        myStatuses: state.myStatuses.filter((s) => s.id !== statusId)
      }));
    } catch (error) {
      console.error("Error deleting status:", error);
      throw error;
    }
  },

  getUsers: async () => {
    set({ isUsersLoading: true });
    try {
      const res = await axiosInstance.get("/chat/users");
      const authUser = useAuthStore.getState().authUser;
      const fetchedUnread = {};
      const fetchedLast = {};

      await Promise.all((res.data || []).map(async (u) => {
        const uid = idStr(u?._id);
        if (!uid) return;
        if (u.unreadCount !== undefined) fetchedUnread[uid] = u.unreadCount;
        if (u.lastMessage) {
          let lastMsg = u.lastMessage;
          if (lastMsg.isEncrypted || isEncryptedMessage(lastMsg.text)) {
            const key = getConversationKey({ id: uid, type: "user" }, authUser?._id);
            const dec = await decryptMessage(lastMsg.text, key);
            lastMsg = { ...lastMsg, decryptedText: dec };
          }
          u.lastMessage = lastMsg;
          fetchedLast[uid] = lastMsg;
        } else {
          fetchedLast[uid] = null;
        }
      }));

      set((state) => {
        const nextUnread = { ...(state.unreadCounts || {}) };
        const nextLast = { ...(state.lastMessages || {}) };
        const activeId =
          state.selectedChat?.type === "user" ? idStr(state.selectedChat.id) : null;
        const isVisible = typeof document === "undefined" || !document.hidden;

        for (const [uid, count] of Object.entries(fetchedUnread)) {
          nextUnread[uid] = activeId && uid === activeId && isVisible ? 0 : count;
        }
        for (const [uid, msg] of Object.entries(fetchedLast)) {
          const merged = mergeLastMessage(nextLast[uid], msg);
          if (merged) nextLast[uid] = merged;
          else delete nextLast[uid];
        }
        return { users: res.data || [], unreadCounts: nextUnread, lastMessages: nextLast };
      });

      // If active selectedChat was opened from notification before users finished fetching, enrich it
      const currentSelected = get().selectedChat;
      if (currentSelected && currentSelected.type === "user") {
        const match = res.data.find((x) => (x._id || x.id)?.toString() === currentSelected.id?.toString());
        if (match && (!currentSelected.profilePic || currentSelected.name === "Chat")) {
          set({
            selectedChat: {
              ...currentSelected,
              name: match.username || currentSelected.name,
              profilePic: match.profilePic || currentSelected.profilePic,
            },
          });
        }
      }
    } catch (error) {
      console.error(error);
    } finally {
      set({ isUsersLoading: false });
    }
  },

  setDraft: (chatId, text, opts = {}) => {
    if (!chatId) return;
    const nextVal = !text || text.trim() === "" ? "" : String(text);
    const prevVal = get().drafts?.[chatId] || "";
    if (prevVal === nextVal) return;

    set((state) => {
      const newDrafts = { ...state.drafts };
      if (!nextVal) {
        delete newDrafts[chatId];
      } else {
        newDrafts[chatId] = nextVal;
      }
      try {
        const userId = useAuthStore.getState().authUser?._id;
        if (userId) localStorage.setItem("pulse-chat-drafts:" + userId, JSON.stringify(newDrafts));
      } catch (e) {
        console.error("Failed to save draft", e);
      }
      return { drafts: newDrafts };
    });
    // Mirror the draft to my other devices (phone <-> laptop). The composer
    // already debounces keystrokes (~500ms) or flushes on switch, so this stays cheap.
    // Remote applies never re-emit (no echo loop — see applyRemoteDraft).
    if (!opts.remote) {
      try {
        useAuthStore.getState().socket?.emit?.("draftSync", {
          chatId: String(chatId),
          text: nextVal ? nextVal.slice(0, 4000) : "",
        });
      } catch {}
    }
  },

  // Silent draft apply for drafts arriving from my other devices.
  applyRemoteDraft: (chatId, text) => {
    if (!chatId) return;
    const key = String(chatId);
    const incoming = !text || !String(text).trim() ? "" : String(text).slice(0, 4000);
    const { selectedChat, drafts } = get();
    const local = drafts?.[key] || "";
    // Last-writer-wins, except: if I'm actively looking at this chat with an
    // unsent draft, my in-flight typing wins over the remote copy — unless the
    // remote side cleared its draft (message sent there).
    if (
      incoming &&
      local &&
      selectedChat?.id?.toString() === key &&
      !document.hidden &&
      document.hasFocus?.()
    ) {
      return;
    }
    if ((local || "") === incoming) return;
    get().setDraft(key, incoming, { remote: true });
  },

  toggleArchiveChat: async (chatId) => {
    try {
      await axiosInstance.post(`/chat/archive/${chatId}`);
      set((state) => {
        let newArchived = [...state.archivedChats];
        if (newArchived.includes(chatId)) {
          newArchived = newArchived.filter((id) => id !== chatId);
        } else {
          newArchived.push(chatId);
        }
        try {
          localStorage.setItem("pulse-archived-chats", JSON.stringify(newArchived));
        } catch {}
        return { archivedChats: newArchived };
      });
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  },

  togglePinChat: async (chatId) => {
    try {
      const res = await axiosInstance.post(`/chat/pin/${chatId}`);
      const pinnedChats = res.data?.pinnedChats || [];
      const authState = useAuthStore.getState();
      if (authState?.authUser) {
        useAuthStore.setState({
          authUser: { ...authState.authUser, pinnedChats },
        });
      }
      return { success: true, pinned: !!res.data?.pinned, pinnedChats };
    } catch (error) {
      console.error("Error pinning chat:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  getRooms: async () => {
    set({ isRoomsLoading: true });
    try {
      const res = await axiosInstance.get("/chat/rooms");
      const authUser = useAuthStore.getState().authUser;
      const fetchedUnread = {};
      const fetchedLast = {};

      await Promise.all((res.data || []).map(async (r) => {
        const rid = idStr(r?._id);
        if (!rid) return;
        if (r.unreadCount !== undefined) fetchedUnread[rid] = r.unreadCount;
        if (r.lastMessage) {
          let lastMsg = r.lastMessage;
          if (lastMsg.isEncrypted || isEncryptedMessage(lastMsg.text)) {
            const key = getConversationKey({ id: rid, type: "room" }, authUser?._id);
            const dec = await decryptMessage(lastMsg.text, key);
            lastMsg = { ...lastMsg, decryptedText: dec };
          }
          r.lastMessage = lastMsg;
          fetchedLast[rid] = lastMsg;
        } else {
          fetchedLast[rid] = null;
        }
      }));

      set((state) => {
        const nextUnread = { ...(state.unreadCounts || {}) };
        const nextLast = { ...(state.lastMessages || {}) };
        const activeId =
          state.selectedChat?.type === "room" ? idStr(state.selectedChat.id) : null;
        const isVisible = typeof document === "undefined" || !document.hidden;

        for (const [rid, count] of Object.entries(fetchedUnread)) {
          nextUnread[rid] = activeId && rid === activeId && isVisible ? 0 : count;
        }
        for (const [rid, msg] of Object.entries(fetchedLast)) {
          const merged = mergeLastMessage(nextLast[rid], msg);
          if (merged) nextLast[rid] = merged;
          else delete nextLast[rid];
        }
        return { rooms: res.data || [], unreadCounts: nextUnread, lastMessages: nextLast };
      });

      // If active selectedChat was opened from notification before rooms finished fetching, enrich it
      const currentSelected = get().selectedChat;
      if (currentSelected && currentSelected.type === "room") {
        const match = res.data.find((x) => (x._id || x.id)?.toString() === currentSelected.id?.toString());
        if (match && (!currentSelected.profilePic || currentSelected.name === "Group Chat")) {
          set({
            selectedChat: {
              ...currentSelected,
              name: match.name || currentSelected.name,
              profilePic: match.profilePic || match.avatar || currentSelected.profilePic,
              members: match.members || currentSelected.members,
              admins: match.admins || currentSelected.admins,
            },
          });
        }
      }
    } catch (error) {
      console.error(error);
    } finally {
      set({ isRoomsLoading: false });
    }
  },

  createRoom: async ({ name, description, memberIds }) => {
    try {
      const res = await axiosInstance.post("/chat/rooms", {
        name,
        description,
        memberIds,
      });
      const newRoom = res.data;
      const { rooms } = get();
      if (!rooms.some((r) => r._id === newRoom._id)) {
        set({ rooms: [newRoom, ...rooms] });
      }
      return { success: true, room: newRoom };
    } catch (error) {
      console.error("Error creating room:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  getMessages: async (chatId, type) => {
    const request = ++historyRequest;
    const before = get().messages;
    const chatKey = idStr(chatId);
    const userId = useAuthStore.getState().authUser?._id;
    const isCurrent = () => {
      const chat = get().selectedChat;
      return request === historyRequest && chat?.type === type && idStr(chat?.id) === chatKey &&
        useAuthStore.getState().authUser?._id === userId;
    };
    if (!get().isMessagesLoading) set({ isMessagesLoading: true });
    try {
      const res = await axiosInstance.get(`/chat/${chatId}?type=${type}`);
      if (!isCurrent()) return;
      const key = getConversationKey({ id: chatId, type }, userId);

      const decryptedMessages = await Promise.all(
        res.data.map(async (m) => {
          let msg = m;
          if (m.isEncrypted || isEncryptedMessage(m.text)) {
            const dec = await decryptMessage(m.text, key);
            msg = { ...msg, decryptedText: dec };
          }
          // Also decrypt the reply-to text if it looks encrypted
          if (msg.replyTo?.text && isEncryptedMessage(msg.replyTo.text)) {
            try {
              const decReply = await decryptMessage(msg.replyTo.text, key);
              msg = { ...msg, replyTo: { ...msg.replyTo, decryptedText: decReply } };
            } catch {}
          }
          return msg;
        })
      );

      if (!isCurrent()) return;

      set((state) => {
        const messages = reconcileHistory(before, state.messages, decryptedMessages);
        const latestMsg = messages.at(-1) || null;
        const nextLast = { ...(state.lastMessages || {}) };
        const mergedLast = mergeLastMessage(nextLast[chatKey], latestMsg);
        if (mergedLast) nextLast[chatKey] = mergedLast;
        else delete nextLast[chatKey];
        return {
          messages,
          isMessagesLoading: false,
          lastMessages: nextLast,
        };
      });
      if (typeof document === "undefined" || !document.hidden) {
        get().markMessagesAsRead(chatId, type);
      }
    } catch (error) {
      console.error(error);
    } finally {
      if (isCurrent() && get().isMessagesLoading) {
        set({ isMessagesLoading: false });
      }
    }
  },

  resyncCurrentChat: async () => {
    const { selectedChat, messages: before } = get();
    if (!selectedChat || isSendingToSelectedChat(get())) return;
    const targetId = idStr(selectedChat.id);
    const targetType = selectedChat.type;
    if (!targetId) return;

    try {
      const authUser = useAuthStore.getState().authUser;
      const myIdStr = idStr(authUser?._id);
      const res = await axiosInstance.get(`/chat/${targetId}?type=${targetType}`);
      const key = getConversationKey({ id: targetId, type: targetType }, myIdStr);

      const decryptedMessages = await Promise.all(
        (res.data || []).map(async (m) => {
          let msg = m;
          if (m.isEncrypted || isEncryptedMessage(m.text)) {
            const dec = await decryptMessage(m.text, key);
            msg = { ...msg, decryptedText: dec };
          }
          if (msg.replyTo?.text && isEncryptedMessage(msg.replyTo.text)) {
            try {
              const decReply = await decryptMessage(msg.replyTo.text, key);
              msg = { ...msg, replyTo: { ...msg.replyTo, decryptedText: decReply } };
            } catch {}
          }
          return msg;
        })
      );

      // Ignore stale responses if the user switched chats mid-flight
      const cur = get().selectedChat;
      if (!cur || idStr(cur.id) !== targetId || cur.type !== targetType) {
        return;
      }

      set((state) => {
        const nextMessages = reconcileHistory(before, state.messages, decryptedMessages);
        const msgsChanged = haveConversationMessagesChanged(state.messages || [], nextMessages);

        const latestServer = nextMessages.at(-1) || null;
        const prevLast = state.lastMessages?.[targetId] || null;
        const mergedLast = mergeLastMessage(prevLast, latestServer);
        const lastChanged = mergedLast !== prevLast;

        if (!msgsChanged && !lastChanged) return state;

        const nextLast = { ...(state.lastMessages || {}) };
        if (mergedLast) nextLast[targetId] = mergedLast;
        else delete nextLast[targetId];

        return {
          ...(msgsChanged ? { messages: nextMessages } : {}),
          ...(lastChanged ? { lastMessages: nextLast } : {}),
        };
      });

      const isVisible = typeof document === "undefined" || !document.hidden;
      if (isVisible && myIdStr) {
        const hasUnreadIncoming = decryptedMessages.some(
          (m) =>
            idStr(m.senderId) !== myIdStr &&
            !(m.readBy || []).some((r) => idStr(r) === myIdStr)
        );
        if (hasUnreadIncoming || (get().unreadCounts?.[targetId] || 0) > 0) {
          get().markMessagesAsRead(targetId, targetType);
        }
      }
    } catch (err) {
      console.error("Error in resyncCurrentChat:", err.message);
    }
  },

  getThreadReplies: async (messageId) => {
    set({ isThreadLoading: true });
    try {
      const res = await axiosInstance.get(`/chat/thread/${messageId}`);
      const authUser = useAuthStore.getState().authUser;
      const key = getConversationKey(get().selectedChat, authUser?._id);

      const decryptedReplies = await Promise.all(
        res.data.map(async (reply) => {
          if (reply.isEncrypted || isEncryptedMessage(reply.text)) {
            const dec = await decryptMessage(reply.text, key);
            return { ...reply, decryptedText: dec };
          }
          return reply;
        })
      );

      if (idStr(get().activeThreadMessage?._id) !== idStr(messageId)) return;
      set((state) => {
        const ids = new Set(decryptedReplies.map((reply) => idStr(reply._id)));
        const live = state.threadReplies.filter((reply) => !ids.has(idStr(reply._id)));
        return { threadReplies: [...decryptedReplies, ...live] };
      });
    } catch (error) {
      console.error("Error fetching thread replies:", error);
    } finally {
      if (idStr(get().activeThreadMessage?._id) === idStr(messageId)) set({ isThreadLoading: false });
    }
  },

  sendThreadReply: async (replyData) => {
    const { activeThreadMessage, selectedChat } = get();
    if (!activeThreadMessage || !selectedChat) return { success: false };

    try {
      const authUser = useAuthStore.getState().authUser;
      let textToSend = replyData.text || "";
      const originalText = textToSend;
      let isEncrypted = false;

      // Encrypt all outgoing message text by default
      if (textToSend) {
        const key = getConversationKey(selectedChat, authUser?._id);
        textToSend = await encryptMessage(textToSend, key);
        isEncrypted = isEncryptedMessage(textToSend);
      }

      const payload = {
        ...replyData,
        text: textToSend,
        isEncrypted,
        parentMessageId: activeThreadMessage._id,
      };

      if (selectedChat.type === "room") {
        payload.roomId = selectedChat.id;
      }

      const endpoint = `/chat/send/${selectedChat.type === "user" ? selectedChat.id : ""}`;
      const res = await axiosInstance.post(endpoint, payload);
      const returnedMessage = {
        ...res.data,
        decryptedText: originalText,
      };

      set((state) => {
        if (idStr(state.activeThreadMessage?._id) !== idStr(activeThreadMessage._id)) return state;
        // The socket may have delivered this reply and updated the count first.
        if (state.threadReplies.some((reply) => idStr(reply._id) === idStr(returnedMessage._id))) return state;
        const updateParent = (parent) => ({
          ...parent,
          threadCount: Math.max(parent.threadCount || 0, res.data.parentThreadCount ?? ((parent.threadCount || 0) + 1)),
          threadLastReply: returnedMessage.createdAt,
        });
        return {
          threadReplies: [...state.threadReplies, returnedMessage],
          activeThreadMessage: updateParent(state.activeThreadMessage),
          messages: state.messages.map((m) => idStr(m._id) === idStr(activeThreadMessage._id) ? updateParent(m) : m),
        };
      });

      soundManager.playSendSound();
      return { success: true, data: returnedMessage };
    } catch (error) {
      console.error("Error sending thread reply:", error);
      return { success: false, error: error.message };
    }
  },

  markMessagesAsRead: async (chatId, type) => {
    const chatKey = idStr(chatId);
    if (!chatKey) return;
    try {
      notificationManager.clearNotification(chatKey);
    } catch {}
    const before = get();
    const prevUnread = before.unreadCounts[chatKey];
    const prevFriends = useFriendStore.getState().friends;
    // Most read receipts have no visible badge. Keep those list references
    // stable so opening a chat doesn't re-sort and reconcile the inbox.
    const clearBadge = rows => {
      const index = rows?.findIndex(row => row.unreadCount && idStr(row._id || row.id) === chatKey);
      if (index == null || index < 0) return rows;
      const next = rows.slice();
      next[index] = { ...rows[index], unreadCount: 0 };
      return next;
    };
    const changed = {};
    for (const field of ["users", "rooms", "channels"]) {
      const rows = clearBadge(before[field]);
      if (rows !== before[field]) changed[field] = rows;
    }
    const friends = clearBadge(prevFriends);
    if (prevUnread || Object.keys(changed).length || friends !== prevFriends) {
      changed.unreadCounts = { ...before.unreadCounts, [chatKey]: 0 };
      set(changed);
      if (friends !== prevFriends) useFriendStore.setState({ friends });
    }
    try {
      await axiosInstance.post(`/chat/${chatKey}/read?type=${type}`);
    } catch (error) {
      console.error("Error marking messages as read:", error);
      // Never roll back events that arrived during the request.
      const restore = {};
      for (const field of Object.keys(changed)) {
        if (get()[field] === changed[field]) restore[field] = before[field];
      }
      if (Object.keys(restore).length) set(restore);
      if (friends !== prevFriends && useFriendStore.getState().friends === friends) {
        useFriendStore.setState({ friends: prevFriends });
      }
    }
  },

  reactToMessage: async (messageId, emoji) => {
    const targetId = idStr(messageId);
    if (!targetId || !emoji) return;
    const authUser = useAuthStore.getState().authUser;
    const myId = authUser?._id;
    const stateBefore = get();
    const existingMsg = stateBefore.messages.find((m) => idStr(m._id) === targetId);
    const prevReactions = existingMsg ? existingMsg.reactions || [] : null;
    const seq = (reactionRequestSeq.get(targetId) || 0) + 1;
    reactionRequestSeq.set(targetId, seq);

    if (myId != null && existingMsg) {
      const optimistic = toggleReactionList(prevReactions, {
        userId: myId,
        username: authUser.username || "You",
        emoji,
      });
      set((state) => ({
        messages: state.messages.map((m) =>
          idStr(m._id) === targetId ? { ...m, reactions: optimistic } : m
        ),
        lastMessages: patchLastMessagesById(state.lastMessages, targetId, (lm) => ({
          ...lm,
          reactions: optimistic,
        })),
      }));
    }

    try {
      const res = await axiosInstance.post(`/chat/${messageId}/react`, { emoji });
      if (reactionRequestSeq.get(targetId) !== seq) return;
      reactionRequestSeq.delete(targetId);
      set((state) => ({
        messages: state.messages.map((m) =>
          idStr(m._id) === targetId ? { ...m, reactions: res.data.reactions } : m
        ),
        lastMessages: patchLastMessagesById(state.lastMessages, targetId, (lm) => ({
          ...lm,
          reactions: res.data.reactions,
        })),
      }));
    } catch (error) {
      console.error("Error reacting to message:", error);
      if (reactionRequestSeq.get(targetId) !== seq) return;
      reactionRequestSeq.delete(targetId);
      if (prevReactions !== null) {
        set((state) => ({
          messages: state.messages.map((m) =>
            idStr(m._id) === targetId ? { ...m, reactions: prevReactions } : m
          ),
          lastMessages: patchLastMessagesById(state.lastMessages, targetId, (lm) => ({
            ...lm,
            reactions: prevReactions,
          })),
        }));
      }
      showNotice("Couldn’t update reaction. Please try again.");
    }
  },

  votePoll: async (messageId, optionIndex) => {
    try {
      const res = await axiosInstance.post(`/chat/${messageId}/vote`, { optionIndex });
      const targetId = idStr(messageId);
      set((state) => ({
        messages: state.messages.map((m) =>
          idStr(m._id) === targetId ? { ...m, poll: res.data.poll } : m
        ),
        lastMessages: patchLastMessagesById(state.lastMessages, targetId, (lm) => ({
          ...lm,
          poll: res.data.poll,
        })),
      }));
    } catch (error) {
      console.error("Error voting on poll:", error);
    }
  },

  viewWhisper: async (messageId) => {
    try {
      await axiosInstance.post(`/chat/${messageId}/whisper`);
    } catch (error) {
      console.error("Error viewing whisper:", error);
    }
  },

  // Open a view-once photo/voice note. Returns the one-time content URL.
  viewOnceMedia: async (messageId) => {
    try {
      const res = await axiosInstance.post(`/chat/message/${messageId}/view-once`);
      return { success: true, ...res.data };
    } catch (error) {
      if (error.response?.status === 410) {
        // Already opened/gone: reflect the consumed state locally too
        const targetId = idStr(messageId);
        set((state) => ({
          messages: state.messages.map((m) =>
            idStr(m._id || m.id) === targetId
              ? { ...m, image: null, audio: null, viewOnceOpened: true }
              : m
          ),
          lastMessages: patchLastMessagesById(state.lastMessages, targetId, (lm) => ({
            ...lm,
            image: null,
            audio: null,
            viewOnceOpened: true,
          })),
        }));
        return { success: false, gone: true, error: error.response?.data?.error };
      }
      console.error("Error opening view-once media:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  sendMessage: async (messageData, context = get()) => {
    // Uploads and location lookups may finish in a different conversation.
    const { selectedChat, replyingTo, disappearingTimer, senderId } = context;
    if (!selectedChat) return { success: false, error: "No chat selected" };
    const authUser = useAuthStore.getState().authUser;
    if (!authUser?._id || (senderId && senderId !== authUser._id)) {
      return { success: false, error: "Not authenticated" };
    }
    const sendKey = sendKeyFor(selectedChat);
    const previous = get()[sendKey];
    if (previous?.blocking) return { success: false, error: "Already sending" };

    const tempId = "temp_" + Array.from(
      crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, "0")
    ).join("");
    // Reserve the next POST in this conversation before publishing its
    // optimistic row. Other chats never wait on this queue.
    let finish;
    const done = new Promise(resolve => { finish = resolve; });
    const originalText = messageData.text || "";
    const blocking = Boolean(!originalText || messageData.scheduledFor || messageData.image ||
      messageData.file || messageData.audio || messageData.videoNote || messageData.contact ||
      messageData.location || messageData.poll || messageData.isWhisper || messageData.isAnnouncement);
    const outgoing = {
      tempId, done, blocking,
      pending: { ...previous?.pending, [tempId]: true },
    };
    let prevLastMessage = get().lastMessages?.[selectedChat.id] ?? null;
    let lastConfirmed;
    const prevReplyingTo = replyingTo ?? null;

    try {
      const payload = {
        ...messageData,
        clientMessageId: tempId,
        text: "",
        isEncrypted: false,
        expiresIn: messageData.expiresIn !== undefined
          ? messageData.expiresIn
          : (disappearingTimer || get().getChatDefaultDisappearing(selectedChat?.id) || undefined),
        replyTo: messageData.replyTo !== undefined ? messageData.replyTo : (replyingTo ? {
          messageId: replyingTo._id,
          senderName: replyingTo.senderId?.username || replyingTo.senderName || "User",
          text: replyingTo.decryptedText || replyingTo.text || (replyingTo.image ? imageSnippet(replyingTo) : replyingTo.file ? `📎️ ${replyingTo.file.name}` : replyingTo.contact ? `👤 Contact: ${replyingTo.contact.fullName || replyingTo.contact.username || "Contact"}` : "Attachment"),
          image: replyingTo.viewOnce ? null : replyingTo.image || null,
          file: replyingTo.file || null,
          contact: replyingTo.contact || null,
        } : null),
      };

      if (selectedChat.type === "room") {
        payload.roomId = selectedChat.id;
      }

      if (payload.liveUntil && Number(payload.expiresIn) > 0) {
        const expires = Date.now() + Number(payload.expiresIn) * 1000;
        if (expires < Date.parse(payload.liveUntil)) payload.liveUntil = new Date(expires).toISOString();
      }

      // Optimistic Message: Immediately add to chat stream for smooth zero-latency transition
      if (!messageData.scheduledFor) {
        const optimisticMsg = {
          _id: tempId,
          tempId,
          text: originalText,
          decryptedText: originalText,
          senderId: {
            _id: authUser?._id,
            username: authUser?.username || "You",
            profilePic: authUser?.profilePic,
          },
          viewOnce: Boolean(messageData.viewOnce),
          image: messageData.image || null,
          file: messageData.file || null,
          audio: messageData.audio || null,
          videoNote: messageData.videoNote || null,
          contact: messageData.contact || null,
          location: messageData.location || null,
          liveUntil: payload.liveUntil || null,
          isSticker: Boolean(messageData.isSticker),
          createdAt: new Date().toISOString(),
          replyTo: payload.replyTo || null,
          isOptimistic: true,
          status: "sending",
          reactions: [],
        };

        set((state) => {
          // An upload may finish after switching conversations.
          const sameChat = state.selectedChat?.id === selectedChat.id && state.selectedChat?.type === selectedChat.type;
          return {
            [sendKey]: outgoing,
            messages: sameChat ? [...state.messages, optimisticMsg] : state.messages,
            lastMessages: { ...state.lastMessages, [selectedChat.id]: optimisticMsg },
            replyingTo: sameChat && state.replyingTo === replyingTo ? null : state.replyingTo,
          };
        });
        soundManager.playSendSound();
      } else {
        set({ [sendKey]: outgoing });
      }

      if (previous) {
        const prior = await previous.done;
        if (prevLastMessage?.tempId === previous.tempId) prevLastMessage = prior;
      }
      if (useAuthStore.getState().authUser?._id !== authUser._id) {
        return { success: false, error: "Account changed" };
      }
      if (originalText) {
        const key = getConversationKey(selectedChat, authUser._id);
        payload.text = await encryptMessage(originalText, key);
        payload.isEncrypted = isEncryptedMessage(payload.text);
        if (!payload.isEncrypted) throw new Error("Unable to encrypt message");
      }
      if (useAuthStore.getState().authUser?._id !== authUser._id) {
        return { success: false, error: "Account changed" };
      }
      const targetId = selectedChat.id || selectedChat._id;
      const endpoint = selectedChat.type === "user" ? `/chat/send/${targetId}` : "/chat/send";
      const res = await axiosInstance.post(endpoint, payload);
      if (useAuthStore.getState().authUser?._id !== authUser._id) return { success: true };

      const msgDataWithDecrypted = {
        ...res.data,
        decryptedText: originalText,
      };

      if (res.data.isScheduled) {
        set((state) => {
          const sameChat = state.selectedChat?.id?.toString() === selectedChat.id?.toString() && state.selectedChat?.type === selectedChat.type;
          return {
            messages: sameChat ? state.messages.filter((m) => m._id !== tempId) : state.messages,
            scheduledMessages: sameChat ? [...state.scheduledMessages, msgDataWithDecrypted] : state.scheduledMessages,
            replyingTo: sameChat && state.replyingTo === replyingTo ? null : state.replyingTo,
          };
        });
      } else {
        lastConfirmed = msgDataWithDecrypted;
        if (msgDataWithDecrypted?._id) {
          markMessageTickJustSent(msgDataWithDecrypted._id);
        }
        set((state) => {
          const sameChat = state.selectedChat?.id?.toString() === selectedChat.id?.toString() && state.selectedChat?.type === selectedChat.type;
          const nextLast = {
            ...state.lastMessages,
            [selectedChat.id]: idStr(state.lastMessages[selectedChat.id]?._id) === tempId
              ? msgDataWithDecrypted
              : mergeLastMessage(state.lastMessages[selectedChat.id], msgDataWithDecrypted),
          };
          if (!sameChat) {
            return { lastMessages: nextLast };
          }
          return {
            messages: confirmMessage(state.messages, msgDataWithDecrypted, tempId),
            lastMessages: nextLast,
          };
        });
      }
      return { success: true, data: msgDataWithDecrypted };
    } catch (error) {
      if (useAuthStore.getState().authUser?._id !== authUser._id) return { success: false };
      // The server may have persisted and broadcast the message even when
      // the POST response was lost. Offering a retry would send it twice.
      const confirmed = get()[sendKey]?.pending?.[tempId];
      if (confirmed?._id) {
        lastConfirmed = { ...confirmed, decryptedText: originalText };
        return { success: true, data: lastConfirmed };
      }
      console.error("Error sending message:", error);
      // Remove optimistic placeholder, restore snapshotted last message AND
      // the reply context (a failed send must not eat the user's reply).
      set((state) => {
        const sameChat = state.selectedChat?.id?.toString() === selectedChat.id?.toString() && state.selectedChat?.type === selectedChat.type;
        const remaining = sameChat ? state.messages.filter((m) => m._id !== tempId) : state.messages;
        const restoreReply = sameChat && state[sendKey]?.tempId === tempId && !state.replyingTo;
        const restoredLast = { ...(state.lastMessages || {}) };
        if (idStr(restoredLast[selectedChat.id]?._id) !== tempId) {
          return { messages: remaining, replyingTo: restoreReply ? prevReplyingTo : state.replyingTo };
        }
        if (prevLastMessage) {
          restoredLast[selectedChat.id] = prevLastMessage;
        } else {
          delete restoredLast[selectedChat.id];
        }
        return {
          messages: remaining,
          lastMessages: restoredLast,
          replyingTo: restoreReply ? prevReplyingTo : state.replyingTo,
        };
      });
      return { success: false, error: error.message };
    } finally {
      const queue = get()[sendKey];
      if (queue?.tempId === tempId) {
        set({ [sendKey]: false });
      } else if (queue?.pending?.[tempId]) {
        const pending = { ...queue.pending };
        delete pending[tempId];
        set({ [sendKey]: { ...queue, pending } });
      }
      finish(lastConfirmed ?? prevLastMessage);
    }
  },

  editMessage: async (messageId, text) => {
    try {
      const { selectedChat, editingMessage } = get();
      const authUser = useAuthStore.getState().authUser;
      let textToSend = text;
      if (textToSend) {
        const key = getConversationKey(selectedChat, authUser?._id);
        textToSend = await encryptMessage(textToSend, key);
      }
      const res = await axiosInstance.put(`/chat/message/${messageId}`, { text: textToSend });
      const targetId = idStr(messageId);
      const patch = (m) =>
        idStr(m._id) === targetId
          ? { ...m, text: res.data.text, decryptedText: text, isEdited: true, updatedAt: res.data.updatedAt }
          : m;
      set((state) => ({
        messages: state.messages.map(patch),
        lastMessages: patchLastMessagesById(state.lastMessages, targetId, patch),
        editingMessage: idStr(editingMessage?._id) === targetId ? null : editingMessage,
      }));
      return { success: true };
    } catch (error) {
      console.error("Error editing message:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  toggleStarMessage: async (messageId) => {
    try {
      const res = await axiosInstance.post(`/chat/message/${messageId}/star`);
      const { isStarred, starredBy } = res.data;
      const authUser = useAuthStore.getState().authUser;
      const myIdStr = idStr(authUser?._id);
      const targetId = idStr(messageId);

      set((state) => {
        const resolveStars = (currentStars = []) => {
          if (Array.isArray(starredBy)) return starredBy;
          if (!myIdStr) return currentStars;
          const filtered = currentStars.filter((id) => idStr(id?._id || id) !== myIdStr);
          return isStarred ? [...filtered, authUser?._id || myIdStr] : filtered;
        };

        const updatedMessages = (state.messages || []).map((m) =>
          idStr(m._id) === targetId ? { ...m, starredBy: resolveStars(m.starredBy) } : m
        );

        let updatedStarred = state.starredMessages || [];
        if (!isStarred) {
          updatedStarred = updatedStarred.filter((m) => idStr(m._id) !== targetId);
        } else {
          const targetMsg = updatedMessages.find((m) => idStr(m._id) === targetId);
          if (targetMsg) {
            const existsInStarred = updatedStarred.some((m) => idStr(m._id) === targetId);
            updatedStarred = existsInStarred
              ? updatedStarred.map((m) =>
                  idStr(m._id) === targetId ? { ...m, starredBy: targetMsg.starredBy } : m
                )
              : [targetMsg, ...updatedStarred];
          }
        }

        return { messages: updatedMessages, starredMessages: updatedStarred };
      });
      return { success: true, isStarred };
    } catch (error) {
      console.error("Error toggling star:", error);
      return { success: false };
    }
  },

  getStarredMessages: async (chatId = "all", type = "") => {
    set({ isStarredLoading: true });
    try {
      const url = chatId && chatId !== "all" ? `/chat/starred/${chatId}?type=${type || ""}` : "/chat/starred/all";
      const res = await axiosInstance.get(url);
      const authUser = useAuthStore.getState().authUser;

      const decryptedMessages = await Promise.all(
        res.data.map((m) => decryptMessageDoc(m, authUser?._id))
      );

      set({ starredMessages: decryptedMessages });
    } catch (error) {
      console.error("Error fetching starred messages:", error);
    } finally {
      set({ isStarredLoading: false });
    }
  },

  reminders: [],
  isRemindersLoading: false,

  getReminders: async () => {
    set({ isRemindersLoading: true });
    try {
      const res = await axiosInstance.get("/chat/reminders");
      const authUser = useAuthStore.getState().authUser;
      const decrypted = await Promise.all(
        (res.data || []).map(async (r) => {
          if (!r.messageId) return r;
          const msg = await decryptMessageDoc(r.messageId, authUser?._id);
          const preview =
            msg.decryptedText ||
            (isEncryptedMessage(msg.text) ? "🔒 Encrypted Message" : msg.text) ||
            (msg.image ? imageSnippet(msg) : msg.file ? `📎️ ${msg.file.name}` : msg.audio ? "🎤 Voice Note" : "Message");
          return { ...r, messageId: msg, preview };
        })
      );
      set({ reminders: decrypted });
      return decrypted;
    } catch (error) {
      console.error("Error fetching reminders:", error);
      return [];
    } finally {
      set({ isRemindersLoading: false });
    }
  },

  createReminder: async (messageId, remindAt, note) => {
    try {
      const res = await axiosInstance.post("/chat/reminders", { messageId, remindAt, note });
      get().getReminders();
      return { success: true, data: res.data };
    } catch (error) {
      console.error("Error creating reminder:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  cancelReminder: async (reminderId) => {
    try {
      await axiosInstance.delete(`/chat/reminders/${reminderId}`);
      set((state) => ({
        reminders: state.reminders.filter((r) => r._id !== reminderId),
      }));
      return { success: true };
    } catch (error) {
      console.error("Error cancelling reminder:", error);
      return { success: false };
    }
  },

  subscribeToMessages: () => {
    const socket = useAuthStore.getState().socket;
    if (!socket) return;

    // Remove any existing listeners first to prevent duplicates
    // (React StrictMode double-mounts effects in dev mode)
    // NOTE: do NOT off("connect") here — that would remove the
    // useAuthStore presence handler. Use a namespaced handler instead.
    socket.off("newMessage");
    socket.off("threadUpdated");
    socket.off("messageExpired");
    socket.off("messageEdited");
    socket.off("roomUpdated");
    socket.off("newRoom");
    socket.off("joinRequestReceived");
    socket.off("messageReaction");
    socket.off("userTyping");
    socket.off("userStoppedTyping");
    socket.off("messagesRead");
    socket.off("messageDeleted");
    socket.off("viewOnceConsumed");
    socket.off("messagePinned");
    socket.off("roomDeleted");
    socket.off("locationUpdated");
    socket.off("pollUpdated");
    socket.off("newStatus");
    socket.off("deletedStatus");
    socket.off("messageDelivered");
    socket.off("reminderDue");
    socket.off("eventCreated");
    socket.off("eventUpdated");
    socket.off("eventDeleted");
    socket.off("eventRsvp");
    socket.off("taskCreated");
    socket.off("taskUpdated");
    socket.off("taskDeleted");
    socket.off("messageStarred");
    socket.off("chatPinned");
    socket.off("chatPreferencesUpdated");
    socket.off("labelsUpdated");
    socket.off("draftSync");
    socket.off("messageHidden");
    socket.off("chat:reconnect-resync");

    const { selectedChat } = get();
    // Join room if it's a room chat
    if (selectedChat?.type === "room") {
      socket.emit("joinRoom", selectedChat.id);
    }

    // Auto-resync active chat and metadata on reconnect (namespaced to avoid clobbering auth handler)
    try {
      const prev = socket._chatReconnectHandler;
      if (prev) socket.off("connect", prev);
    } catch {}
    const handleReconnectResync = () => {
      get().resyncCurrentChat();
      get().getUsers();
      get().getRooms();
      get().getChannels?.();
      try { useFriendStore.getState?.()?.getFriends?.(); } catch {}
      get().getLabels?.();
      get().refreshMySyncState?.();
      const current = get().selectedChat;
      if (current?.type === "room") {
        socket.emit("joinRoom", current.id);
      }
    };
    socket.on("connect", handleReconnectResync);
    // Tag handler so unsubscribe can remove only ours
    try {
      socket._chatReconnectHandler = handleReconnectResync;
    } catch {}

    socket.on("newMessage", async (newMessage, clientMessageId) => {
      // Thread replies are delivered separately by threadUpdated and excluded from history.
      if (newMessage.parentMessageId) return;
      const myId = useAuthStore.getState().authUser?._id;
      const myIdStr = idStr(myId);
      const senderIdStr = idStr(newMessage.senderId);
      const receiverIdStr = idStr(newMessage.receiverId);
      const roomIdStr = idStr(newMessage.roomId);
      const isMyMessage = Boolean(senderIdStr && myIdStr && senderIdStr === myIdStr);
      const chatId = roomIdStr || (isMyMessage ? receiverIdStr : senderIdStr);
      if (!chatId) return;

      if (isMyMessage && clientMessageId && newMessage._id) {
        const sendKey = sendKeyFor({ type: roomIdStr ? "room" : "user", id: chatId });
        const queue = get()[sendKey];
        if (queue?.pending?.[clientMessageId] === true) {
          set({ [sendKey]: { ...queue, pending: { ...queue.pending, [clientMessageId]: newMessage } } });
        }
      }

      let processedMessage = newMessage;
      if (processedMessage.isEncrypted || isEncryptedMessage(processedMessage.text)) {
        const key = getConversationKey(
          { id: roomIdStr || chatId, type: roomIdStr ? "room" : "user" },
          myIdStr
        );
        const dec = await decryptMessage(processedMessage.text, key);
        processedMessage = { ...processedMessage, decryptedText: dec };
      }

      // Always update last message in store so sidebar re-sorts & shows preview.
      // When I send a message (e.g. from my other device), also clear that chat's unread badge.
      set((state) => {
        let newUsers = state.users || [];
        const otherUserObj = isMyMessage ? newMessage.receiverId : newMessage.senderId;

        if (otherUserObj && typeof otherUserObj === "object" && otherUserObj._id) {
          const otherId = idStr(otherUserObj._id);
          if (otherId && !newUsers.some((u) => idStr(u._id || u.id) === otherId)) {
            newUsers = [...newUsers, { ...otherUserObj, id: otherUserObj._id }];
          }
        }

        const nextLast = {
          ...(state.lastMessages || {}),
          [chatId]: isMyMessage && clientMessageId && state.lastMessages?.[chatId]?.tempId === clientMessageId && state.lastMessages[chatId].isOptimistic
            ? processedMessage
            : mergeLastMessage(state.lastMessages?.[chatId], processedMessage),
        };

        if (isMyMessage) {
          return {
            lastMessages: nextLast,
            users: clearUnreadCount(newUsers, chatId),
            rooms: clearUnreadCount(state.rooms, chatId),
            channels: clearUnreadCount(state.channels, chatId),
            unreadCounts: state.unreadCounts[chatId] === 0 ? state.unreadCounts : { ...state.unreadCounts, [chatId]: 0 },
          };
        }

        return {
          lastMessages: nextLast,
          users: newUsers,
        };
      });

      if (isMyMessage) {
        try {
          const fs = useFriendStore.getState();
          if (fs?.friends) {
            const friends = clearUnreadCount(fs.friends, chatId);
            if (friends !== fs.friends) useFriendStore.setState({ friends });
          }
        } catch {}
      }

      const activeSelectedChat = get().selectedChat;
      const activeChatIdStr = idStr(activeSelectedChat?.id);
      const isRoomMsg = activeSelectedChat?.type === "room" && Boolean(roomIdStr) && roomIdStr === activeChatIdStr;
      const isUserMsg =
        activeSelectedChat?.type === "user" &&
        !roomIdStr &&
        (activeChatIdStr === myIdStr
          ? senderIdStr === myIdStr && receiverIdStr === myIdStr
          : (senderIdStr === activeChatIdStr && receiverIdStr === myIdStr) ||
            (senderIdStr === myIdStr && receiverIdStr === activeChatIdStr));
      const isWindowVisible = typeof document === "undefined" || !document.hidden;

      if (isRoomMsg || isUserMsg) {
        const msgId = idStr(processedMessage._id);
        let shouldPlaySendSound = false;
        set((state) => {
          const tag = isMyMessage ? clientMessageId : null;
          const pending = tag && state.messages.some(m => m.isOptimistic && m.tempId === tag);
          const exists = state.messages.some(m => idStr(m._id) === msgId);
          shouldPlaySendSound = isMyMessage && !pending && !exists;
          if (pending && !exists) markMessageTickJustSent(msgId);
          return {
            messages: confirmMessage(state.messages, processedMessage, tag),
            scheduledMessages: state.scheduledMessages.some(m => idStr(m._id) === msgId)
              ? state.scheduledMessages.filter(m => idStr(m._id) !== msgId)
              : state.scheduledMessages,
          };
        });

        if (!isMyMessage) {
          const socket = useAuthStore.getState().socket;
          if (socket) {
            socket.emit("messageDelivered", {
              messageId: processedMessage._id,
              senderId: idStr(processedMessage.senderId),
            });
          }
          if (isWindowVisible) {
            get().markMessagesAsRead(activeSelectedChat.id, activeSelectedChat.type);
          } else {
            set((state) => ({
              unreadCounts: {
                ...(state.unreadCounts || {}),
                [chatId]: ((state.unreadCounts || {})[chatId] || 0) + 1,
              },
            }));
          }
          soundManager.playReceiveSound(
            useAuthStore.getState().authUser?.chatPreferences?.[activeSelectedChat.id]?.tone
          );
          const senderName = processedMessage.senderId?.username || "Pulse User";
          const title = activeSelectedChat.type === "room"
            ? `${activeSelectedChat.name} • ${senderName}`
            : senderName;
          const body = processedMessage.decryptedText || processedMessage.text || (processedMessage.image ? imageSnippet(processedMessage) : processedMessage.file ? `📎️ ${processedMessage.file.name}` : processedMessage.audio ? "🎤 Voice Note" : "New message");
          const myUsername = useAuthStore.getState().authUser?.username || "";
          const mentioned =
            activeSelectedChat.type === "room" &&
            !!myUsername &&
            new RegExp(`@${myUsername.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(
              typeof body === "string" ? body : ""
            );
          const chatTitle = activeSelectedChat.type === "room" ? activeSelectedChat.name : senderName;
          // When actively inside this chat, suppress notification banner/tray alert if window is visible
          if (!isWindowVisible) {
            notificationManager.sendNotification({
              title: mentioned ? `${senderName} mentioned you in ${activeSelectedChat.name}` : title,
              chatTitle,
              body,
              icon: processedMessage.senderId?.profilePic || "/favicon.png",
              tag: chatId,
              data: {
                type: "message",
                chatType: activeSelectedChat.type,
                chatId: idStr(activeSelectedChat._id || activeSelectedChat.id) || chatId,
                messageId: processedMessage._id,
                senderName,
              },
            });
          }
        } else {
          if (shouldPlaySendSound) {
            soundManager.playSendSound();
          }
        }
      } else {
        // Increment unread count for the non-active chat (e.g. mobile chats list view)
        if (!isMyMessage) {
          const socket = useAuthStore.getState().socket;
          if (socket) {
            socket.emit("messageDelivered", {
              messageId: processedMessage._id,
              senderId: idStr(processedMessage.senderId),
            });
          }
          set((state) => ({
            unreadCounts: {
              ...(state.unreadCounts || {}),
              [chatId]: ((state.unreadCounts || {})[chatId] || 0) + 1,
            },
          }));
          soundManager.playReceiveSound(
            useAuthStore.getState().authUser?.chatPreferences?.[chatId]?.tone
          );
          const senderName = processedMessage.senderId?.username || "Pulse User";
          const room = roomIdStr
            ? [...(get().rooms || []), ...(get().channels || [])].find((r) => idStr(r._id || r.id) === roomIdStr)
            : null;
          const roomName = room?.name || "Group Chat";
          const chatTitle = roomIdStr ? roomName : senderName;
          const title = roomIdStr ? `${roomName} • ${senderName}` : senderName;
          const body = processedMessage.decryptedText || processedMessage.text || (processedMessage.image ? imageSnippet(processedMessage) : processedMessage.file ? `📎 ${processedMessage.file.name}` : processedMessage.audio ? "🎤 Voice Note" : "New message");
          const myUsername = useAuthStore.getState().authUser?.username || "";
          const mentioned =
            !!roomIdStr &&
            !!myUsername &&
            new RegExp(`@${myUsername.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(
              typeof body === "string" ? body : ""
            );
          notificationManager.sendNotification({
            title: mentioned ? `${senderName} mentioned you in ${roomName}` : title,
            chatTitle,
            body,
            icon: processedMessage.senderId?.profilePic || "/favicon.png",
            tag: chatId,
            force: true,
            data: {
              type: "message",
              chatType: roomIdStr ? "room" : "user",
              chatId,
              messageId: processedMessage._id,
              senderName,
            },
            onClick: () => {
              window.dispatchEvent(
                new CustomEvent("pulse:open-chat", {
                  detail: {
                    type: "message",
                    chatType: roomIdStr ? "room" : "user",
                    chatId,
                    messageId: processedMessage._id,
                  },
                })
              );
            },
          });
        }
      }
    });

    // Real-time thread updates
    socket.on("threadUpdated", async ({ parentMessageId, threadCount, threadLastReply, newReply }) => {
      const parentIdStr = idStr(parentMessageId);
      const { activeThreadMessage, selectedChat } = get();
      const myId = useAuthStore.getState().authUser?._id;

      // Update parent message in chat feed
      set((state) => ({
        messages: (state.messages || []).map((m) =>
          idStr(m._id) === parentIdStr ? { ...m, threadCount, threadLastReply } : m
        ),
      }));

      // If active thread drawer is open for this parent message
      if (activeThreadMessage && idStr(activeThreadMessage._id) === parentIdStr) {
        let processedReply = newReply;
        if (processedReply && (processedReply.isEncrypted || isEncryptedMessage(processedReply.text))) {
          const key = getConversationKey(selectedChat, myId);
          const dec = await decryptMessage(processedReply.text, key);
          processedReply = { ...processedReply, decryptedText: dec };
        }
        if (idStr(get().activeThreadMessage?._id) !== parentIdStr) return;

        set((state) => {
          const replyIdStr = idStr(processedReply?._id);
          const exists = processedReply && state.threadReplies.some((r) => idStr(r._id) === replyIdStr);
          return {
            activeThreadMessage: state.activeThreadMessage
              ? {
                  ...state.activeThreadMessage,
                  threadCount,
                  threadLastReply,
                }
              : state.activeThreadMessage,
            threadReplies: (processedReply && !exists)
              ? [...state.threadReplies, processedReply]
              : state.threadReplies,
          };
        });

        if (newReply && idStr(newReply.senderId?._id || newReply.senderId) !== idStr(myId)) {
          soundManager.playReceiveSound();
        }
      }
    });

    // Real-time message expiration (self-destruct)
    socket.on("messageExpired", ({ messageId }) => {
      get().endWatch(messageId);
      const targetId = idStr(messageId);
      if (!targetId) return;
      const expirePatch = (m) => ({
        ...m,
        isDeleted: true,
        text: "This message has expired and self-destructed",
        decryptedText: "This message has expired and self-destructed",
        image: null,
        audio: null,
        file: null,
        videoNote: null,
        location: null,
        poll: null,
        contact: null,
        reactions: [],
      });
      set((state) => ({
        messages: state.messages.map((m) => (idStr(m._id) === targetId ? expirePatch(m) : m)),
        lastMessages: patchLastMessagesById(state.lastMessages, targetId, expirePatch),
      }));
    });

    // Real-time status updates
    socket.on("newStatus", (status) => {
      const authUser = useAuthStore.getState().authUser;
      const uId = (status.userId?._id || status.userId)?.toString();
      if (!uId || uId === authUser?._id?.toString()) return;

      set((state) => {
        let networkMap = [...state.networkStatuses];
        const personIndex = networkMap.findIndex((p) => p.id?.toString() === uId);
        
        const newStory = {
          id: status._id,
          time: storyTime(status.createdAt),
          text: status.text,
          bg: status.bg,
          mediaUrl: status.mediaUrl || null,
          mediaType: status.mediaType || null,
          viewersCount: (status.viewers || []).length,
        };

        if (personIndex >= 0) {
          const existingPerson = networkMap[personIndex];
          const existingStories = (existingPerson.stories || []).filter((s) => s.id !== newStory.id);
          networkMap[personIndex] = {
            ...existingPerson,
            stories: [...existingStories, newStory],
          };
        } else {
          networkMap.push({
            id: uId,
            user: status.userId?.username || "User",
            avatar: status.userId?.profilePic || "",
            stories: [newStory],
          });
        }
        return { networkStatuses: networkMap };
      });
    });

    socket.on("deletedStatus", ({ statusId, userId }) => {
      const targetUserId = userId?.toString();
      set((state) => {
        return {
          networkStatuses: state.networkStatuses.map((person) => {
            if (person.id?.toString() === targetUserId) {
              return {
                ...person,
                stories: (person.stories || []).filter((s) => s.id !== statusId),
              };
            }
            return person;
          }).filter((person) => (person.stories || []).length > 0)
        };
      });
    });

    // Message reminder fired by the server scheduler
    socket.on("reminderDue", async ({ reminder }) => {
      soundManager.playReceiveSound();
      get().getReminders();
      if (reminder) {
        const myId = useAuthStore.getState().authUser?._id;
        const msg = reminder.messageId && typeof reminder.messageId === "object"
          ? await decryptMessageDoc(reminder.messageId, myId)
          : null;
        const preview = msg
          ? msg.decryptedText ||
            (isEncryptedMessage(msg.text) ? "Message" : msg.text) ||
            (msg.image ? imageSnippet(msg) : msg.file ? `📎️ ${msg.file.name}` : "Message")
          : "You asked to be reminded about a message";
        notificationManager.sendNotification({
          title: "⏰ Message reminder",
          body: String(preview).slice(0, 120),
          icon: "/favicon.png",
          force: true,
        });
        window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
      }
    });

    // Real-time message edited
    socket.on("messageEdited", async (payload) => {
      const targetId = idStr(payload?.messageId);
      if (!targetId) return;
      const myId = idStr(useAuthStore.getState().authUser?._id);
      let textDecrypted = payload.text;
      if (isEncryptedMessage(payload.text)) {
        const msgSenderId = idStr(payload.senderId);
        const msgReceiverId = idStr(payload.receiverId);
        const convTarget = payload.roomId
          ? { id: idStr(payload.roomId), type: "room" }
          : { id: msgSenderId === myId ? msgReceiverId : msgSenderId, type: "user" };
        const key = getConversationKey(convTarget, myId);
        textDecrypted = await decryptMessage(payload.text, key);
      }
      const patch = (m) =>
        idStr(m._id) === targetId
          ? { ...m, text: payload.text, decryptedText: textDecrypted, isEdited: true, updatedAt: payload.updatedAt }
          : m;
      set((state) => ({
        messages: state.messages.map(patch),
        threadReplies: state.threadReplies.map(patch),
        starredMessages: (state.starredMessages || []).map(patch),
        lastMessages: patchLastMessagesById(state.lastMessages, targetId, patch),
      }));
    });

    // Real-time room updates (name, avatar, description, members, admins)
    socket.on("roomUpdated", (updatedRoom) => {
      if (!updatedRoom?._id) return;
      const { rooms, channels, selectedChat } = get();
      const myId = useAuthStore.getState().authUser?._id?.toString();
      const stillMember = (updatedRoom.members || []).some(
        (m) => (m?._id || m)?.toString() === myId
      );
      const idStr = updatedRoom._id?.toString();
      const list = updatedRoom.isChannel ? channels : rooms;
      const setList = (next) =>
        updatedRoom.isChannel ? set({ channels: next }) : set({ rooms: next });
      const known = list.some((r) => (r._id || r.id)?.toString() === idStr);
      const isOpen = selectedChat?.id?.toString() === idStr;

      if (!stillMember) {
        // I was removed (or this was never mine): drop it, and close it if open.
        if (!known && !isOpen) return;
        setList(list.filter((r) => (r._id || r.id)?.toString() !== idStr));
        if (isOpen) set({ selectedChat: null });
        return;
      }

      if (!known) {
        // I was just added: insert live and join its socket room.
        setList([updatedRoom, ...list]);
        socket.emit("joinRoom", updatedRoom._id);
      } else {
        setList(list.map((r) => ((r._id || r.id)?.toString() === idStr ? { ...r, ...updatedRoom } : r)));
      }
      if (isOpen) {
        set({
          selectedChat: {
            ...selectedChat,
            name: updatedRoom.name,
            description: updatedRoom.description,
            members: updatedRoom.members,
            admins: updatedRoom.admins,
            createdBy: updatedRoom.createdBy,
            avatar: updatedRoom.avatar,
            profilePic: updatedRoom.profilePic,
            requireApproval: updatedRoom.requireApproval,
            isChannel: !!updatedRoom.isChannel,
          },
        });
      }
    });


    // Real-time new room creation (server notifies members only; ignore
    // anything we are not a member of so foreign groups never enter the list)
    socket.on("newRoom", (newRoom) => {
      const myId = useAuthStore.getState().authUser?._id?.toString();
      const isMember = (newRoom.members || []).some(
        (m) => (m._id || m)?.toString() === myId
      );
      if (!isMember) return;
      if (newRoom.isChannel) {
        const { channels } = get();
        if (!channels.some((r) => (r._id || r.id)?.toString() === newRoom._id?.toString())) {
          set({ channels: [newRoom, ...channels] });
        }
      } else {
        const { rooms } = get();
        if (!rooms.some((r) => (r._id || r.id)?.toString() === newRoom._id?.toString())) {
          set({ rooms: [newRoom, ...rooms] });
        }
      }
      socket.emit("joinRoom", newRoom._id);
    });

    // Admins learn about incoming join requests live
    socket.on("joinRequestReceived", ({ roomId }) => {
      if (!roomId) return;
      set({ joinRequestPing: { roomId: roomId.toString(), at: Date.now() } });
    });

    // Real-time reactions
    socket.on("messageReaction", ({ messageId, reactions }) => {
      const targetId = idStr(messageId);
      if (!targetId) return;
      set((state) => ({
        messages: state.messages.map((m) =>
          idStr(m._id) === targetId ? { ...m, reactions } : m
        ),
        lastMessages: patchLastMessagesById(state.lastMessages, targetId, (lm) => ({
          ...lm,
          reactions,
        })),
      }));
    });

    // Real-time polls
    socket.on("pollUpdated", ({ messageId, poll }) => {
      const targetId = idStr(messageId);
      if (!targetId) return;
      set((state) => ({
        messages: state.messages.map((m) =>
          idStr(m._id) === targetId ? { ...m, poll } : m
        ),
        lastMessages: patchLastMessagesById(state.lastMessages, targetId, (lm) => ({
          ...lm,
          poll,
        })),
      }));
    });

    // Real-time typing indicators. Entries self-expire: a lost
    // `stopTyping` (disconnect/crash/killed tab) used to leave a permanent
    // ghost "typing..." badge. TTL refreshed on every keystroke event.
    const touchTypingEntry = (targetId, username) => {
      const key = `${targetId}::${username}`;
      if (typingTimers[key]) clearTimeout(typingTimers[key]);
      typingTimers[key] = setTimeout(() => {
        delete typingTimers[key];
        const current = get().typingUsers[targetId] || [];
        if (current.includes(username)) {
          set({
            typingUsers: {
              ...get().typingUsers,
              [targetId]: current.filter((u) => u !== username),
            },
          });
        }
      }, 5000);
    };
    const clearTypingTimer = (targetId, username) => {
      const key = `${targetId}::${username}`;
      if (typingTimers[key]) {
        clearTimeout(typingTimers[key]);
        delete typingTimers[key];
      }
    };

    socket.on("userTyping", ({ username, targetId }) => {
      if (!username || !targetId) return;
      const current = get().typingUsers[targetId] || [];
      if (!current.includes(username)) {
        set({
          typingUsers: {
            ...get().typingUsers,
            [targetId]: [...current, username],
          },
        });
      }
      touchTypingEntry(targetId, username);
    });

    socket.on("userStoppedTyping", ({ targetId, username }) => {
      if (!targetId || !username) return;
      clearTypingTimer(targetId, username);
      const current = get().typingUsers[targetId] || [];
      set({
        typingUsers: {
          ...get().typingUsers,
          [targetId]: current.filter((u) => u !== username),
        },
      });
    });

    // Real-time message delivered receipts
    socket.on("messageDelivered", ({ messageId, delivererId, chatId }) => {
      const delivId = idStr(delivererId);
      const chatKey = idStr(chatId);
      const msgKey = idStr(messageId);
      if (!delivId || !chatKey) return;
      const nowIso = new Date().toISOString();

      set((state) => {
        const updatedLastMessages = { ...(state.lastMessages || {}) };
        const lastMsg = updatedLastMessages[chatKey];
        if (lastMsg && (!msgKey || idStr(lastMsg._id) === msgKey)) {
          const mergedDeliveries = mergeReceiptEntries(lastMsg.deliveries, [{ userId: delivId, at: nowIso }]);
          if (mergedDeliveries.length !== (lastMsg.deliveries?.length || 0)) {
            updatedLastMessages[chatKey] = {
              ...lastMsg,
              deliveries: mergedDeliveries,
            };
          }
        }

        const updates = { lastMessages: updatedLastMessages };
        if (state.selectedChat && idStr(state.selectedChat.id) === chatKey) {
          updates.messages = state.messages.map((m) => {
            if (msgKey && idStr(m._id) !== msgKey) return m;
            const mergedDeliveries = mergeReceiptEntries(m.deliveries, [{ userId: delivId, at: nowIso }]);
            if (mergedDeliveries.length === (m.deliveries?.length || 0)) return m;
            return { ...m, deliveries: mergedDeliveries };
          });
        }
        return updates;
      });
    });

    // Real-time read receipts
    socket.on("messagesRead", ({ chatId, readerId, type: _type }) => {
      const myId = idStr(useAuthStore.getState().authUser?._id);
      const readerKey = idStr(readerId);
      const chatKey = idStr(chatId);
      if (!readerKey || !chatKey) return;
      const isMyRead = readerKey === myId;
      const nowIso = new Date().toISOString();

      if (isMyRead) {
        try {
          const fs = useFriendStore.getState();
          if (fs?.friends) {
            useFriendStore.setState({
              friends: fs.friends.map((f) =>
                idStr(f._id || f.id) === chatKey ? { ...f, unreadCount: 0 } : f
              ),
            });
          }
        } catch {}
      }

      set((state) => {
        const updatedLastMessages = { ...(state.lastMessages || {}) };
        const lastMsg = updatedLastMessages[chatKey];
        if (lastMsg) {
          const mergedReadBy = mergeIdList(lastMsg.readBy, [readerKey]);
          const mergedReads = mergeReceiptEntries(lastMsg.reads, [{ userId: readerKey, at: nowIso }]);
          if (
            mergedReadBy.length !== (lastMsg.readBy?.length || 0) ||
            mergedReads.length !== (lastMsg.reads?.length || 0)
          ) {
            updatedLastMessages[chatKey] = {
              ...lastMsg,
              readBy: mergedReadBy,
              reads: mergedReads,
            };
          }
        }

        const updates = {
          lastMessages: updatedLastMessages,
          ...(isMyRead
            ? {
                unreadCounts: { ...(state.unreadCounts || {}), [chatKey]: 0 },
                rooms: (state.rooms || []).map((r) =>
                  idStr(r._id || r.id) === chatKey ? { ...r, unreadCount: 0 } : r
                ),
                channels: (state.channels || []).map((c) =>
                  idStr(c._id || c.id) === chatKey ? { ...c, unreadCount: 0 } : c
                ),
                users: (state.users || []).map((u) =>
                  idStr(u._id || u.id) === chatKey ? { ...u, unreadCount: 0 } : u
                ),
              }
            : {}),
        };

        if (state.selectedChat && idStr(state.selectedChat.id) === chatKey) {
          updates.messages = state.messages.map((m) => {
            const mergedReadBy = mergeIdList(m.readBy, [readerKey]);
            const mergedReads = mergeReceiptEntries(m.reads, [{ userId: readerKey, at: nowIso }]);
            if (
              mergedReadBy.length === (m.readBy?.length || 0) &&
              mergedReads.length === (m.reads?.length || 0)
            ) {
              return m;
            }
            return { ...m, readBy: mergedReadBy, reads: mergedReads };
          });
        }

        return updates;
      });
    });

    // Real-time message deletion
    socket.on("messageDeleted", ({ messageId }) => {
      get().endWatch(messageId);
      const targetId = idStr(messageId);
      if (!targetId) return;
      const deletePatch = (m) => ({
        ...m,
        isDeleted: true,
        text: "This message was deleted",
        decryptedText: "This message was deleted",
        image: null,
        audio: null,
        file: null,
        videoNote: null,
        location: null,
        poll: null,
        contact: null,
        reactions: [],
      });
      set((state) => ({
        messages: state.messages.map((m) => (idStr(m._id) === targetId ? deletePatch(m) : m)),
        lastMessages: patchLastMessagesById(state.lastMessages, targetId, deletePatch),
      }));
    });

    // View-once media fully consumed: wipe the payload everywhere
    socket.on("viewOnceConsumed", ({ messageId }) => {
      const targetId = idStr(messageId);
      if (!targetId) return;
      const consumePatch = (m) => ({ ...m, image: null, audio: null, viewOnceType: null, viewOnceOpened: true });
      set((state) => ({
        messages: state.messages.map((m) =>
          idStr(m._id || m.id) === targetId ? consumePatch(m) : m
        ),
        threadReplies: state.threadReplies.map((m) => idStr(m._id) === targetId ? consumePatch(m) : m),
        lastMessages: patchLastMessagesById(state.lastMessages, targetId, consumePatch),
      }));
    });

    // Real-time message pinning
    socket.on("messagePinned", ({ messageId, isPinned }) => {
      const targetId = idStr(messageId);
      if (!targetId) return;
      const pinPatch = (m) => ({ ...m, isPinned });
      set((state) => ({
        messages: state.messages.map((m) => (idStr(m._id) === targetId ? pinPatch(m) : m)),
        lastMessages: patchLastMessagesById(state.lastMessages, targetId, pinPatch),
      }));
    });

    // Real-time group deletion (leave-last-out, creator delete, kick cleanup)
    socket.on("roomDeleted", ({ roomId }) => {
      if (!roomId) return;
      const { rooms, channels, selectedChat } = get();
      const idStr = roomId.toString();
      set({
        rooms: (rooms || []).filter((r) => (r._id || r.id)?.toString() !== idStr),
        channels: (channels || []).filter((r) => (r._id || r.id)?.toString() !== idStr),
        selectedChat: selectedChat?.id?.toString() === idStr ? null : selectedChat,
      });
    });

    // Real-time live-location position updates
    socket.on("locationUpdated", get().applyLocation);

    // Real-time group events
    const upsertEvent = (event) => {
      set((state) => {
        const exists = state.events.some((e) => e._id === event._id);
        const next = exists
          ? state.events.map((e) => (e._id === event._id ? event : e))
          : [...state.events, event];
        return {
          events: next.sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt)),
        };
      });
    };
    socket.on("eventCreated", ({ event }) => {
      if (!event) return;
      upsertEvent(event);
      soundManager.playReceiveSound();
    });
    socket.on("eventUpdated", ({ event }) => {
      if (!event) return;
      upsertEvent(event);
    });
    socket.on("eventRsvp", ({ event }) => {
      if (!event) return;
      upsertEvent(event);
    });
    socket.on("eventDeleted", ({ eventId }) => {
      set((state) => ({ events: state.events.filter((e) => e._id !== eventId) }));
    });

    // Real-time tasks
    socket.on("taskCreated", ({ task }) => {
      if (!task?._id) return;
      set((state) => {
        if (state.tasks.some((t) => t._id === task._id)) return state;
        return { tasks: [task, ...state.tasks] };
      });
      soundManager.playReceiveSound();
    });
    socket.on("taskUpdated", ({ task }) => {
      if (!task?._id) return;
      set((state) => ({
        tasks: state.tasks.map((t) => (t._id === task._id ? task : t)),
      }));
    });
    socket.on("taskDeleted", ({ task }) => {
      const deletedId = task?._id;
      if (!deletedId) return;
      set((state) => ({ tasks: state.tasks.filter((t) => t._id !== deletedId) }));
    });

    // ---- Multi-device self-sync (same account on phone + laptop) ----
    // Star toggled on one device: mirror starredBy + starred list on the other.
    socket.on("messageStarred", ({ messageId, isStarred, starredBy }) => {
      if (!messageId) return;
      const myId = useAuthStore.getState().authUser?._id;
      const { messages, starredMessages } = get();
      const updatedMessages = messages.map((m) =>
        (m._id || m.id)?.toString() === messageId.toString()
          ? { ...m, starredBy: starredBy ?? m.starredBy }
          : m
      );
      let updatedStarred = starredMessages || [];
      if (isStarred) {
        const target = updatedMessages.find((m) => (m._id || m.id)?.toString() === messageId.toString());
        if (target && !updatedStarred.some((m) => (m._id || m.id)?.toString() === messageId.toString())) {
          updatedStarred = [{ ...target, starredBy: starredBy ?? target.starredBy }, ...updatedStarred];
        } else {
          updatedStarred = updatedStarred.map((m) =>
            (m._id || m.id)?.toString() === messageId.toString()
              ? { ...m, starredBy: starredBy ?? m.starredBy }
              : m
          );
        }
        void myId;
      } else {
        updatedStarred = updatedStarred.filter(
          (m) => (m._id || m.id)?.toString() !== messageId.toString()
        );
      }
      set({ messages: updatedMessages, starredMessages: updatedStarred });
    });

    // Chat pinned/unpinned on one device: mirror pinnedChats on the other.
    socket.on("chatPinned", ({ pinnedChats }) => {
      if (!Array.isArray(pinnedChats)) return;
      const authState = useAuthStore.getState();
      if (authState?.authUser) {
        useAuthStore.setState({
          authUser: { ...authState.authUser, pinnedChats },
        });
      }
    });

    // Archive / disappearing-timer / tone / lock flag changed on one device.
    socket.on("chatPreferencesUpdated", ({ chatId, preferences }) => {
      if (!chatId) return;
      const key = chatId.toString();
      const authState = useAuthStore.getState();
      if (authState?.authUser) {
        const prev = authState.authUser.chatPreferences || {};
        useAuthStore.setState({
          authUser: {
            ...authState.authUser,
            chatPreferences: { ...prev, [key]: { ...(prev[key] || {}), ...(preferences || {}) } },
          },
        });
      }
      // Keep the sidebar archived section consistent across devices.
      if (preferences && Object.prototype.hasOwnProperty.call(preferences, "archived")) {
        const archived = !!preferences.archived;
        set((state) => {
          const has = (state.archivedChats || []).includes(key);
          if (archived && !has) {
            const next = [...(state.archivedChats || []), key];
            try { localStorage.setItem("pulse-archived-chats", JSON.stringify(next)); } catch {}
            return { archivedChats: next };
          }
          if (!archived && has) {
            const next = (state.archivedChats || []).filter((id) => id !== key);
            try { localStorage.setItem("pulse-archived-chats", JSON.stringify(next)); } catch {}
            return { archivedChats: next };
          }
          return state;
        });
      }
      // Per-chat theme changed on my other device: apply it live.
      if (preferences && typeof preferences.theme === "string" && preferences.theme) {
        try {
          const parsed = preferences.theme.startsWith("{") ? JSON.parse(preferences.theme) : preferences.theme;
          set((state) => {
            const next = { ...(state.chatThemes || {}), [key]: parsed };
            try { localStorage.setItem("pulse-chat-themes", JSON.stringify(next)); } catch {}
            return { chatThemes: next };
          });
        } catch {}
      }
    });

    // Labels created/deleted/assigned on one device: refetch on the other.
    socket.on("labelsUpdated", () => {
      try { get().getLabels?.(); } catch {}
    });

    // Draft typed on my other device (phone <-> laptop): mirror it silently.
    socket.on("draftSync", ({ chatId, text }) => {
      try { get().applyRemoteDraft?.(chatId, text); } catch {}
    });

    // Delete-for-me synced from another signed-in device of the same user.
    socket.on("messageHidden", async ({ messageId, chatId, newLastMessage }) => {
      const hiddenId = idStr(messageId);
      const chatKey = idStr(chatId);
      if (!hiddenId) return;
      const myIdStr = idStr(useAuthStore.getState().authUser?._id);
      const decLast =
        newLastMessage && myIdStr ? await decryptMessageDoc(newLastMessage, myIdStr) : newLastMessage || null;

      set((state) => {
        const nextLast = { ...(state.lastMessages || {}) };
        let changedLast = false;
        for (const key of Object.keys(nextLast)) {
          if (idStr(nextLast[key]?._id) === hiddenId) {
            if (decLast) nextLast[key] = decLast;
            else delete nextLast[key];
            changedLast = true;
          }
        }
        if (chatKey && newLastMessage !== undefined && !nextLast[chatKey] && decLast) {
          nextLast[chatKey] = decLast;
          changedLast = true;
        }
        return {
          messages: (state.messages || []).filter((m) => idStr(m._id || m.id) !== hiddenId),
          threadReplies: (state.threadReplies || []).filter((r) => idStr(r._id || r.id) !== hiddenId),
          starredMessages: (state.starredMessages || []).filter((m) => idStr(m._id || m.id) !== hiddenId),
          ...(changedLast ? { lastMessages: nextLast } : {}),
        };
      });
    });
  },

  unsubscribeFromMessages: () => {
    const socket = useAuthStore.getState().socket;
    if (!socket) return;
    
    // Only remove our chat reconnect handler, not the auth presence handler
    if (socket._chatReconnectHandler) {
      socket.off("connect", socket._chatReconnectHandler);
      socket._chatReconnectHandler = null;
    }
    socket.off("chat:reconnect-resync");
    socket.off("newMessage");
    socket.off("threadUpdated");
    socket.off("messageReaction");
    socket.off("messageEdited");
    socket.off("newRoom");
    socket.off("joinRequestReceived");
    socket.off("userTyping");
    socket.off("userStoppedTyping");
    socket.off("messagesRead");
    socket.off("messageDeleted");
    socket.off("viewOnceConsumed");
    socket.off("messagePinned");
    socket.off("roomDeleted");
    socket.off("locationUpdated");
    socket.off("messageExpired");
    socket.off("roomUpdated");
    socket.off("pollUpdated");
    socket.off("newStatus");
    socket.off("deletedStatus");
    socket.off("messageDelivered");
    socket.off("reminderDue");
    socket.off("eventCreated");
    socket.off("eventUpdated");
    socket.off("eventDeleted");
    socket.off("eventRsvp");
    socket.off("taskCreated");
    socket.off("taskUpdated");
    socket.off("taskDeleted");
    socket.off("messageStarred");
    socket.off("chatPinned");
    socket.off("chatPreferencesUpdated");
    socket.off("labelsUpdated");
    socket.off("draftSync");
    socket.off("messageHidden");
  },

  deleteMessage: async (messageId) => {
    try {
      await axiosInstance.delete(`/chat/message/${messageId}`);
      get().endWatch(messageId);
      const targetId = idStr(messageId);
      const deletePatch = (m) => ({
        ...m,
        isDeleted: true,
        text: "This message was deleted",
        decryptedText: "This message was deleted",
        image: null,
        audio: null,
        file: null,
        videoNote: null,
        location: null,
        poll: null,
        contact: null,
        reactions: [],
      });
      set((state) => ({
        messages: state.messages.map((m) => (idStr(m._id) === targetId ? deletePatch(m) : m)),
        lastMessages: patchLastMessagesById(state.lastMessages, targetId, deletePatch),
      }));
      return { success: true };
    } catch (error) {
      console.error("Error deleting message:", error);
      return { success: false };
    }
  },

  // Delete for me: hides any message from my own views only
  hideMessage: async (messageId) => {
    try {
      const res = await axiosInstance.post(`/chat/message/${messageId}/hide`);
      const hiddenId = idStr(messageId);
      const myIdStr = idStr(useAuthStore.getState().authUser?._id);
      const hasServerLast = res.data && "newLastMessage" in res.data;
      const decServerLast =
        hasServerLast && res.data.newLastMessage && myIdStr
          ? await decryptMessageDoc(res.data.newLastMessage, myIdStr)
          : res.data?.newLastMessage || null;

      set((state) => {
        const nextLast = { ...(state.lastMessages || {}) };
        let changedLast = false;
        Object.keys(nextLast).forEach((key) => {
          if (idStr(nextLast[key]?._id) === hiddenId) {
            if (hasServerLast) {
              if (decServerLast) nextLast[key] = decServerLast;
              else delete nextLast[key];
            } else {
              const mine =
                state.selectedChat && key === idStr(state.selectedChat.id)
                  ? state.messages || []
                  : [];
              const rest = mine.filter((m) => idStr(m._id || m.id) !== hiddenId);
              if (rest.length > 0) nextLast[key] = rest[rest.length - 1];
              else delete nextLast[key];
            }
            changedLast = true;
          }
        });
        return {
          messages: (state.messages || []).filter((m) => idStr(m._id || m.id) !== hiddenId),
          threadReplies: (state.threadReplies || []).filter((r) => idStr(r._id || r.id) !== hiddenId),
          starredMessages: (state.starredMessages || []).filter((m) => idStr(m._id || m.id) !== hiddenId),
          ...(changedLast ? { lastMessages: nextLast } : {}),
        };
      });
      return { success: true };
    } catch (error) {
      console.error("Error hiding message:", error);
      return { success: false };
    }
  },

  togglePinMessage: async (messageId) => {
    try {
      const res = await axiosInstance.post(`/chat/message/${messageId}/pin`);
      const targetId = idStr(messageId);
      const pinPatch = (m) => ({ ...m, isPinned: res.data.isPinned });
      set((state) => ({
        messages: state.messages.map((m) => (idStr(m._id) === targetId ? pinPatch(m) : m)),
        lastMessages: patchLastMessagesById(state.lastMessages, targetId, pinPatch),
      }));
      return { success: true, isPinned: res.data.isPinned };
    } catch (error) {
      console.error("Error toggling pin message:", error);
      return { success: false };
    }
  },

  pendingJumpMessageId: null,

  // Jump to any message (e.g. from Starred drawer): switches chat first if
  // the message lives in a different conversation, then scrolls to it.
  jumpToMessage: (msg) => {
    const msgId = msg?._id || msg;
    if (!msgId) return;
    const myId = useAuthStore.getState().authUser?._id?.toString();
    const state = get();
    const roomId = (msg?.roomId?._id || msg?.roomId)?.toString();

    let target = null;
    if (roomId) {
      const room =
        (state.rooms || []).find((r) => (r._id || r.id)?.toString() === roomId) ||
        (state.channels || []).find((r) => (r._id || r.id)?.toString() === roomId);
      target = {
        id: roomId,
        _id: roomId,
        type: "room",
        name: room?.name || "Group",
        description: room?.description || "",
        members: room?.members || [],
        createdBy: room?.createdBy,
        admins: room?.admins,
        avatar: room?.avatar,
        profilePic: room?.profilePic,
        isChannel: !!room?.isChannel,
      };
    } else if (msg && typeof msg === "object") {
      const senderId = (msg.senderId?._id || msg.senderId)?.toString();
      const receiverId = (msg.receiverId?._id || msg.receiverId)?.toString();
      const otherId = senderId === myId ? receiverId : senderId;
      if (otherId) {
        const friends = useFriendStore.getState().friends || [];
        const users = state.users || [];
        const person = [...friends, ...users].find(
          (f) => (f._id || f.id)?.toString() === otherId
        );
        const fallbackName =
          senderId === myId ? "Saved Messages" : msg.senderId?.username || "Chat";
        target = {
          id: otherId,
          type: "user",
          name: person?.username || fallbackName,
          profilePic: person?.profilePic,
          avatar: person?.profilePic || person?.avatar,
        };
      }
    }

    set({ pendingJumpMessageId: msgId, isStarredOpen: false });
    if (target?.id && state.selectedChat?.id?.toString() !== target.id.toString()) {
      get().setSelectedChat(target);
    }

    // Poll until the message element is rendered (covers chat-switch load time)
    // Tracked + cancellable: a new jump clears the previous timer.
    try {
      if (get()._jumpTimer) clearInterval(get()._jumpTimer);
    } catch {}
    let tries = 0;
    const jumpId = msgId;
    const timer = setInterval(() => {
      // Stale timer (a newer jump started) — stop.
      try {
        if (get().pendingJumpMessageId !== jumpId) {
          clearInterval(timer);
          return;
        }
      } catch {}
      tries++;
      const el = typeof document !== "undefined" && document.getElementById(`msg-${msgId}`);
      if (el) {
        clearInterval(timer);
        try {
          if (get()._jumpTimer === timer) set({ _jumpTimer: null });
        } catch {}
        set({ pendingJumpMessageId: null });
        el.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
        el.classList.add("ring-2", "ring-accent-primary", "rounded-2xl", "shadow-glow");
        setTimeout(() => el.classList.remove("ring-2", "ring-accent-primary", "shadow-glow"), 2000);
      } else if (tries > 25) {
        clearInterval(timer);
        try {
          if (get()._jumpTimer === timer) set({ _jumpTimer: null });
        } catch {}
        set({ pendingJumpMessageId: null });
      }
    }, 300);
    set({ _jumpTimer: timer });
  },

  setSelectedChat: (chat) => {
    const current = get().selectedChat;
    const socket = useAuthStore.getState().socket;
    const counts = get().unreadCounts;
    const activeId = chat ? idStr(chat.id || chat._id) || null : null;
    const unread = activeId && counts[activeId] !== 0 ? { ...counts, [activeId]: 0 } : counts;
    if (activeId) {
      notificationManager.clearNotification(activeId, { activating: true });
    }
    notificationManager.setActiveChat(activeId);
    setActiveNativeChat(activeId);

    // Stay joined to all member room Socket.io channels (never emit `leaveRoom`
    // on chat switch/close) so the Sidebar stays live for every group/channel.
    if (socket && chat?.type === "room" && activeId) {
      socket.emit("joinRoom", activeId);
    }

    const sameChat =
      current?.id?.toString() === chat?.id?.toString() && (current?.type || null) === (chat?.type || null);
    if (!sameChat) {
      historyRequest++;
      set({ 
        selectedChat: chat, 
        messages: [], 
        scheduledMessages: [],
        isMessagesLoading: chat ? true : false,
        replyingTo: null,
        editingMessage: null,
        isStarredOpen: false,
        isGroupInfoOpen: false,
        isThreadOpen: false,
        activeThreadMessage: null,
        threadReplies: [],
        unreadCounts: unread,
      });
    } else {
      set({ selectedChat: chat, unreadCounts: unread });
    }
  },

  openChatById: (chatId, chatType = "user", extra = {}) => {
    if (!chatId) return;
    const targetId = String(chatId);
    const type = chatType === "room" ? "room" : "user";
    const st = get();

    // Ensure mobile view switches to chats/groups
    set({ mobileTab: type === "room" ? "groups" : "chats" });

    if (type === "room") {
      const allRooms = [...(st.rooms || []), ...(st.channels || [])];
      const r = allRooms.find((x) => (x._id || x.id)?.toString() === targetId);
      get().setSelectedChat({
        id: targetId,
        _id: r?._id || targetId,
        name: r?.name || extra?.senderName || extra?.name || extra?.title || "Group Chat",
        type: "room",
        description: r?.description || "",
        members: r?.members || [],
        createdBy: r?.createdBy,
        admins: r?.admins || [],
        avatar: r?.avatar,
        profilePic: r?.profilePic,
        isChannel: !!(r?.isChannel || extra?.isChannel),
      });
      return;
    }

    // Direct User Chat
    const authUser = useAuthStore.getState().authUser;
    if (authUser && (authUser._id || authUser.id)?.toString() === targetId) {
      get().setSelectedChat({
        id: targetId,
        _id: targetId,
        name: "Saved Messages",
        type: "user",
        profilePic: authUser.profilePic,
      });
      return;
    }

    const allUsers = [...(st.users || []), ...(useFriendStore.getState().friends || [])];
    const u = allUsers.find((x) => (x._id || x.id)?.toString() === targetId);
    get().setSelectedChat({
      id: targetId,
      _id: u?._id || targetId,
      name: u?.username || extra?.senderName || extra?.name || extra?.title || "Chat",
      type: "user",
      profilePic: u?.profilePic || extra?.icon || "",
    });

    if (!u) {
      st.getUsers?.().catch(() => {});
    }
  },

  getScheduledMessages: async (chatId, type) => {
    try {
      const res = await axiosInstance.get(`/chat/scheduled/${chatId}?type=${type}`);
      const authUser = useAuthStore.getState().authUser;
      const key = getConversationKey({ id: chatId, type }, authUser?._id);

      const decrypted = await Promise.all(
        res.data.map(async (m) => {
          if (m.isEncrypted || isEncryptedMessage(m.text)) {
            const dec = await decryptMessage(m.text, key);
            return { ...m, decryptedText: dec };
          }
          return m;
        })
      );

      set({ scheduledMessages: decrypted });
      return decrypted;
    } catch (error) {
      console.error("Error fetching scheduled messages:", error);
      return [];
    }
  },

  cancelScheduledMessage: async (messageId) => {
    try {
      await axiosInstance.delete(`/chat/scheduled/${messageId}`);
      set((state) => ({
        scheduledMessages: state.scheduledMessages.filter((m) => m._id !== messageId),
      }));
      return { success: true };
    } catch (error) {
      console.error("Error cancelling scheduled message:", error);
      return { success: false };
    }
  },

  updateGroupInfo: async (roomId, data) => {
    try {
      const res = await axiosInstance.put(`/chat/rooms/${roomId}`, data);
      const updatedRoom = res.data;
      const { rooms, channels, selectedChat } = get();
      set({
        rooms: (rooms || []).map((r) => (r._id === roomId ? updatedRoom : r)),
        channels: (channels || []).map((c) => (c._id === roomId ? updatedRoom : c)),
        selectedChat: selectedChat?.id === roomId ? { ...selectedChat, ...updatedRoom } : selectedChat,
      });
      return { success: true, room: updatedRoom };
    } catch (error) {
      console.error("Error updating group info:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  kickGroupMember: async (roomId, userId) => {
    try {
      const res = await axiosInstance.delete(`/chat/rooms/${roomId}/members/${userId}`);
      const updatedRoom = res.data.room;
      const { rooms, channels, selectedChat } = get();
      set({
        rooms: (rooms || []).map((r) => (r._id === roomId ? updatedRoom : r)),
        channels: (channels || []).map((c) => (c._id === roomId ? updatedRoom : c)),
        selectedChat: selectedChat?.id === roomId ? { ...selectedChat, ...updatedRoom } : selectedChat,
      });
      return { success: true };
    } catch (error) {
      console.error("Error kicking group member:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  addGroupMembers: async (roomId, memberIds) => {
    try {
      const res = await axiosInstance.post(`/chat/rooms/${roomId}/members`, { memberIds });
      const updatedRoom = res.data.room;
      const { rooms, channels, selectedChat } = get();
      set({
        rooms: (rooms || []).map((r) => (r._id === roomId ? updatedRoom : r)),
        channels: (channels || []).map((c) => (c._id === roomId ? updatedRoom : c)),
        selectedChat: selectedChat?.id === roomId ? { ...selectedChat, ...updatedRoom } : selectedChat,
      });
      return { success: true, room: updatedRoom };
    } catch (error) {
      console.error("Error adding group members:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  toggleGroupAdmin: async (roomId, userId) => {
    try {
      const res = await axiosInstance.post(`/chat/rooms/${roomId}/admins`, { userId });
      const updatedRoom = res.data.room;
      const { rooms, channels, selectedChat } = get();
      set({
        rooms: (rooms || []).map((r) => (r._id === roomId ? updatedRoom : r)),
        channels: (channels || []).map((c) => (c._id === roomId ? updatedRoom : c)),
        selectedChat: selectedChat?.id === roomId ? { ...selectedChat, ...updatedRoom } : selectedChat,
      });
      return { success: true, room: updatedRoom };
    } catch (error) {
      console.error("Error toggling group admin:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  // ---- Group invite links, leave & delete ----
  createInviteCode: async (roomId) => {
    try {
      const res = await axiosInstance.post(`/chat/rooms/${roomId}/invite`);
      return { success: true, inviteCode: res.data.inviteCode };
    } catch (error) {
      console.error("Error creating invite link:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  revokeInviteCode: async (roomId) => {
    try {
      await axiosInstance.delete(`/chat/rooms/${roomId}/invite`);
      return { success: true };
    } catch (error) {
      console.error("Error revoking invite link:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  joinGroupByCode: async (code) => {
    try {
      const clean = (code || "").trim();
      if (!clean) return { success: false, error: "Invite code is required" };
      const res = await axiosInstance.post(`/chat/rooms/join/${encodeURIComponent(clean)}`);
      const room = res.data;
      const { rooms } = get();
      if (room?._id && !rooms.some((r) => (r._id || r.id)?.toString() === room._id.toString())) {
        set({ rooms: [room, ...rooms] });
      }
      return { success: true, room };
    } catch (error) {
      console.error("Error joining group:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  leaveGroup: async (roomId) => {
    try {
      const res = await axiosInstance.post(`/chat/rooms/${roomId}/leave`);
      const { rooms, channels, selectedChat } = get();
      const idStr = roomId?.toString();
      if (res.data?.deleted || !res.data?.room) {
        set({
          rooms: (rooms || []).filter((r) => (r._id || r.id)?.toString() !== idStr),
          channels: (channels || []).filter((c) => (c._id || c.id)?.toString() !== idStr),
          selectedChat: selectedChat?.id?.toString() === idStr ? null : selectedChat,
        });
      } else {
        const updatedRoom = res.data.room;
        set({
          rooms: (rooms || []).map((r) => ((r._id || r.id)?.toString() === idStr ? updatedRoom : r)),
          channels: (channels || []).map((c) => ((c._id || c.id)?.toString() === idStr ? updatedRoom : c)),
          selectedChat: selectedChat?.id?.toString() === idStr ? null : selectedChat,
        });
      }
      return { success: true, deleted: !!res.data?.deleted, transferredTo: res.data?.transferredTo };
    } catch (error) {
      console.error("Error leaving group:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  deleteGroup: async (roomId) => {
    try {
      await axiosInstance.delete(`/chat/rooms/${roomId}`);
      const { rooms, channels, selectedChat } = get();
      const idStr = roomId?.toString();
      set({
        rooms: (rooms || []).filter((r) => (r._id || r.id)?.toString() !== idStr),
        channels: (channels || []).filter((c) => (c._id || c.id)?.toString() !== idStr),
        selectedChat: selectedChat?.id?.toString() === idStr ? null : selectedChat,
      });
      return { success: true };
    } catch (error) {
      console.error("Error deleting group:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  // ---- Broadcast channels ----
  channels: [],
  publicChannels: [],
  isChannelsLoading: false,

  getChannels: async () => {
    try {
      const res = await axiosInstance.get("/chat/channels");
      const list = res.data || [];
      const authUser = useAuthStore.getState().authUser;
      const fetchedUnread = {};
      const fetchedLast = {};

      await Promise.all(list.map(async (c) => {
        const cid = idStr(c?._id);
        if (!cid) return;
        if (c.unreadCount !== undefined) fetchedUnread[cid] = c.unreadCount;
        if (c.lastMessage) {
          let lastMsg = c.lastMessage;
          if (lastMsg.isEncrypted || isEncryptedMessage(lastMsg.text)) {
            const key = getConversationKey({ id: cid, type: "room" }, authUser?._id);
            const dec = await decryptMessage(lastMsg.text, key);
            lastMsg = { ...lastMsg, decryptedText: dec };
          }
          c.lastMessage = lastMsg;
          fetchedLast[cid] = lastMsg;
        } else {
          fetchedLast[cid] = null;
        }
      }));

      set((state) => {
        const nextUnread = { ...(state.unreadCounts || {}) };
        const nextLast = { ...(state.lastMessages || {}) };
        const activeId =
          state.selectedChat?.type === "room" ? idStr(state.selectedChat.id) : null;
        const isVisible = typeof document === "undefined" || !document.hidden;

        for (const [cid, count] of Object.entries(fetchedUnread)) {
          nextUnread[cid] = activeId && cid === activeId && isVisible ? 0 : count;
        }
        for (const [cid, msg] of Object.entries(fetchedLast)) {
          const merged = mergeLastMessage(nextLast[cid], msg);
          if (merged) nextLast[cid] = merged;
          else delete nextLast[cid];
        }
        return { channels: list, unreadCounts: nextUnread, lastMessages: nextLast };
      });
      return list;
    } catch (error) {
      console.error("Error fetching channels:", error);
      return [];
    }
  },

  getPublicChannels: async (q = "") => {
    set({ isChannelsLoading: true });
    try {
      const res = await axiosInstance.get(`/chat/channels/directory${q ? `?q=${encodeURIComponent(q)}` : ""}`);
      set({ publicChannels: res.data || [] });
      return res.data;
    } catch (error) {
      console.error("Error fetching channel directory:", error);
      return [];
    } finally {
      set({ isChannelsLoading: false });
    }
  },

  createChannel: async ({ name, description }) => {
    try {
      const res = await axiosInstance.post("/chat/channels", { name, description });
      const room = res.data;
      const { channels } = get();
      if (room?._id && !channels.some((r) => (r._id || r.id)?.toString() === room._id.toString())) {
        set({ channels: [room, ...channels] });
      }
      return { success: true, room };
    } catch (error) {
      console.error("Error creating channel:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  followChannel: async (roomId) => {
    try {
      const res = await axiosInstance.post(`/chat/channels/${roomId}/follow`);
      const room = res.data;
      const { channels } = get();
      if (room?._id && !channels.some((r) => (r._id || r.id)?.toString() === room._id.toString())) {
        set({ channels: [room, ...channels] });
      }
      return { success: true, room };
    } catch (error) {
      console.error("Error following channel:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  unfollowChannel: async (roomId) => {
    try {
      await axiosInstance.post(`/chat/channels/${roomId}/unfollow`);
      const { channels, selectedChat } = get();
      const idStr = roomId?.toString();
      set({
        channels: (channels || []).filter((r) => (r._id || r.id)?.toString() !== idStr),
        selectedChat: selectedChat?.id?.toString() === idStr ? null : selectedChat,
      });
      return { success: true };
    } catch (error) {
      console.error("Error unfollowing channel:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  // ---- Membership approval ----
  toggleJoinApproval: async (roomId) => {
    try {
      const res = await axiosInstance.put(`/chat/rooms/${roomId}/approval`);
      const updatedRoom = res.data?.room;
      if (updatedRoom) {
        const { rooms, selectedChat } = get();
        const idStr = roomId?.toString();
        set({
          rooms: (rooms || []).map((r) => ((r._id || r.id)?.toString() === idStr ? updatedRoom : r)),
          selectedChat: selectedChat?.id?.toString() === idStr ? { ...selectedChat, ...updatedRoom } : selectedChat,
        });
      }
      return { success: true, requireApproval: res.data?.requireApproval, room: updatedRoom };
    } catch (error) {
      console.error("Error toggling join approval:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  getJoinRequests: async (roomId) => {
    try {
      const res = await axiosInstance.get(`/chat/rooms/${roomId}/requests`);
      return res.data || [];
    } catch (error) {
      console.error("Error fetching join requests:", error);
      return [];
    }
  },

  resolveJoinRequest: async (roomId, userId, action) => {
    try {
      const res = await axiosInstance.post(`/chat/rooms/${roomId}/requests/${userId}`, { action });
      if (res.data?.approved && res.data?.room) {
        const updatedRoom = res.data.room;
        const { rooms, selectedChat } = get();
        const idStr = roomId?.toString();
        set({
          rooms: (rooms || []).map((r) => ((r._id || r.id)?.toString() === idStr ? updatedRoom : r)),
          selectedChat: selectedChat?.id?.toString() === idStr ? { ...selectedChat, ...updatedRoom } : selectedChat,
        });
      }
      return { success: true, ...res.data };
    } catch (error) {
      console.error("Error resolving join request:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  // ---- Broadcast lists ----
  broadcasts: [],
  isBroadcastsLoading: false,

  getBroadcasts: async () => {
    set({ isBroadcastsLoading: true });
    try {
      const res = await axiosInstance.get("/chat/broadcasts");
      set({ broadcasts: res.data || [] });
      return res.data;
    } catch (error) {
      console.error("Error fetching broadcasts:", error);
      return [];
    } finally {
      set({ isBroadcastsLoading: false });
    }
  },

  createBroadcast: async ({ name, recipientIds }) => {
    try {
      const res = await axiosInstance.post("/chat/broadcasts", { name, recipientIds });
      set((state) => ({ broadcasts: [res.data, ...state.broadcasts] }));
      return { success: true, list: res.data };
    } catch (error) {
      console.error("Error creating broadcast:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  updateBroadcast: async (id, { name, recipientIds }) => {
    try {
      const res = await axiosInstance.put(`/chat/broadcasts/${id}`, { name, recipientIds });
      set((state) => ({
        broadcasts: state.broadcasts.map((b) => (b._id === id ? res.data : b)),
      }));
      return { success: true, list: res.data };
    } catch (error) {
      console.error("Error updating broadcast:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  deleteBroadcast: async (id) => {
    try {
      await axiosInstance.delete(`/chat/broadcasts/${id}`);
      set((state) => ({ broadcasts: state.broadcasts.filter((b) => b._id !== id) }));
      return { success: true };
    } catch (error) {
      console.error("Error deleting broadcast:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  sendBroadcast: async (id, messageData) => {
    try {
      const res = await axiosInstance.post(`/chat/broadcasts/${id}/send`, messageData);
      return { success: true, ...res.data };
    } catch (error) {
      console.error("Error sending broadcast:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  // One device session across the inbox, composer and expanded map.
  liveShare: null,
  endWatch: (messageId) => {
    const session = get().liveShare;
    if (!session || session.messageId !== messageId) return;
    session.dispose?.();
    set({ liveShare: null });
  },

  applyLocation: ({ messageId, location, liveUntil }) => {
    if (!messageId) return;
    if (liveUntil && Date.parse(liveUntil) <= Date.now()) get().endWatch(messageId);
    const { messages } = get();
    const message = messages.find(m => idStr(m._id || m.id) === idStr(messageId));
    if (!message?.location || message.isDeleted) return;
    // A late PUT / socket echo cannot extend a share that has already ended.
    if (Date.parse(liveUntil) > Date.parse(message.liveUntil)) return;
    const patch = { ...message, location: location ?? message.location, liveUntil: liveUntil ?? message.liveUntil };
    if (location && Date.parse(patch.liveUntil) > Date.now()) patch.locationReceivedAt = Date.now();
    set({ messages: messages.map(m => m === message ? patch : m) });
  },

  shareLiveLocation: async (send, payload, recipient) => {
    if (get().liveShare) return { success: false };
    const reservation = { recipient, status: "Starting" };
    set({ liveShare: reservation });
    let result;
    try {
      result = await send(payload);
    } catch (error) {
      if (get().liveShare === reservation) set({ liveShare: null });
      throw error;
    }
    if (get().liveShare !== reservation) return { success: false };
    const messageId = result?.data?._id;
    const liveUntil = result?.data?.liveUntil;
    const until = Date.parse(liveUntil);
    if (!messageId || !(until > Date.now())) {
      set({ liveShare: null });
      if (messageId) showNotice("The pin was sent, but live updates did not start.");
      return result;
    }

    const dispose = watchLiveLocation({
      gps: navigator.geolocation,
      until,
      status: status => {
        const session = get().liveShare;
        if (session?.messageId === messageId && session.status !== status) set({ liveShare: { ...session, status } });
      },
      finish: reason => {
        if (reason === "denied") {
          get().stopLiveLocation(messageId);
          showNotice("Location access was lost. Live updates have stopped.");
        } else {
          get().endWatch(messageId);
          get().applyLocation({ messageId, liveUntil: new Date().toISOString() });
        }
      },
      upload: async (point, signal) => {
        try {
          const { data } = await axiosInstance.put(`/chat/message/${messageId}/location`, point, { signal, timeout: 15000 });
          if (!signal.aborted) get().applyLocation({ messageId, location: data.location ?? point, liveUntil: data.liveUntil });
          return { success: true };
        } catch (error) {
          return { success: false, expired: [401, 403, 404, 410].includes(error.response?.status) };
        }
      },
    });
    set({ liveShare: { messageId, recipient, liveUntil, dispose, status: "" } });
    return result;
  },

  stopLiveLocation: async messageId => {
    // Stop collecting coordinates immediately even if the server is unreachable.
    get().endWatch(messageId);
    try {
      const { data } = await axiosInstance.post(`/chat/message/${messageId}/stop-live`, {}, { timeout: 12000 });
      get().applyLocation({ messageId, liveUntil: data.liveUntil || new Date().toISOString() });
      return { success: true };
    } catch {
      return { success: false };
    }
  },

  forwardMessage: async ({ message, targetChat, silent }) => {
    try {
      const authUser = useAuthStore.getState().authUser;
      const plainText = message.decryptedText || message.text || "";
      let textToSend = plainText;
      let isEncrypted = false;

      if (plainText) {
        const key = getConversationKey(targetChat, authUser?._id);
        textToSend = await encryptMessage(plainText, key);
        isEncrypted = isEncryptedMessage(textToSend);
      }

      // Unopened view-once media must never leak through forwarding
      const viewOnceBlocked = message.viewOnce && !message.viewOnceOpened;
      const fwdImage = viewOnceBlocked ? null : message.image || null;
      const fwdAudio = viewOnceBlocked ? null : message.audio || null;
      const fwdVideo = viewOnceBlocked ? null : message.videoNote || null;
      if (!plainText && !fwdImage && !fwdAudio && !fwdVideo && !message.file && !message.contact && !message.poll) {
        return { success: false, error: "View-once media can't be forwarded" };
      }

      const payload = {
        text: textToSend,
        image: fwdImage,
        isSticker: Boolean(fwdImage && message.isSticker),
        videoNote: fwdVideo,
        audio: fwdAudio,
        file: message.file || null,
        contact: message.contact || null,
        poll: message.poll?.options?.length > 0 ? message.poll : null,
        isForwarded: true,
        isEncrypted,
      };

      if (targetChat.type === "room") {
        payload.roomId = targetChat.id;
      }

      const endpoint = `/chat/send/${targetChat.type === "user" ? targetChat.id : ""}`;
      const res = await axiosInstance.post(endpoint, payload);

      const returnedMessage = {
        ...res.data,
        decryptedText: plainText,
      };

      set((state) => {
        const cur = state.selectedChat;
        if (
          cur &&
          cur.id?.toString() === targetChat.id?.toString() &&
          (cur.type || null) === (targetChat.type || null)
        ) {
          const exists = state.messages.some((m) => m._id === returnedMessage._id);
          return exists ? state : { messages: [...state.messages, returnedMessage] };
        }
        return state;
      });
      if (!silent) soundManager.playSendSound();
      return { success: true, data: returnedMessage };
    } catch (error) {
      console.error("Error in forwardMessage:", error);
      return { success: false, error: error.message };
    }
  },

  // WhatsApp-style bulk forward: forwards every selected message in order
  forwardMessages: async ({ messages: messagesToForward, targetChat }) => {
    const list = Array.isArray(messagesToForward) ? messagesToForward : [];
    if (list.length === 0 || !targetChat) {
      return { success: false, error: "Nothing to forward" };
    }
    // Preserve chronological order regardless of selection order
    const ordered = [...list].sort(
      (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
    );
    const results = [];
    for (const message of ordered) {
      results.push(await get().forwardMessage({ message, targetChat, silent: true }));
    }
    const okCount = results.filter((r) => r.success).length;
    if (okCount > 0) soundManager.playSendSound();
    return {
      success: okCount === ordered.length,
      forwardedCount: okCount,
      totalCount: ordered.length,
    };
  },

  // ---- Group Announcements ----
  announcements: [],
  showAnnouncementsOnly: false,
  setShowAnnouncementsOnly: (val) => set({ showAnnouncementsOnly: val }),
  getAnnouncements: async (roomId) => {
    if (!roomId) return [];
    try {
      const res = await axiosInstance.get(`/chat/rooms/${roomId}/announcements`);
      const authUser = useAuthStore.getState().authUser;
      // Key of the requested room — selectedChat may be a different chat.
      const key = getConversationKey({ id: roomId, type: "room" }, authUser?._id);
      const decrypted = await Promise.all(
        (res.data || []).map(async (m) => {
          if (m.isEncrypted || isEncryptedMessage(m.text)) {
            try {
              const dec = await decryptMessage(m.text, key);
              return { ...m, decryptedText: dec };
            } catch {}
          }
          return m;
        })
      );
      set({ announcements: decrypted });
      return decrypted;
    } catch (error) {
      console.error("Error fetching announcements:", error);
      return [];
    }
  },

  // ---- Group Events ----
  events: [],
  isEventsOpen: false,
  setIsEventsOpen: (val) => set({ isEventsOpen: val }),
  getEvents: async (roomId, includePast = false) => {
    if (!roomId) return [];
    try {
      const res = await axiosInstance.get(
        `/chat/rooms/${roomId}/events${includePast ? "?includePast=true" : ""}`
      );
      set({ events: res.data || [] });
      return res.data || [];
    } catch (error) {
      console.error("Error fetching events:", error);
      return [];
    }
  },
  createEvent: async (payload) => {
    try {
      const res = await axiosInstance.post("/chat/events", payload);
      set((state) => ({
        events: [...state.events, res.data].sort(
          (a, b) => new Date(a.startsAt) - new Date(b.startsAt)
        ),
      }));
      soundManager.playSendSound();
      return { success: true, data: res.data };
    } catch (error) {
      console.error("Error creating event:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },
  updateEvent: async (eventId, payload) => {
    try {
      const res = await axiosInstance.put(`/chat/events/${eventId}`, payload);
      set((state) => ({
        events: state.events.map((e) => (e._id === eventId ? res.data : e)),
      }));
      return { success: true, data: res.data };
    } catch (error) {
      console.error("Error updating event:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },
  cancelEvent: async (eventId) => {
    try {
      await axiosInstance.delete(`/chat/events/${eventId}`);
      set((state) => ({ events: state.events.filter((e) => e._id !== eventId) }));
      return { success: true };
    } catch (error) {
      console.error("Error cancelling event:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },
  rsvpEvent: async (eventId, status) => {
    try {
      const res = await axiosInstance.post(`/chat/events/${eventId}/rsvp`, { status });
      set((state) => ({
        events: state.events.map((e) => (e._id === eventId ? res.data : e)),
      }));
      return { success: true, data: res.data };
    } catch (error) {
      console.error("Error RSVPing to event:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },

  // ---- Tasks ----
  tasks: [],
  isTasksOpen: false,
  tasksScope: "chat", // 'chat' | 'mine'
  setIsTasksOpen: (val) => set({ isTasksOpen: val }),
  setTasksScope: (val) => set({ tasksScope: val }),
  getTasks: async (params = {}) => {
    try {
      const search = new URLSearchParams();
      if (params.roomId) search.set("roomId", params.roomId);
      if (params.peerId) search.set("peerId", params.peerId);
      if (params.scope) search.set("scope", params.scope);
      if (params.showDone) search.set("showDone", "true");
      const res = await axiosInstance.get(`/chat/tasks?${search.toString()}`);
      set({ tasks: res.data || [] });
      return res.data || [];
    } catch (error) {
      console.error("Error fetching tasks:", error);
      return [];
    }
  },
  createTask: async (payload) => {
    try {
      const res = await axiosInstance.post("/chat/tasks", payload);
      set((state) => ({ tasks: [res.data, ...state.tasks] }));
      soundManager.playSendSound();
      return { success: true, data: res.data };
    } catch (error) {
      console.error("Error creating task:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },
  toggleTask: async (taskId) => {
    try {
      const res = await axiosInstance.post(`/chat/tasks/${taskId}/toggle`);
      set((state) => ({
        tasks: state.tasks.map((t) => (t._id === taskId ? res.data : t)),
      }));
      return { success: true, data: res.data };
    } catch (error) {
      console.error("Error toggling task:", error);
      return { success: false };
    }
  },
  deleteTask: async (taskId) => {
    try {
      await axiosInstance.delete(`/chat/tasks/${taskId}`);
      set((state) => ({ tasks: state.tasks.filter((t) => t._id !== taskId) }));
      return { success: true };
    } catch (error) {
      console.error("Error deleting task:", error);
      return { success: false };
    }
  },

  // ---- Chat Labels ----
  labels: [],
  chatLabels: {},
  getLabels: async () => {
    try {
      const res = await axiosInstance.get("/chat/labels");
      set({ labels: res.data?.labels || [], chatLabels: res.data?.chatLabels || {} });
      return res.data;
    } catch (error) {
      console.error("Error fetching labels:", error);
      return { labels: [], chatLabels: {} };
    }
  },
  createLabel: async ({ name, color }) => {
    try {
      const res = await axiosInstance.post("/chat/labels", { name, color });
      set((state) => ({ labels: [...state.labels, res.data] }));
      return { success: true, data: res.data };
    } catch (error) {
      console.error("Error creating label:", error);
      return { success: false, error: error.response?.data?.error || error.message };
    }
  },
  deleteLabel: async (labelId) => {
    try {
      await axiosInstance.delete(`/chat/labels/${labelId}`);
      set((state) => {
        const chatLabels = { ...state.chatLabels };
        Object.keys(chatLabels).forEach((chatId) => {
          chatLabels[chatId] = (chatLabels[chatId] || []).filter((id) => id !== labelId);
          if (chatLabels[chatId].length === 0) delete chatLabels[chatId];
        });
        return { labels: state.labels.filter((l) => l._id !== labelId), chatLabels };
      });
      return { success: true };
    } catch (error) {
      console.error("Error deleting label:", error);
      return { success: false };
    }
  },
  setChatLabels: async (chatId, labelIds) => {
    try {
      const res = await axiosInstance.put(`/chat/labels/chat/${chatId}`, { labelIds });
      set((state) => ({
        chatLabels: { ...state.chatLabels, [chatId]: res.data?.labelIds || [] },
      }));
      return { success: true };
    } catch (error) {
      console.error("Error setting chat labels:", error);
      return { success: false };
    }
  },

  // ---- Global Search ----
  globalSearchResults: [],
  isGlobalSearchLoading: false,
  searchMessages: async (filters = {}) => {
    set({ isGlobalSearchLoading: true });
    try {
      const search = new URLSearchParams();
      Object.entries(filters).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") search.set(k, String(v));
      });
      const res = await axiosInstance.get(`/chat/search?${search.toString()}`);
      const authUser = useAuthStore.getState().authUser;
      const decrypted = await Promise.all(
        (res.data || []).map((m) => decryptMessageDoc(m, authUser?._id))
      );
      set({ globalSearchResults: decrypted });
      return decrypted;
    } catch (error) {
      console.error("Error searching messages:", error);
      return [];
    } finally {
      set({ isGlobalSearchLoading: false });
    }
  },
  clearGlobalSearch: () => set({ globalSearchResults: [] }),
}));

// Global permanent notification & deep link dispatcher
if (typeof window !== "undefined") {
  window.pulseOpenChat = (chatId, chatType, extra) => {
    useChatStore.getState().openChatById(chatId, chatType, extra);
  };
  window.addEventListener("pulse:open-chat", (e) => {
    const d = e?.detail || {};
    if (d.chatId) {
      useChatStore.getState().openChatById(d.chatId, d.chatType || "user", d);
    }
  });
  window.addEventListener("pulse:open-call-from", (e) => {
    const d = e?.detail || {};
    if (d.callerId) {
      useChatStore.getState().openChatById(d.callerId, "user", d);
    }
  });
}
