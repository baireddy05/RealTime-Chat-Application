import { decryptMessage, isEncryptedMessage } from "./crypto.js";
import { decryptV2MessageDoc, decryptV2GroupMessageDoc } from "./e2eeClient.js";
import { isV2EncryptedMessage, isV2GroupMessage, formatMediaNotificationLabel } from "./e2eeV2.js";

const storyClock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

export const storyTime = (value) => {
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? "" : storyClock.format(time);
};

export const sendKeyFor = (chat) => `sending:${chat.type}:${chat.id}`;

/**
 * Decrypts a single message document using E2EE v2 envelopes (for v2 DMs)
 * or legacy conversation keys (for v1 history/groups). Logs metadata only on failure.
 */
export const decryptMessageDoc = async (m, authUserId) => {
  if (!m) return m;
  if (isV2GroupMessage(m)) {
    return decryptV2GroupMessageDoc(m, authUserId);
  }
  if (isV2EncryptedMessage(m)) {
    return decryptV2MessageDoc(m, authUserId);
  }
  if (!m.isEncrypted && !isEncryptedMessage(m.text)) return m;
  try {
    let key = null;
    const roomIdStr = (m.roomId?._id || m.roomId)?.toString();
    if (roomIdStr) {
      key = `pulse-room-key-${roomIdStr}`;
    } else {
      const senderStr = (m.senderId?._id || m.senderId)?.toString();
      const receiverStr = (m.receiverId?._id || m.receiverId)?.toString();
      const otherId = senderStr === String(authUserId) ? receiverStr : senderStr;
      if (otherId) {
        const ids = [String(authUserId), String(otherId)].sort();
        key = `pulse-dm-key-${ids[0]}-${ids[1]}`;
      }
    }
    if (!key) return m;
    const dec = await decryptMessage(m.text, key);
    return { ...m, decryptedText: dec };
  } catch (err) {
    console.warn("[Crypto] Failed to decrypt message doc:", m._id, err?.message || err);
    return m;
  }
};

/**
 * Decrypts an encrypted reply preview on a message without failing the batch.
 */
export const decryptReplyPreview = async (msg, key) => {
  if (!msg?.replyTo?.text || !isEncryptedMessage(msg.replyTo.text)) return msg;
  if (isV2EncryptedMessage(msg.replyTo.text)) {
    return { ...msg, replyTo: { ...msg.replyTo, decryptedText: "Encrypted message" } };
  }
  try {
    const decReply = await decryptMessage(msg.replyTo.text, key);
    return { ...msg, replyTo: { ...msg.replyTo, decryptedText: decReply } };
  } catch (err) {
    console.warn("[Crypto] Failed to decrypt reply preview:", msg._id, err?.message || err);
    return msg;
  }
};

/**
 * Hydrates redacted E2EE v2 reply previews from already-decrypted messages in the same thread.
 */
export const resolveLocalReplyPreviews = (messages) => {
  if (!Array.isArray(messages) || messages.length === 0) return messages;
  const byId = new Map();
  for (const m of messages) {
    if (!m?._id || m.e2eeUnlinked || m.e2eeFailed) continue;
    if (m.decryptedText) {
      byId.set(String(m._id), m.decryptedText);
    } else if (m.decryptedMedia || m.encryptedMedia) {
      byId.set(String(m._id), formatMediaNotificationLabel(m.decryptedMedia || m.encryptedMedia));
    }
  }
  if (byId.size === 0) return messages;
  return messages.map((m) => {
    const refId = m?.replyTo?.messageId ? String(m.replyTo.messageId) : "";
    if (!refId || !isV2EncryptedMessage(m?.replyTo?.text)) return m;
    const hit = byId.get(refId);
    if (!hit || m.replyTo.decryptedText === hit) return m;
    return { ...m, replyTo: { ...m.replyTo, decryptedText: hit } };
  });
};
