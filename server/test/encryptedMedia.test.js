import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";
import uploadRoutes from "../src/routes/upload.route.js";
import User from "../src/models/User.model.js";
import Message from "../src/models/Message.model.js";

let db, server, url, userA, userB, userC, tokenA, tokenB, tokenC;

before(async () => {
  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = randomUUID();
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  userA = await User.create({ username: "em_alice", email: "ema@example.org", password: "password123" });
  userB = await User.create({ username: "em_bob", email: "emb@example.org", password: "password123" });
  userC = await User.create({ username: "em_eve", email: "eme@example.org", password: "password123" });
  tokenA = jwt.sign({ userId: userA._id }, process.env.JWT_SECRET);
  tokenB = jwt.sign({ userId: userB._id }, process.env.JWT_SECRET);
  tokenC = jwt.sign({ userId: userC._id }, process.env.JWT_SECRET);

  const app = express();
  app.use(express.json(), cookieParser());
  app.use("/api/upload", uploadRoutes);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  url = "http://127.0.0.1:" + server.address().port;
});

after(async () => {
  await new Promise((resolve) => server?.close(resolve));
  await mongoose.disconnect();
  await db?.stop();
});

test("encrypted-blob stores opaque bytes with zero filename/MIME and enforces participant access", async () => {
  const opaque = Buffer.from([1, 2, 3, 4, 250, 251, 252, 253]);
  const fd = new FormData();
  fd.append("file", new Blob([opaque], { type: "application/octet-stream" }), "secret-salary.pdf");

  const up = await fetch(`${url}/api/upload/encrypted-blob`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tokenA}` },
    body: fd,
  });
  assert.equal(up.status, 201);
  const upJson = await up.json();
  assert.equal(upJson.encrypted, true);
  assert.ok(upJson.fileId);

  // Verify GridFS doc stripped originalName and real MIME type completely
  const doc = await mongoose.connection.db
    .collection("pulse_docs.files")
    .findOne({ _id: new mongoose.Types.ObjectId(upJson.fileId) });
  assert.equal(doc.metadata.encrypted, true);
  assert.equal(doc.metadata.originalName, undefined);
  assert.equal(doc.metadata.contentType, "application/octet-stream");
  assert.ok(doc.filename.endsWith(".bin"));

  // Non-participant Eve denied before message exists
  const deniedBefore = await fetch(`${url}/api/upload/file/${upJson.fileId}`, {
    headers: { Authorization: `Bearer ${tokenC}` },
  });
  assert.equal(deniedBefore.status, 403);

  // Attach to DM message from Alice -> Bob
  await Message.create({
    senderId: userA._id,
    receiverId: userB._id,
    text: "[e2ee2]:",
    isEncrypted: true,
    e2eeVersion: 2,
    encryptedMedia: { fileId: upJson.fileId, url: upJson.url, size: upJson.size, kind: "file" },
  });

  // Bob can fetch exact opaque bytes
  const okBob = await fetch(`${url}/api/upload/file/${upJson.fileId}`, {
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  assert.equal(okBob.status, 200);
  assert.equal(okBob.headers.get("content-type"), "application/octet-stream");
  assert.deepEqual(Buffer.from(await okBob.arrayBuffer()), opaque);

  // Eve still denied
  const deniedEve = await fetch(`${url}/api/upload/file/${upJson.fileId}`, {
    headers: { Authorization: `Bearer ${tokenC}` },
  });
  assert.equal(deniedEve.status, 403);
});
