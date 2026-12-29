// Pure message & receipt merge utilities shared by useChatStore and useFriendStore.
// Prevents in-flight HTTP list fetches from clobbering newer live socket updates
// (new messages, read receipts, delivery ticks, edits, deletes) and keeps ID
// comparisons normalized across Mongo ObjectIds and strings.

export const idStr = (val) => {
  if (!val) return "";
  if (typeof val === "string") return val;
  return (val._id || val.id || val)?.toString() || "";
};

/**
 * Computes the next reactions array for a single user toggling an emoji,
 * matching the server toggle rule in chat.controller.js (reactToMessage).
 */
export const toggleReactionList = (reactions, { userId, username, emoji }) => {
  const list = Array.isArray(reactions) ? reactions : [];
  const uid = idStr(userId);
  if (!uid || !emoji) return list;
  const idx = list.findIndex((r) => idStr(r?.userId) === uid && r?.emoji === emoji);
  if (idx > -1) {
    return list.filter((_, i) => i !== idx);
  }
  return [...list, { userId, username: username || "User", emoji }];
};

// Sending clears unread badges on all devices. On the device already
// viewing this conversation, keep the existing list and row identities.
export function clearUnreadCount(rows, chatId) {
  const index = rows.findIndex(row => idStr(row) === chatId && row.unreadCount > 0);
  if (index === -1) return rows;
  const updated = rows.slice();
  updated[index] = { ...rows[index], unreadCount: 0 };
  return updated;
}

