import { axiosInstance } from "../lib/axios";
import { useAuthStore } from "./useAuthStore";
import { decryptMessage, getConversationKey, isEncryptedMessage } from "../lib/crypto";
import { idStr, mergeLastMessage } from "../lib/messageSync";
import { decryptMessageDoc } from "../lib/chatStoreHelpers";

// Broadcast channels & global search slice for useChatStore.
// Kept behavior-identical to preserve store API and selectors.
export const createChannelsAndSearchSlice = (set, get) => ({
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
      const targetId = roomId?.toString();
      set({
        channels: (channels || []).filter((r) => (r._id || r.id)?.toString() !== targetId),
        selectedChat: selectedChat?.id?.toString() === targetId ? null : selectedChat,
      });
      return { success: true };
    } catch (error) {
      console.error("Error unfollowing channel:", error);
      return { success: false, error: error.response?.data?.error || error.message };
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
});
