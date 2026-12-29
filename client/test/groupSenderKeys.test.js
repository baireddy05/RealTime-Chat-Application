import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  generateDeviceIdentity,
  generateSenderKey,
  encryptGroupPayload,
  decryptGroupPayload,
  fromBase64Url,
  toBase64Url,
} from "../src/lib/e2eeV2.js";

test("group Sender Key encrypt/decrypt roundtrips, verifies sig, and writes Android golden vector", async () => {
  const alice = await generateDeviceIdentity({ deviceId: "alice_g_dev", preKeyId: "pk_ag" });
  const senderKeyB64u = generateSenderKey();
  const plaintext = "Encrypted group hello! 🔒🎉";
  const ivBytes = new Uint8Array(12).fill(7);

  const groupEnvelope = await encryptGroupPayload({
    plaintext,
    senderKeyB64u,
    messageClientId: "gmsg_1",
    roomId: "room_123",
    keyEpoch: 2,
    senderId: "u_alice",
    senderDeviceId: alice.deviceId,
    senderSignPrivateKey: alice.signKeyPair.privateKey,
    ivBytes,
  });

  const dec = await decryptGroupPayload({
    groupEnvelope,
    senderKeyB64u,
    messageClientId: "gmsg_1",
    roomId: "room_123",
    keyEpoch: 2,
    senderId: "u_alice",
    senderDeviceId: alice.deviceId,
    senderSignPublicKeySpki: alice.signPublicKeySpki,
  });
  assert.equal(dec, plaintext);

  // Wrong epoch rejects (AAD binding!)
  await assert.rejects(() =>
    decryptGroupPayload({
      groupEnvelope,
      senderKeyB64u,
      messageClientId: "gmsg_1",
      roomId: "room_123",
      keyEpoch: 3,
      senderId: "u_alice",
      senderDeviceId: alice.deviceId,
      senderSignPublicKeySpki: alice.signPublicKeySpki,
    })
  );

  // Tampered sig rejects
  await assert.rejects(() =>
    decryptGroupPayload({
      groupEnvelope: { ...groupEnvelope, sig: groupEnvelope.sig.slice(0, -2) + (groupEnvelope.sig.endsWith("AA") ? "BB" : "AA") },
      senderKeyB64u,
      messageClientId: "gmsg_1",
      roomId: "room_123",
      keyEpoch: 2,
      senderId: "u_alice",
      senderDeviceId: alice.deviceId,
      senderSignPublicKeySpki: alice.signPublicKeySpki,
    })
  );

  // Write golden group vector for Android JUnit cross-platform verification
  const vector = {
    plaintext,
    senderKeyB64u,
    messageClientId: "gmsg_1",
    roomId: "room_123",
    keyEpoch: 2,
    senderId: "u_alice",
    senderDeviceId: alice.deviceId,
    senderSignPublicKeySpki: alice.signPublicKeySpki,
    groupEnvelope,
  };
  void fromBase64Url;
  void toBase64Url;
  fs.mkdirSync(new URL("./fixtures", import.meta.url), { recursive: true });
  fs.writeFileSync(new URL("./fixtures/e2ee-group-vector.json", import.meta.url), JSON.stringify(vector, null, 2));
});
