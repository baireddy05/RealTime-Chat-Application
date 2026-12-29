import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  generateDeviceIdentity,
  generateP256EcdhKeyPair,
  generateP256SignKeyPair,
  exportPublicKeySpki,
  encryptEnvelopeForDevice,
  decryptEnvelopeForDevice,
  computeSafetyNumber,
  toBase64Url,
} from "../src/lib/e2eeV2.js";

test("encryptEnvelopeForDevice and decryptEnvelopeForDevice roundtrip cleanly including Unicode and 2 KB text", async () => {
  const alice = await generateDeviceIdentity({ deviceId: "dev_alice_1", preKeyId: "pk_a1" });
  const bob = await generateDeviceIdentity({ deviceId: "dev_bob_1", preKeyId: "pk_b1" });

  for (const plaintext of ["Hey Bob! 🔐✨", "नमस्ते! తెలుగు!", "A".repeat(2048)]) {
    const msgClientId = crypto.randomUUID();
    const env = await encryptEnvelopeForDevice({
      plaintext,
      messageClientId: msgClientId,
      senderId: "user_alice",
      senderDeviceId: alice.deviceId,
      senderSignPrivateKey: alice.signKeyPair.privateKey,
      receiverId: "user_bob",
      recipientDevice: {
        deviceId: bob.deviceId,
        preKeyId: bob.preKeyId,
        preKeySpki: bob.preKeySpki,
      },
    });
    const decrypted = await decryptEnvelopeForDevice({
      envelope: env,
      messageClientId: msgClientId,
      senderId: "user_alice",
      senderDeviceId: alice.deviceId,
      senderSignPublicKeySpki: alice.signPublicKeySpki,
      receiverId: "user_bob",
      targetDeviceId: bob.deviceId,
      preKeyPrivateKey: bob.preKeyPair.privateKey,
    });
    assert.equal(decrypted, plaintext);
  }
});

test("tampering any envelope field, AAD binding, or using wrong key fails loudly", async () => {
  const alice = await generateDeviceIdentity({ deviceId: "dev_a", preKeyId: "pk_a" });
  const bob = await generateDeviceIdentity({ deviceId: "dev_b", preKeyId: "pk_b" });
  const eve = await generateDeviceIdentity({ deviceId: "dev_e", preKeyId: "pk_e" });

  const env = await encryptEnvelopeForDevice({
    plaintext: "Secret transfer 42",
    messageClientId: "msg-1",
    senderId: "u_alice",
    senderDeviceId: alice.deviceId,
    senderSignPrivateKey: alice.signKeyPair.privateKey,
    receiverId: "u_bob",
    recipientDevice: { deviceId: bob.deviceId, preKeyId: bob.preKeyId, preKeySpki: bob.preKeySpki },
  });

  const baseDecrypt = {
    envelope: env,
    messageClientId: "msg-1",
    senderId: "u_alice",
    senderDeviceId: alice.deviceId,
    senderSignPublicKeySpki: alice.signPublicKeySpki,
    receiverId: "u_bob",
    targetDeviceId: bob.deviceId,
    preKeyPrivateKey: bob.preKeyPair.privateKey,
  };

  // Tamper ciphertext
  await assert.rejects(() =>
    decryptEnvelopeForDevice({ ...baseDecrypt, envelope: { ...env, ct: env.ct.slice(0, -2) + "AA" } })
  );
  // Tamper signature
  await assert.rejects(() =>
    decryptEnvelopeForDevice({ ...baseDecrypt, envelope: { ...env, sig: env.sig.slice(0, -2) + "BB" } })
  );
  // Tamper AAD fields
  await assert.rejects(() => decryptEnvelopeForDevice({ ...baseDecrypt, messageClientId: "msg-2" }));
  await assert.rejects(() => decryptEnvelopeForDevice({ ...baseDecrypt, senderId: "u_eve" }));
  await assert.rejects(() => decryptEnvelopeForDevice({ ...baseDecrypt, receiverId: "u_eve" }));
  await assert.rejects(() => decryptEnvelopeForDevice({ ...baseDecrypt, targetDeviceId: "dev_other" }));
  // Wrong sender signing key
  await assert.rejects(() => decryptEnvelopeForDevice({ ...baseDecrypt, senderSignPublicKeySpki: eve.signPublicKeySpki }));
  // Wrong recipient private key
  await assert.rejects(() => decryptEnvelopeForDevice({ ...baseDecrypt, preKeyPrivateKey: eve.preKeyPair.privateKey }));
});

