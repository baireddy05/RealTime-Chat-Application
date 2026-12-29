import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {
  generateDeviceIdentity,
  generateSenderKey,
  encryptEnvelopeForDevice,
  encryptGroupPayload,
  packJsonEnvelopePayload,
} from "../src/lib/e2eeV2.js";

function loadSwHelper() {
  const code = fs.readFileSync(new URL("../public/e2ee-sw-crypto.js", import.meta.url), "utf8");
  const ctx = {
    crypto: globalThis.crypto,
    TextEncoder,
    TextDecoder,
    atob,
  };
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(code, ctx);
  return ctx.PulseE2eeSw;
}

test("sw helper decrypts valid E2EE v2 push payload and truncates long previews", async () => {
  const sw = loadSwHelper();
  const alice = await generateDeviceIdentity({ deviceId: "alice_dev", preKeyId: "pk_a" });
  const bob = await generateDeviceIdentity({ deviceId: "bob_web", preKeyId: "pk_b" });

  const longText = "Hello from SW push! " + "x".repeat(140);
  const env = await encryptEnvelopeForDevice({
    plaintext: longText,
    messageClientId: "cm_sw_1",
    senderId: "u_alice",
    senderDeviceId: alice.deviceId,
    senderSignPrivateKey: alice.signKeyPair.privateKey,
    receiverId: "u_bob",
    recipientDevice: {
      deviceId: bob.deviceId,
      preKeyId: bob.preKeyId,
      preKeySpki: bob.preKeySpki,
    },
  });

  const body = await sw.resolveV2PushBody(
    {
      title: "Alice",
      body: "New encrypted message",
      data: {
        e2eeV: "2",
        senderId: "u_alice",
        senderDeviceId: alice.deviceId,
        senderSignKey: alice.signPublicKeySpki,
        receiverId: "u_bob",
        clientMsgId: "cm_sw_1",
        targetDeviceId: bob.deviceId,
        env: JSON.stringify(env),
      },
    },
    {
      loadIdentity: async (preKeyId) => {
        assert.equal(preKeyId, bob.preKeyId);
        return { deviceId: bob.deviceId, preKeyPrivateKey: bob.preKeyPair.privateKey };
      },
    }
  );

  assert.equal(body, longText.slice(0, 120) + "…");
});

test("sw helper falls back on tampered signature, wrong device, or missing key/env", async () => {
  const sw = loadSwHelper();
  const alice = await generateDeviceIdentity({ deviceId: "alice_dev", preKeyId: "pk_a" });
  const bob = await generateDeviceIdentity({ deviceId: "bob_web", preKeyId: "pk_b" });

  const env = await encryptEnvelopeForDevice({
    plaintext: "Top secret",
    messageClientId: "cm_sw_2",
    senderId: "u_alice",
    senderDeviceId: alice.deviceId,
    senderSignPrivateKey: alice.signKeyPair.privateKey,
    receiverId: "u_bob",
    recipientDevice: {
      deviceId: bob.deviceId,
      preKeyId: bob.preKeyId,
      preKeySpki: bob.preKeySpki,
    },
  });

  const base = {
    title: "Alice",
    body: "New encrypted message",
    data: {
      e2eeV: "2",
      senderId: "u_alice",
      senderDeviceId: alice.deviceId,
      senderSignKey: alice.signPublicKeySpki,
      receiverId: "u_bob",
      clientMsgId: "cm_sw_2",
      targetDeviceId: bob.deviceId,
      env: JSON.stringify({ ...env, sig: env.sig.slice(0, -2) + (env.sig.endsWith("AA") ? "BB" : "AA") }),
    },
  };

  assert.equal(
    await sw.resolveV2PushBody(base, {
      loadIdentity: async () => ({ deviceId: bob.deviceId, preKeyPrivateKey: bob.preKeyPair.privateKey }),
    }),
    "New encrypted message"
  );
  assert.equal(
    await sw.resolveV2PushBody(
      { ...base, data: { ...base.data, env: JSON.stringify(env) } },
      { loadIdentity: async () => ({ deviceId: "other_dev", preKeyPrivateKey: bob.preKeyPair.privateKey }) }
    ),
    "New encrypted message"
  );
  assert.equal(
    await sw.resolveV2PushBody(
      { ...base, data: { ...base.data, env: undefined } },
      { loadIdentity: async () => ({ deviceId: bob.deviceId, preKeyPrivateKey: bob.preKeyPair.privateKey }) }
    ),
    "New encrypted message"
  );
  assert.equal(
    await sw.resolveV2PushBody(
      { title: "Alice", body: "Plain group msg", data: { type: "message" } },
      { loadIdentity: async () => null }
    ),
    "Plain group msg"
  );
});

test("sw helper decrypts group Sender Key v2g push and formats encrypted media labels", async () => {
  const sw = loadSwHelper();
  const alice = await generateDeviceIdentity({ deviceId: "alice_g", preKeyId: "pk_ag" });
  const senderKeyB64u = generateSenderKey();
  const gEnv = await encryptGroupPayload({
    plaintext: packJsonEnvelopePayload({ text: "", media: { kind: "file", name: "budget.xlsx" } }),
    senderKeyB64u,
    messageClientId: "g_push_1",
    roomId: "room_99",
    keyEpoch: 3,
    senderId: "u_alice",
    senderDeviceId: alice.deviceId,
    senderSignPrivateKey: alice.signKeyPair.privateKey,
  });

  const label = await sw.resolveV2PushBody(
    {
      title: "Team • Alice",
      body: "New encrypted message",
      data: {
        e2eeV: "2g",
        chatId: "room_99",
        keyEpoch: "3",
        senderId: "u_alice",
        senderDeviceId: alice.deviceId,
        senderSignKey: alice.signPublicKeySpki,
        clientMsgId: "g_push_1",
        gEnv: JSON.stringify(gEnv),
      },
    },
    { loadSenderKey: async () => senderKeyB64u }
  );
  assert.equal(label, "📎 budget.xlsx");
});
