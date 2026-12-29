import { sendWebPush } from "./push.js";
import { sendFcm } from "./fcm.js";
import { sendSsePush } from "../controllers/push.controller.js";
import DeviceToken from "../models/DeviceToken.model.js";
import PushSubscription from "../models/PushSubscription.model.js";
import DeviceKey from "../models/DeviceKey.model.js";
import crypto from "crypto";

// Decrypt E2EE message text for push notification preview
const decryptMessageText = (ciphertextStr, { senderId, receiverId, roomId }) => {
  if (!ciphertextStr || typeof ciphertextStr !== "string" || !ciphertextStr.startsWith("[e2ee]:")) {
    return ciphertextStr;
  }
  try {
    let keyString = "pulse-default-secure-vault-key";
    if (roomId) {
      keyString = `pulse-room-key-${String(roomId)}`;
    } else if (senderId && receiverId) {
      const ids = [String(senderId), String(receiverId)].sort();
      keyString = `pulse-dm-key-${ids[0]}-${ids[1]}`;
    }
    const keyHash = crypto.createHash("sha256").update(keyString).digest();

    const raw = ciphertextStr.slice(7);
    const [ivHex, cipherHex] = raw.split(":");
    if (!ivHex || !cipherHex) return null;

    const iv = Buffer.from(ivHex, "hex");
    const ciphertextWithTag = Buffer.from(cipherHex, "hex");
    if (ciphertextWithTag.length < 16) return null;

    const ciphertext = ciphertextWithTag.subarray(0, ciphertextWithTag.length - 16);
    const authTag = ciphertextWithTag.subarray(ciphertextWithTag.length - 16);

    const decipher = crypto.createDecipheriv("aes-256-gcm", keyHash, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
};

const isGifUrl = (url) => {
  if (typeof url !== "string" || !url) return false;
  if (/^data:/i.test(url)) return /^data:image\/gif[;,]/i.test(url);
  const u = url.toLowerCase();
  return (
    /\.gif(\?|#|$)/.test(u) ||
    u.includes("giphy.com") ||
    u.includes("tenor.com") ||
    u.includes("giphy.gif")
  );
};

const isStickerUrl = (url) => {
  if (typeof url !== "string" || !url) return false;
  const u = url.toLowerCase();
  return u.includes("/stickers/") || u.includes("giphy-preview.gif") || u.includes("sticker");
};

// Build push preview from message fields, resolving E2EE ciphertext to clear text for notifications
export const previewForMessage = (msg, context = {}) => {
  if (!msg) return "New message";

  // True E2EE v2 messages (1:1 and group Sender Keys) are strictly server-blind.
  if (
    msg.e2eeVersion === 2 ||
    msg.text === "[e2ee2]:" ||
    msg.text === "[e2ee2g]:" ||
    Boolean(msg.groupEnvelope)
  ) {
    return "New encrypted message";
  }

  let plainText = msg.text;
  if (msg.isEncrypted || (typeof msg.text === "string" && msg.text.startsWith("[e2ee]:"))) {
    const senderId = msg.senderId?._id?.toString?.() || msg.senderId?.toString?.();
    const receiverId = context.receiverId?.toString?.() || msg.receiverId?._id?.toString?.() || msg.receiverId?.toString?.();
    const roomId = context.room?._id?.toString?.() || msg.roomId?.toString?.();
    const decrypted = decryptMessageText(msg.text, { senderId, receiverId, roomId });
    if (decrypted) plainText = decrypted;
  }

  if (typeof plainText === "string" && plainText.trim() && !plainText.startsWith("[e2ee]:")) {
    const t = plainText.trim();
    return t.length > 120 ? `${t.slice(0, 120)}…` : t;
  }
  if (msg.isSticker || isStickerUrl(msg.image)) return "⭐ Sticker";
  if (msg.image) return isGifUrl(msg.image) ? "🎞️ GIF" : "📷 Photo";
  if (msg.videoNote) return "🎬 Video message";
  if (msg.audio) return "🎤 Voice message";
  if (msg.file && (msg.file.url || msg.file.name)) return `📎 ${msg.file.name || "File"}`;
  if (msg.contact && (msg.contact.fullName || msg.contact.username || msg.contact.phone)) return "👤 Shared contact";
  if (msg.poll && msg.poll.question) return "📊 New poll";
  if (msg.location && (msg.location.lat != null || msg.location.name)) return msg.location.name ? `📍 ${msg.location.name}` : "📍 Shared location";
  return "New message";
};

// Fan out to every transport a user has. Fire-and-forget safe: every
// transport swallows its own errors so messaging/calling never breaks.
export const notifyUser = async (userId, { title, body, data = {} }) => {
  if (!userId) return { web: null, fcm: null };
  const payload = {
    title: title || "Pulse Messenger",
    body: body || "New activity",
    icon: "/favicon.png",
    badge: "/favicon.png",
    data,
  };
  // Send instantly to native Android Background Service via SSE stream
  try {
    sendSsePush(userId, payload);
  } catch (err) {
    console.error("[Notify] SSE push failed:", err.message);
  }
  const [web, fcm] = await Promise.all([
    sendWebPush(userId, payload).catch((err) => {
      console.error("[Notify] web push failed:", err.message);
      return null;
    }),
    sendFcm(userId, { title: payload.title, body: payload.body, data }).catch((err) => {
      console.error("[Notify] FCM failed:", err.message);
      return null;
    }),
  ]);
  return { web, fcm };
};

export const buildV2PushDataForDevice = ({ message, senderName, senderSignKey, receiverId, envelope }) => {
  const msgId = message?._id?.toString?.() || String(message?._id || "");
  const senderId = message?.senderId?._id?.toString?.() || String(message?.senderId || "");
  const baseData = {
    type: "message",
    e2eeV: "2",
    chatType: "user",
    chatId: senderId,
    senderId,
    senderDeviceId: String(message?.senderDeviceId || ""),
    senderSignKey: String(senderSignKey || ""),
    receiverId: String(receiverId || ""),
    messageId: msgId,
    clientMsgId: String(message?.clientMsgId || ""),
    senderName: senderName || "New message",
    targetDeviceId: String(envelope?.deviceId || ""),
  };
  const serializedEnv = envelope ? JSON.stringify(envelope) : "";
  if (serializedEnv && Buffer.byteLength(serializedEnv, "utf8") <= 2800 && senderSignKey) {
    return {
      title: senderName || "New message",
      body: "New encrypted message",
      data: { ...baseData, env: serializedEnv },
    };
  }
  return {
    title: senderName || "New message",
    body: "New encrypted message",
    data: baseData,
  };
};

// Push a newly arrived chat message to recipients with no live socket.
// `room` is { _id, name, members } for group messages, null for DMs.
export const notifyNewMessage = async ({ message, senderName, room = null, receiverId = null }) => {
  try {
    // True E2EE v2 1:1 DM: fan out each device's OWN compact ciphertext envelope (server-blind!)
    if (!room && receiverId && (message?.e2eeVersion === 2 || message?.text === "[e2ee2]:")) {
      const rid = receiverId?._id?.toString?.() || String(receiverId);
      const senderIdStr = message?.senderId?._id?.toString?.() || String(message?.senderId || "");
      const senderKeyDoc = message?.senderDeviceId
        ? await DeviceKey.findOne({ userId: senderIdStr, deviceId: message.senderDeviceId }).select("signPublicKeySpki").lean()
        : null;
      const senderSignKey = senderKeyDoc?.signPublicKeySpki || "";

      const [fcmDevices, webDevices] = await Promise.all([
        DeviceToken.find({ userId: rid }).select("deviceId").lean(),
        PushSubscription.find({ userId: rid }).select("deviceId").lean(),
      ]);
      const knownDeviceIds = new Set(
        [...fcmDevices, ...webDevices].map((d) => d.deviceId).filter(Boolean)
      );
      const envelopes = Array.isArray(message?.envelopes) ? message.envelopes : [];
      const matchingEnvelopes = envelopes.filter((e) => e?.deviceId && knownDeviceIds.has(e.deviceId));

      await Promise.all(
        matchingEnvelopes.map((env) => {
          const pack = buildV2PushDataForDevice({
            message,
            senderName,
            senderSignKey,
            receiverId: rid,
            envelope: env,
          });
          return Promise.all([
            sendWebPush(rid, { title: pack.title, body: pack.body, icon: "/favicon.png", badge: "/favicon.png", data: pack.data }, { targetDeviceId: env.deviceId }).catch(() => null),
            sendFcm(rid, { title: pack.title, body: pack.body, data: pack.data, targetDeviceId: env.deviceId }).catch(() => null),
          ]);
        })
      );

      // Devices without a registered deviceId (older app build / unlinked SW) get a blind fallback alert
      const hasUnlinkedFcm = fcmDevices.some((d) => !d.deviceId);
      const hasUnlinkedWeb = webDevices.some((d) => !d.deviceId);
      if (hasUnlinkedFcm || hasUnlinkedWeb) {
        const fallback = {
          title: senderName || "New message",
          body: "New encrypted message",
          icon: "/favicon.png",
          badge: "/favicon.png",
          data: {
            type: "message",
            e2eeV: "2",
            chatType: "user",
            chatId: senderIdStr,
            messageId: message?._id?.toString?.() || "",
            senderName: senderName || "New message",
          },
        };
        if (hasUnlinkedWeb) await sendWebPush(rid, fallback, { targetDeviceId: "" }).catch(() => null);
        if (hasUnlinkedFcm) await sendFcm(rid, { title: fallback.title, body: fallback.body, data: fallback.data, targetDeviceId: "" }).catch(() => null);
      }
      return;
    }

    const body = previewForMessage(message, { room, receiverId });
    const msgId = message?._id?.toString?.() || message?._id;
    if (room) {
      const title = `${room.name || "Group"} • ${senderName || "Someone"}`;
      const senderIdStr = message?.senderId?._id?.toString?.() || message?.senderId?.toString?.();
      const targets = (room.members || [])
        .map((m) => m?._id?.toString?.() || m?.toString?.() || m)
        .filter((id) => typeof id === "string" && id && id !== senderIdStr);

      if (message?.text === "[e2ee2g]:" || message?.groupEnvelope) {
        const senderKeyDoc = message?.senderDeviceId
          ? await DeviceKey.findOne({ userId: senderIdStr, deviceId: message.senderDeviceId }).select("signPublicKeySpki").lean()
          : null;
        const gEnvJson = message?.groupEnvelope ? JSON.stringify(message.groupEnvelope) : "";
        const dataBase = {
          type: "message",
          e2eeV: "2g",
          chatType: "room",
          chatId: room._id?.toString?.() || String(room._id || ""),
          messageId: String(msgId || ""),
          clientMsgId: String(message?.clientMsgId || ""),
          keyEpoch: String(message?.keyEpoch || 1),
          senderId: String(senderIdStr || ""),
          senderDeviceId: String(message?.senderDeviceId || ""),
          senderSignKey: senderKeyDoc?.signPublicKeySpki || "",
          senderName: senderName || "Someone",
          ...(gEnvJson && Buffer.byteLength(gEnvJson, "utf8") <= 2800 && senderKeyDoc?.signPublicKeySpki
            ? { gEnv: gEnvJson }
            : {}),
        };
        await Promise.all(
          targets.map((id) =>
            notifyUser(id, {
              title,
              body: "New encrypted message",
              data: dataBase,
            })
          )
        );
        return;
      }

      console.log(`[Notify] Sending group push notification to ${targets.length} members for room ${room._id}`);
      await Promise.all(
        targets.map((id) =>
          notifyUser(id, {
            title,
            body,
            data: {
              type: "message",
              chatType: "room",
              chatId: room._id?.toString?.() || room._id,
              messageId: msgId,
              senderName: senderName || "Someone",
            },
          })
        )
      );
    } else if (receiverId) {
      const rid = receiverId?._id?.toString?.() || receiverId?.toString?.() || receiverId;
      const dmPeer = message?.senderId?._id?.toString?.() || message?.senderId?.toString?.() || message?.senderId;
      console.log(`[Notify] Sending DM push notification to receiver ${rid} from ${senderName}`);
      await notifyUser(rid, {
        title: senderName || "New message",
        body,
        data: {
          type: "message",
          chatType: "user",
          chatId: dmPeer,
          messageId: msgId,
          senderName: senderName || "New message",
        },
      });
    }
  } catch (err) {
    console.error("[Notify] notifyNewMessage failed:", err.message);
  }
};

export const notifyIncomingCall = async ({ callerId, callerName, receiverId, callId, callType = "video" }) => {
  try {
    const rid = receiverId?.toString?.() || receiverId;
    const label = callType === "audio" ? "Voice" : "Video";
    await notifyUser(rid, {
      title: `Incoming ${label} call`,
      body: `${callerName || "Someone"} is calling you`,
      data: { type: "call", callType, callId, callerId: callerId?.toString?.() || callerId, callerName: callerName || "" },
    });
  } catch (err) {
    console.error("[Notify] notifyIncomingCall failed:", err.message);
  }
};

export const formatUpdateNotification = (manifest = {}) => {
  const web = manifest?.web && typeof manifest.web === "object" ? manifest.web : null;
  const apk = manifest?.apk && typeof manifest.apk === "object" ? manifest.apk : null;
  if (!web && !apk) return null;

  const webTs = Date.parse(web?.publishedAt || "") || 0;
  const apkTs = Date.parse(apk?.publishedAt || "") || 0;
  const useApk = Boolean(apk && (!web || apkTs >= webTs));
  const entry = useApk ? apk : web;
  const kind = useApk ? "apk" : "web";
  const version = useApk
    ? String(entry.versionName || entry.versionCode || "")
    : String(entry.version || "");
  if (!version) return null;

  const sizeMb = Number(entry.size) > 0 ? ` (${(Number(entry.size) / (1024 * 1024)).toFixed(2)} MB)` : "";
  const rawNotes = typeof entry.notes === "string" ? entry.notes.trim() : "";
  const defaultBody = useApk
    ? `New app update${sizeMb} is ready. Open Pulse Chat to install.`
    : `New UI update${sizeMb} is ready. Open Pulse Chat to refresh.`;
  const fullBody = rawNotes ? `${useApk ? "App" : "UI"} update${sizeMb}: ${rawNotes}` : defaultBody;
  const body = fullBody.length > 140 ? `${fullBody.slice(0, 139)}…` : fullBody;

  return {
    title: `Pulse Chat Update v${version}`,
    body,
    data: {
      type: "update",
      chatType: "system",
      chatId: "app_updates",
      senderName: "Pulse Chat Update",
      version,
      updateKind: kind,
      url: "/",
    },
  };
};

// Broadcast an OS/web push notification for a newly published update to every
// unique user with a registered device token or Web Push subscription.
export const notifyAppUpdate = async (manifest) => {
  const notif = formatUpdateNotification(manifest);
  if (!notif) return { users: 0, sent: 0 };

  try {
    const [fcmUsers, webUsers] = await Promise.all([
      DeviceToken.distinct("userId"),
      PushSubscription.distinct("userId"),
    ]);
    const targets = [...new Set([...fcmUsers, ...webUsers].map((id) => id?.toString?.()).filter(Boolean))];
    const BATCH_SIZE = 20;
    for (let i = 0; i < targets.length; i += BATCH_SIZE) {
      const batch = targets.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(batch.map((userId) => notifyUser(userId, notif)));
    }
    console.log(`[Notify] Broadcast update notification (${notif.data.updateKind} v${notif.data.version}) to ${targets.length} users`);
    return { users: targets.length, version: notif.data.version, kind: notif.data.updateKind };
  } catch (err) {
    console.error("[Notify] notifyAppUpdate failed:", err.message);
    return { users: 0, error: err.message };
  }
};

export const cancelIncomingCallNotification = async ({ callerId, receiverId, logId }) => {
  try {
    const rid = receiverId?.toString?.() || receiverId;
    if (!rid) return;
    await sendFcm(rid, {
      title: "Call ended",
      body: "",
      data: {
        type: "call_cancel",
        callId: String(logId),
        callerId: callerId?.toString?.() || callerId || "",
      },
    }).catch(() => null);
  } catch (err) {
    console.error("[Notify] cancelIncomingCallNotification failed:", err.message);
  }
};
