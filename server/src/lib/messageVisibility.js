import Room from "../models/Room.model.js";

// Shared socket broadcasts have no viewer. Only a sender-specific response
// may include the original media outside the atomic open endpoint.
export function visibleMessage(message, viewerId) {
  if (!message?.viewOnce) return message;
  const m = message.toObject?.() ?? message;
  const viewer = viewerId?.toString();
  const sender = (m.senderId?._id ?? m.senderId)?.toString();
  const opened = !(m.image || m.audio) ||
    (m.viewedOnceBy || []).some((id) => id.toString() === viewer);
  const showOriginal = viewer && viewer === sender && !opened;
  return {
    ...m,
    image: showOriginal ? m.image : null,
    audio: showOriginal ? m.audio : null,
    viewOnceType: opened ? null : m.image ? "image" : "audio",
    viewOnceOpened: opened,
    viewedOnceBy: [],
  };
}

// A reminder can outlive the original message or the user's membership.
export async function visibleReminders(reminders) {
  const roomIds = reminders.map((r) => r.messageId?.roomId).filter(Boolean);
  const rooms = roomIds.length ? await Room.find({ _id: { $in: roomIds } }).select("members").lean() : [];
  const members = new Map(rooms.map((room) => [String(room._id), new Set(room.members.map(String))]));
  return reminders.map((reminder) => {
    const m = reminder.messageId;
    const uid = String(reminder.userId);
    const allowed = m && !m.isDeleted && !m.isScheduled && !(m.expiresAt && m.expiresAt <= new Date()) &&
      !m.hiddenFor?.some((id) => String(id) === uid) &&
      (m.roomId ? members.get(String(m.roomId))?.has(uid) :
        [String(m.senderId?._id ?? m.senderId), String(m.receiverId)].includes(uid));
    return { ...reminder, messageId: allowed ? visibleMessage(m, uid) : null };
  });
}

export const availableNow = () => ({
  isScheduled: { $ne: true },
  $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }],
});
