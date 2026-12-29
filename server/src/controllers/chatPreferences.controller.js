import User from "../models/User.model.js";
import { io } from "../lib/socket.js";

const isValidChatKey = (chatId) =>
  typeof chatId === "string" && chatId.length > 0 && chatId.length <= 64 && !chatId.includes(".") && !chatId.includes("$");

export const toggleArchiveChat = async (req, res) => {
  try {
    const { id: chatId } = req.params;
    const userId = req.user._id;

    if (!isValidChatKey(chatId)) {
      return res.status(400).json({ error: "Invalid chat id" });
    }

    const existing = await User.findById(userId).select("chatPreferences").lean();
    if (!existing) return res.status(404).json({ error: "User not found" });
    const isArchived = existing?.chatPreferences?.[chatId]?.archived || false;

    const updated = await User.findByIdAndUpdate(
      userId,
      { $set: { [`chatPreferences.${chatId}.archived`]: !isArchived } },
      { returnDocument: "after" }
    ).select("chatPreferences").lean();

    res.status(200).json({
      success: true,
      chatId,
      archived: !isArchived,
      preferences: updated?.chatPreferences?.[chatId] || { archived: !isArchived },
    });
    try {
      io.to(userId.toString()).emit("chatPreferencesUpdated", {
        chatId,
        preferences: updated?.chatPreferences?.[chatId] || { archived: !isArchived },
      });
    } catch {}
  } catch (error) {
    console.error("Error in toggleArchiveChat: ", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const setChatPreferences = async (req, res) => {
  try {
    const { chatId } = req.params;
    const { disappearing, tone, locked, theme, wallpaper } = req.body || {};
    const userId = req.user._id;

    if (!isValidChatKey(chatId)) {
      return res.status(400).json({ error: "Invalid chat id" });
    }
    if (disappearing !== null && disappearing !== undefined && ![5, 60, 3600, 86400].includes(Number(disappearing))) {
      return res.status(400).json({ error: "Invalid disappearing timer value" });
    }
    if (tone !== null && tone !== undefined && !["chime", "bell", "pop", "marimba"].includes(tone)) {
      return res.status(400).json({ error: "Invalid notification tone" });
    }
    if (locked !== null && locked !== undefined && typeof locked !== "boolean") {
      return res.status(400).json({ error: "Invalid lock flag" });
    }
    if (theme !== null && theme !== undefined && (typeof theme !== "string" || theme.length > 4000)) {
      return res.status(400).json({ error: "Invalid theme value" });
    }
    if (wallpaper !== null && wallpaper !== undefined && (typeof wallpaper !== "string" || wallpaper.length > 2000)) {
      return res.status(400).json({ error: "Invalid wallpaper value" });
    }

    const update = {};
    if (disappearing !== undefined) update[`chatPreferences.${chatId}.disappearing`] = disappearing;
    if (tone !== undefined) update[`chatPreferences.${chatId}.tone`] = tone;
    if (locked !== undefined) update[`chatPreferences.${chatId}.locked`] = locked;
    if (theme !== undefined) update[`chatPreferences.${chatId}.theme`] = theme;
    if (wallpaper !== undefined) update[`chatPreferences.${chatId}.wallpaper`] = wallpaper;

    if (Object.keys(update).length === 0) {
      const existing = await User.findById(userId).select("chatPreferences").lean();
      if (!existing) return res.status(404).json({ error: "User not found" });
      const preferences = existing?.chatPreferences?.[chatId] || {};
      try {
        io.to(userId.toString()).emit("chatPreferencesUpdated", { chatId, preferences });
      } catch {}
      return res.status(200).json({
        success: true,
        chatId,
        preferences,
      });
    }

    const updated = await User.findByIdAndUpdate(userId, { $set: update }, { returnDocument: "after" })
      .select("chatPreferences")
      .lean();
    if (!updated) return res.status(404).json({ error: "User not found" });

    const preferences = updated?.chatPreferences?.[chatId] || {};
    try {
      io.to(userId.toString()).emit("chatPreferencesUpdated", { chatId, preferences });
    } catch {}

    res.status(200).json({
      success: true,
      chatId,
      preferences,
    });
  } catch (error) {
    console.error("Error in setChatPreferences: ", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const togglePinChat = async (req, res) => {
  try {
    const { chatId } = req.params;
    const myId = req.user._id;

    if (!chatId || typeof chatId !== "string" || chatId.length > 64) {
      return res.status(400).json({ error: "Invalid chat id" });
    }

    const user = await User.findById(myId).select("pinnedChats").lean();
    const current = user?.pinnedChats || [];
    const isPinned = current.includes(chatId);
    const next = isPinned
      ? current.filter((id) => id !== chatId)
      : [...current, chatId].slice(0, 20);

    await User.findByIdAndUpdate(myId, { $set: { pinnedChats: next } });
    try {
      io.to(myId.toString()).emit("chatPinned", { chatId, pinned: !isPinned, pinnedChats: next });
    } catch {}
    res.status(200).json({ success: true, chatId, pinned: !isPinned, pinnedChats: next });
  } catch (error) {
    console.error("Error in togglePinChat:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};