test("out-of-order decryption succeeds across multiple independent envelopes", async () => {
  const alice = await generateDeviceIdentity();
  const bob = await generateDeviceIdentity();
  const items = await Promise.all(
    [1, 2, 3, 4, 5].map(async (i) => ({
      id: `m${i}`,
      text: `msg #${i}`,
      env: await encryptEnvelopeForDevice({
        plaintext: `msg #${i}`,
        messageClientId: `m${i}`,
        senderId: "a",
        senderDeviceId: alice.deviceId,
        senderSignPrivateKey: alice.signKeyPair.privateKey,
        receiverId: "b",
        recipientDevice: { deviceId: bob.deviceId, preKeyId: bob.preKeyId, preKeySpki: bob.preKeySpki },
      }),
    }))
  );
  for (const item of items.reverse()) {
    const out = await decryptEnvelopeForDevice({
      envelope: item.env,
      messageClientId: item.id,
      senderId: "a",
      senderDeviceId: alice.deviceId,
      senderSignPublicKeySpki: alice.signPublicKeySpki,
      receiverId: "b",
      targetDeviceId: bob.deviceId,
      preKeyPrivateKey: bob.preKeyPair.privateKey,
    });
    assert.equal(out, item.text);
  }
});

test("computeSafetyNumber is symmetric, 60 digits (12x5), and sensitive to key changes", async () => {
  const a1 = await computeSafetyNumber({
    myUserId: "u1",
    mySignKeys: ["kA1", "kA2"],
    peerUserId: "u2",
    peerSignKeys: ["kB1"],
  });
  const b1 = await computeSafetyNumber({
    myUserId: "u2",
    mySignKeys: ["kB1"],
    peerUserId: "u1",
    peerSignKeys: ["kA2", "kA1"],
  });
  assert.equal(a1, b1);
  assert.match(a1, /^(\d{5} ){11}\d{5}$/);

  const changed = await computeSafetyNumber({
    myUserId: "u1",
    mySignKeys: ["kA1", "kA2"],
    peerUserId: "u2",
    peerSignKeys: ["kB1", "kB_MITM"],
  });
  assert.notEqual(a1, changed);
});

test("writes deterministic golden cross-platform vector for Android JUnit parity", async () => {
  const senderSign = await generateP256SignKeyPair({ extractable: true });
  const recipientPre = await generateP256EcdhKeyPair({ extractable: true });
  const senderSignSpki = await exportPublicKeySpki(senderSign.publicKey);
  const recipientPreSpki = await exportPublicKeySpki(recipientPre.publicKey);
  const recipientPrePkcs8 = toBase64Url(await crypto.subtle.exportKey("pkcs8", recipientPre.privateKey));

  const messageClientId = "golden-msg-0001";
  const senderId = "64a000000000000000000001";
  const senderDeviceId = "web-golden-sender";
  const receiverId = "64a000000000000000000002";
  const targetDeviceId = "android-golden-receiver";
  const preKeyId = "pk_golden_01";
  const plaintext = "Cross-platform E2EE v2 works! 🔐✨";

  const envelope = await encryptEnvelopeForDevice({
    plaintext,
    messageClientId,
    senderId,
    senderDeviceId,
    senderSignPrivateKey: senderSign.privateKey,
    receiverId,
    recipientDevice: { deviceId: targetDeviceId, preKeyId, preKeySpki: recipientPreSpki },
  });

  const roundtrip = await decryptEnvelopeForDevice({
    envelope,
    messageClientId,
    senderId,
    senderDeviceId,
    senderSignPublicKeySpki: senderSignSpki,
    receiverId,
    targetDeviceId,
    preKeyPrivateKey: recipientPre.privateKey,
  });
  assert.equal(roundtrip, plaintext);

  const fixturePath = path.resolve(process.cwd(), "test/fixtures/e2ee-v2-vector.json");
  if (!fs.existsSync(fixturePath)) {
    fs.mkdirSync(path.dirname(fixturePath), { recursive: true });
    fs.writeFileSync(
      fixturePath,
      JSON.stringify(
        {
          plaintext,
          messageClientId,
          senderId,
          senderDeviceId,
          senderSignPublicKeySpki: senderSignSpki,
          receiverId,
          targetDeviceId,
          preKeyId,
          recipientPreKeyPublicSpki: recipientPreSpki,
          recipientPreKeyPrivatePkcs8: recipientPrePkcs8,
          envelope,
        },
        null,
        2
      ) + "\n",
      "utf8"
    );
  }
  const saved = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
  assert.equal(typeof saved.envelope.sig, "string");
  assert.equal(typeof saved.recipientPreKeyPrivatePkcs8, "string");
});
