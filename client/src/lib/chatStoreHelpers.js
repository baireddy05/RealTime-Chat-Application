import { decryptMessage, isEncryptedMessage } from "./crypto.js";
import { decryptV2MessageDoc } from "./e2eeClient.js";
import { isV2EncryptedMessage } from "./e2eeV2.js";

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
