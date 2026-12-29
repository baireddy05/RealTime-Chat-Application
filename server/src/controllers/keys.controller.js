import mongoose from "mongoose";
import DeviceKey from "../models/DeviceKey.model.js";
import Room from "../models/Room.model.js";
import SenderKeyBundle from "../models/SenderKeyBundle.model.js";
import User from "../models/User.model.js";
import { io } from "../lib/socket.js";

const MAX_DEVICES_PER_USER = 12;
const B64U_RE = /^[A-Za-z0-9_-]{32,512}$/;
const ID_RE = /^[A-Za-z0-9_.:-]{4,128}$/;

const serializePublicKey = (doc) => ({
  deviceId: doc.deviceId,
  platform: doc.platform || "web",
  label: doc.label || "",
  signPublicKeySpki: doc.signPublicKeySpki,
  encPublicKeySpki: doc.encPublicKeySpki,
  preKeyId: doc.preKeyId,
  preKeySpki: doc.preKeySpki,
  preKeyExpiresAt: doc.preKeyExpiresAt || null,
  updatedAt: doc.updatedAt || null,
});

export const registerDeviceKey = async (req, res) => {
  try {
    const userId = req.user._id;
    const {
      deviceId,
      platform,
      label,
      signPublicKeySpki,
      encPublicKeySpki,
      preKeyId,
      preKeySpki,
      preKeyExpiresAt,
    } = req.body || {};

    if (!ID_RE.test(String(deviceId || "")) || !ID_RE.test(String(preKeyId || ""))) {
      return res.status(400).json({ error: "Invalid deviceId or preKeyId" });
    }
    if (!B64U_RE.test(String(signPublicKeySpki || "")) || !B64U_RE.test(String(encPublicKeySpki || "")) || !B64U_RE.test(String(preKeySpki || ""))) {
      return res.status(400).json({ error: "Invalid public key encoding" });
    }

    const existing = await DeviceKey.findOne({ userId, deviceId }).lean();
    if (!existing) {
      const count = await DeviceKey.countDocuments({ userId });
      if (count >= MAX_DEVICES_PER_USER) {
        return res.status(400).json({ error: `Maximum ${MAX_DEVICES_PER_USER} E2EE devices allowed` });
      }
    }

    const safePlatform = ["web", "android", "ios"].includes(platform) ? platform : "web";
    const parsedExp = preKeyExpiresAt ? new Date(preKeyExpiresAt) : null;
    const expDate =
      parsedExp && !Number.isNaN(parsedExp.getTime())
        ? parsedExp
        : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const saved = await DeviceKey.findOneAndUpdate(
      { userId, deviceId },
      {
        $set: {
          platform: safePlatform,
          label: typeof label === "string" ? label.slice(0, 80) : "",
          signPublicKeySpki,
          encPublicKeySpki,
          preKeyId,
          preKeySpki,
          preKeyExpiresAt: expDate,
        },
      },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
    ).lean();

    try {
      io.emit("keysUpdated", { userId: String(userId) });
    } catch {}

    res.status(201).json({ device: serializePublicKey(saved) });
  } catch (error) {
    console.error("Error in registerDeviceKey:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const getMyDeviceKeys = async (req, res) => {
  try {
    const devices = await DeviceKey.find({ userId: req.user._id }).sort({ updatedAt: -1 }).lean();
    res.status(200).json({ devices: devices.map(serializePublicKey) });
  } catch (error) {
    console.error("Error in getMyDeviceKeys:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const getUserDeviceKeys = async (req, res) => {
  try {
    const { userId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ error: "Invalid user id" });
    }
    const exists = await User.exists({ _id: userId });
    if (!exists) return res.status(404).json({ error: "User not found" });
    const devices = await DeviceKey.find({ userId }).sort({ updatedAt: -1 }).lean();
    res.status(200).json({ userId, devices: devices.map(serializePublicKey) });
  } catch (error) {
    console.error("Error in getUserDeviceKeys:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const revokeDeviceKey = async (req, res) => {
  try {
    const { deviceId } = req.params;
    if (!ID_RE.test(String(deviceId || ""))) {
      return res.status(400).json({ error: "Invalid deviceId" });
    }
    const deleted = await DeviceKey.findOneAndDelete({ userId: req.user._id, deviceId }).lean();
    if (!deleted) return res.status(404).json({ error: "Device key not found" });
    try {
      io.emit("keysUpdated", { userId: String(req.user._id) });
    } catch {}
    res.status(200).json({ success: true, deviceId });
  } catch (error) {
    console.error("Error in revokeDeviceKey:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const getGroupMemberKeys = async (req, res) => {
  try {
    const { roomId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return res.status(400).json({ error: "Invalid room id" });
    }
    const room = await Room.findById(roomId).select("members keyEpoch isChannel").lean();
    if (!room) return res.status(404).json({ error: "Room not found" });
    const myId = String(req.user._id);
    const memberIds = (room.members || []).map((m) => String(m));
    if (!memberIds.includes(myId)) {
      return res.status(403).json({ error: "You are not a member of this room" });
    }
    const allKeys = await DeviceKey.find({ userId: { $in: memberIds } }).lean();
    const byUser = new Map();
    for (const k of allKeys) {
      const uid = String(k.userId);
      if (!byUser.has(uid)) byUser.set(uid, []);
      byUser.get(uid).push(serializePublicKey(k));
    }
    res.status(200).json({
      roomId,
      keyEpoch: room.keyEpoch || 1,
      isChannel: Boolean(room.isChannel),
      members: memberIds.map((uid) => ({ userId: uid, devices: byUser.get(uid) || [] })),
    });
  } catch (error) {
    console.error("Error in getGroupMemberKeys:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const distributeGroupSenderKey = async (req, res) => {
  try {
    const { roomId } = req.params;
    const { keyEpoch, senderDeviceId, bundles } = req.body || {};
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return res.status(400).json({ error: "Invalid room id" });
    }
    if (!ID_RE.test(String(senderDeviceId || ""))) {
      return res.status(400).json({ error: "Invalid senderDeviceId" });
    }
    if (!Array.isArray(bundles) || bundles.length === 0 || bundles.length > 200) {
      return res.status(400).json({ error: "Invalid sender key bundles" });
    }
    const room = await Room.findById(roomId).select("members keyEpoch isChannel").lean();
    if (!room) return res.status(404).json({ error: "Room not found" });
    if (room.isChannel) return res.status(400).json({ error: "Channels do not use sender keys" });
    const myId = String(req.user._id);
    const memberSet = new Set((room.members || []).map((m) => String(m)));
    if (!memberSet.has(myId)) {
      return res.status(403).json({ error: "You are not a member of this room" });
    }
    const currentEpoch = room.keyEpoch || 1;
    const reqEpoch = Number(keyEpoch);
    if (!Number.isInteger(reqEpoch) || reqEpoch !== currentEpoch) {
      return res.status(409).json({ error: "Key epoch mismatch", keyEpoch: currentEpoch });
    }

    const ops = [];
    for (const item of bundles) {
      const recUser = String(item?.recipientUserId || "");
      const recDev = String(item?.recipientDeviceId || "");
      const env = item?.envelope;
      if (
        !mongoose.Types.ObjectId.isValid(recUser) ||
        !memberSet.has(recUser) ||
        !ID_RE.test(recDev) ||
        !env ||
        typeof env.deviceId !== "string" ||
        typeof env.preKeyId !== "string" ||
        typeof env.epk !== "string" ||
        typeof env.salt !== "string" ||
        typeof env.iv !== "string" ||
        typeof env.ct !== "string" ||
        typeof env.sig !== "string" ||
        env.ct.length > 4096
      ) {
        return res.status(400).json({ error: "Malformed sender key bundle" });
      }
      ops.push({
        updateOne: {
          filter: {
            roomId,
            keyEpoch: currentEpoch,
            senderId: req.user._id,
            senderDeviceId,
            recipientDeviceId: recDev,
          },
          update: {
            $set: {
              recipientUserId: recUser,
              envelope: {
                deviceId: env.deviceId.slice(0, 128),
                preKeyId: env.preKeyId.slice(0, 128),
                epk: env.epk.slice(0, 512),
                salt: env.salt.slice(0, 128),
                iv: env.iv.slice(0, 64),
                ct: env.ct,
                sig: env.sig.slice(0, 256),
              },
            },
          },
          upsert: true,
        },
      });
    }
    await SenderKeyBundle.bulkWrite(ops);
    try {
      io.to(String(roomId)).emit("groupKeyUpdated", {
        roomId: String(roomId),
        keyEpoch: currentEpoch,
        senderId: myId,
        senderDeviceId,
      });
    } catch {}
    res.status(201).json({ success: true, keyEpoch: currentEpoch, count: ops.length });
  } catch (error) {
    console.error("Error in distributeGroupSenderKey:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const getMyGroupSenderKeys = async (req, res) => {
  try {
    const { roomId } = req.params;
    const deviceId = String(req.query.deviceId || "");
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return res.status(400).json({ error: "Invalid room id" });
    }
    if (!ID_RE.test(deviceId)) {
      return res.status(400).json({ error: "Invalid deviceId" });
    }
    const room = await Room.findById(roomId).select("members keyEpoch").lean();
    if (!room) return res.status(404).json({ error: "Room not found" });
    if (!(room.members || []).some((m) => String(m) === String(req.user._id))) {
      return res.status(403).json({ error: "You are not a member of this room" });
    }
    const currentEpoch = room.keyEpoch || 1;
    const bundles = await SenderKeyBundle.find({
      roomId,
      recipientUserId: req.user._id,
      recipientDeviceId: deviceId,
      keyEpoch: { $lte: currentEpoch },
    })
      .sort({ keyEpoch: -1 })
      .lean();
    const senderDeviceIds = [...new Set(bundles.map((b) => b.senderDeviceId))];
    const senderKeys = await DeviceKey.find({ deviceId: { $in: senderDeviceIds } })
      .select("userId deviceId signPublicKeySpki")
      .lean();
    const signKeyByDev = new Map(senderKeys.map((k) => [`${k.userId}:${k.deviceId}`, k.signPublicKeySpki]));

    res.status(200).json({
      roomId,
      keyEpoch: currentEpoch,
      bundles: bundles.map((b) => ({
        keyEpoch: b.keyEpoch,
        senderId: String(b.senderId),
        senderDeviceId: b.senderDeviceId,
        senderSignPublicKeySpki: signKeyByDev.get(`${b.senderId}:${b.senderDeviceId}`) || "",
        envelope: b.envelope,
      })),
    });
  } catch (error) {
    console.error("Error in getMyGroupSenderKeys:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};
