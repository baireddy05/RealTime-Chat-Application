import test from "node:test";
import assert from "node:assert/strict";
import {
  getVisibleMessageText,
  packJsonEnvelopePayload,
  unpackEnvelopePayload,
  E2EE_V2_SENTINEL,
  E2EE_GROUP_SENTINEL,
} from "../src/lib/e2eeV2.js";
import {
  confirmMessage,
  mergeLastMessage,
  haveConversationMessagesChanged,
} from "../src/lib/messageSync.js";
import { resolveLocalReplyPreviews } from "../src/lib/chatStoreHelpers.js";

test("getVisibleMessageText never exposes v2 sentinels or raw _p:1 JSON envelopes", () => {
  // Captionless encrypted image: decryptedText is "" and raw text is "[e2ee2]:"
  assert.equal(
    getVisibleMessageText({ text: E2EE_V2_SENTINEL, decryptedText: "", e2eeVersion: 2 }),
    ""
  );
  assert.equal(
    getVisibleMessageText({ text: E2EE_GROUP_SENTINEL, decryptedText: "", e2eeVersion: 2 }),
    ""
  );
  // Before decryption completes: never display sentinel
  assert.equal(getVisibleMessageText({ text: E2EE_V2_SENTINEL, e2eeVersion: 2 }), "");
  assert.equal(getVisibleMessageText({ text: E2EE_GROUP_SENTINEL, e2eeVersion: 2 }), "");
  // Even if a stale cache ever handed back raw _p:1 JSON, unpack safely
  const rawJson = packJsonEnvelopePayload({
    text: "This is what showing",
    media: { kind: "image", fileId: "6b33e08a", key: "secret", iv: "iv" },
  });
  assert.equal(
    getVisibleMessageText({ text: E2EE_V2_SENTINEL, decryptedText: rawJson, e2eeVersion: 2 }),
    "This is what showing"
  );
  assert.deepEqual(unpackEnvelopePayload("  " + rawJson).text, "This is what showing");
  // Normal caption & plaintext still pass through unchanged
  assert.equal(getVisibleMessageText({ text: E2EE_V2_SENTINEL, decryptedText: "Hello!" }), "Hello!");
  assert.equal(getVisibleMessageText({ text: "Plain hello" }), "Plain hello");
});

test("mergeLastMessage, confirmMessage, and change detection preserve empty decryptedText and decryptedMedia", () => {
  const media = { kind: "image", fileId: "f1", key: "k1", iv: "i1" };
  const optimistic = {
    _id: "temp_1",
    tempId: "temp_1",
    isOptimistic: true,
    text: "",
    decryptedText: "",
    decryptedMedia: media,
    createdAt: "2026-12-29T16:33:26.000Z",
  };
  const serverAck = {
    _id: "m1",
    text: "[e2ee2]:",
    e2eeVersion: 2,
    isEncrypted: true,
    encryptedMedia: { fileId: "f1", kind: "image", size: 905715 },
    createdAt: "2026-12-29T16:33:26.000Z",
  };
  const confirmed = confirmMessage([optimistic], serverAck, "temp_1");
  assert.equal(confirmed.length, 1);
  assert.equal(confirmed[0].decryptedText, "");
  assert.deepEqual(confirmed[0].decryptedMedia, media);

  // Subsequent receipt update without decryptedMedia must keep it
  const receiptUpdate = { ...serverAck, deliveries: [{ userId: "u2", at: "2026-12-29T16:33:27.000Z" }] };
  const merged = mergeLastMessage(confirmed[0], receiptUpdate);
  assert.equal(merged.decryptedText, "");
  assert.deepEqual(merged.decryptedMedia, media);

  // Retrying decryption updates UI (haveConversationMessagesChanged detects decryptedText/media diff)
  const failed = { ...serverAck, decryptedText: "Unable to decrypt message", e2eeFailed: true };
  const fixed = { ...serverAck, decryptedText: "Fixed text" };
  assert.equal(haveConversationMessagesChanged([failed], [fixed]), true);
  assert.equal(
    haveConversationMessagesChanged([failed], [{ ...serverAck, decryptedText: "", decryptedMedia: media }]),
    true
  );
});

test("resolveLocalReplyPreviews hydrates media-only encrypted replies cleanly", () => {
  const msgs = [
    {
      _id: "m1",
      text: "[e2ee2]:",
      decryptedText: "",
      decryptedMedia: { kind: "image", fileId: "f1" },
    },
    {
      _id: "m2",
      text: "[e2ee2]:",
      decryptedText: "Nice shot!",
      replyTo: { messageId: "m1", senderName: "Bob", text: "[e2ee2]:" },
    },
  ];
  const out = resolveLocalReplyPreviews(msgs);
  assert.equal(out[1].replyTo.decryptedText, "📷 Photo");
});
