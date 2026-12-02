import Message from "../models/Message.model.js";
import Reminder from "../models/Reminder.model.js";
import Room from "../models/Room.model.js";
import { getReceiverSocketId, io } from "./socket.js";
import { notifyNewMessage } from "./notify.js";

export const startMessageScheduler = () => {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const now = new Date();

      // 1. Dispatch scheduled messages that have reached their scheduled time
      // Atomic claim (isScheduled true -> false) prevents duplicate dispatch on overlapping ticks.
      const readyMessages = await Message.find({
        isScheduled: true,
        isDeleted: { $ne: true },
        scheduledFor: { $lte: now },
      })
        .limit(50)
        .populate("senderId", "username profilePic");

      for (const msg of readyMessages) {
        // overwriteImmutable updates createdAt from draft-creation time to actual send time.
        const claimed = await Message.findOneAndUpdate(
          { _id: msg._id, isScheduled: true, isDeleted: { $ne: true } },
          { $set: { isScheduled: false, createdAt: now } },
          { new: true, overwriteImmutable: true }
        ).populate("senderId", "username profilePic");
        if (!claimed) continue;
        const sendMsg = claimed;
        if (sendMsg.roomId) {
          io.to(sendMsg.roomId.toString()).emit("newMessage", sendMsg);
          try {
            const scheduledRoom = await Room.findById(sendMsg.roomId).select("name members").lean();
            if (scheduledRoom) {
              notifyNewMessage({
                message: sendMsg,
                senderName: sendMsg.senderId?.username,
                room: { _id: sendMsg.roomId, name: scheduledRoom.name, members: scheduledRoom.members || [] },
              }).catch(() => {});
            }
          } catch (pushErr) {
            console.error("Scheduled push failed:", pushErr.message);
          }
        } else {
          const receiverIdStr = (sendMsg.receiverId?._id || sendMsg.receiverId)?.toString();
          const senderIdStr = (sendMsg.senderId?._id || sendMsg.senderId)?.toString();
          if (receiverIdStr) io.to(receiverIdStr).emit("newMessage", sendMsg);
          if (senderIdStr) io.to(senderIdStr).emit("newMessage", sendMsg);
          if (receiverIdStr) {
            notifyNewMessage({ message: sendMsg, senderName: sendMsg.senderId?.username, receiverId: receiverIdStr }).catch(() => {});
          }
        }
        if (sendMsg.parentMessageId) {
          const parent = await Message.findByIdAndUpdate(
            sendMsg.parentMessageId,
            { $inc: { threadCount: 1 }, threadLastReply: now },
            { new: true }
          );
          if (parent) {
            const threadPayload = {
              parentMessageId: sendMsg.parentMessageId,
              threadCount: parent.threadCount,
              threadLastReply: parent.threadLastReply,
              newReply: sendMsg,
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

      for (const msg of expiredMessages) {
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
      }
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
        await Reminder.updateMany(
          { _id: { $in: dueReminders.map((r) => r._id) } },
          { $set: { isSent: true, sentAt: now } }
        );

        for (const reminder of dueReminders) {
          io.to(reminder.userId.toString()).emit("reminderDue", { reminder });
        }
      }
    } catch (error) {
      console.error("Error in messageScheduler:", error.message);
    } finally {
      running = false;
    }
  }, 3000);
};
