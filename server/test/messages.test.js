import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { io as connect } from "socket.io-client";
import { app, server, io } from "../src/lib/socket.js";
import { startMessageScheduler } from "../src/lib/messageScheduler.js";
import chat from "../src/routes/chat.route.js";
import Message from "../src/models/Message.model.js";
import Room from "../src/models/Room.model.js";
import User from "../src/models/User.model.js";

let db, url, alice, bob, carol;
const token = (userId) => jwt.sign({ userId }, process.env.JWT_SECRET);
before(async () => {
  process.env.JWT_SECRET = randomUUID();
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  [alice, bob, carol] = (await User.create(["alice", "bob", "carol"].map(username => ({
    username, email: username + "@example.org", password: "unused",
  })))).map(user => String(user._id));
  app.use(express.json(), cookieParser(), chat);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  url = "http://127.0.0.1:" + server.address().port;
});
after(async () => {
  await io.close();
  await mongoose.disconnect();
  await db?.stop();
});

async function request(user, path, body, method = body ? "POST" : "GET") {
  const response = await fetch(url + path, {
    method, headers: { Authorization: "Bearer " + token(user), "Content-Type": "application/json" },
    ...(body && method !== "GET" ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, data: await response.json() };
}

test("view-once URLs stay out of socket events and history, and only one concurrent open succeeds", { timeout: 10000 }, async t => {
  const socket = connect(url, { auth: { token: token(bob) }, transports: ["websocket"] });
  t.after(() => socket.disconnect());
  await once(socket, "connect");
  const event = once(socket, "newMessage");
  const image = "https://example.org/private.jpg";
  const sent = await request(alice, "/send/" + bob, { image, viewOnce: true });
  assert.equal(sent.status, 201);
  const [preview] = await event;
  assert.equal(preview.image, null);
  assert.equal(preview.viewOnceType, "image");
  const history = await request(bob, "/" + alice);
  assert.equal(history.data[0].image, null);
  const path = "/message/" + sent.data._id + "/view-once";
  assert.equal((await request(carol, path, {})).status, 403);
  const results = await Promise.all([request(bob, path, {}), request(bob, path, {})]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 410]);
  assert.equal(results.find(r => r.status === 200).data.url, image);
  assert.equal((await Message.findById(sent.data._id)).image, null);
});

test("each group member gets one open and the last open erases the audio", async () => {
  const room = await Room.create({ name: "Audio", members: [alice, bob, carol] });
  const msg = await Message.create({ senderId: alice, roomId: room._id, viewOnce: true, audio: "voice" });
  const path = "/message/" + msg._id + "/view-once";
  assert.equal((await request(bob, path, {})).data.consumed, false);
  assert.equal((await request(bob, path, {})).status, 410);
  assert.equal((await request(carol, path, {})).data.consumed, true);
  assert.equal((await Message.findById(msg._id)).audio, null);
});

test("scheduled replies remain private, expire relative to delivery, and cancellation cannot remove sent messages", async () => {
  const parent = await Message.create({ senderId: alice, receiverId: bob, text: "parent" });
  const path = "/send/" + bob;
  const scheduledFor = new Date(Date.now() + 3600000);
  const payload = { text: "later", parentMessageId: parent._id, scheduledFor, expiresIn: 60 };
  assert.equal((await request(alice, path, { ...payload, scheduledFor: "invalid" })).status, 400);
  const { data: draft } = await request(alice, path, payload);
  assert.equal(Date.parse(draft.expiresAt) - scheduledFor.getTime(), 60000);
  assert.deepEqual((await request(bob, "/thread/" + parent._id)).data, []);
  assert.equal((await request(alice, "/scheduled/" + draft._id, undefined, "DELETE")).status, 200);
  const live = await request(alice, path, { text: "now", parentMessageId: parent._id });
  assert.equal(live.data.parentThreadCount, 1);
  assert.equal((await request(alice, "/scheduled/" + live.data._id, undefined, "DELETE")).status, 404);
  assert.ok(await Message.exists({ _id: live.data._id }));
});

test("former members lose starred, search and reminder access", async () => {
  const room = await Room.create({ name: "Private", members: [alice, bob] });
  const msg = await Message.create({ roomId: room._id, senderId: bob, text: "private-note", starredBy: [bob] });
  const reminder = await request(bob, "/reminders", { messageId: msg._id, remindAt: new Date(Date.now() + 60000) });
  assert.equal(reminder.status, 201);
  await Room.updateOne({ _id: room._id }, { $pull: { members: bob } });
  assert.deepEqual((await request(bob, "/starred/all")).data, []);
  assert.deepEqual((await request(bob, "/search?query=private-note")).data, []);
  assert.equal((await request(bob, "/reminders")).data[0].messageId, null);
});

test("dispatch rechecks blocks and membership while delivering eligible drafts", { timeout: 15000 }, async t => {
  const room = await Room.create({ name: "Left", members: [bob] });
  await User.updateOne({ _id: bob }, { $addToSet: { blockedUsers: alice } });
  const scheduledFor = new Date(Date.now() - 10000);
  const draft = { senderId: alice, text: "queued", isScheduled: true, scheduledFor };
  const [blocked, left, valid] = await Message.create([
    { ...draft, receiverId: bob }, { ...draft, roomId: room._id },
    { ...draft, receiverId: carol, expiresAt: new Date(+scheduledFor + 60000) },
  ]);
  const timer = startMessageScheduler();
  t.after(() => clearInterval(timer));
  for (let i = 0; i < 50; i++) {
    if (await Message.countDocuments({ scheduleFailed: true }) === 2 &&
        await Message.exists({ _id: valid._id, isScheduled: false })) break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  for (const msg of [blocked, left]) {
    assert.ok(await Message.exists({ _id: msg._id, isScheduled: true, scheduleFailed: true }));
  }
  const sent = await Message.findById(valid._id);
  assert.equal(sent.isScheduled, false);
  assert.equal(sent.expiresAt - sent.createdAt, 60000);
});
