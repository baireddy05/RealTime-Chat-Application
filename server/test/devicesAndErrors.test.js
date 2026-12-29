import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";
import pushRoutes from "../src/routes/push.route.js";
import User from "../src/models/User.model.js";
import DeviceToken from "../src/models/DeviceToken.model.js";
import PushSubscription from "../src/models/PushSubscription.model.js";

let db, server, url, tokenA, tokenB, userA, userB;

before(async () => {
  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = randomUUID();
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  userA = await User.create({ username: "dev_owner_a", email: "deva@example.org", password: "password123" });
  userB = await User.create({ username: "dev_owner_b", email: "devb@example.org", password: "password123" });
  tokenA = jwt.sign({ userId: userA._id }, process.env.JWT_SECRET);
  tokenB = jwt.sign({ userId: userB._id }, process.env.JWT_SECRET);

  const app = express();
  app.use(express.json(), cookieParser());
  app.use("/api/push", pushRoutes);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  url = "http://127.0.0.1:" + server.address().port;
});

after(async () => {
  await new Promise((resolve) => server?.close(resolve));
  await mongoose.disconnect();
  await db?.stop();
});

test("listMyDevices omits sensitive keys/tokens and revokeMyDevice enforces ownership", async () => {
  const nativeDoc = await DeviceToken.create({
    userId: userA._id,
    platform: "android",
    token: "super-secret-fcm-token-value-123456",
    appVersion: "2.4.17",
  });
  const webDoc = await PushSubscription.create({
    userId: userA._id,
    endpoint: "https://push.example.com/secret-endpoint",
    keys: { p256dh: "secret-p256dh", auth: "secret-auth" },
    userAgent: "Mozilla/5.0 Chrome/130.0",
  });

  const listRes = await fetch(`${url}/api/push/devices`, {
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(listRes.status, 200);
  const raw = await listRes.text();
  assert.equal(raw.includes("super-secret-fcm-token"), false);
  assert.equal(raw.includes("secret-endpoint"), false);
  assert.equal(raw.includes("secret-p256dh"), false);
  assert.equal(raw.includes("secret-auth"), false);
  const { devices } = JSON.parse(raw);
  assert.equal(devices.length, 2);

  // User B cannot delete User A's device
  const forbidden = await fetch(`${url}/api/push/devices/native/${nativeDoc._id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  assert.equal(forbidden.status, 404);

  // Invalid kind or ObjectId -> 400
  const badKind = await fetch(`${url}/api/push/devices/invalid/${nativeDoc._id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(badKind.status, 400);

  // User A can revoke both devices
  assert.equal(
    (await fetch(`${url}/api/push/devices/native/${nativeDoc._id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${tokenA}` },
    })).status,
    200
  );
  assert.equal(
    (await fetch(`${url}/api/push/devices/web/${webDoc._id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${tokenA}` },
    })).status,
    200
  );
  const afterRes = await fetch(`${url}/api/push/devices`, {
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal((await afterRes.json()).devices.length, 0);
});
