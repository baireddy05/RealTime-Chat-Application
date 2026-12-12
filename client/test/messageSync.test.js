import test from "node:test";
import assert from "node:assert/strict";
import { confirmMessage, reconcileHistory, mergeLastMessage, haveConversationMessagesChanged } from "../src/lib/messageSync.js";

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
