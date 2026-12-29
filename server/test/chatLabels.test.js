import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";
import chatRoutes from "../src/routes/chat.route.js";
import User from "../src/models/User.model.js";

let db, server, url, token;

before(async () => {
  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = randomUUID();
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  const user = await User.create({
    username: "labels_tester",
    email: "labels_tester@example.org",
    password: "password123",
  });
  token = jwt.sign({ userId: user._id }, process.env.JWT_SECRET);
  const app = express();
  app.use(express.json(), cookieParser());
  app.use("/api/messages", chatRoutes);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  url = "http://127.0.0.1:" + server.address().port;
});

after(async () => {
  await new Promise((resolve) => server?.close(resolve));
  await mongoose.disconnect();
  await db?.stop();
});

async function api(method, path, body) {
  const res = await fetch(url + path, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}

test("deleteLabel rejects invalid ObjectId and setChatLabels rejects unsafe chatId keys", async () => {
  const badDel = await api("DELETE", "/api/messages/labels/not-an-id");
  assert.equal(badDel.status, 400);

  const dotChat = await api("PUT", "/api/messages/labels/chat/a.b", { labelIds: [] });
  assert.equal(dotChat.status, 400);

  const dollarChat = await api("PUT", "/api/messages/labels/chat/$gt", { labelIds: [] });
  assert.equal(dollarChat.status, 400);

  const longChat = await api("PUT", `/api/messages/labels/chat/${"x".repeat(65)}`, { labelIds: [] });
  assert.equal(longChat.status, 400);
});

test("labels create, assign, fetch, and delete cleanly with valid ids", async () => {
  const created = await api("POST", "/api/messages/labels", { name: "Work", color: "#6366f1" });
  assert.equal(created.status, 201);
  const labelId = created.data._id;
  const chatId = new mongoose.Types.ObjectId().toString();

  const badLabelId = await api("PUT", `/api/messages/labels/chat/${chatId}`, { labelIds: ["bad-id"] });
  assert.equal(badLabelId.status, 400);

  const assigned = await api("PUT", `/api/messages/labels/chat/${chatId}`, { labelIds: [labelId] });
  assert.equal(assigned.status, 200);
  assert.deepEqual(assigned.data.labelIds, [labelId]);

  const deleted = await api("DELETE", `/api/messages/labels/${labelId}`);
  assert.equal(deleted.status, 200);

  const fetched = await api("GET", "/api/messages/labels");
  assert.equal(fetched.status, 200);
  assert.equal(fetched.data.labels.length, 0);
  assert.deepEqual(fetched.data.chatLabels, {});
});
