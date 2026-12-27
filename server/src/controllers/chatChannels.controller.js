import mongoose from "mongoose";
import Room from "../models/Room.model.js";
import { io } from "../lib/socket.js";
import { serializePublicRoom } from "../lib/roomRole.js";
import { emitRoomUpdated } from "../lib/roomEvents.js";

export const createChannel = async (req, res) => {
  try {
    const { name, description, avatar } = req.body || {};
    const userId = req.user._id;

    if (typeof name !== "string" || !name.trim() || name.trim().length > 100) {
      return res.status(400).json({ error: "Channel name is required (1-100 chars)" });
    }
    if (description !== undefined && (typeof description !== "string" || description.length > 500)) {
      return res.status(400).json({ error: "Description too long (max 500 chars)" });
    }
    if (avatar !== undefined && (typeof avatar !== "string" || avatar.length > 2048)) {
      return res.status(400).json({ error: "Invalid avatar URL" });
    }
    const trimmed = name.trim();
    const formattedName = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
    const existingRoom = await Room.findOne({ name: formattedName });
    if (existingRoom) {
      return res.status(400).json({ error: "A group or channel with this name already exists" });
    }

    const newRoom = new Room({
      name: formattedName,
      description: typeof description === "string" ? description.trim() : "",
      avatar: typeof avatar === "string" ? avatar : "",
      members: [userId],
      followers: [userId],
      createdBy: userId,
      admins: [userId],
      isChannel: true,
    });

    await newRoom.save();

    const populated = await Room.findById(newRoom._id)
      .populate("members", "username profilePic status")
      .populate("createdBy", "username profilePic")
      .populate("admins", "username profilePic")
      .lean();

    io.in(userId.toString()).socketsJoin(populated._id.toString());
    io.to(userId.toString()).emit("newRoom", populated);

    res.status(201).json(populated);
  } catch (error) {
    console.error("Error in createChannel controller:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

// Public directory: every channel with follower counts + my follow state
export const getPublicChannels = async (req, res) => {
  try {
    const myId = req.user._id.toString();
    const q = (req.query.q || "").trim().slice(0, 50);
    const filter = { isChannel: true };
    if (q) {
      filter.name = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    }
    const channels = await Room.find(filter)
      .select("name description avatar createdBy createdAt members followers")
      .populate("createdBy", "username")
      .sort({ updatedAt: -1 })
      .limit(100)
      .lean();
    res.status(200).json(
      channels.map((c) => ({
        _id: c._id,
        name: c.name,
        description: c.description,
        avatar: c.avatar,
        createdBy: c.createdBy,
        createdAt: c.createdAt,
        followersCount: (c.followers || []).length,
        followed: (c.followers || []).some((f) => (f?._id || f)?.toString() === myId),
      }))
    );
  } catch (error) {
    console.error("Error in getPublicChannels:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const followChannel = async (req, res) => {
  try {
    const { roomId } = req.params;
    const myId = req.user._id;
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return res.status(400).json({ error: "Invalid channel id" });
    }

    const room = await Room.findById(roomId);
    if (!room || !room.isChannel) {
      return res.status(404).json({ error: "Channel not found" });
    }
    await Room.updateOne(
      { _id: roomId },
      { $addToSet: { members: myId, followers: myId } }
    );
    const updated = await Room.findById(roomId)
      .populate("members", "username profilePic status")
      .populate("createdBy", "username profilePic")
      .populate("admins", "username profilePic")
      .lean();

    io.in(myId.toString()).socketsJoin(roomId.toString());
    io.to(myId.toString()).emit("newRoom", serializePublicRoom(updated));
    emitRoomUpdated(updated);

    res.status(200).json(serializePublicRoom(updated));
  } catch (error) {
    console.error("Error in followChannel:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const unfollowChannel = async (req, res) => {
  try {
    const { roomId } = req.params;
    const myId = req.user._id;
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return res.status(400).json({ error: "Invalid channel id" });
    }

    const room = await Room.findById(roomId).select("isChannel admins createdBy").lean();
    if (!room || !room.isChannel) {
      return res.status(404).json({ error: "Channel not found" });
    }
    // Creators/admins can't silently orphan the channel; use Leave/Delete.
    const isOwner =
      room.createdBy?.toString() === myId.toString() ||
      (room.admins || []).some((a) => a.toString() === myId.toString());
    if (isOwner) {
      return res.status(403).json({ error: "Channel owners must transfer or delete the channel instead" });
    }
    await Room.updateOne(
      { _id: roomId },
      { $pull: { members: myId, followers: myId } }
    );
    // Drop live delivery to the unfollowed sockets immediately.
    for (const [, sock] of io.of("/").sockets) {
      try {
        if (sock.userId?.toString() === myId.toString()) sock.leave(roomId.toString());
      } catch {}
    }
    io.to(myId.toString()).emit("roomDeleted", { roomId });

    res.status(200).json({ success: true, roomId });
  } catch (error) {
    console.error("Error in unfollowChannel:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};
