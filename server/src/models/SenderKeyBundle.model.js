import mongoose from "mongoose";

// Stores ONLY pairwise E2EE-v2 encrypted Sender Key envelopes.
// The server cannot decrypt group Sender Keys or group messages.
const senderKeyBundleSchema = new mongoose.Schema(
  {
    roomId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Room",
      required: true,
    },
    keyEpoch: {
      type: Number,
      required: true,
      min: 1,
    },
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    senderDeviceId: {
      type: String,
      required: true,
      maxlength: 128,
    },
    recipientUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    recipientDeviceId: {
      type: String,
      required: true,
      maxlength: 128,
    },
    envelope: {
      _id: false,
      deviceId: { type: String, required: true, maxlength: 128 },
      preKeyId: { type: String, required: true, maxlength: 128 },
      epk: { type: String, required: true, maxlength: 512 },
      salt: { type: String, required: true, maxlength: 128 },
      iv: { type: String, required: true, maxlength: 64 },
      ct: { type: String, required: true, maxlength: 4096 },
      sig: { type: String, required: true, maxlength: 256 },
    },
  },
  { timestamps: true }
);

senderKeyBundleSchema.index(
  { roomId: 1, keyEpoch: 1, senderId: 1, senderDeviceId: 1, recipientDeviceId: 1 },
  { unique: true }
);
senderKeyBundleSchema.index({ roomId: 1, recipientUserId: 1, recipientDeviceId: 1, keyEpoch: 1 });

const SenderKeyBundle = mongoose.model("SenderKeyBundle", senderKeyBundleSchema);

export default SenderKeyBundle;
