import test from "node:test";
import assert from "node:assert/strict";
import { orderedMessages, confirmMessage, reconcileHistory, mergeLastMessage, haveConversationMessagesChanged, clearUnreadCount, toggleReactionList } from "../src/lib/messageSync.js";

test("a send echo leaves read inbox rows alone and clears only a real unread badge", () => {
  const rows = [{ _id: "read", unreadCount: 0 }, { id: "group", unreadCount: 3 }];
  assert.equal(clearUnreadCount(rows, "read"), rows);
  assert.equal(clearUnreadCount(rows, "unknown"), rows);
  const cleared = clearUnreadCount(rows, "group");
  assert.equal(cleared[0], rows[0]);
  assert.equal(cleared[1].unreadCount, 0);
  assert.equal(rows[1].unreadCount, 3);
  assert.equal(clearUnreadCount(cleared, "group"), cleared);
});

test("identical sends from another device cannot consume a pending attachment", () => {
  const media = { image: "same.jpg", text: "" };
  const pending = { ...media, _id: "temp_a", tempId: "temp_a", isOptimistic: true, createdAt: 100 };
  const other = { ...media, _id: "b", createdAt: 101 };
  const local = { ...media, _id: "a", createdAt: 102 };
  const first = confirmMessage([pending], other, "temp_b");
  assert.deepEqual(first, [pending, other]);
  const both = confirmMessage(first, local, "temp_a");
  assert.deepEqual(both, [other, { ...local, tempId: "temp_a" }]);
  assert.equal(reconcileHistory(both, both, [other, local])[1].tempId, "temp_a");
});

test("HTTP and socket confirmations preserve the same bubble and receipts in either order", () => {
  const pending = { _id: "temp_a", tempId: "temp_a", isOptimistic: true, decryptedText: "hi" };
  const response = { _id: "a", text: "ciphertext", decryptedText: "hi" };
  const echo = { _id: "a", text: "ciphertext", readBy: ["peer"] };
  for (const [first, second] of [[echo, response], [response, echo]]) {
    const once = confirmMessage([pending], first, pending.tempId);
    assert.equal(once[0].decryptedText, "hi");
    const twice = confirmMessage(once, second, pending.tempId);
    assert.equal(twice.length, 1);
    assert.equal(twice[0].tempId, pending.tempId);
    assert.ok(!twice[0].isOptimistic);
    assert.deepEqual(twice[0].readBy, ["peer"]);
  }
});

test("an untagged echo from an older server is reconciled by the HTTP response", () => {
  const pending = { _id: "temp_a", tempId: "temp_a", isOptimistic: true };
  const rows = confirmMessage([pending], { _id: "a", readBy: ["peer"] });
  const result = confirmMessage(rows, { _id: "a" }, pending.tempId);
  assert.equal(result.length, 1);
  assert.equal(result[0]._id, "a");
  assert.equal(result[0].tempId, pending.tempId);
  assert.deepEqual(result[0].readBy, ["peer"]);
});

test("refresh preserves live arrivals, edits and local hides without retaining stale history", () => {
  const a = { _id: "a", text: "original" };
  const hidden = { _id: "hidden" };
  const expired = { _id: "expired" };
  const incoming = { _id: "incoming" };
  const merged = reconcileHistory(
    [a, hidden, expired],
    [{ ...a, text: "edited" }, expired, incoming],
    [{ ...a, readBy: ["peer"] }, hidden]
  );
  assert.deepEqual(merged.map(m => m._id), ["a", "incoming"]);
  assert.equal(merged[0].text, "edited");
  assert.deepEqual(merged[0].readBy, ["peer"]);
});

test("a stale preview cannot restore opened or deleted media", () => {
  const original = { _id: "a", image: "private", file: { url: "document" } };
  assert.equal(mergeLastMessage({ _id: "a", viewOnceOpened: true }, original).image, null);
  assert.equal(mergeLastMessage({ _id: "a", isDeleted: true }, original).file, null);
});

test("same-size reaction, poll and location changes trigger a refresh", () => {
  for (const [a, b] of [
    [{ reactions: [{ emoji: "a" }] }, { reactions: [{ emoji: "b" }] }],
    [{ poll: { options: [{ votes: ["a"] }] } }, { poll: { options: [{ votes: ["b"] }] } }],
    [{ location: { lat: 1 } }, { location: { lat: 2 } }],
  ]) assert.equal(haveConversationMessagesChanged([a], [b]), true);
});

test("refresh never restores deleted content or opened view-once media", () => {
  const deleted = { _id: "a", isDeleted: true, text: "This message was deleted", file: null };
  const opened = { _id: "b", viewOnceOpened: true, audio: null };
  const [a, b] = reconcileHistory([deleted, opened], [deleted, opened], [
    { _id: "a", text: "original", file: { url: "private" } },
    { _id: "b", viewOnce: true, audio: "private", viewOnceType: "audio" },
  ]);
  assert.equal(a.isDeleted, true);
  assert.equal(a.text, "This message was deleted");
  assert.equal(a.file, null);
  assert.equal(b.viewOnceOpened, true);
  assert.equal(b.audio, null);
  assert.equal(b.viewOnceType, null);
});

test("deletion wins over a local edit that arrived during a history refresh", () => {
  const [row] = reconcileHistory(
    [{ _id: "a", text: "original" }],
    [{ _id: "a", text: "edited", decryptedText: "edited", isEdited: true }],
    [{ _id: "a", isDeleted: true, text: "This message was deleted" }]
  );
  assert.equal(row.text, "This message was deleted");
  assert.equal(row.decryptedText, "This message was deleted");
});

test("response order cannot replace a newer sidebar preview, even within 50ms", () => {
  const older = { _id: "a", createdAt: 100 };
  const newer = { _id: "b", createdAt: 101 };
  assert.equal(mergeLastMessage(newer, older), newer);
});

test("display order reuses sorted history and keeps queued sends stable", () => {
  const first = { createdAt: 1 };
  const second = { createdAt: 2 };
  const missing = { createdAt: "unknown" };
  const pending = { isOptimistic: true, createdAt: 1 };
  const next = { isOptimistic: true, createdAt: 2 };
  const sorted = [first, second, missing, pending, next];
  assert.equal(orderedMessages(sorted), sorted);
  const unordered = Object.freeze([second, pending, missing, first, next]);
  assert.deepEqual(orderedMessages(unordered), sorted);
});

test("toggleReactionList adds and removes reactions immutably matching server rules", () => {
  const initial = Object.freeze([{ userId: "u1", username: "Alice", emoji: "😂" }]);
  const added = toggleReactionList(initial, { userId: "u2", username: "Bob", emoji: "😂" });
  assert.equal(initial.length, 1);
  assert.deepEqual(added, [
    { userId: "u1", username: "Alice", emoji: "😂" },
    { userId: "u2", username: "Bob", emoji: "😂" },
  ]);

  const multi = toggleReactionList(added, { userId: { _id: "u2" }, username: "Bob", emoji: "❤️" });
  assert.equal(multi.length, 3);

  const removed = toggleReactionList(multi, { userId: "u2", username: "Bob", emoji: "😂" });
  assert.deepEqual(removed, [
    { userId: "u1", username: "Alice", emoji: "😂" },
    { userId: { _id: "u2" }, username: "Bob", emoji: "❤️" },
  ]);
});
