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
// Reserve both participants before the first database await so ICE and hang-ups cannot race setup.
const pendingCalls = new Map();
function ringReceiver(target, pending) {
  const { callerId, callType, callerInfo, deviceInfo, signalData, candidates, logId } = pending;
  target.emit("incomingCall", { from: callerId, callType, callerInfo, deviceInfo, signal: signalData, callId: String(logId) });
  for (const candidate of candidates) target.emit("iceCandidate", { from: callerId, candidate });
}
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

export function setPendingDisconnectTimer(pending, userId, callback, delayMs = 8000) {
  if (!pending || !userId) return;
  if (!pending.disconnectTimers) pending.disconnectTimers = new Map();
  const key = String(userId);
  const existing = pending.disconnectTimers.get(key);
  if (existing) clearTimeout(existing);
  pending.disconnectTimers.set(key, setTimeout(() => {
    pending.disconnectTimers?.delete(key);
    callback();
  }, delayMs));
}

export function clearPendingDisconnectTimer(pending, userId) {
  if (!pending?.disconnectTimers || !userId) return;
  const key = String(userId);
  const timer = pending.disconnectTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    pending.disconnectTimers.delete(key);
  }
}

export function clearAllPendingDisconnectTimers(pending) {
  if (!pending?.disconnectTimers) return;
  for (const timer of pending.disconnectTimers.values()) {
    clearTimeout(timer);
  }
  pending.disconnectTimers.clear();
}

const settlePendingCall = async (key, patch) => {
  const pending = pendingCalls.get(key);
  if (pending?.timer) clearTimeout(pending.timer);
  clearAllPendingDisconnectTimers(pending);
  pendingCalls.delete(key);
  if (!pending?.logId) return;
  try {
    await CallLog.findByIdAndUpdate(pending.logId, { $set: patch }).exec();
  } catch (err) {
    console.error("Error settling call log:", err.message);
  }
};

