import mongoose from "mongoose";

const messageSchema = new mongoose.Schema(
  {
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    receiverId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    roomId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Room",
    },
    text: {
      type: String,
    },
    image: {
      type: String,
    },
    audio: {
      type: String,
    },
    videoNote: {
      type: String,
    },
    location: {
      lat: Number,
      lng: Number,
      name: String,
      address: String,
    },
    liveUntil: {
      type: Date,
      default: null,
    },
    isBroadcast: {
      type: Boolean,
      default: false,
    },
    isSystemMessage: {
      type: Boolean,
      default: false,
    },
    systemKind: {
      type: String,
      default: null,
    },
    isSticker: {
      type: Boolean,
      default: false,
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
    hiddenFor: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
    isPinned: {
      type: Boolean,
      default: false,
    },
    reactions: [
      {
        userId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
          required: true,
        },
        username: String,
        emoji: {
          type: String,
          required: true,
        },
      },
    ],
    readBy: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
    reads: [
      {
        userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        at: { type: Date, default: Date.now }
      }
    ],
    deliveries: [
      {
        userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        at: { type: Date, default: Date.now }
      }
    ],
    replyTo: {
      messageId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Message",
      },
      senderName: String,
      text: String,
      image: String,
      file: Object,
      contact: Object,
    },
    contact: {
      userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
      username: String,
      fullName: String,
      email: String,
      phone: String,
      profilePic: String,
      about: String,
    },
    isEdited: {
      type: Boolean,
      default: false,
    },
    isForwarded: {
      type: Boolean,
      default: false,
    },
    file: {
      fileId: String,
      url: String,
      name: String,
      size: Number,
      fileType: String,
    },
    starredBy: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
    expiresAt: {
      type: Date,
      default: null,
    },
    scheduledFor: {
      type: Date,
      default: null,
    },
    scheduleFailed: { type: Boolean, default: false },
    isScheduled: {
      type: Boolean,
      default: false,
    },
    linkPreview: {
      url: String,
      title: String,
      description: String,
      image: String,
      siteName: String,
    },
    parentMessageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Message",
      default: null,
    },
    threadCount: {
      type: Number,
      default: 0,
    },
    threadLastReply: {
      type: Date,
      default: null,
    },
    isAiResponse: {
      type: Boolean,
      default: false,
    },
    poll: {
      question: String,
      options: [
        {
          text: String,
          votes: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }]
        }
      ],
      multipleAnswers: { type: Boolean, default: false }
    },
    isEncrypted: {
      type: Boolean,
      default: false,
    },
    e2eeVersion: {
      type: Number,
      default: 1,
    },
    clientMsgId: {
      type: String,
      default: null,
      maxlength: 128,
    },
    senderDeviceId: {
      type: String,
      default: null,
      maxlength: 128,
    },
    envelopes: {
      type: [
        {
          _id: false,
          deviceId: { type: String, required: true, maxlength: 128 },
          preKeyId: { type: String, required: true, maxlength: 128 },
          epk: { type: String, required: true, maxlength: 512 },
          salt: { type: String, required: true, maxlength: 128 },
          iv: { type: String, required: true, maxlength: 64 },
          ct: { type: String, required: true, maxlength: 16384 },
          sig: { type: String, required: true, maxlength: 256 },
        },
      ],
      default: undefined,
    },
    keyEpoch: {
      type: Number,
      default: null,
    },
    groupEnvelope: {
      type: {
        _id: false,
        iv: { type: String, required: true, maxlength: 64 },
        ct: { type: String, required: true, maxlength: 16384 },
        sig: { type: String, required: true, maxlength: 256 },
      },
      default: undefined,
    },
    encryptedMedia: {
      type: {
        _id: false,
        fileId: { type: String, default: null, maxlength: 128 },
        url: { type: String, default: null, maxlength: 512 },
        size: { type: Number, default: 0 },
        kind: { type: String, default: null, maxlength: 32 },
      },
      default: undefined,
    },
    isWhisper: {
      type: Boolean,
      default: false,
    },
    viewOnce: {
      type: Boolean,
      default: false,
    },
    viewedOnceBy: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
    isAnnouncement: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

// Compound indexes for fast B-Tree lookups (O(log N) instead of O(N) COLLSCAN)
messageSchema.index({ senderId: 1, receiverId: 1, createdAt: 1 });
messageSchema.index({ receiverId: 1, senderId: 1, createdAt: 1 });
messageSchema.index({ roomId: 1, createdAt: 1 });
messageSchema.index({ roomId: 1, isScheduled: 1, parentMessageId: 1 });
messageSchema.index({ parentMessageId: 1, createdAt: 1 });
messageSchema.index({ starredBy: 1 });
messageSchema.index({ "file.fileId": 1 }, { sparse: true });
messageSchema.index({ "encryptedMedia.fileId": 1 }, { sparse: true });
messageSchema.index(
  { scheduledFor: 1 },
  { partialFilterExpression: { isScheduled: true, isDeleted: false, scheduleFailed: false } }
);
messageSchema.index(
  { expiresAt: 1 },
  { partialFilterExpression: { expiresAt: { $type: "date" }, isDeleted: false } }
);
// NOTE: No TTL hard-delete index here on purpose — expiring messages are
// soft-deleted by messageScheduler.js (isDeleted=true) so read/delivery
// receipts and history stay consistent. A TTL index would hard-delete docs
// and race the scheduler.

const Message = mongoose.model("Message", messageSchema);

export default Message;
