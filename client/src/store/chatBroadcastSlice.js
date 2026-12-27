import { axiosInstance } from "../lib/axios";
import { useAuthStore } from "./useAuthStore";
import { decryptMessage, getConversationKey, isEncryptedMessage } from "../lib/crypto";

// Broadcast lists and Group Announcements slice for useChatStore.
// Kept behavior-identical to preserve store API and selectors.
export const createBroadcastSlice = (set) => ({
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
            } catch (err) {
              console.warn("[Crypto] Failed to decrypt announcement:", m._id, err?.message || err);
            }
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
});
