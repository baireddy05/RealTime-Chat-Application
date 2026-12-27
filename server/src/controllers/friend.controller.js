import User from "../models/User.model.js";
import FriendRequest from "../models/FriendRequest.model.js";
import Report from "../models/Report.model.js";
import Message from "../models/Message.model.js";
import mongoose from "mongoose";
import { io } from "../lib/socket.js";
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
    const rawFriends = (user?.friends || []).filter(Boolean);
    // Blocked contacts (either direction) disappear from the friends list
    const myBlocked = new Set((user?.blockedUsers || []).map((id) => id.toString()));
    const blockers = await User.find({
      _id: { $in: rawFriends.map((f) => f._id) },
      blockedUsers: loggedInUserId,
    })
      .select("_id")
      .lean();
    const blockedMe = new Set(blockers.map((u) => u._id.toString()));
    // Deduplicate friends (in case of legacy duplicates in the array)
    const seen = new Set();
    const uniqueFriends = rawFriends.filter((f) => {
      const id = f._id.toString();
      if (seen.has(id)) return false;
      seen.add(id);
      if (myBlocked.has(id) || blockedMe.has(id)) return false;
      return true;
    });

    const friendIds = uniqueFriends.map((f) => f._id);
    let friendsWithMeta = [];
    if (friendIds.length > 0) {
      const now = new Date();
      const notExpired = { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] };
      const [lastMsgs, unreadAgg] = await Promise.all([
        Message.aggregate([
          {
            $match: {
              $and: [
                {
                  $or: [
                    { senderId: loggedInUserId, receiverId: { $in: friendIds } },
                    { senderId: { $in: friendIds }, receiverId: loggedInUserId },
                  ],
                },
                notExpired,
              ],
              parentMessageId: null,
              hiddenFor: { $ne: loggedInUserId },
              isScheduled: { $ne: true },
            },
          },
          { $sort: { createdAt: -1 } },
          {
            $group: {
              _id: { $cond: [{ $eq: ["$senderId", loggedInUserId] }, "$receiverId", "$senderId"] },
              text: { $first: "$text" },
              image: { $first: "$image" },
              file: { $first: "$file" },
              audio: { $first: "$audio" },
              videoNote: { $first: "$videoNote" },
              location: { $first: "$location" },
              poll: { $first: "$poll" },
              contact: { $first: "$contact" },
              createdAt: { $first: "$createdAt" },
              senderId: { $first: "$senderId" },
              receiverId: { $first: "$receiverId" },
              msgId: { $first: "$_id" },
              isDeleted: { $first: "$isDeleted" },
              isEdited: { $first: "$isEdited" },
              isEncrypted: { $first: "$isEncrypted" },
              viewOnce: { $first: "$viewOnce" },
              viewedOnceBy: { $first: "$viewedOnceBy" },
              deliveries: { $first: "$deliveries" },
              reads: { $first: "$reads" },
              readBy: { $first: "$readBy" },
            },
          },
          {
            $project: {
              _id: "$msgId",
              otherId: "$_id",
              text: 1, image: 1, file: 1, audio: 1, videoNote: 1, location: 1, poll: 1, contact: 1,
              createdAt: 1, senderId: 1, receiverId: 1, isDeleted: 1, isEdited: 1, isEncrypted: 1,
              viewOnce: 1, viewedOnceBy: 1, deliveries: 1, reads: 1, readBy: 1,
            },
          },
        ]),
        Message.aggregate([
          {
            $match: {
              senderId: { $in: friendIds },
              receiverId: loggedInUserId,
              readBy: { $ne: loggedInUserId },
              isDeleted: false,
              isScheduled: { $ne: true },
              parentMessageId: null,
              hiddenFor: { $ne: loggedInUserId },
              ...notExpired,
            },
          },
          { $group: { _id: "$senderId", count: { $sum: 1 } } },
        ]),
      ]);
      const scrubbedLast = scrubViewOnce(lastMsgs, loggedInUserId);
      const lastByFriend = new Map(scrubbedLast.map((m) => [m.otherId.toString(), m]));
      const unreadByFriend = new Map(unreadAgg.map((u) => [u._id.toString(), u.count]));
      friendsWithMeta = uniqueFriends.map((f) => ({
        ...f,
        lastMessage: lastByFriend.get(f._id.toString()) || null,
        unreadCount: unreadByFriend.get(f._id.toString()) || 0,
      }));
    }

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

    const foundIds = foundUsers.map((u) => u._id);
    const [currentUser, existingRequests, blockedBy] = await Promise.all([
      User.findById(currentUserId).select("friends blockedUsers").lean(),
      FriendRequest.find({
        $or: [
          { sender: currentUserId, receiver: { $in: foundIds } },
          { receiver: currentUserId, sender: { $in: foundIds } },
        ],
        status: "pending",
      }).lean(),
      User.find({ _id: { $in: foundIds }, blockedUsers: currentUserId }).select("_id").lean(),
    ]);

    // Never surface blocked contacts (either direction) in discovery
    const hiddenSet = new Set((currentUser?.blockedUsers || []).map((id) => id.toString()));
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

    const [targetUser, currentUser] = await Promise.all([
      User.findById(targetUserId).select("_id").lean(),
      User.findById(senderId).select("friends").lean(),
    ]);
    if (!targetUser) {
      return res.status(404).json({ message: "User not found" });
    }
    if ((currentUser?.friends || []).some((f) => f.toString() === targetUserId.toString())) {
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

    // Link both users as friends in parallel
    const [updatedReceiver, updatedSender] = await Promise.all([
      User.findByIdAndUpdate(currentUserId, { $addToSet: { friends: friendRequest.sender } }, { returnDocument: "after" }).select("username profilePic status bio").lean(),
      User.findByIdAndUpdate(friendRequest.sender, { $addToSet: { friends: currentUserId } }, { returnDocument: "after" }).select("username profilePic status bio").lean(),
    ]);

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

    await Promise.all([
      User.findByIdAndUpdate(currentUserId, { $pull: { friends: userId } }),
      User.findByIdAndUpdate(userId, { $pull: { friends: currentUserId } }),
      FriendRequest.deleteMany({
        $or: [
          { sender: currentUserId, receiver: userId },
          { sender: userId, receiver: currentUserId },
        ],
      }),
    ]);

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

    await Promise.all([
      User.findByIdAndUpdate(currentUserId, {
        $addToSet: { blockedUsers: userId },
        $pull: { friends: userId },
      }),
      User.findByIdAndUpdate(userId, { $pull: { friends: currentUserId } }),
      FriendRequest.deleteMany({
        $or: [
          { sender: currentUserId, receiver: userId },
          { sender: userId, receiver: currentUserId },
        ],
      }),
    ]);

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
    await Promise.all([
      User.findByIdAndUpdate(currentUserId, {
        $addToSet: { blockedUsers: userId },
        $pull: { friends: userId },
      }),
      User.findByIdAndUpdate(userId, { $pull: { friends: currentUserId } }),
      FriendRequest.deleteMany({
        $or: [
          { sender: currentUserId, receiver: userId },
          { sender: userId, receiver: currentUserId },
        ],
      }),
    ]);
    io.to(userId.toString()).emit("friendRemoved", { userId: currentUserId });

    res.status(201).json({ message: "Report submitted. The user has been blocked." });
  } catch (error) {
    console.error("Error in reportUser controller:", error.message);
    res.status(500).json({ message: "Internal server error" });
  }
};
