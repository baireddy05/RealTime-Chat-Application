import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { io as connect } from "socket.io-client";
import { app, server, io } from "../src/lib/socket.js";
import chat from "../src/routes/chat.route.js";
import Message from "../src/models/Message.model.js";
import User from "../src/models/User.model.js";

test("two devices can distinguish simultaneous sends of the same attachment", { timeout: 30000 }, async t => {
  process.env.JWT_SECRET = randomUUID();
  const db = await MongoMemoryServer.create();
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) socket.disconnect();
    await io.close();
    await mongoose.disconnect();
    await db.stop();
  });
  await mongoose.connect(db.getUri());
  const [sender, receiver] = await User.create(["alice", "bob"].map(username => ({
    username, email: username + "@example.org", password: "unused",
  })));
  app.use(express.json(), cookieParser(), chat);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  const token = user => jwt.sign({ userId: user.id }, process.env.JWT_SECRET);

  function listen(user) {
    const socket = connect(url, {
      auth: { token: token(user) }, transports: ["websocket"], forceNew: true,
    });
    sockets.push(socket);
    return new Promise(resolve => {
      const events = [];
      socket.on("newMessage", (message, tag) => {
        events.push([message._id, tag]);
        if (events.length === 2) resolve(events);
      });
    });
  }
  const devices = [sender, sender, receiver].map(listen);
  await Promise.all(sockets.map(socket => once(socket, "connect")));

  const sends = await Promise.all(["temp_first", "temp_second"].map(async clientMessageId => {
    const response = await fetch(url + "/send/" + receiver.id, {
      method: "POST",
      headers: { Authorization: "Bearer " + token(sender), "Content-Type": "application/json" },
      body: JSON.stringify({ image: "https://example.org/same.jpg", clientMessageId }),
    });
    assert.equal(response.status, 201);
    return [(await response.json())._id, clientMessageId];
  }));
  assert.notEqual(sends[0][0], sends[1][0]);
  const [first, second, received] = await Promise.all(devices);
  for (const events of [first, second]) assert.deepEqual(events.sort(), sends.sort());
  assert.deepEqual(received.sort(), sends.map(([id]) => [id, undefined]));
  assert.equal(await Message.collection.countDocuments({ clientMessageId: { $exists: true } }), 0);
});
