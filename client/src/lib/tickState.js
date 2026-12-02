const STATUS_RANK = { sent: 1, delivered: 2, read: 3 };
const MAX_TRACKED = 2500;

// Session map of `<scope>:<messageId>` -> highest status rank already rendered/settled.
// Ensures re-opening a chat or switching back to Sidebar never replays historical tick animations.
const settledStatusRank = new Map();
const pendingJustSentIds = new Set();
const markedJustSentOnce = new Set();

export function getTickStatusRank(status) {
  return STATUS_RANK[status] || 1;
}

export function markMessageTickJustSent(messageId) {
  if (!messageId) return;
  const id = String(messageId);
  if (markedJustSentOnce.has(id)) return;
  markedJustSentOnce.add(id);
  if (markedJustSentOnce.size > MAX_TRACKED) {
    const oldest = markedJustSentOnce.values().next().value;
    markedJustSentOnce.delete(oldest);
  }
  pendingJustSentIds.add(id);
  if (pendingJustSentIds.size > 200) {
    const first = pendingJustSentIds.values().next().value;
    pendingJustSentIds.delete(first);
  }
}

export function consumeMessageTickJustSent(messageId) {
  if (!messageId) return false;
  const id = String(messageId);
  if (!pendingJustSentIds.has(id)) return false;
  pendingJustSentIds.delete(id);
  return true;
}

export function getSettledTickRank(key) {
  return key ? settledStatusRank.get(key) : undefined;
}

export function setSettledTickRank(key, rank) {
  if (!key) return;
  const current = settledStatusRank.get(key) || 0;
  if (rank <= current) return;
  if (settledStatusRank.size >= MAX_TRACKED) {
    const firstKey = settledStatusRank.keys().next().value;
    settledStatusRank.delete(firstKey);
  }
  settledStatusRank.set(key, rank);
}