function finishCall(key, userId, reason) {
  const pending = pendingCalls.get(key);
  if (!pending) return;
  if (pending.logId) {
    if (!pending.answered) cancelIncomingCallNotification(pending);
    const peerId = userId === pending.callerId ? pending.receiverId : pending.callerId;
    io.to(peerId).emit("callEnded", { reason, from: userId });
    io.to(userId).emit("callHandledElsewhere", { action: "ended", from: peerId });
  }
  const endedAt = new Date();
  return settlePendingCall(key, pending.answered ? {
    status: "completed", endedAt, durationSec: Math.max(0, Math.round((endedAt - pending.answeredAt) / 1000)),
  } : { status: "cancelled", endedAt });
}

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
let onlineBroadcastTimer = null;
const scheduleOnlineUsersBroadcast = () => {
  if (onlineBroadcastTimer) return;
  onlineBroadcastTimer = setTimeout(() => {
    onlineBroadcastTimer = null;
    const visible = Object.keys(userSocketMap).filter((id) => !hiddenUsers.has(id));
    io.emit("getOnlineUsers", visible);
  }, 150);
};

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
    const exists = await User.findById(uid).select("_id username").lean();
    if (!exists) return next(new Error("Authentication error: Invalid token"));
    socket.userId = uid;
    socket.data.username = exists.username || "User";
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

    // Broadcast online status (debounced to coalesce connect/reconnect bursts)
    scheduleOnlineUsersBroadcast();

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
        clearPendingDisconnectTimer(pending, userId);
        if (pending.logId && !pending.answered && pending.receiverId === userId) ringReceiver(socket, pending);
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
    if (!isValidId(roomId) || !userId) return;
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
      const username = socket.data.username || "User";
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
      lastTypingForwardedAt.delete(`${userId}:${targetStr}`);
      const username = socket.data.username || "User";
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
    const receiverId = String(userToCall);
    const key = pendingCallKey(userId, receiverId);
    if (!signalData) return;
    for (const active of pendingCalls.values()) {
      if ([active.callerId, active.receiverId].some(id => id === userId || id === receiverId)) {
        socket.emit("callRejected", { reason: "busy", from: receiverId });
        return;
      }
    }
    const type = callType === "audio" ? "audio" : "video";
    const pending = {
      callerId: userId, receiverId, signalData, callType: type, candidates: [],
      deviceInfo: deviceInfo || callerInfo?.deviceInfo || null,
    };
    pendingCalls.set(key, pending);
    try {
      const [blocked, caller, receiver] = await Promise.all([
        areUsersBlocked(userId, receiverId),
        User.findById(userId).select("username profilePic").lean(),
        User.exists({ _id: receiverId }),
      ]);
      if (pendingCalls.get(key) !== pending) return;
      if (blocked || !caller || !receiver) {
        pendingCalls.delete(key);
        socket.emit("callUnavailable", { message: "User is currently unavailable." });
        return;
      }
      pending.callerInfo = { ...caller, name: caller.username };
      const log = await CallLog.create({ callerId: userId, receiverId, callType: type, status: "missed" });
      if (pendingCalls.get(key) !== pending) {
        await CallLog.findByIdAndUpdate(log._id, { status: "cancelled", endedAt: new Date() });
        return;
      }
      pending.logId = log._id;
      pending.timer = setTimeout(() => {
        if (pendingCalls.get(key) !== pending || pending.answered) return;
        cancelIncomingCallNotification(pending);
        io.to(userId).emit("callEnded", { reason: "timeout", from: receiverId });
        io.to(receiverId).emit("callHandledElsewhere", { action: "timeout", from: userId });
        settlePendingCall(key, { status: "missed", endedAt: new Date() });
        postMissedCallMessage(userId, receiverId, type);
      }, CALL_ANSWER_TIMEOUT_MS);
      ringReceiver(io.to(receiverId), pending);
      notifyIncomingCall({ callId: String(log._id), callerId: userId, callerName: caller.username, receiverId, callType: type });
    } catch (err) {
      if (pendingCalls.get(key) === pending) {
        pendingCalls.delete(key);
        socket.emit("callUnavailable", { message: "Unable to start call. Please try again." });
      }
      console.error("Error starting call:", err.message);
    }
  });

  socket.on("answerCall", async (payload = {}) => {
    const { to, signal, deviceInfo, isVideoOff } = payload || {};
    if (!isValidId(to) || !userId) return;
    const key = pendingCallKey(userId, to);
    const pending = pendingCalls.get(key);
    if (!pending?.logId || pending.answered || pending.receiverId !== userId ||
        (payload.callId && payload.callId !== String(pending.logId))) return;
    if (!signal) return;
    pending.answered = true;
    pending.answeredAt = new Date();
    pending.candidates = [];
    if (pending.timer) {
      clearTimeout(pending.timer);
      pending.timer = null;
    }
    cancelIncomingCallNotification(pending);
    io.to(to.toString()).emit("callAccepted", { from: userId, signal, deviceInfo, isVideoOff: !!isVideoOff });
    // Dismiss the ringing UI on my OTHER devices (answered on this phone/laptop).
    socket.to(userId).emit("callHandledElsewhere", { action: "answered", from: to });
    try {
      if (pending?.logId) {
        await CallLog.findByIdAndUpdate(pending.logId, { $set: { answeredAt: pending.answeredAt } }).exec();
      }
    } catch (err) {
      console.error("Error logging call answer:", err.message);
    }
  });

  socket.on("rejectCall", async (payload = {}) => {
    const { to, reason } = payload || {};
    if (!isValidId(to) || !userId) return;
    const key = pendingCallKey(userId, to);
    const pending = pendingCalls.get(key);
    if (!pending?.logId || pending.answered || pending.receiverId !== userId ||
        (payload.callId && payload.callId !== String(pending.logId))) return;
    cancelIncomingCallNotification(pending);
    io.to(to.toString()).emit("callRejected", { reason: reason || "declined", from: userId });
    // Dismiss the ringing UI on my OTHER devices (declined on this phone/laptop).
    socket.to(userId).emit("callHandledElsewhere", { action: reason || "rejected", from: to });
    // Receiver actively declined: mark rejected (no missed-call notice)
    await settlePendingCall(key, { status: "rejected", endedAt: new Date() });
  });

  socket.on("endCall", async (payload = {}) => {
    const { to } = payload || {};
    if (!isValidId(to) || !userId) return;
    const key = pendingCallKey(userId, to);
    const pending = pendingCalls.get(key);
    if (!pending || (payload.callId && payload.callId !== String(pending.logId))) return;
    await finishCall(key, userId, "ended");
  });

  socket.on("iceCandidate", (payload = {}) => {
    const { to, candidate } = payload || {};
    if (!isValidId(to) || !candidate || !userId) return;
    const pending = pendingCalls.get(pendingCallKey(userId, to));
    if (!pending) return;
    if (!pending.answered && pending.callerId === userId && pending.candidates.length < 64) {
      pending.candidates.push(candidate);
    }
    if (pending.logId) io.to(String(to)).emit("iceCandidate", { from: userId, candidate });
  });

  // WebRTC in-call renegotiation (ICE restarts, camera upgrades, screen share tracks)
  socket.on("renegotiateOffer", (payload = {}) => {
    const { to, signal } = payload || {};
    if (!isValidId(to) || !signal || !userId) return;
    if (!pendingCalls.has(pendingCallKey(userId, to))) return;
    io.to(to.toString()).emit("renegotiateOffer", { from: userId, signal });
  });

  socket.on("renegotiateAnswer", (payload = {}) => {
    const { to, signal } = payload || {};
    if (!isValidId(to) || !signal || !userId) return;
    if (!pendingCalls.has(pendingCallKey(userId, to))) return;
    io.to(to.toString()).emit("renegotiateAnswer", { from: userId, signal });
  });

  socket.on("peerToggleVideo", (payload = {}) => {
    const { to, isVideoOff } = payload || {};
    if (!isValidId(to) || !userId) return;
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
    const unavailable = () => socket.emit("groupCallUnavailable", { roomId: roomStr });
    socket.data.joiningCall = roomStr;
    let userProfile = null;
    try {
      const [room, u] = await Promise.all([
        Room.findById(roomStr).select("members").lean(),
        User.findById(userId).select("username profilePic").lean(),
      ]);
      if (!room || !u || !room.members.some(m => String(m) === userId)) return unavailable();
      userProfile = u;
    } catch {
      return unavailable();
    }
    if (!socket.connected || socket.data.joiningCall !== roomStr) return;
    socket.data.joiningCall = null;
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
    if (groupCalls[roomStr].has(userId)) {
      socket.to("call_" + roomStr).emit("userLeftGroupCall", { userId });
    }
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
    socket.to("call_" + roomStr).emit("groupCallReaction", {
      userId,
      username: meta?.username || "Member",
      emoji: String(emoji).slice(0, 12),
    });
  });

  socket.on("leaveGroupCall", (payload = {}) => {
    const { roomId } = payload || {};
    if (!roomId) return;
    const roomStr = String(roomId);
    if (socket.data.joiningCall === roomStr) socket.data.joiningCall = null;
    if (!groupCalls[roomStr]?.has(userId) || !socket.rooms.has("call_" + roomStr)) return;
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
    scheduleOnlineUsersBroadcast();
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
          // A suspended receiver can return from a push until the ring timeout expires.
          if (!pending.answered && pending.receiverId === userId) continue;
          const finalizeDisconnect = () => {
            if (userSocketMap[userId]?.size || pendingCalls.get(key) !== pending) return;
            finishCall(key, userId, "disconnected");
          };
          if (pending.answered) {
            setPendingDisconnectTimer(pending, userId, finalizeDisconnect, 8000);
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
      scheduleOnlineUsersBroadcast();
    }
  });
});

export { app, io, server };
