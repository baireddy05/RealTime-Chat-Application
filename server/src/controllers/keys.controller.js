import mongoose from "mongoose";
import DeviceKey from "../models/DeviceKey.model.js";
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
