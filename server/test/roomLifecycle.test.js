import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import User from "../src/models/User.model.js";
import Room from "../src/models/Room.model.js";
import { deleteRoom, joinRoomByCode } from "../src/controllers/chat.controller.js";
import { io } from "../src/lib/socket.js";

let db;
before(async () => {
  process.env.JWT_SECRET = randomUUID();
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
});
after(async () => {
  await mongoose.disconnect();
  await db?.stop();
});

const mockRes = () => {
  const out = { statusCode: 200, body: null };
  out.status = (c) => { out.statusCode = c; return out; };
  out.json = (b) => { out.body = b; return out; };
  return out;
};

test("joinRoomByCode joins once without duplicate and deleteRoom evicts socket room", async () => {
  const creator = await User.create({ username: "room_owner", email: "owner@example.org", password: "password123" });
  const joiner = await User.create({ username: "room_joiner", email: "joiner@example.org", password: "password123" });
  const room = await Room.create({
    name: "Test Room",
    createdBy: creator._id,
    admins: [creator._id],
    members: [creator._id],
    inviteCode: "abc123test",
  });

  const joinRes1 = mockRes();
  await joinRoomByCode({ params: { code: "abc123test" }, user: { _id: joiner._id } }, joinRes1);
  assert.equal(joinRes1.statusCode, 200);
  assert.equal(joinRes1.body.members.length, 2);

  const joinRes2 = mockRes();
  await joinRoomByCode({ params: { code: "abc123test" }, user: { _id: joiner._id } }, joinRes2);
  assert.equal(joinRes2.statusCode, 200);
  assert.equal(joinRes2.body.members.length, 2);

  const leftRooms = [];
  const origIn = io.in.bind(io);
  io.in = (target) => ({
    socketsLeave(roomStr) {
      leftRooms.push({ target, roomStr });
    },
  });
  try {
    const delRes = mockRes();
    await deleteRoom({ params: { roomId: String(room._id) }, user: { _id: creator._id } }, delRes);
    assert.equal(delRes.statusCode, 200);
    assert.deepEqual(leftRooms, [{ target: String(room._id), roomStr: String(room._id) }]);
  } finally {
    io.in = origIn;
  }
});