export const mergeIdList = (a = [], b = []) => {
  const seen = new Set();
  const out = [];
  for (const item of [...(a || []), ...(b || [])]) {
    const key = idStr(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
};

export const mergeReceiptEntries = (a = [], b = []) => {
  const byUser = new Map();
  for (const entry of [...(a || []), ...(b || [])]) {
    const uid = idStr(entry?.userId || entry);
    if (!uid) continue;
    const prev = byUser.get(uid);
    if (!prev || (!prev.at && entry?.at)) {
      byUser.set(uid, typeof entry === "object" ? { ...entry, userId: uid } : { userId: uid });
    }
  }
  return Array.from(byUser.values());
};

// History, optimistic inserts and receipts usually arrive in display order.
// Keep the original array in that case, and reuse parsed times for unchanged
// messages. A WeakMap lets discarded chats be collected normally.
const displayTimes = new WeakMap();
function displayTime(message) {
  if (message.isOptimistic) return Infinity;
  let time = displayTimes.get(message);
  if (time === undefined) {
    const stamp = message.createdAt ? new Date(message.createdAt).getTime() : NaN;
    time = Number.isNaN(stamp) ? Number.MAX_SAFE_INTEGER : stamp;
    displayTimes.set(message, time);
  }
  return time;
}

export function orderedMessages(messages) {
  let previous = -Infinity;
  for (const message of messages) {
    const time = displayTime(message);
    if (time < previous) {
      return messages.slice().sort((a, b) => displayTime(a) - displayTime(b));
    }
    previous = time;
  }
  return messages;
}

const getMsgTimestamp = (msg) => {
  const t = msg?.createdAt ? new Date(msg.createdAt).getTime() : 0;
  return Number.isFinite(t) ? t : 0;
};

/**
 * Merges a newly fetched `lastMessage` into the existing local `lastMessages[chatId]`
 * entry without losing live socket receipts, decryption, or newer messages.
 */
export const mergeLastMessage = (existing, incoming) => {
  if (!incoming) {
    if (!existing) return null;
    // If a live optimistic or very recent (<4s) message arrived while an HTTP
    // list request was already in flight, keep it until the next sync tick.
    if (existing.isOptimistic || Date.now() - getMsgTimestamp(existing) < 4000) {
      return existing;
    }
    return null;
  }

  if (!existing) return incoming;

  const existingId = idStr(existing._id);
  const incomingId = idStr(incoming._id);

  // Same message: union receipts/reactions and keep decrypted text + latest edits/deletes
  if (existingId && incomingId && existingId === incomingId) {
    const isDeleted = Boolean(existing.isDeleted || incoming.isDeleted);
    const isEdited = Boolean(existing.isEdited || incoming.isEdited);
    const useIncomingText = Boolean(incoming.isDeleted || (incoming.isEdited && !existing.isEdited));
    const existingDec = existing.decryptedText;
    const incomingDec = incoming.decryptedText;
    const nextDec = isDeleted
      ? "This message was deleted"
      : useIncomingText
        ? (incomingDec !== undefined ? incomingDec : existingDec)
        : (existingDec !== undefined ? existingDec : incomingDec);
    const nextMedia = isDeleted ? undefined : (incoming.decryptedMedia || existing.decryptedMedia);
    const nextReply = existing.replyTo?.decryptedText && incoming.replyTo && !incoming.replyTo.decryptedText
      ? { ...incoming.replyTo, decryptedText: existing.replyTo.decryptedText }
      : (incoming.replyTo !== undefined ? incoming.replyTo : existing.replyTo);
    return {
      ...existing,
      ...incoming,
      text: isDeleted
        ? "This message was deleted"
        : useIncomingText
          ? incoming.text
          : existing.text || incoming.text,
      ...(nextDec !== undefined ? { decryptedText: nextDec } : {}),
      ...(nextMedia ? { decryptedMedia: nextMedia } : {}),
      ...(nextReply !== undefined ? { replyTo: nextReply } : {}),
      isDeleted,
      isEdited,
      viewOnceOpened: Boolean(existing.viewOnceOpened || incoming.viewOnceOpened),
      ...(isDeleted || existing.viewOnceOpened || incoming.viewOnceOpened
        ? { image: null, audio: null, viewOnceType: null }
        : {}),
      ...(isDeleted ? { file: null, videoNote: null, location: null, poll: null, contact: null, linkPreview: null } : {}),
      isPinned: incoming.isPinned ?? existing.isPinned,
      deliveries: mergeReceiptEntries(existing.deliveries, incoming.deliveries),
      reads: mergeReceiptEntries(existing.reads, incoming.reads),
      readBy: mergeIdList(existing.readBy, incoming.readBy),
      reactions: isDeleted ? [] : incoming.reactions ?? existing.reactions,
    };
  }

  // Optimistic message not yet replaced by server ack: keep optimistic at top
  if (existing.isOptimistic) {
    return existing;
  }

  // Different IDs: prefer whichever has the newer createdAt timestamp
  const existingTs = getMsgTimestamp(existing);
  const incomingTs = getMsgTimestamp(incoming);
  if (existingTs > incomingTs) {
    return existing;
  }
  return incoming;
};

// HTTP and Socket.IO can confirm the same send in either order. Match a
// pending row only by its local tag. Text and media may be identical across
// devices. Older servers omit the tag and are reconciled by the POST result.
export function confirmMessage(current, confirmed, tempId) {
  const id = idStr(confirmed._id);
  const existing = current.findIndex(m => idStr(m._id) === id);
  const pending = tempId ? current.findIndex(m => m.isOptimistic && m.tempId === tempId) : -1;
  const messages = current.slice();
  const row = existing < 0 ? { ...confirmed } : mergeLastMessage(current[existing], confirmed);
  if (pending >= 0) {
    row.tempId = tempId;
    if (!row.isDeleted && !row.isEdited) {
      if (current[pending].decryptedText !== undefined) {
        row.decryptedText = current[pending].decryptedText;
      }
      if (current[pending].decryptedMedia && !row.decryptedMedia) {
        row.decryptedMedia = current[pending].decryptedMedia;
      }
      if (current[pending].replyTo?.decryptedText && row.replyTo && !row.replyTo.decryptedText) {
        row.replyTo = { ...row.replyTo, decryptedText: current[pending].replyTo.decryptedText };
      }
    }
  }

  if (existing >= 0) messages[existing] = row;
  if (pending >= 0) messages.splice(pending, 1);
  if (existing < 0) {
    // A different device's send may have reached the server before ours.
    let index = messages.length;
    const timestamp = getMsgTimestamp(row);
    while (index > 0 && timestamp && getMsgTimestamp(messages[index - 1]) > timestamp) index--;
    messages.splice(index, 0, row);
  }
  return messages;
}

// Reconcile the HTTP snapshot with changes received while it was in flight.
// Preserve newly arrived messages and local removals, but let a fresh fetch
// remove older messages that have expired or been hidden on another device.
export function reconcileHistory(before, current, fetched) {
  const original = new Map(before.map(m => [idStr(m._id), m]));
  const live = new Map(current.map(m => [idStr(m._id), m]));
  const result = [];
  for (const message of fetched) {
    const id = idStr(message._id);
    const prev = original.get(id);
    const local = live.get(id);
    live.delete(id);
    if (prev && !local) continue;
    if (!local) {
      result.push(message);
      continue;
    }
    const merged = { ...message };
    if (local.tempId) merged.tempId = local.tempId;
    if (prev && prev !== local) {
      for (const key of Object.keys(local)) {
        if (local[key] !== prev[key]) merged[key] = local[key];
      }
    }
    // These transitions are irreversible. Apply the same redaction as the
    // sidebar after replaying live edits so neither source can restore media.
    if (local.isDeleted || merged.isDeleted || local.viewOnceOpened || merged.viewOnceOpened) {
      result.push(mergeLastMessage(local, merged));
      continue;
    }
    if (local.replyTo?.decryptedText && merged.replyTo && !merged.replyTo.decryptedText) {
      merged.replyTo = { ...merged.replyTo, decryptedText: local.replyTo.decryptedText };
    }
    if (local.decryptedMedia && !merged.decryptedMedia) {
      merged.decryptedMedia = local.decryptedMedia;
    }
    merged.deliveries = mergeReceiptEntries(local.deliveries, message.deliveries);
    merged.reads = mergeReceiptEntries(local.reads, message.reads);
    merged.readBy = mergeIdList(local.readBy, message.readBy);
    result.push(merged);
  }
  for (const [id, message] of live) {
    if (message.isOptimistic || !original.has(id)) result.push(message);
  }
  return result.sort((a, b) => getMsgTimestamp(a) - getMsgTimestamp(b));
}

/**
 * Checks whether a refreshed message list differs materially from current store state
 * (covering new/removed IDs as well as delivery/read receipt, edit, delete, reaction,
 * pin, or view-once changes that occurred while a device was backgrounded).
 */
export const haveConversationMessagesChanged = (prevList = [], nextList = []) => {
  if (prevList.length !== nextList.length) return true;
  for (let i = 0; i < nextList.length; i += 1) {
    const a = prevList[i];
    const b = nextList[i];
    if (idStr(a?._id) !== idStr(b?._id)) return true;
    if (Boolean(a?.isDeleted) !== Boolean(b?.isDeleted)) return true;
    if (Boolean(a?.isEdited) !== Boolean(b?.isEdited)) return true;
    if (Boolean(a?.isPinned) !== Boolean(b?.isPinned)) return true;
    if (Boolean(a?.viewOnceOpened) !== Boolean(b?.viewOnceOpened)) return true;
    if ((a?.text || "") !== (b?.text || "")) return true;
    if ((a?.decryptedText ?? null) !== (b?.decryptedText ?? null)) return true;
    if ((a?.decryptedMedia?.fileId || "") !== (b?.decryptedMedia?.fileId || "")) return true;
    if ((a?.replyTo?.decryptedText || "") !== (b?.replyTo?.decryptedText || "")) return true;
    if ((a?.deliveries?.length || 0) !== (b?.deliveries?.length || 0)) return true;
    if ((a?.reads?.length || 0) !== (b?.reads?.length || 0)) return true;
    if ((a?.readBy?.length || 0) !== (b?.readBy?.length || 0)) return true;
    if (a?.image !== b?.image || a?.audio !== b?.audio || a?.viewOnceType !== b?.viewOnceType) return true;
    if (JSON.stringify(a?.reactions) !== JSON.stringify(b?.reactions)) return true;
    if (JSON.stringify(a?.location) !== JSON.stringify(b?.location)) return true;
    if ((a?.threadCount || 0) !== (b?.threadCount || 0)) return true;
    if (String(a?.liveUntil || "") !== String(b?.liveUntil || "")) return true;
    if (JSON.stringify(a?.poll) !== JSON.stringify(b?.poll)) return true;
  }
  return false;
};

/**
 * Patches all matching `lastMessages` entries by messageId cleanly.
 */
export const patchLastMessagesById = (lastMessages = {}, messageId, updater) => {
  const targetId = idStr(messageId);
  if (!targetId) return lastMessages;
  let changed = false;
  const next = { ...lastMessages };
  for (const key of Object.keys(next)) {
    const msg = next[key];
    if (msg && idStr(msg._id) === targetId) {
      next[key] = updater(msg);
      changed = true;
    }
  }
  return changed ? next : lastMessages;
};
