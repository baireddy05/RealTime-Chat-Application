import mongoose from "mongoose";

// Public-only identity + rotating pre-key directory for true E2EE v2.
// Private keys NEVER leave the device (Android Keystore / WebCrypto IndexedDB).
const deviceKeySchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    deviceId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 128,
    },
    platform: {
      type: String,
      enum: ["web", "android", "ios"],
      default: "web",
    },
    label: {
      type: String,
      default: "",
      maxlength: 80,
    },
    signPublicKeySpki: {
      type: String,
      required: true,
      maxlength: 512,
    },
    encPublicKeySpki: {
      type: String,
      required: true,
      maxlength: 512,
    },
    preKeyId: {
      type: String,
      required: true,
      maxlength: 128,
    },
    preKeySpki: {
      type: String,
      required: true,
      maxlength: 512,
    },
    preKeyExpiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  },
  { timestamps: true }
);

deviceKeySchema.index({ userId: 1, deviceId: 1 }, { unique: true });

const DeviceKey = mongoose.model("DeviceKey", deviceKeySchema);

export default DeviceKey;
