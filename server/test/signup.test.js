import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import authRoutes from "../src/routes/auth.route.js";
import User from "../src/models/User.model.js";

let db, server, url;

before(async () => {
  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = randomUUID();
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  const app = express();
  app.use(express.json(), cookieParser());
  app.use("/api/auth", authRoutes);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  url = "http://127.0.0.1:" + server.address().port;
});

after(async () => {
  await new Promise((resolve) => server?.close(resolve));
  await mongoose.disconnect();
  await db?.stop();
});

async function postSignup(body) {
  const res = await fetch(url + "/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

test("signup returns clear validation messages for spaces, bad email, and whitespace password", async () => {
  const badUser = await postSignup({ username: "John Doe", email: "john@example.com", password: "password123" });
  assert.equal(badUser.status, 400);
  assert.match(badUser.data.message, /no spaces/i);

  const badEmail = await postSignup({ username: "johndoe", email: "not-an-email", password: "password123" });
  assert.equal(badEmail.status, 400);
  assert.match(badEmail.data.message, /valid email/i);

  const wsPassword = await postSignup({ username: "johndoe", email: "john@example.com", password: "      " });
  assert.equal(wsPassword.status, 400);
  assert.match(wsPassword.data.message, /required/i);

  const shortPassword = await postSignup({ username: "johndoe", email: "john@example.com", password: "123" });
  assert.equal(shortPassword.status, 400);
  assert.match(shortPassword.data.message, /6.*128/);
});

test("signup normalizes fields, rejects case-insensitive duplicates, and maps E11000 races to 400", async () => {
  const created = await postSignup({
    username: "  Alice_01  ",
    email: "  Alice@Example.COM ",
    password: "password123",
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.username, "Alice_01");
  assert.equal(created.data.email, "alice@example.com");
  assert.ok(created.data.token);

  const dupEmail = await postSignup({
    username: "alice_02",
    email: "ALICE@example.com",
    password: "password123",
  });
  assert.equal(dupEmail.status, 400);
  assert.equal(dupEmail.data.message, "Email already exists");

  const dupUsername = await postSignup({
    username: "alice_01",
    email: "other@example.com",
    password: "password123",
  });
  assert.equal(dupUsername.status, 400);
  assert.equal(dupUsername.data.message, "Username already exists");

  const origSave = User.prototype.save;
  User.prototype.save = async function () {
    const err = new Error("duplicate key");
    err.code = 11000;
    err.keyPattern = { email: 1 };
    throw err;
  };
  try {
    const race = await postSignup({
      username: "fresh_user",
      email: "fresh@example.com",
      password: "password123",
    });
    assert.equal(race.status, 400);
    assert.equal(race.data.message, "Email already exists");
  } finally {
    User.prototype.save = origSave;
  }
});
