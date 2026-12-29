import test from "node:test";
import assert from "node:assert/strict";
import { previewForMessage, buildV2PushDataForDevice } from "../src/lib/notify.js";

test("previewForMessage never decrypts or leaks v2 messages", () => {
  const preview = previewForMessage({
    e2eeVersion: 2,
    text: "[e2ee2]:",
    isEncrypted: true,
    envelopes: [{ deviceId: "d1", preKeyId: "p1", epk: "x", salt: "s", iv: "i", ct: "secret-ct", sig: "g" }],
  });
  assert.equal(preview, "New encrypted message");
});

test("buildV2PushDataForDevice ships compact envelope and omits oversized envelopes safely", () => {
  const smallEnv = {
    deviceId: "dev_bob",
    preKeyId: "pk_1",
    epk: "epk_b64",
    salt: "salt_b64",
    iv: "iv_b64",
    ct: "cipher_b64",
    sig: "sig_b64",
  };
  const pack = buildV2PushDataForDevice({
    message: { _id: "m1", senderId: "u_alice", senderDeviceId: "dev_alice", clientMsgId: "cm1" },
    senderName: "Alice",
    senderSignKey: "sign_pub_spki",
    receiverId: "u_bob",
    envelope: smallEnv,
  });
  assert.equal(pack.body, "New encrypted message");
  assert.equal(pack.data.e2eeV, "2");
  assert.equal(pack.data.targetDeviceId, "dev_bob");
  assert.deepEqual(JSON.parse(pack.data.env), smallEnv);

  const bigEnv = { ...smallEnv, ct: "A".repeat(3200) };
  const bigPack = buildV2PushDataForDevice({
    message: { _id: "m2", senderId: "u_alice", senderDeviceId: "dev_alice", clientMsgId: "cm2" },
    senderName: "Alice",
    senderSignKey: "sign_pub_spki",
    receiverId: "u_bob",
    envelope: bigEnv,
  });
  assert.equal(bigPack.body, "New encrypted message");
  assert.equal("env" in bigPack.data, false);
});

test("previewForMessage never decrypts or leaks group v2 sender-key messages", () => {
  const preview = previewForMessage({
    e2eeVersion: 2,
    text: "[e2ee2g]:",
    isEncrypted: true,
    groupEnvelope: { iv: "i", ct: "secret-group-ct", sig: "g" },
  });
  assert.equal(preview, "New encrypted message");
});
