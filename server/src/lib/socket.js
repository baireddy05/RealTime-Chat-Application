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
import { notifyIncomingCall, cancelIncomingCallNotification } from "./notify.js";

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
// In-flight 1-to-1 calls awaiting answer: "a:b" (sorted ids) -> { logId, timer, gen }
const pendingCalls = new Map();
const pendingCallGen = new Map();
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
  if (pending?.disconnectTimer) clearTimeout(pending.disconnectTimer);
  pendingCalls.delete(key);
  if (!pending?.logId) return;
  try {
    await CallLog.findByIdAndUpdate(pending.logId, { $set: patch }).exec();
  } catch (err) {
    console.error("Error settling call log:", err.message);
  }
};

const areUsersBlocked = async (userA, userB) => {
  if (!userA || !userB) return false;
  const blocked = await User.findOne({
    $or: [
      { _id: userA, blockedUsers: userB },
      { _id: userB, blockedUsers: userA },
    ],
  })
    .select("_id")
    .lean();
  return Boolean(blocked);
};

// Per-socket last-forwarded timestamps to throttle typing fan-out.
// Clients can emit `typing` on every keystroke; without throttling a fast
// typist fans out dozens of broadcasts/sec to every room member.
const lastTypingForwardedAt = new Map(); // `${userId}:${targetId}` -> epoch ms
const TYPING_THROTTLE_MS = 900;
const hiddenUsers = new Set(); // { userId }
const groupCalls = {}; // { roomId: Map<userId, { userId, username, profilePic, callType, isMuted, isVideoOff }> }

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
        (userRooms || []).forEach((r) => {
          const roomStr = r._id.toString();
          socket.join(roomStr);
          // Notify connecting client if a group call is already live in this room
          const activeRoomCall = groupCalls[roomStr];
          if (activeRoomCall && activeRoomCall.size > 0) {
            socket.emit("groupCallStarted", {
              roomId: roomStr,
              count: activeRoomCall.size,
              participants: Array.from(activeRoomCall.values()),
            });
          }
        });
      })
      .catch((err) => {
        console.error("Error auto-joining user rooms on socket connect:", err.message);
      });

    // Clear disconnect grace timers on reconnect and only re-ring UNANSWERED pending calls
    try {
      for (const pending of pendingCalls.values()) {
        if (pending.disconnectTimer && (pending.callerId === userId || pending.receiverId === userId)) {
          clearTimeout(pending.disconnectTimer);
          pending.disconnectTimer = null;
        }
        if (!pending.answered && pending?.receiverId === userId && pending?.signalData) {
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
      const key = `${userId}:${targetStr}`;
      const now = Date.now();
      if (now - (lastTypingForwardedAt.get(key) || 0) < TYPING_THROTTLE_MS) return;
      let username = "User";
      try {
        const me = await User.findById(userId).select("username").lean();
        if (me?.username) username = me.username;
      } catch {}
      if (targetType === "room") {
        const room = await Room.findById(targetStr).select("members").lean();
        if (!room) return;
        if (!(room.members || []).some((m) => m.toString() === userId.toString())) return;
        lastTypingForwardedAt.set(key, now);
        socket.to(targetStr).emit("userTyping", { userId, username, targetId: targetStr, targetType });
      } else {
        if (await areUsersBlocked(userId, targetStr)) return;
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
        if (await areUsersBlocked(userId, targetStr)) return;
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
    if (!isValidId(userToCall) || !userId) return;
    if (userToCall.toString() === userId.toString()) {
      socket.emit("callUnavailable", { reason: "self", message: "You cannot call yourself." });
      return;
    }
    // Blocked contacts cannot call each other either
    try {
      if (await areUsersBlocked(userId, userToCall)) {
        socket.emit("callUnavailable", { reason: "blocked", message: "User is currently unavailable." });
        return;
      }
    } catch {}
    const receiverIdStr = userToCall.toString();
    // If receiver already has an answered active call with someone else, notify busy cleanly
    for (const active of pendingCalls.values()) {
      if (active.answered && (active.callerId === receiverIdStr || active.receiverId === receiverIdStr)) {
        const keyCheck = pendingCallKey(userId, receiverIdStr);
        if (!pendingCalls.has(keyCheck)) {
          socket.emit("callRejected", { reason: "busy", from: receiverIdStr });
          return;
        }
      }
    }

    const targetSockets = userSocketMap[receiverIdStr];
    const type = callType === "audio" ? "audio" : "video";
    const callerName = callerInfo?.name || callerInfo?.username || "Someone";
    const callKey = pendingCallKey(userId, userToCall);
    const callGen = (pendingCallGen.get(callKey) || 0) + 1;
    pendingCallGen.set(callKey, callGen);

    // Log BEFORE emitting: the callee can answer instantly, and the
    // answer/end handlers need the pending entry to already exist.
    const startPendingCall = async () => {
      try {
        await settlePendingCall(callKey, {});
        if (pendingCallGen.get(callKey) !== callGen) return false;
        const log = await CallLog.create({
          callerId: userId,
          receiverId: userToCall,
          callType: type,
          status: "missed",
        });
        if (pendingCallGen.get(callKey) !== callGen) {
          await CallLog.findByIdAndDelete(log._id).catch(() => {});
          return false;
        }
        const timer = setTimeout(async () => {
          // Still unanswered after 45s: keep "missed", post in-chat notice,
          // stop ringing, and clear Android lock-screen incoming alert.
          const current = pendingCalls.get(callKey);
          if (!current || current.gen !== callGen) return;
          pendingCalls.delete(callKey);
          await postMissedCallMessage(userId, receiverIdStr, type);
          cancelIncomingCallNotification({ callerId: userId, receiverId: receiverIdStr });
          io.to(userId.toString()).emit("callEnded", { reason: "timeout" });
          io.to(receiverIdStr).emit("callHandledElsewhere", { action: "timeout" });
        }, CALL_ANSWER_TIMEOUT_MS);
        // Signal payload is retained so a callee opening the app from a push
        // notification can still be rung live while the call is pending.
        pendingCalls.set(callKey, {
          gen: callGen,
          logId: log._id,
          timer,
          disconnectTimer: null,
          answered: false,
          callerId: userId,
          receiverId: receiverIdStr,
          signalData,
          callType: type,
          callerInfo: callerInfo || { _id: userId },
          deviceInfo: deviceInfo || callerInfo?.deviceInfo || null,
        });
        return true;
      } catch (err) {
        console.error("Error logging call attempt:", err.message);
        return false;
      }
    };
    const started = await startPendingCall();
    if (!started || pendingCallGen.get(callKey) !== callGen) return;
    if (targetSockets && targetSockets.size > 0) {
      io.to(receiverIdStr).emit("incomingCall", {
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
      receiverId: receiverIdStr,
      callType: type,
    });
  });

  socket.on("answerCall", async (payload = {}) => {
    const { to, signal, deviceInfo, isVideoOff } = payload || {};
    if (!to || !userId) return;
    const key = pendingCallKey(userId, to);
    const pending = pendingCalls.get(key);
    if (!pending || pending.receiverId !== userId) return;
    pending.answered = true;
    if (pending.timer) {
      clearTimeout(pending.timer);
      pending.timer = null;
    }
    cancelIncomingCallNotification({ callerId: pending.callerId, receiverId: pending.receiverId });
    io.to(to.toString()).emit("callAccepted", { signal, deviceInfo, isVideoOff: !!isVideoOff });
    // Dismiss the ringing UI on my OTHER devices (answered on this phone/laptop).
    io.to(userId.toString()).emit("callHandledElsewhere", { action: "answered" });
    try {
      if (pending?.logId) {
        await CallLog.findByIdAndUpdate(pending.logId, { $set: { answeredAt: new Date() } }).exec();
      }
    } catch (err) {
      console.error("Error logging call answer:", err.message);
    }
  });

  socket.on("rejectCall", async (payload = {}) => {
    const { to, reason } = payload || {};
    if (!to || !userId) return;
    const key = pendingCallKey(userId, to);
    const pending = pendingCalls.get(key);
    if (!pending || pending.receiverId !== userId) return;
    cancelIncomingCallNotification({ callerId: pending.callerId, receiverId: pending.receiverId });
    io.to(to.toString()).emit("callRejected", { reason: reason || "declined", from: userId });
    // Dismiss the ringing UI on my OTHER devices (declined on this phone/laptop).
    io.to(userId.toString()).emit("callHandledElsewhere", { action: reason || "rejected" });
    // Receiver actively declined: mark rejected (no missed-call notice)
    await settlePendingCall(key, { status: "rejected", endedAt: new Date() });
  });

  socket.on("endCall", async (payload = {}) => {
    const { to } = payload || {};
    if (!to || !userId) return;
    const key = pendingCallKey(userId, to);
    const pending = pendingCalls.get(key);
    if (!pending) return;
    if (!pending.answered) {
      cancelIncomingCallNotification({ callerId: pending.callerId, receiverId: pending.receiverId });
    }
    io.to(to.toString()).emit("callEnded", { reason: "ended" });
    // My other devices are never in this call; make sure none is stuck ringing.
    io.to(userId.toString()).emit("callHandledElsewhere", { action: "ended" });
    try {
      if (pending?.timer) clearTimeout(pending.timer);
      if (pending?.disconnectTimer) clearTimeout(pending.disconnectTimer);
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
    if (!pendingCalls.has(pendingCallKey(userId, to))) return;
    io.to(to.toString()).emit("iceCandidate", { candidate });
  });

  // WebRTC in-call renegotiation (ICE restarts, camera upgrades, screen share tracks)
  socket.on("renegotiateOffer", (payload = {}) => {
    const { to, signal } = payload || {};
    if (!to || !signal || !userId) return;
    if (!pendingCalls.has(pendingCallKey(userId, to))) return;
    io.to(to.toString()).emit("renegotiateOffer", { from: userId, signal });
  });

  socket.on("renegotiateAnswer", (payload = {}) => {
    const { to, signal } = payload || {};
    if (!to || !signal || !userId) return;
    if (!pendingCalls.has(pendingCallKey(userId, to))) return;
    io.to(to.toString()).emit("renegotiateAnswer", { from: userId, signal });
  });

  socket.on("peerToggleVideo", (payload = {}) => {
    const { to, isVideoOff } = payload || {};
    if (!to || !userId) return;
    if (!pendingCalls.has(pendingCallKey(userId, to))) return;
    io.to(to.toString()).emit("peerToggleVideo", { isVideoOff: !!isVideoOff });
  });

  socket.on("peerToggleMute", (payload = {}) => {
    const { to, isMuted } = payload || {};
    if (!to || !userId) return;
    if (!pendingCalls.has(pendingCallKey(userId, to))) return;
    io.to(to.toString()).emit("peerToggleMute", { isMuted: !!isMuted });
  });

  socket.on("callReaction", (payload = {}) => {
    const { to, emoji } = payload || {};
    if (!to || !emoji || !userId) return;
    if (!pendingCalls.has(pendingCallKey(userId, to))) return;
    const safeEmoji = String(emoji).slice(0, 12);
    io.to(to.toString()).emit("callReaction", { from: userId, emoji: safeEmoji });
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
    const { roomId, callType = "video", isMuted = false, isVideoOff = false } = payload || {};
    if (!isValidId(roomId) || !userId) return;
    const roomStr = String(roomId);
    let userProfile = null;
    try {
      const [room, u] = await Promise.all([
        Room.findById(roomStr).select("members").lean(),
        User.findById(userId).select("username profilePic").lean(),
      ]);
      if (!room) return;
      if (!(room.members || []).some((m) => m.toString() === userId.toString())) return;
      userProfile = u;
    } catch {
      return;
    }
    if (!groupCalls[roomStr]) {
      groupCalls[roomStr] = new Map();
    }
    const currentParticipants = Array.from(groupCalls[roomStr].values()).filter(
      (p) => p.userId !== userId
    );
    const participantMeta = {
      userId,
      username: userProfile?.username || "Member",
      profilePic: userProfile?.profilePic || "",
      callType: callType === "audio" ? "audio" : "video",
      isMuted: !!isMuted,
      isVideoOff: !!isVideoOff,
    };
    groupCalls[roomStr].set(userId, participantMeta);
    socket.join(`call_${roomStr}`);

    // Send existing participants (with names/avatars/states) to the newly joined user
    socket.emit("allUsersInCall", {
      roomId: roomStr,
      users: currentParticipants.map((p) => p.userId),
      participants: currentParticipants,
    });

    // Notify existing participants in call + room members about active call & count
    socket.to(`call_${roomStr}`).emit("groupCallParticipantUpdated", participantMeta);
    io.to(roomStr).emit("groupCallStarted", {
      roomId: roomStr,
      startedBy: userId,
      callType: participantMeta.callType,
      count: groupCalls[roomStr].size,
      participants: Array.from(groupCalls[roomStr].values()),
    });
  });

  socket.on("signalGroupUser", (payload = {}) => {
    const { userToSignal, signal, roomId } = payload || {};
    if (!userToSignal || !signal || !userId) return;
    if (userToSignal.toString() === userId) return;
    const roomStr = roomId ? String(roomId) : "";
    if (!roomStr || !groupCalls[roomStr]?.has(userId) || !groupCalls[roomStr]?.has(userToSignal.toString())) {
      return;
    }
    const callerMeta = groupCalls[roomStr].get(userId) || null;
    io.to(userToSignal.toString()).emit("userJoinedGroupCall", {
      signal,
      callerId: userId,
      roomId: roomStr,
      callerMeta,
    });
  });

  socket.on("returnGroupSignal", (payload = {}) => {
    const { callerId, signal, roomId } = payload || {};
    if (!callerId || !signal || !userId) return;
    const roomStr = roomId ? String(roomId) : "";
    if (!roomStr || !groupCalls[roomStr]?.has(userId) || !groupCalls[roomStr]?.has(callerId.toString())) {
      return;
    }
    const responderMeta = groupCalls[roomStr].get(userId) || null;
    io.to(callerId.toString()).emit("receivingReturnedGroupSignal", {
      signal,
      id: userId,
      roomId: roomStr,
      participantMeta: responderMeta,
    });
  });

  socket.on("groupCallToggleMedia", (payload = {}) => {
    const { roomId, isMuted, isVideoOff } = payload || {};
    if (!roomId || !userId) return;
    const roomStr = String(roomId);
    const meta = groupCalls[roomStr]?.get(userId);
    if (!meta) return;
    if (typeof isMuted === "boolean") meta.isMuted = isMuted;
    if (typeof isVideoOff === "boolean") meta.isVideoOff = isVideoOff;
    socket.to(`call_${roomStr}`).emit("groupCallParticipantUpdated", meta);
  });

  socket.on("groupCallReaction", (payload = {}) => {
    const { roomId, emoji } = payload || {};
    if (!roomId || !emoji || !userId) return;
    const roomStr = String(roomId);
    if (!groupCalls[roomStr]?.has(userId)) return;
    const meta = groupCalls[roomStr].get(userId);
    io.to(`call_${roomStr}`).emit("groupCallReaction", {
      userId,
      username: meta?.username || "Member",
      emoji: String(emoji).slice(0, 12),
    });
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
    } else {
      io.to(roomStr).emit("groupCallStarted", {
        roomId: roomStr,
        count: groupCalls[roomStr].size,
        participants: Array.from(groupCalls[roomStr].values()),
      });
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
        // Settle any in-flight call only once the user's last active socket disconnects.
        // Give ANSWERED calls an 8s grace window so mobile Wi-Fi <-> cellular handoffs don't drop the call.
        for (const [key, pending] of pendingCalls.entries()) {
          const participants = key.split(":");
          if (!participants.includes(userId)) continue;
          const finalizeDisconnect = () => {
            if (userSocketMap[userId] && userSocketMap[userId].size > 0) return;
            const current = pendingCalls.get(key);
            if (!current) return;
            if (current.timer) clearTimeout(current.timer);
            if (current.disconnectTimer) clearTimeout(current.disconnectTimer);
            pendingCalls.delete(key);
            if (!current.answered) {
              cancelIncomingCallNotification({ callerId: current.callerId, receiverId: current.receiverId });
            }
            if (current.logId) {
              const logId = current.logId;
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
            if (peerId) io.to(peerId).emit("callEnded", { reason: "disconnected" });
          };

          if (pending.answered) {
            if (pending.disconnectTimer) clearTimeout(pending.disconnectTimer);
            pending.disconnectTimer = setTimeout(finalizeDisconnect, 8000);
          } else {
            finalizeDisconnect();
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
            } else {
              io.to(roomId).emit("groupCallStarted", {
                roomId,
                count: groupCalls[roomId].size,
                participants: Array.from(groupCalls[roomId].values()),
              });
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
