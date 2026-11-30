import User from "../models/User.model.js";
import FriendRequest from "../models/FriendRequest.model.js";
import Report from "../models/Report.model.js";
import Message from "../models/Message.model.js";
import mongoose from "mongoose";
import { getReceiverSocketId, io } from "../lib/socket.js";
import { scrubViewOnce } from "./chat.controller.js";

// True when either user blocked the other (checked before delivery)
export const isBlockedPair = async (a, b) => {
  if (!a || !b) return false;
  const doc = await User.findOne({
    $or: [
      { _id: a, blockedUsers: b },
      { _id: b, blockedUsers: a },
    ],
  })
    .select("_id")
    .lean();
  return !!doc;
};

// Get logged in user's friends
export const getFriends = async (req, res) => {
  try {
    const loggedInUserId = req.user._id;
    const user = await User.findById(loggedInUserId)
      .populate("friends", "username profilePic status bio")
      .lean();
    // Blocked contacts (either direction) disappear from the friends list
    const myBlocked = new Set((user?.blockedUsers || []).map((id) => id.toString()));
    const blockers = await User.find({
      _id: { $in: (user?.friends || []).map((f) => f._id) },
      blockedUsers: loggedInUserId,
    })
      .select("_id")
      .lean();
    const blockedMe = new Set(blockers.map((u) => u._id.toString()));
    // Deduplicate friends (in case of legacy duplicates in the array)
    const seen = new Set();
    const uniqueFriends = (user?.friends || []).filter((f) => {
      const id = f._id.toString();
      if (seen.has(id)) return false;
      seen.add(id);
      if (myBlocked.has(id) || blockedMe.has(id)) return false;
      return true;
    });

    const now = new Date();
    const notExpired = { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] };
    const friendsWithMeta = await Promise.all(
      uniqueFriends.map(async (f) => {
        // Combine pair filter and expiry filter with $and so two $or keys don't overwrite each other.
        const lastMsg = await Message.findOne({
          $and: [
            {
              $or: [
                { senderId: loggedInUserId, receiverId: f._id },
                { senderId: f._id, receiverId: loggedInUserId },
              ],
            },
            notExpired,
          ],
          isScheduled: { $ne: true },
          parentMessageId: null,
          hiddenFor: { $ne: loggedInUserId },
        })
          .sort({ createdAt: -1 })
          .select("text image file audio videoNote location poll contact createdAt senderId isDeleted isEncrypted viewOnce viewedOnceBy")
          .lean();

        const unreadCount = await Message.countDocuments({
          senderId: f._id,
          receiverId: loggedInUserId,
          readBy: { $ne: loggedInUserId },
          isDeleted: false,
          isScheduled: { $ne: true },
          parentMessageId: null,
          hiddenFor: { $ne: loggedInUserId },
          ...notExpired,
        });

        const safeLast = lastMsg ? scrubViewOnce([lastMsg], loggedInUserId)[0] : null;
        return {
          ...f,
          lastMessage: safeLast,
          unreadCount,
        };
      })
    );

    res.status(200).json(friendsWithMeta);
  } catch (error) {
    console.error("Error in getFriends controller:", error.message);
    res.status(500).json({ message: "Internal server error" });
  }
};

// Get pending incoming and outgoing friend requests
export const getFriendRequests = async (req, res) => {
  try {
    const userId = req.user._id;

    const incoming = await FriendRequest.find({
      receiver: userId,
      status: "pending",
    })
      .populate("sender", "username profilePic status bio")
      .lean();

    const outgoing = await FriendRequest.find({
      sender: userId,
      status: "pending",
    })
      .populate("receiver", "username profilePic status bio")
      .lean();

    res.status(200).json({ incoming, outgoing });
  } catch (error) {
    console.error("Error in getFriendRequests controller:", error.message);
    res.status(500).json({ message: "Internal server error" });
  }
};

