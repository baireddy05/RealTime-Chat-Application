import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";
import keyRoutes from "../src/routes/keys.route.js";
import chatRoutes from "../src/routes/chat.route.js";
import User from "../src/models/User.model.js";
import Room from "../src/models/Room.model.js";
import DeviceKey from "../src/models/DeviceKey.model.js";
import SenderKeyBundle from "../src/models/SenderKeyBundle.model.js";

let db, server, url, alice, bob, eve, tokenA, tokenB, tokenE, room;
const k = (tag) => Buffer.alloc(65, tag).toString("base64url");

before(async () => {
  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = randomUUID();
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  alice = await User.create({ username: "gk_alice", email: "gka@example.org", password: "password123" });
  bob = await User.create({ username: "gk_bob", email: "gkb@example.org", password: "password123" });
  eve = await User.create({ username: "gk_eve", email: "gke@example.org", password: "password123" });
  tokenA = jwt.sign({ userId: alice._id }, process.env.JWT_SECRET);
  tokenB = jwt.sign({ userId: bob._id }, process.env.JWT_SECRET);
  tokenE = jwt.sign({ userId: eve._id }, process.env.JWT_SECRET);

  await DeviceKey.create([
    { userId: alice._id, deviceId: "dev_a", platform: "web", signPublicKeySpki: k(1), encPublicKeySpki: k(2), preKeyId: "pk_a", preKeySpki: k(3), preKeyExpiresAt: new Date(Date.now() + 86400_000) },
    { userId: bob._id, deviceId: "dev_b", platform: "android", signPublicKeySpki: k(4), encPublicKeySpki: k(5), preKeyId: "pk_b", preKeySpki: k(6), preKeyExpiresAt: new Date(Date.now() + 86400_000) },
  ]);
  room = await Room.create({
    name: "gk_room_" + randomUUID().slice(0, 6),
    members: [alice._id, bob._id],
    createdBy: alice._id,
    admins: [alice._id],
  });

  const app = express();
  app.use(express.json(), cookieParser());
  app.use("/api/keys", keyRoutes);
  app.use("/api/chat", chatRoutes);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  url = "http://127.0.0.1:" + server.address().port;
});

after(async () => {
  await new Promise((resolve) => server?.close(resolve));
  await mongoose.disconnect();
  await db?.stop();
});

test("group sender keys restrict non-members, distribute bundles, rotate keyEpoch on kick", async () => {
  // Non-member rejected
  const denied = await fetch(`${url}/api/keys/group/${room._id}/members`, {
    headers: { Authorization: `Bearer ${tokenE}` },
  });
  assert.equal(denied.status, 403);

  // Member fetches room keys
  const mem = await fetch(`${url}/api/keys/group/${room._id}/members`, {
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(mem.status, 200);
  const memJson = await mem.json();
  assert.equal(memJson.keyEpoch, 1);
  assert.equal(memJson.members.length, 2);

  // Alice distributes pairwise-encrypted Sender Key bundle for Bob's device
  const dist = await fetch(`${url}/api/keys/group/${room._id}/distribute`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      keyEpoch: 1,
      senderDeviceId: "dev_a",
      bundles: [
        {
          recipientUserId: String(bob._id),
          recipientDeviceId: "dev_b",
          envelope: { deviceId: "dev_b", preKeyId: "pk_b", epk: k(7), salt: k(8), iv: k(9), ct: "opaque-ct", sig: k(10) },
        },
      ],
    }),
  });
  assert.equal(dist.status, 201);

  // Bob fetches his bundle (includes Alice's signPublicKeySpki)
  const myBundles = await fetch(`${url}/api/keys/group/${room._id}/me?deviceId=dev_b`, {
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  assert.equal(myBundles.status, 200);
  const bJson = await myBundles.json();
  assert.equal(bJson.bundles.length, 1);
  assert.equal(bJson.bundles[0].senderSignPublicKeySpki, k(1));

  // Kick Bob -> keyEpoch increments to 2 and Bob's SenderKeyBundle rows are purged
  const kick = await fetch(`${url}/api/chat/rooms/${room._id}/members/${bob._id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(kick.status, 200);
  const refreshed = await Room.findById(room._id).lean();
  assert.equal(refreshed.keyEpoch, 2);
  const leftover = await SenderKeyBundle.countDocuments({ roomId: room._id, recipientUserId: bob._id });
  assert.equal(leftover, 0);
});
