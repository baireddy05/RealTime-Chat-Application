import test from "node:test";
import assert from "node:assert/strict";
import { reconcileHistory, mergeLastMessage, haveConversationMessagesChanged } from "../src/lib/messageSync.js";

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