// Search users with relationship status
export const searchUsers = async (req, res) => {
  try {
    const { query } = req.query;
    const currentUserId = req.user._id;

    let foundUsers;
    if (!query || query.trim().length === 0) {
      return res.status(400).json({ message: "Search query required" });
    } else {
      const cleanQuery = query.trim().slice(0, 50);
      const escapedQuery = cleanQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const searchRegex = new RegExp(escapedQuery, "i");

      // Search by email only if query explicitly contains '@'.
      // Otherwise, search strictly by username to avoid returning unintended users whose email contains the username query.
      const filter = cleanQuery.includes("@")
        ? { email: searchRegex }
        : { username: searchRegex };

      foundUsers = await User.find(filter)
        .select("username profilePic status bio friends")
        .limit(20)
        .lean();
    }

    const currentUser = await User.findById(currentUserId).select("friends").lean();
    const existingRequests = await FriendRequest.find({
      $or: [
        { sender: currentUserId, receiver: { $in: foundUsers.map((u) => u._id) } },
        { receiver: currentUserId, sender: { $in: foundUsers.map((u) => u._id) } },
      ],
      status: "pending",
    }).lean();

    // Never surface blocked contacts (either direction) in discovery
    const currentFull = await User.findById(currentUserId).select("blockedUsers").lean();
    const hiddenSet = new Set((currentFull?.blockedUsers || []).map((id) => id.toString()));
    const blockedBy = await User.find({
      _id: { $in: foundUsers.map((u) => u._id) },
      blockedUsers: currentUserId,
    })
      .select("_id")
      .lean();
    blockedBy.forEach((u) => hiddenSet.add(u._id.toString()));
    foundUsers = foundUsers.filter((u) => !hiddenSet.has(u._id.toString()));

    const results = foundUsers.map((user) => {
      let relationship = "none";
      const isSelf = user._id.toString() === currentUserId.toString();

      if (isSelf) {
        relationship = "self";
      } else {
        const isFriend = (currentUser.friends || []).some((f) => f.toString() === user._id.toString());

        if (isFriend) {
          relationship = "friend";
        } else {
          const reqOut = existingRequests.find(
            (r) => r.sender.toString() === currentUserId.toString() && r.receiver.toString() === user._id.toString()
          );
          const reqIn = existingRequests.find(
            (r) => r.receiver.toString() === currentUserId.toString() && r.sender.toString() === user._id.toString()
          );

          if (reqOut) relationship = "pending_outgoing";
          else if (reqIn) relationship = "pending_incoming";
        }
      }

      return {
        _id: user._id,
        username: user.username,
        profilePic: user.profilePic,
        status: user.status,
        bio: user.bio,
        relationship,
      };
    });

    res.status(200).json(results);
  } catch (error) {
    console.error("Error in searchUsers controller:", error.message);
    res.status(500).json({ message: "Internal server error" });
  }
};

// Send a friend request
export const sendFriendRequest = async (req, res) => {
  try {
    const senderId = req.user._id;
    const { targetUserId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
      return res.status(400).json({ message: "Invalid user id" });
    }

    if (senderId.toString() === targetUserId.toString()) {
      return res.status(400).json({ message: "You cannot send a friend request to yourself" });
    }

    // Blocked pairs (either direction) cannot request each other.
    if (await isBlockedPair(senderId, targetUserId)) {
      return res.status(403).json({ message: "You cannot send a request to this user" });
    }

    const targetUser = await User.findById(targetUserId);
    if (!targetUser) {
      return res.status(404).json({ message: "User not found" });
    }

    // Check if already friends
    const currentUser = await User.findById(senderId);
    if (currentUser.friends.some((f) => f.toString() === targetUserId.toString())) {
      return res.status(400).json({ message: "You are already friends with this user" });
    }

    // Check if pending request exists in either direction
    const existingReq = await FriendRequest.findOne({
      $or: [
        { sender: senderId, receiver: targetUserId, status: "pending" },
        { sender: targetUserId, receiver: senderId, status: "pending" },
      ],
    });

    if (existingReq) {
      return res.status(400).json({ message: "A friend request is already pending between you" });
    }

    const newRequest = await FriendRequest.create({
      sender: senderId,
      receiver: targetUserId,
      status: "pending",
    });

    await newRequest.populate("sender", "username profilePic status bio");

    // Real-time socket notification to receiver
    io.to(targetUserId.toString()).emit("newFriendRequest", newRequest.toObject ? newRequest.toObject() : newRequest);

    res.status(201).json(newRequest);
  } catch (error) {
    console.error("Error in sendFriendRequest controller:", error.message);
    res.status(500).json({ message: "Internal server error" });
  }
};

