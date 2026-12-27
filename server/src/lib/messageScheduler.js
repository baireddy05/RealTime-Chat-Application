import Message from "../models/Message.model.js";
import Reminder from "../models/Reminder.model.js";
import Room from "../models/Room.model.js";
import User from "../models/User.model.js";
import { visibleMessage, availableNow, visibleReminders } from "./messageVisibility.js";
import { io } from "./socket.js";
import { notifyNewMessage } from "./notify.js";

async function canDispatch(msg) {
  const sender = msg.senderId;
  if (!sender) return { ok: false, room: null };
  if (msg.parentMessageId && !await Message.exists({
    _id: msg.parentMessageId, isDeleted: false, ...availableNow(),
  })) return { ok: false, room: null };
  if (msg.roomId) {
    const [room, userExists] = await Promise.all([
      Room.findOne({ _id: msg.roomId, members: sender })
        .select("name members isChannel createdBy admins").lean(),
      User.exists({ _id: sender }),
    ]);
    if (!room || !userExists) return { ok: false, room: null };
    const ok = (!room.isChannel && !msg.isAnnouncement) || sender.equals(room.createdBy) ||
      room.admins.some((id) => sender.equals(id));
    return { ok, room };
  }
  const users = await User.find({ _id: { $in: [sender, msg.receiverId] } }).select("blockedUsers").lean();
  const ok = users.length === (sender.equals(msg.receiverId) ? 1 : 2) &&
    users.every((user) => !user.blockedUsers?.some((id) =>
      id.equals(user._id.equals(sender) ? msg.receiverId : sender)));
  return { ok, room: null };
}

export const startMessageScheduler = () => {
  let running = false;
  return setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const now = new Date();

      // 1. Dispatch scheduled messages that have reached their scheduled time
      // Atomic claim (isScheduled true -> false) prevents duplicate dispatch on overlapping ticks.
      const readyMessages = await Message.find({
        isScheduled: true,
        isDeleted: { $ne: true },
        scheduleFailed: { $ne: true },
        scheduledFor: { $lte: now },
      })
        .sort({ scheduledFor: 1 })
        .limit(50).lean();

      for (const msg of readyMessages) {
        const pending = { _id: msg._id, isScheduled: true, scheduleFailed: { $ne: true }, isDeleted: { $ne: true } };
        const lifetime = msg.expiresAt ? msg.expiresAt - msg.scheduledFor : null;
        const dispatch = await canDispatch(msg);
        if ((lifetime !== null && lifetime <= 0) || !dispatch.ok) {
          // Keep an unsent draft private and cancellable. Never retry after a later unblock.
          await Message.updateOne(pending, { $set: { scheduleFailed: true } });
          continue;
        }
        const sent = { isScheduled: false, createdAt: now };
        if (lifetime) sent.expiresAt = new Date(now.getTime() + lifetime);
        // overwriteImmutable updates createdAt from draft-creation time to actual send time.
        const claimed = await Message.findOneAndUpdate(
          pending,
          { $set: sent },
          { returnDocument: "after", overwriteImmutable: true }
        ).populate("senderId", "username profilePic");
        if (!claimed) continue;
        const sendMsg = claimed;
        if (sendMsg.roomId) {
          io.to(sendMsg.roomId.toString()).emit("newMessage", visibleMessage(sendMsg));
          if (dispatch.room) {
            notifyNewMessage({
              message: sendMsg,
              senderName: sendMsg.senderId?.username,
              room: { _id: sendMsg.roomId, name: dispatch.room.name, members: dispatch.room.members || [] },
            }).catch(() => {});
          }
        } else {
          const receiverIdStr = (sendMsg.receiverId?._id || sendMsg.receiverId)?.toString();
          const senderIdStr = (sendMsg.senderId?._id || sendMsg.senderId)?.toString();
          if (receiverIdStr) io.to(receiverIdStr).emit("newMessage", visibleMessage(sendMsg));
          if (senderIdStr) io.to(senderIdStr).emit("newMessage", visibleMessage(sendMsg));
          if (receiverIdStr) {
            notifyNewMessage({ message: sendMsg, senderName: sendMsg.senderId?.username, receiverId: receiverIdStr }).catch(() => {});
          }
        }
        if (sendMsg.parentMessageId) {
          const parent = await Message.findByIdAndUpdate(
            sendMsg.parentMessageId,
            { $inc: { threadCount: 1 }, threadLastReply: now },
            { returnDocument: "after" }
          );
          if (parent) {
            const threadPayload = {
              parentMessageId: sendMsg.parentMessageId,
              threadCount: parent.threadCount,
              threadLastReply: parent.threadLastReply,
              newReply: visibleMessage(sendMsg),
            };
            if (sendMsg.roomId) {
              io.to(sendMsg.roomId.toString()).emit("threadUpdated", threadPayload);
            } else {
              const receiverIdStr = (sendMsg.receiverId?._id || sendMsg.receiverId)?.toString();
              const senderIdStr = (sendMsg.senderId?._id || sendMsg.senderId)?.toString();
              if (receiverIdStr) io.to(receiverIdStr).emit("threadUpdated", threadPayload);
              if (senderIdStr) io.to(senderIdStr).emit("threadUpdated", threadPayload);
            }
          }
        }
      }

      // 2. Process self-destructing messages that have passed their expiresAt timestamp
      const expiredMessages = await Message.find({
        expiresAt: { $ne: null, $lte: now },
        isDeleted: false,
        isScheduled: { $ne: true },
      }).limit(100);

      await Promise.allSettled(
        expiredMessages.map(async (msg) => {
          msg.isDeleted = true;
          msg.text = "This message has expired and self-destructed";
          // Wipe payloads too: text-only tombstoning left media downloadable.
          msg.image = null;
          msg.audio = null;
          msg.videoNote = null;
          msg.file = null;
          msg.location = null;
          msg.liveUntil = null;
          msg.poll = null;
          msg.contact = null;
          msg.linkPreview = null;
          msg.reactions = [];
          await msg.save();

          const payload = {
            messageId: msg._id,
            roomId: msg.roomId,
            senderId: msg.senderId,
            receiverId: msg.receiverId,
            isExpired: true,
          };

          if (msg.roomId) {
            io.to(msg.roomId.toString()).emit("messageExpired", payload);
          } else {
            const receiverIdStr = (msg.receiverId?._id || msg.receiverId)?.toString();
            const senderIdStr = (msg.senderId?._id || msg.senderId)?.toString();
            if (receiverIdStr) io.to(receiverIdStr).emit("messageExpired", payload);
            if (senderIdStr) io.to(senderIdStr).emit("messageExpired", payload);
          }
        })
      );
      // 3. Fire due message reminders ("remind me later")
      const dueReminders = await Reminder.find({
        isSent: false,
        remindAt: { $lte: now },
      })
        .limit(50)
        .populate({
          path: "messageId",
          populate: { path: "senderId", select: "username profilePic" },
        })
        .lean();

      if (dueReminders.length > 0) {
        for (const reminder of await visibleReminders(dueReminders)) {
          const claimed = await Reminder.updateOne(
            { _id: reminder._id, isSent: false },
            { $set: { isSent: true, sentAt: now } }
          );
          if (claimed.modifiedCount) io.to(reminder.userId.toString()).emit("reminderDue", { reminder });
        }
      }
    } catch (error) {
      console.error("Error in messageScheduler:", error.message);
    } finally {
      running = false;
    }
  }, 3000);
};
