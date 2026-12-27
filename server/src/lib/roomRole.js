import mongoose from "mongoose";
import Room from "../models/Room.model.js";

// Shared helper: room membership + admin checks for collaboration endpoints
export const getRoomRole = async (roomId, userId) => {
  if (!roomId || !mongoose.Types.ObjectId.isValid(roomId)) {
    return { room: null, isMember: false, isAdmin: false, isCreator: false };
  }
  const room = await Room.findById(roomId)
    .select("members admins createdBy isChannel requireApproval joinRequests")
    .lean();
  if (!room) return { room: null, isMember: false, isAdmin: false, isCreator: false };
  const uid = userId.toString();
  const isMember = (room.members || []).some((m) => m.toString() === uid);
  const isCreator = room.createdBy?.toString() === uid;
  const isAdmin =
    isCreator || (room.admins || []).some((a) => a.toString() === uid);
  return { room, isMember, isAdmin, isCreator };
};

// Strip admin-only fields (inviteCode, joinRequests) before broadcasting a room over Socket.io
export const serializePublicRoom = (room) => {
  if (!room) return room;
  const obj = typeof room.toObject === "function" ? room.toObject() : { ...room };
  delete obj.inviteCode;
  delete obj.joinRequests;
  return obj;
};