// Accept a friend request
export const acceptFriendRequest = async (req, res) => {
  try {
    const currentUserId = req.user._id;
    const { requestId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(requestId)) {
      return res.status(400).json({ message: "Invalid request id" });
    }

    const friendRequest = await FriendRequest.findById(requestId);
    if (!friendRequest) {
      return res.status(404).json({ message: "Friend request not found" });
    }

    if (friendRequest.receiver.toString() !== currentUserId.toString()) {
      return res.status(403).json({ message: "You are not authorized to accept this request" });
    }

    // No replays: only pending requests can be accepted.
    if (friendRequest.status !== "pending") {
      return res.status(409).json({ message: "Request is no longer pending" });
    }

    // A block since the request was sent cancels the accept.
    if (await isBlockedPair(currentUserId, friendRequest.sender)) {
      await FriendRequest.findByIdAndDelete(requestId);
      return res.status(403).json({ message: "You cannot accept this request" });
    }

    friendRequest.status = "accepted";
    await friendRequest.save();

    // Link both users as friends
    await User.findByIdAndUpdate(currentUserId, { $addToSet: { friends: friendRequest.sender } });
    await User.findByIdAndUpdate(friendRequest.sender, { $addToSet: { friends: currentUserId } });

    const updatedSender = await User.findById(friendRequest.sender).select("username profilePic status bio");
    const updatedReceiver = await User.findById(currentUserId).select("username profilePic status bio");

    // Real-time socket notification to sender
    io.to(friendRequest.sender.toString()).emit("friendRequestAccepted", {
      newFriend: updatedReceiver,
      requestId,
    });

    res.status(200).json({ message: "Friend request accepted", friend: updatedSender });
  } catch (error) {
    console.error("Error in acceptFriendRequest controller:", error.message);
    res.status(500).json({ message: "Internal server error" });
  }
};

// Reject a friend request
export const rejectFriendRequest = async (req, res) => {
  try {
    const currentUserId = req.user._id;
    const { requestId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(requestId)) {
      return res.status(400).json({ message: "Invalid request id" });
    }

    const friendRequest = await FriendRequest.findById(requestId);
    if (!friendRequest) {
      return res.status(404).json({ message: "Friend request not found" });
    }

    if (
      friendRequest.receiver.toString() !== currentUserId.toString() &&
      friendRequest.sender.toString() !== currentUserId.toString()
    ) {
      return res.status(403).json({ message: "Not authorized" });
    }

    await FriendRequest.findByIdAndDelete(requestId);

    res.status(200).json({ message: "Friend request cancelled/rejected" });
  } catch (error) {
    console.error("Error in rejectFriendRequest controller:", error.message);
    res.status(500).json({ message: "Internal server error" });
  }
};

