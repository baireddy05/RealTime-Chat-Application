import { Server } from "socket.io";
import http from "http";
import express from "express";
import jwt from "jsonwebtoken";
import cookie from "cookie";
import mongoose from "mongoose";
import Room from "../models/Room.model.js";
import Message from "../models/Message.model.js";
import CallLog from "../models/CallLog.model.js";
import User from "../models/User.model.js";
import { isOriginAllowed } from "./corsConfig.js";
import { notifyIncomingCall } from "./notify.js";

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      if (!origin || isOriginAllowed(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`Socket CORS origin not allowed: ${origin}`));
      }
    },
    credentials: true,
  },
});

// Store user socket mappings for multi-device support, private messaging, and online status
const userSocketMap = {}; // { userId: Set<socketId> }
// In-flight 1-to-1 calls awaiting answer: "a:b" (sorted ids) -> { logId, timer }
const pendingCalls = new Map();
const CALL_ANSWER_TIMEOUT_MS = 45000;

const pendingCallKey = (a, b) => [a.toString(), b.toString()].sort().join(":");

// Post an in-chat system notice (missed call) to both participants
const postMissedCallMessage = async (callerId, receiverId, callType) => {
  try {
    const msg = new Message({
      senderId: callerId,
      receiverId,
      text: `Missed ${callType === "audio" ? "voice" : "video"} call`,
      isSystemMessage: true,
      systemKind: "missed-call",
    });
    await msg.save();
    await msg.populate("senderId", "username profilePic");
    io.to(receiverId.toString()).emit("newMessage", msg);
    io.to(callerId.toString()).emit("newMessage", msg);
  } catch (err) {
    console.error("Error posting missed-call message:", err.message);
  }
};

const settlePendingCall = async (key, patch) => {
  const pending = pendingCalls.get(key);
  if (pending?.timer) clearTimeout(pending.timer);
  pendingCalls.delete(key);
  if (!pending?.logId) return;
  try {
    await CallLog.findByIdAndUpdate(pending.logId, { $set: patch }).exec();
  } catch (err) {
    console.error("Error settling call log:", err.message);
  }
};

// Per-socket last-forwarded timestamps to throttle typing fan-out.
// Clients can emit `typing` on every keystroke; without throttling a fast
// typist fans out dozens of broadcasts/sec to every room member.
const lastTypingForwardedAt = new Map(); // `${userId}:${targetId}` -> epoch ms
const TYPING_THROTTLE_MS = 900;
const hiddenUsers = new Set(); // { userId }
const groupCalls = {}; // { roomId: Set<userId> }

export const getReceiverSocketId = (receiverId) => {
  if (!receiverId) return undefined;
  const id = receiverId._id ? receiverId._id.toString() : receiverId.toString();
  const sockets = userSocketMap[id];
  if (!sockets || sockets.size === 0) return undefined;
  return Array.from(sockets)[sockets.size - 1]; // most recently active socket
};

export const getUserSocketIds = (receiverId) => {
  if (!receiverId) return [];
  const id = receiverId._id ? receiverId._id.toString() : receiverId.toString();
  const sockets = userSocketMap[id];
  return sockets ? Array.from(sockets) : [];
};

// Middleware to authenticate socket connections via cookie OR auth payload
io.use(async (socket, next) => {
  let token;
  const cookies = socket.handshake.headers.cookie;
  if (cookies) {
    try {
      const parsedCookies = cookie.parse(cookies);
      token = parsedCookies.jwt;
    } catch {}
  }

  // Fallback to socket handshake auth token (crucial for cross-domain cookie restrictions)
  if (!token && socket.handshake.auth?.token) {
    token = socket.handshake.auth.token;
  }

  if (!token) {
    return next(new Error("Authentication error: Token missing"));
  }
  if (!process.env.JWT_SECRET) {
    return next(new Error("Authentication error: Server misconfigured"));
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const uid = decoded.userId?.toString();
    if (!uid) return next(new Error("Authentication error: Invalid token"));
    // Deleted/disabled users must not hold live sockets.
    const exists = await User.findById(uid).select("_id").lean();
    if (!exists) return next(new Error("Authentication error: Invalid token"));
    socket.userId = uid;
    next();
  } catch {
    return next(new Error("Authentication error: Invalid token"));
  }
});

