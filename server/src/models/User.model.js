import mongoose from "mongoose";

export const DEFAULT_USER_BIO = "Hey there! I am using PulseChat.";
export const LEGACY_DEFAULT_BIOS = [
  "Hey there! I am using RealTime Chat.",
  "Hey there! I am using RealTime Chat",
  "Hey there! I am using Pulse.",
  "Hey there! I am using Pulse",
];

const userSchema = new mongoose.Schema(
  {
    username: {
      type: String,
      required: true,
      unique: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
    },
    password: {
      type: String,
      required: true,
      minlength: 6,
    },
    profilePic: {
      type: String,
      default: "",
    },
    bio: {
      type: String,
      default: DEFAULT_USER_BIO,
    },
    status: {
      type: String,
      default: "Available",
    },
    friends: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
    blockedUsers: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
    readReceipts: {
      type: Boolean,
      default: true,
    },
    chatPreferences: {
      type: Map,
      of: new mongoose.Schema({
        wallpaper: String,
        theme: String,
        archived: Boolean,
        disappearing: Number,
        tone: String,
        locked: Boolean,
      }, { _id: false }),
      default: {},
    },
    labels: [
      {
        name: { type: String, required: true, trim: true, maxlength: 30 },
        color: { type: String, default: "#6366f1", maxlength: 20 },
      },
    ],
    chatLabels: {
      type: Map,
      of: [String],
      default: {},
    },
    pinnedChats: {
      type: [String],
      default: [],
    },
  },
  { timestamps: true }
);

// Multikey index for O(log N) friend lookups and membership checks
userSchema.index({ friends: 1 });
userSchema.index({ blockedUsers: 1 });
// Case-insensitive unique collation indexes (distinct names avoid conflicts with legacy email_1 / username_1)
userSchema.index(
  { email: 1 },
  { unique: true, collation: { locale: "en", strength: 2 }, name: "email_ci_unique" }
);
userSchema.index(
  { username: 1 },
  { unique: true, collation: { locale: "en", strength: 2 }, name: "username_ci_unique" }
);

const User = mongoose.model("User", userSchema);

export default User;
