import { axiosInstance } from "../lib/axios";
import { soundManager } from "../lib/sound";

// Events, Tasks, and Chat Labels slice for useChatStore.
// Kept pure and behavior-identical to preserve store API and selectors.
export const createCollaborationSlice = (set) => ({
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
});