io.on("connection", (socket) => {
  console.log("A user connected:", socket.id);
  const userId = socket.userId?.toString();

  if (userId) {
    if (!userSocketMap[userId]) {
      userSocketMap[userId] = new Set();
    }
    userSocketMap[userId].add(socket.id);
    // Every socket joins the user's personal room so io.to(userId) reaches all their devices/tabs
    socket.join(userId);

    // Broadcast online status to all users
    const getVisibleUsers = () => Object.keys(userSocketMap).filter(id => !hiddenUsers.has(id));
    io.emit("getOnlineUsers", getVisibleUsers());

    // Auto-join user to all their rooms so they receive group messages in real-time
    Room.find({ members: userId })
      .select("_id")
      .lean()
      .then((userRooms) => {
        (userRooms || []).forEach((r) => socket.join(r._id.toString()));
      })
      .catch((err) => {
        console.error("Error auto-joining user rooms on socket connect:", err.message);
      });

    // Re-ring pending incoming calls when this is the user's ONLY socket
    // (e.g. they tapped an incoming-call push notification and the app just
    // launched). Skipped when other devices are already ringing/connected.
    try {
      for (const pending of pendingCalls.values()) {
        if (pending?.receiverId === userId && pending?.signalData) {
          socket.emit("incomingCall", {
            signal: pending.signalData,
            from: pending.callerId,
            callType: pending.callType || "video",
            callerInfo: pending.callerInfo || { _id: pending.callerId },
            deviceInfo: pending.deviceInfo || null,
          });
        }
      }
    } catch (err) {
      console.error("Error re-emitting pending calls:", err.message);
    }
  }

  const isValidId = (v) => Boolean(v && mongoose.Types.ObjectId.isValid(String(v)));

  // Room logic
  socket.on("joinRoom", async (roomId) => {
    try {
      if (!isValidId(roomId) || !userId) return;
      const roomStr = String(roomId);
      const room = await Room.findById(roomStr).select("members").lean();
      if (!room) return;
      const isMember = (room.members || []).some(
        (m) => m.toString() === userId.toString()
      );
      // Do NOT auto-add non-members — joining is allowed only for members.
      // This prevents privilege escalation by guessing room ids.
      if (!isMember) return;
      socket.join(roomStr);
      console.log(`User ${userId} joined room ${roomStr}`);
    } catch (err) {
      console.error("Error in socket joinRoom:", err.message);
    }
  });

  socket.on("leaveRoom", (roomId) => {
    if (!roomId) return;
    const roomStr = String(roomId);
    socket.leave(roomStr);
    console.log(`User ${userId} left room ${roomStr}`);
  });

  // Typing indicators (throttled server-side: at most 1 forward per target per 900ms)
  // Membership-checked + server-side username (no client impersonation).
  socket.on("typing", async (payload = {}) => {
    const { targetId, targetType } = payload || {};
    if (!isValidId(targetId) || !userId) return;
    const targetStr = String(targetId);
    try {
      let username = "User";
      try {
        const me = await User.findById(userId).select("username").lean();
        if (me?.username) username = me.username;
      } catch {}
      const key = `${userId}:${targetStr}`;
      const now = Date.now();
      if (now - (lastTypingForwardedAt.get(key) || 0) < TYPING_THROTTLE_MS) return;
      if (targetType === "room") {
        const room = await Room.findById(targetStr).select("members").lean();
        if (!room) return;
        if (!(room.members || []).some((m) => m.toString() === userId.toString())) return;
        lastTypingForwardedAt.set(key, now);
        socket.to(targetStr).emit("userTyping", { userId, username, targetId: targetStr, targetType });
      } else {
        lastTypingForwardedAt.set(key, now);
        io.to(targetStr).emit("userTyping", { userId, username, targetId: userId, targetType: "user" });
      }
    } catch {}
  });

  socket.on("stopTyping", async (payload = {}) => {
    const { targetId, targetType } = payload || {};
    if (!isValidId(targetId) || !userId) return;
    const targetStr = String(targetId);
    try {
      let username = "User";
      try {
        const me = await User.findById(userId).select("username").lean();
        if (me?.username) username = me.username;
      } catch {}
      if (targetType === "room") {
        const room = await Room.findById(targetStr).select("members").lean();
        if (!room) return;
        if (!(room.members || []).some((m) => m.toString() === userId.toString())) return;
        socket.to(targetStr).emit("userStoppedTyping", { userId, username, targetId: targetStr, targetType });
      } else {
        io.to(targetStr).emit("userStoppedTyping", { userId, username, targetId: userId, targetType: "user" });
      }
    } catch {}
  });

  // Cross-device draft relay: typing on the laptop mirrors the draft to the
  // phone (and vice versa). Ephemeral — never persisted. socket.to(userId)
  // reaches all of this user's OTHER sockets, never the sender (no echo loop).
  socket.on("draftSync", (payload = {}) => {
    const { chatId, text } = payload || {};
    if (!chatId || !userId) return;
    try {
      const id = String(chatId).slice(0, 64);
      if (!id || id.includes(".") || id.includes("$")) return;
      const snippet = String(text ?? "").slice(0, 4000);
      socket.to(userId.toString()).emit("draftSync", { chatId: id, text: snippet });
    } catch {}
  });

  // WebRTC Audio/Video Calling Signaling (with call-history logging)
  socket.on("callUser", async (payload = {}) => {
    const { userToCall, signalData, callType, callerInfo, deviceInfo } = payload || {};
    if (!isValidId(userToCall)) return;
    // Blocked contacts cannot call each other either
    try {
      const blocked = await User.findOne({
        $or: [
          { _id: userId, blockedUsers: userToCall },
          { _id: userToCall, blockedUsers: userId },
        ],
      })
        .select("_id")
        .lean();
      if (blocked) {
        socket.emit("callUnavailable", { message: "User is currently unavailable" });
        return;
      }
    } catch {}
    const targetSockets = userSocketMap[userToCall.toString()];
    const type = callType || "video";
    const callerName = callerInfo?.name || callerInfo?.username || "Someone";
    // Log BEFORE emitting: the callee can answer instantly, and the
    // answer/end handlers need the pending entry to already exist.
    const startPendingCall = async () => {
      try {
        const key = pendingCallKey(userId, userToCall);
        await settlePendingCall(key, {});
        const log = await CallLog.create({
          callerId: userId,
          receiverId: userToCall,
          callType: type,
          status: "missed",
        });
        const timer = setTimeout(async () => {
          // Still unanswered after 45s: keep "missed", post in-chat notice,
          // and stop the caller ringing (WhatsApp-style unanswered timeout).
          if (!pendingCalls.has(key)) return;
          pendingCalls.delete(key);
          await postMissedCallMessage(userId, userToCall.toString(), type);
          io.to(userId.toString()).emit("callEnded");
        }, CALL_ANSWER_TIMEOUT_MS);
        // Signal payload is retained so a callee opening the app from a push
        // notification can still be rung live while the call is pending.
        pendingCalls.set(key, {
          logId: log._id,
          timer,
          callerId: userId,
          receiverId: userToCall.toString(),
          signalData,
          callType: type,
          callerInfo: callerInfo || { _id: userId },
          deviceInfo: deviceInfo || callerInfo?.deviceInfo || null,
        });
      } catch (err) {
        console.error("Error logging call attempt:", err.message);
      }
    };
    await startPendingCall();
    if (targetSockets && targetSockets.size > 0) {
      io.to(userToCall.toString()).emit("incomingCall", {
        signal: signalData,
        from: userId,
        callType: type,
        callerInfo: callerInfo || { _id: userId },
        deviceInfo: deviceInfo || callerInfo?.deviceInfo || null,
      });
    }
    // ALWAYS wake receiver via FCM push notification in addition to socket:
    // If receiver's device is backgrounded, locked, or socket is idle/suspended,
    // this ensures a full-screen / heads-up incoming call alert wakes the phone.
    notifyIncomingCall({
      callerId: userId,
      callerName,
      receiverId: userToCall.toString(),
      callType: type,
    });
  });

  socket.on("answerCall", async (payload = {}) => {
    const { to, signal, deviceInfo } = payload || {};
    if (!to || !userId) return;
    if (!pendingCalls.has(pendingCallKey(userId, to))) return;
    io.to(to.toString()).emit("callAccepted", { signal, deviceInfo });
    // Dismiss the ringing UI on my OTHER devices (answered on this phone/laptop).
    io.to(userId.toString()).emit("callHandledElsewhere", { action: "answered" });
    try {
      const key = pendingCallKey(userId, to);
      const pending = pendingCalls.get(key);
      if (pending?.logId) {
        if (pending.timer) clearTimeout(pending.timer);
        await CallLog.findByIdAndUpdate(pending.logId, { $set: { answeredAt: new Date() } }).exec();
      }
    } catch (err) {
      console.error("Error logging call answer:", err.message);
    }
  });

  socket.on("rejectCall", async (payload = {}) => {
    const { to } = payload || {};
    if (!to || !userId) return;
    if (!pendingCalls.has(pendingCallKey(userId, to))) return;
    io.to(to.toString()).emit("callRejected");
    // Dismiss the ringing UI on my OTHER devices (declined on this phone/laptop).
    io.to(userId.toString()).emit("callHandledElsewhere", { action: "rejected" });
    // Receiver actively declined: mark rejected (no missed-call notice)
    await settlePendingCall(pendingCallKey(userId, to), { status: "rejected", endedAt: new Date() });
  });

  socket.on("endCall", async (payload = {}) => {
    const { to } = payload || {};
    if (!to || !userId) return;
    if (!pendingCalls.has(pendingCallKey(userId, to))) return;
    io.to(to.toString()).emit("callEnded");
    // My other devices are never in this call; make sure none is stuck ringing.
    io.to(userId.toString()).emit("callHandledElsewhere", { action: "ended" });
    try {
      const key = pendingCallKey(userId, to);
      const pending = pendingCalls.get(key);
      if (pending?.timer) clearTimeout(pending.timer);
      pendingCalls.delete(key);
      if (pending?.logId) {
        const log = await CallLog.findById(pending.logId).select("answeredAt callType callerId receiverId").lean();
        const now = new Date();
        if (log?.answeredAt) {
          const durationSec = Math.max(0, Math.round((now.getTime() - new Date(log.answeredAt).getTime()) / 1000));
          await CallLog.findByIdAndUpdate(pending.logId, {
            $set: { status: "completed", endedAt: now, durationSec },
          }).exec();
        } else {
          // Hung up before answer: caller side sees cancelled, callee missed
          await CallLog.findByIdAndUpdate(pending.logId, {
            $set: { status: "cancelled", endedAt: now },
          }).exec();
        }
      }
    } catch (err) {
      console.error("Error logging call end:", err.message);
    }
  });

  socket.on("iceCandidate", (payload = {}) => {
    const { to, candidate } = payload || {};
    if (!to || !candidate || !userId) return;
    // Only forward within an active pending 1:1 call.
    if (!pendingCalls.has(pendingCallKey(userId, to))) return;
    io.to(to.toString()).emit("iceCandidate", { candidate });
  });

  socket.on("peerToggleVideo", (payload = {}) => {
    const { to, isVideoOff } = payload || {};
    if (!to || !userId) return;
    if (!pendingCalls.has(pendingCallKey(userId, to))) return;
    io.to(to.toString()).emit("peerToggleVideo", { isVideoOff });
  });

  socket.on("peerToggleMute", (payload = {}) => {
    const { to, isMuted } = payload || {};
    if (!to || !userId) return;
    if (!pendingCalls.has(pendingCallKey(userId, to))) return;
    io.to(to.toString()).emit("peerToggleMute", { isMuted });
  });

  // Live device-orientation sync so a portrait phone stays portrait on the laptop
  socket.on("peerLayout", (payload = {}) => {
    const { to, isPortrait, isMobile } = payload || {};
    if (!to || !userId) return;
    if (!pendingCalls.has(pendingCallKey(userId, to))) return;
    io.to(to.toString()).emit("peerLayout", { isPortrait, isMobile });
  });

  // Mesh Network Group Calls
  socket.on("joinGroupCall", async (payload = {}) => {
    const { roomId } = payload || {};
    if (!isValidId(roomId) || !userId) return;
    const roomStr = String(roomId);
    try {
      const room = await Room.findById(roomStr).select("members").lean();
      if (!room) return;
      if (!(room.members || []).some((m) => m.toString() === userId.toString())) return;
    } catch {
      return;
    }
    if (!groupCalls[roomStr]) {
      groupCalls[roomStr] = new Set();
    }
    const currentUsersInCall = Array.from(groupCalls[roomStr]);
    groupCalls[roomStr].add(userId);
    socket.join(`call_${roomStr}`);
    
    // Send existing users in the call to the newly joined user so they can initiate peer connections
    socket.emit("allUsersInCall", { users: currentUsersInCall });
    
    // Broadcast to other users in the room that someone started/joined a call
    socket.to(roomStr).emit("groupCallStarted", { roomId: roomStr, startedBy: userId });
  });

  socket.on("signalGroupUser", async (payload = {}) => {
    const { userToSignal, signal, roomId } = payload || {};
    if (!userToSignal || !signal || !userId) return;
    const roomStr = roomId ? String(roomId) : "";
    // Require shared group call membership when roomId is known.
    try {
      if (roomStr && groupCalls[roomStr]) {
        if (!groupCalls[roomStr].has(userId)) return;
        if (!groupCalls[roomStr].has(userToSignal.toString())) return;
      }
    } catch {}
    // Send a WebRTC signal to a specific user in the group call with authenticated userId as callerId
    io.to(userToSignal.toString()).emit("userJoinedGroupCall", { signal, callerId: userId });
  });

  socket.on("returnGroupSignal", (payload = {}) => {
    const { callerId, signal } = payload || {};
    if (!callerId || !signal || !userId) return;
    // Return a WebRTC signal back to the initiator with authenticated userId as id
    io.to(callerId.toString()).emit("receivingReturnedGroupSignal", { signal, id: userId });
  });

  socket.on("leaveGroupCall", (payload = {}) => {
    const { roomId } = payload || {};
    if (!roomId) return;
    const roomStr = String(roomId);
    if (!groupCalls[roomStr]) return;
    groupCalls[roomStr].delete(userId);
    socket.leave(`call_${roomStr}`);
    io.to(`call_${roomStr}`).emit("userLeftGroupCall", { userId });
    
    if (groupCalls[roomStr].size === 0) {
      delete groupCalls[roomStr];
      io.to(roomStr).emit("groupCallEnded", { roomId: roomStr });
    }
  });

  // Message Delivery Receipt
  socket.on("messageDelivered", async (payload = {}) => {
    const { messageId } = payload || {};
    try {
      if (!isValidId(messageId) || !userId) return;
      const msg = await Message.findById(messageId).select("senderId receiverId roomId").lean();
      if (!msg) return;
      // Only participants may ack delivery.
      let isParticipant = false;
      if (msg.roomId) {
        const room = await Room.findById(msg.roomId).select("members").lean();
        isParticipant = !!(room?.members || []).some((m) => m.toString() === userId.toString());
      } else {
        isParticipant = msg.senderId?.toString() === userId.toString() || msg.receiverId?.toString() === userId.toString();
      }
      if (!isParticipant) return;
      await Message.findOneAndUpdate(
        { _id: messageId, "deliveries.userId": { $ne: userId } },
        { $push: { deliveries: { userId, at: new Date() } } }
      ).exec();
      const senderId = msg.senderId?.toString();
      if (!senderId) return;
      io.to(senderId.toString()).emit("messageDelivered", {
        messageId,
        delivererId: userId,
        chatId: msg.roomId ? msg.roomId.toString() : userId,
        type: msg.roomId ? "room" : "user",
      });
    } catch (err) {
      console.error("Error in messageDelivered event:", err);
    }
  });

  socket.on("userVisibilityChange", (payload = {}) => {
    const { isHidden } = payload || {};
    console.log(`Visibility changed for ${userId}: hidden = ${isHidden}`);
    if (isHidden) {
      hiddenUsers.add(userId);
    } else {
      hiddenUsers.delete(userId);
    }
    const getVisibleUsers = () => Object.keys(userSocketMap).filter(id => !hiddenUsers.has(id));
    io.emit("getOnlineUsers", getVisibleUsers());
  });

  socket.on("disconnect", () => {
    console.log("A user disconnected:", socket.id);
    if (userId && userSocketMap[userId]) {
      userSocketMap[userId].delete(socket.id);
      if (userSocketMap[userId].size === 0) {
        delete userSocketMap[userId];
        hiddenUsers.delete(userId);

        for (const key of lastTypingForwardedAt.keys()) {
          if (key.startsWith(`${userId}:`)) lastTypingForwardedAt.delete(key);
        }
        // Settle any in-flight call only once the user's last active socket disconnects
        for (const [key, pending] of pendingCalls.entries()) {
          const participants = key.split(":");
          if (participants.includes(userId)) {
            if (pending?.timer) clearTimeout(pending.timer);
            pendingCalls.delete(key);
            if (pending?.logId) {
              const logId = pending.logId;
              const now = new Date();
              CallLog.findById(logId)
                .select("answeredAt")
                .lean()
                .then((log) => {
                  if (log?.answeredAt) {
                    const durationSec = Math.max(0, Math.round((now.getTime() - new Date(log.answeredAt).getTime()) / 1000));
                    return CallLog.findByIdAndUpdate(logId, {
                      $set: { status: "completed", endedAt: now, durationSec },
                    }).exec();
                  }
                  return CallLog.findByIdAndUpdate(logId, {
                    $set: { status: "cancelled", endedAt: now },
                  }).exec();
                })
                .catch(() => {});
            }
            const peerId = participants.find((id) => id !== userId);
            if (peerId) io.to(peerId).emit("callEnded");
          }
        }
        // Clean up group calls only when all tabs/sockets for user are gone
        for (const roomId in groupCalls) {
          if (groupCalls[roomId].has(userId)) {
            groupCalls[roomId].delete(userId);
            io.to(`call_${roomId}`).emit("userLeftGroupCall", { userId });
            if (groupCalls[roomId].size === 0) {
              delete groupCalls[roomId];
              io.to(roomId).emit("groupCallEnded", { roomId });
            }
          }
        }
      }
      const getVisibleUsers = () => Object.keys(userSocketMap).filter(id => !hiddenUsers.has(id));
      io.emit("getOnlineUsers", getVisibleUsers());
    }
  });
});

export { app, io, server };
