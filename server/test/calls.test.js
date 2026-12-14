import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createHmac, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { io as connect } from "socket.io-client";
import cookieParser from "cookie-parser";
import callRoutes from "../src/routes/call.route.js";
import { app, server, io } from "../src/lib/socket.js";
import User from "../src/models/User.model.js";
import CallLog from "../src/models/CallLog.model.js";

let db, url;
before(async () => {
  process.env.JWT_SECRET = randomUUID();
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  app.use("/api/calls", cookieParser(), callRoutes);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  url = "http://127.0.0.1:" + server.address().port;
});
after(async () => {
  await io.close();
  await mongoose.disconnect();
  await db?.stop();
});

async function device(t, id) {
  const userId = id || String((await User.create({
    username: randomUUID().slice(0, 10), email: randomUUID() + "@example.org", password: "unused",
  }))._id);
  const socket = connect(url, { transports: ["websocket"], auth: { token: jwt.sign({ userId }, process.env.JWT_SECRET) } });
  t.after(() => socket.disconnect());
  socket.userId = userId;
  await once(socket, "connect");
  return socket;
}

test("only authenticated callers receive temporary TURN credentials", async t => {
  const urlIce = url + "/api/calls/ice";
  assert.equal((await fetch(urlIce)).status, 401);
  const a = await device(t);
  const secret = randomUUID();
  process.env.TURN_SECRET = secret;
  process.env.TURN_HOST = "relay.example.org";
  const token = jwt.sign({ userId: a.userId }, process.env.JWT_SECRET);
  const res = await fetch(urlIce, { headers: { Authorization: "Bearer " + token } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const data = await res.json();
  const { username, credential, urls } = data;
  assert.ok(Number(username.split(":")[0]) > Date.now() / 1000);
  assert.equal(credential, createHmac("sha1", secret).update(username).digest("base64"));
  assert.ok(urls.includes("turn:relay.example.org:3478?transport=tcp"));
  assert.ok(!JSON.stringify(data).includes(secret));
});

const offer = { type: "offer", sdp: "test" };
const candidate = { candidate: "candidate:test", sdpMid: "0" };

test("network candidates survive setup, suspension and reconnect while ringing", {timeout: 8000}, async t => {
  const a = await device(t), b = await device(t);
  const ring = once(b, "incomingCall");
  const ice = [];
  b.on("iceCandidate", packet => ice.push(packet.candidate));
  a.emit("callUser", { userToCall: b.userId, signalData: offer });
  a.emit("iceCandidate", { to: b.userId, candidate });
  await ring;
  await delay(80);
  assert.deepEqual(ice, [candidate]);
  b.disconnect();
  await delay(80);
  const again = once(b, "incomingCall");
  const replay = once(b, "iceCandidate");
  b.connect();
  assert.equal((await again)[0].from, a.userId);
  assert.deepEqual((await replay)[0].candidate, candidate);
  b.emit("rejectCall", {to: a.userId});
  await once(a, "callRejected");
});

test("immediate hang-up cannot ring later or leave a missed call", {timeout: 8000}, async t => {
  const a = await device(t), b = await device(t);
  let rang = false;
  b.on("incomingCall", () => { rang = true; });
  a.emit("callUser", { userToCall: b.userId, signalData: offer });
  a.emit("endCall", {to: b.userId});
  await delay(250);
  assert.equal(rang, false);
  assert.equal(await CallLog.countDocuments({callerId:a.userId, status:"missed"}), 0);
});

test("only the first device answers, and a late decline cannot end the call", {timeout: 8000}, async t => {
  const a = await device(t), b = await device(t), other = await device(t, b.userId);
  const events = [];
  for (const name of ["callAccepted", "callRejected"]) a.on(name, () => events.push(name));
  a.emit("callUser", { userToCall:b.userId, signalData:offer });
  await once(b, "incomingCall");
  const answer = {to:a.userId, signal:{type:"answer",sdp:"answer"}};
  b.emit("answerCall", answer);
  await once(a, "callAccepted");
  other.emit("answerCall", answer);
  other.emit("rejectCall", {to:a.userId});
  await delay(100);
  assert.deepEqual(events, ["callAccepted"]);
  a.emit("endCall", {to:b.userId});
  await once(b, "callEnded");
});
