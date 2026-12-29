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
import User from "../src/models/User.model.js";

let db, server, url, tokenA, tokenB, userA;

const validKey = (tag) => Buffer.alloc(65, tag).toString("base64url");

before(async () => {
  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = randomUUID();
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  userA = await User.create({ username: "key_alice", email: "keya@example.org", password: "password123" });
  const userB = await User.create({ username: "key_bob", email: "keyb@example.org", password: "password123" });
  tokenA = jwt.sign({ userId: userA._id }, process.env.JWT_SECRET);
  tokenB = jwt.sign({ userId: userB._id }, process.env.JWT_SECRET);

  const app = express();
  app.use(express.json(), cookieParser());
  app.use("/api/keys", keyRoutes);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  url = "http://127.0.0.1:" + server.address().port;
});

after(async () => {
  await new Promise((resolve) => server?.close(resolve));
  await mongoose.disconnect();
  await db?.stop();
});

test("register, rotate, fetch peer keys, enforce max 12 cap and ownership", async () => {
  // Invalid key encoding -> 400
  const bad = await fetch(`${url}/api/keys/device`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId: "dev_1", preKeyId: "pk_1", signPublicKeySpki: "bad", encPublicKeySpki: validKey(1), preKeySpki: validKey(2) }),
  });
  assert.equal(bad.status, 400);

  // Register device
  const reg = await fetch(`${url}/api/keys/device`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      deviceId: "dev_1",
      platform: "android",
      label: "Pixel",
      signPublicKeySpki: validKey(1),
      encPublicKeySpki: validKey(2),
      preKeyId: "pk_1",
      preKeySpki: validKey(3),
    }),
  });
  assert.equal(reg.status, 201);

  // Bob fetches Alice's public keys
  const peer = await fetch(`${url}/api/keys/user/${userA._id}`, {
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  assert.equal(peer.status, 200);
  const peerJson = await peer.json();
  assert.equal(peerJson.devices.length, 1);
  assert.equal(peerJson.devices[0].preKeyId, "pk_1");

  // Rotate pre-key on existing deviceId (does not count as a new device)
  const rot = await fetch(`${url}/api/keys/device`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      deviceId: "dev_1",
      platform: "android",
      signPublicKeySpki: validKey(1),
      encPublicKeySpki: validKey(2),
      preKeyId: "pk_2",
      preKeySpki: validKey(4),
    }),
  });
  assert.equal(rot.status, 201);
  assert.equal((await rot.json()).device.preKeyId, "pk_2");

  // Bob cannot revoke Alice's device key
  const crossDel = await fetch(`${url}/api/keys/device/dev_1`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  assert.equal(crossDel.status, 404);

  // Max 12 devices enforced
  for (let i = 2; i <= 12; i++) {
    const r = await fetch(`${url}/api/keys/device`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: `dev_${i}`,
        platform: "web",
        signPublicKeySpki: validKey(i),
        encPublicKeySpki: validKey(i),
        preKeyId: `pk_${i}`,
        preKeySpki: validKey(i),
      }),
    });
    assert.equal(r.status, 201);
  }
  const overCap = await fetch(`${url}/api/keys/device`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      deviceId: "dev_13",
      platform: "web",
      signPublicKeySpki: validKey(13),
      encPublicKeySpki: validKey(13),
      preKeyId: "pk_13",
      preKeySpki: validKey(13),
    }),
  });
  assert.equal(overCap.status, 400);

  // Alice revokes dev_1
  const del = await fetch(`${url}/api/keys/device/dev_1`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(del.status, 200);
});
