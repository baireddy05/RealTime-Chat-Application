import test from "node:test";
import assert from "node:assert/strict";
import { encryptBlob, decryptArrayBuffer } from "../src/lib/e2eeMedia.js";
import { packJsonEnvelopePayload, unpackEnvelopePayload, formatMediaNotificationLabel } from "../src/lib/e2eeV2.js";

test("encryptBlob and decryptArrayBuffer roundtrip bytes and reject tampered key/data", async () => {
  const original = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 250, 255]);
  const enc = await encryptBlob(new Blob([original], { type: "image/png" }), { name: "photo.png" });
  assert.equal(enc.cipherBlob.type, "application/octet-stream");
  assert.equal(enc.mime, "image/png");
  assert.equal(enc.name, "photo.png");

  const cipherBuf = await enc.cipherBlob.arrayBuffer();
  const dec = new Uint8Array(await decryptArrayBuffer(cipherBuf, { keyB64u: enc.keyB64u, ivB64u: enc.ivB64u }));
  assert.deepEqual(dec, original);

  // Tampering fails loudly
  const bad = new Uint8Array(cipherBuf.slice(0));
  bad[0] ^= 0xff;
  await assert.rejects(() => decryptArrayBuffer(bad.buffer, { keyB64u: enc.keyB64u, ivB64u: enc.ivB64u }));
});

test("JSON media envelope pack/unpack and notification labels match spec", () => {
  const packed = packJsonEnvelopePayload({
    text: "Look at this!",
    media: { kind: "gif", fileId: "abc", key: "k", iv: "i", mime: "image/gif", name: "funny.gif" },
  });
  const unpacked = unpackEnvelopePayload(packed);
  assert.equal(unpacked.text, "Look at this!");
  assert.equal(unpacked.media.kind, "gif");
  assert.equal(formatMediaNotificationLabel(unpacked.media), "🎞️ GIF");
  assert.equal(formatMediaNotificationLabel({ kind: "sticker" }), "⭐ Sticker");
  assert.equal(formatMediaNotificationLabel({ kind: "file", name: "report.pdf" }), "📎 report.pdf");
});
