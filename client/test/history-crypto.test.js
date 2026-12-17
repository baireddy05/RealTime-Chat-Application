import test from "node:test";
import assert from "node:assert/strict";
import { encryptMessage, isEncryptedMessage } from "../src/lib/crypto.js";
import { decryptMessage } from "../src/lib/crypto.js?freshHistory";

test("concurrent history decryptions share one key import per conversation", async t => {
  const texts = Array.from({ length: 60 }, (_, index) => "History " + index);
  const keys = ["room-a", "room-b"];
  const encrypted = await Promise.all(texts.map((text, i) => encryptMessage(text, keys[i % 2])));
  assert.ok(encrypted.every(isEncryptedMessage));
  const digest = t.mock.method(crypto.subtle, "digest");
  const importKey = t.mock.method(crypto.subtle, "importKey");
  const history = await Promise.all(encrypted.map((text, i) => decryptMessage(text, keys[i % 2])));
  assert.deepEqual(history, texts);
  assert.equal(digest.mock.callCount(), keys.length);
  assert.equal(importKey.mock.callCount(), keys.length);
});
