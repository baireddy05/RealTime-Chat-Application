import mongoose from "mongoose";
import User from "../models/User.model.js";
import { io } from "../lib/socket.js";

const LABEL_COLORS = ["#6366f1", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#06b6d4", "#ec4899", "#84cc16"];
const isSafeChatKey = (chatId) =>
  typeof chatId === "string" && chatId.length > 0 && chatId.length <= 64 && !chatId.includes(".") && !chatId.includes("$");

export const getLabels = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select("labels chatLabels").lean();
    if (!user) return res.status(404).json({ error: "User not found" });
    const chatLabels = {};
    if (user.chatLabels) {
      for (const [k, v] of Object.entries(user.chatLabels instanceof Map ? Object.fromEntries(user.chatLabels) : user.chatLabels)) {
        chatLabels[k] = v;
      }
    }
    res.status(200).json({ labels: user.labels || [], chatLabels });
  } catch (error) {
    console.error("Error in getLabels: ", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const createLabel = async (req, res) => {
  try {
    const { name, color } = req.body || {};
    if (typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ error: "Label name is required" });
    }
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ error: "User not found" });
    if ((user.labels || []).length >= 20) {
      return res.status(400).json({ error: "Maximum 20 labels allowed" });
    }
    const cleanName = name.trim().slice(0, 30);
    if ((user.labels || []).some((l) => l.name.toLowerCase() === cleanName.toLowerCase())) {
      return res.status(400).json({ error: "A label with this name already exists" });
    }
    const cleanColor = LABEL_COLORS.includes(color) ? color : LABEL_COLORS[(user.labels || []).length % LABEL_COLORS.length];
    user.labels.push({ name: cleanName, color: cleanColor });
    await user.save();
    const created = user.labels[user.labels.length - 1];
    // Self-sync labels across this user's devices (phone + laptop).
    try {
      io.to(req.user._id.toString()).emit("labelsUpdated", { action: "created", label: created });
    } catch {}
    res.status(201).json(created);
  } catch (error) {
    console.error("Error in createLabel: ", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const deleteLabel = async (req, res) => {
  try {
    const { labelId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(labelId)) {
      return res.status(400).json({ error: "Invalid label id" });
    }
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ error: "User not found" });
    const exists = (user.labels || []).some((l) => l._id.toString() === labelId);
    if (!exists) return res.status(404).json({ error: "Label not found" });
    user.labels = user.labels.filter((l) => l._id.toString() !== labelId);
    // Remove from all chat assignments
    if (user.chatLabels) {
      for (const [chatId, ids] of user.chatLabels.entries()) {
        const next = (ids || []).filter((id) => id !== labelId);
        if (next.length === 0) user.chatLabels.delete(chatId);
        else user.chatLabels.set(chatId, next);
      }
    }
    await user.save();
    // Self-sync labels across this user's devices (phone + laptop).
    try {
      io.to(req.user._id.toString()).emit("labelsUpdated", { action: "deleted", labelId });
    } catch {}
    res.status(200).json({ success: true, labelId });
  } catch (error) {
    console.error("Error in deleteLabel: ", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const setChatLabels = async (req, res) => {
  try {
    const { chatId } = req.params;
    const { labelIds } = req.body || {};
    if (!isSafeChatKey(chatId)) return res.status(400).json({ error: "Invalid chat id" });
    if (!Array.isArray(labelIds) || labelIds.length > 5) {
      return res.status(400).json({ error: "Provide up to 5 label ids" });
    }
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ error: "User not found" });
    const validIds = new Set((user.labels || []).map((l) => l._id.toString()));
    for (const id of labelIds) {
      if (typeof id !== "string" || !mongoose.Types.ObjectId.isValid(id) || !validIds.has(id)) {
        return res.status(400).json({ error: "Unknown label id" });
      }
    }
    if (!user.chatLabels) user.chatLabels = new Map();
    if (labelIds.length === 0) user.chatLabels.delete(chatId);
    else user.chatLabels.set(chatId, labelIds.map(String));
    await user.save();
    // Self-sync chat-label assignment across this user's devices.
    try {
      io.to(req.user._id.toString()).emit("labelsUpdated", { action: "assigned", chatId, labelIds: labelIds.map(String) });
    } catch {}
    res.status(200).json({ chatId, labelIds: labelIds.map(String) });
  } catch (error) {
    console.error("Error in setChatLabels: ", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};