// Remove a friend
export const removeFriend = async (req, res) => {
  try {
    const currentUserId = req.user._id;
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: "Invalid user id" });
    }

    await User.findByIdAndUpdate(currentUserId, { $pull: { friends: userId } });
    await User.findByIdAndUpdate(userId, { $pull: { friends: currentUserId } });

    // Clean up any accepted request documents
    await FriendRequest.deleteMany({
      $or: [
        { sender: currentUserId, receiver: userId },
        { sender: userId, receiver: currentUserId },
      ],
    });

    io.to(userId.toString()).emit("friendRemoved", { userId: currentUserId });

    res.status(200).json({ message: "Friend removed successfully" });
  } catch (error) {
    console.error("Error in removeFriend controller:", error.message);
    res.status(500).json({ message: "Internal server error" });
  }
};

// Block a user: unfriends both ways, clears pending requests, and stops
// all future DM delivery in either direction (enforced in sendMessage).
export const blockUser = async (req, res) => {
  try {
    const currentUserId = req.user._id;
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: "Invalid user id" });
    }
    if (currentUserId.toString() === userId.toString()) {
      return res.status(400).json({ message: "You cannot block yourself" });
    }
    const target = await User.findById(userId).select("_id").lean();
    if (!target) return res.status(404).json({ message: "User not found" });

    await User.findByIdAndUpdate(currentUserId, {
      $addToSet: { blockedUsers: userId },
      $pull: { friends: userId },
    });
    await User.findByIdAndUpdate(userId, { $pull: { friends: currentUserId } });
    await FriendRequest.deleteMany({
      $or: [
        { sender: currentUserId, receiver: userId },
        { sender: userId, receiver: currentUserId },
      ],
    });

    io.to(userId.toString()).emit("friendRemoved", { userId: currentUserId });

    res.status(200).json({ message: "User blocked", userId });
  } catch (error) {
    console.error("Error in blockUser controller:", error.message);
    res.status(500).json({ message: "Internal server error" });
  }
};

// Unblock a user (does not restore the friendship — send a new request)
export const unblockUser = async (req, res) => {
  try {
    const currentUserId = req.user._id;
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: "Invalid user id" });
    }

    await User.findByIdAndUpdate(currentUserId, { $pull: { blockedUsers: userId } });

    res.status(200).json({ message: "User unblocked", userId });
  } catch (error) {
    console.error("Error in unblockUser controller:", error.message);
    res.status(500).json({ message: "Internal server error" });
  }
};

// List users I blocked
export const getBlockedUsers = async (req, res) => {
  try {
    const me = await User.findById(req.user._id)
      .populate("blockedUsers", "username profilePic status bio")
      .lean();
    res.status(200).json(me?.blockedUsers || []);
  } catch (error) {
    console.error("Error in getBlockedUsers controller:", error.message);
    res.status(500).json({ message: "Internal server error" });
  }
};

// Report spam/abuse: records the report and auto-blocks the reported user
export const reportUser = async (req, res) => {
  try {
    const currentUserId = req.user._id;
    const { userId } = req.params;
    const { reason = "" } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: "Invalid user id" });
    }
    if (currentUserId.toString() === userId.toString()) {
      return res.status(400).json({ message: "You cannot report yourself" });
    }
    const target = await User.findById(userId).select("_id").lean();
    if (!target) return res.status(404).json({ message: "User not found" });

    await Report.create({
      reporter: currentUserId,
      reported: userId,
      reason: typeof reason === "string" ? reason.slice(0, 500) : "",
    });

    // Reporting implies blocking (same cleanup as blockUser)
    await User.findByIdAndUpdate(currentUserId, {
      $addToSet: { blockedUsers: userId },
      $pull: { friends: userId },
    });
    await User.findByIdAndUpdate(userId, { $pull: { friends: currentUserId } });
    await FriendRequest.deleteMany({
      $or: [
        { sender: currentUserId, receiver: userId },
        { sender: userId, receiver: currentUserId },
      ],
    });
    io.to(userId.toString()).emit("friendRemoved", { userId: currentUserId });

    res.status(201).json({ message: "Report submitted. The user has been blocked." });
  } catch (error) {
    console.error("Error in reportUser controller:", error.message);
    res.status(500).json({ message: "Internal server error" });
  }
};
