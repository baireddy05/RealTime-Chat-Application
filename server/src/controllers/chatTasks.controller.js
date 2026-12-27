import mongoose from "mongoose";
import Task from "../models/Task.model.js";
import User from "../models/User.model.js";
import Room from "../models/Room.model.js";
import { io } from "../lib/socket.js";
import { getRoomRole } from "../lib/roomRole.js";

const taskScopeFilter = (myId, { roomId, peerId }) => {
  if (roomId) return { roomId };
  if (peerId) {
    return {
      roomId: null,
      $or: [
        { createdBy: myId, receiverId: peerId },
        { createdBy: peerId, receiverId: myId },
      ],
    };
  }
  return null;
};

const canAccessTask = async (task, myId) => {
  if (!task) return false;
  const uid = myId.toString();
  if (task.createdBy?.toString() === uid) return true;
  if ((task.assignees || []).some((a) => a.toString() === uid)) return true;
  if (task.roomId) {
    const { isMember } = await getRoomRole(task.roomId, myId);
    return isMember;
  }
  if (task.receiverId) {
    return [task.receiverId?.toString(), task.createdBy?.toString()].includes(uid);
  }
  return false;
};

const emitTask = (task, event) => {
  const payload = { task };
  if (task.roomId) {
    io.to(task.roomId.toString()).emit(event, payload);
  } else {
    const ids = [task.createdBy?.toString(), task.receiverId?.toString(), ...(task.assignees || []).map((a) => a.toString())].filter(Boolean);
    Array.from(new Set(ids)).forEach((id) => io.to(id).emit(event, payload));
  }
};

export const createTask = async (req, res) => {
  try {
    const { title, description, roomId, peerId, assignees, dueAt, priority, sourceMessageId } = req.body || {};
    const myId = req.user._id;
    if (typeof title !== "string" || !title.trim()) {
      return res.status(400).json({ error: "Task title is required" });
    }
    if (!roomId && !peerId) {
      return res.status(400).json({ error: "roomId or peerId is required" });
    }
    let resolvedRoom = null;
    let resolvedPeer = null;
    if (roomId) {
      if (!mongoose.Types.ObjectId.isValid(roomId)) {
        return res.status(400).json({ error: "Invalid room id" });
      }
      const { room, isMember } = await getRoomRole(roomId, myId);
      if (!room) return res.status(404).json({ error: "Room not found" });
      if (!isMember) return res.status(403).json({ error: "You are not a member of this room" });
      resolvedRoom = roomId;
    } else {
      if (!mongoose.Types.ObjectId.isValid(peerId)) {
        return res.status(400).json({ error: "Invalid peer id" });
      }
      const peer = await User.findById(peerId).select("_id").lean();
      if (!peer) return res.status(404).json({ error: "User not found" });
      resolvedPeer = peerId;
    }
    // Validate assignees are room members (room tasks) — DM tasks allow the pair
    let resolvedAssignees = [];
    if (Array.isArray(assignees) && assignees.length > 0) {
      const unique = Array.from(new Set(assignees.map(String))).slice(0, 20);
      for (const a of unique) {
        if (!mongoose.Types.ObjectId.isValid(a)) {
          return res.status(400).json({ error: "Invalid assignee id" });
        }
      }
      if (resolvedRoom) {
        const room = await Room.findById(resolvedRoom).select("members").lean();
        const memberSet = new Set((room.members || []).map((m) => m.toString()));
        for (const a of unique) {
          if (!memberSet.has(a)) {
            return res.status(400).json({ error: "Assignees must be room members" });
          }
        }
      } else {
        const allowed = new Set([myId.toString(), resolvedPeer.toString()]);
        for (const a of unique) {
          if (!allowed.has(a)) {
            return res.status(400).json({ error: "Assignees must be chat participants" });
          }
        }
      }
      resolvedAssignees = unique;
    }
    let due = null;
    if (dueAt) {
      due = new Date(dueAt);
      if (isNaN(due.getTime())) return res.status(400).json({ error: "Invalid due date" });
    }
    const prio = ["low", "medium", "high"].includes(priority) ? priority : "medium";
    const task = await Task.create({
      title: title.trim().slice(0, 300),
      description: (description || "").slice(0, 2000),
      roomId: resolvedRoom,
      receiverId: resolvedPeer,
      createdBy: myId,
      assignees: resolvedAssignees,
      dueAt: due,
      priority: prio,
      sourceMessageId: sourceMessageId && mongoose.Types.ObjectId.isValid(sourceMessageId) ? sourceMessageId : null,
    });
    const populated = await Task.findById(task._id)
      .populate("createdBy", "username profilePic")
      .populate("assignees", "username profilePic")
      .lean();
    emitTask(populated, "taskCreated");
    res.status(201).json(populated);
  } catch (error) {
    console.error("Error in createTask: ", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const getTasks = async (req, res) => {
  try {
    const myId = req.user._id;
    const { roomId, peerId, scope, showDone } = req.query;
    const includeDone = showDone === "true" || showDone === "all";
    let filter = {};
    if (scope === "mine") {
      filter = {
        $or: [{ createdBy: myId }, { assignees: myId }],
      };
    } else if (roomId) {
      if (!mongoose.Types.ObjectId.isValid(roomId)) {
        return res.status(400).json({ error: "Invalid room id" });
      }
      const { room, isMember } = await getRoomRole(roomId, myId);
      if (!room) return res.status(404).json({ error: "Room not found" });
      if (!isMember) return res.status(403).json({ error: "You are not a member of this room" });
      filter = { roomId };
    } else if (peerId) {
      if (!mongoose.Types.ObjectId.isValid(peerId)) {
        return res.status(400).json({ error: "Invalid peer id" });
      }
      filter = taskScopeFilter(myId, { peerId });
    } else {
      return res.status(400).json({ error: "scope=mine, roomId, or peerId is required" });
    }
    if (!includeDone) filter.isDone = false;
    const tasks = await Task.find(filter)
      .populate("createdBy", "username profilePic")
      .populate("assignees", "username profilePic")
      .sort({ isDone: 1, dueAt: 1, createdAt: -1 })
      .limit(200)
      .lean();
    res.status(200).json(tasks);
  } catch (error) {
    console.error("Error in getTasks: ", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const toggleTask = async (req, res) => {
  try {
    const { taskId } = req.params;
    const myId = req.user._id;
    if (!mongoose.Types.ObjectId.isValid(taskId)) {
      return res.status(400).json({ error: "Invalid task id" });
    }
    const task = await Task.findById(taskId);
    if (!task) return res.status(404).json({ error: "Task not found" });
    if (!(await canAccessTask(task, myId))) {
      return res.status(403).json({ error: "You cannot access this task" });
    }
    task.isDone = !task.isDone;
    task.doneAt = task.isDone ? new Date() : null;
    await task.save();
    const populated = await Task.findById(task._id)
      .populate("createdBy", "username profilePic")
      .populate("assignees", "username profilePic")
      .lean();
    emitTask(populated, "taskUpdated");
    res.status(200).json(populated);
  } catch (error) {
    console.error("Error in toggleTask: ", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const deleteTask = async (req, res) => {
  try {
    const { taskId } = req.params;
    const myId = req.user._id;
    if (!mongoose.Types.ObjectId.isValid(taskId)) {
      return res.status(400).json({ error: "Invalid task id" });
    }
    const task = await Task.findById(taskId);
    if (!task) return res.status(404).json({ error: "Task not found" });
    const isOwner = task.createdBy.toString() === myId.toString();
    let isRoomAdmin = false;
    if (task.roomId) {
      const { isAdmin } = await getRoomRole(task.roomId, myId);
      isRoomAdmin = isAdmin;
    }
    if (!isOwner && !isRoomAdmin) {
      return res.status(403).json({ error: "Only the creator or admins can delete this task" });
    }
    await task.deleteOne();
    emitTask({ _id: task._id, roomId: task.roomId, receiverId: task.receiverId }, "taskDeleted");
    res.status(200).json({ success: true, taskId: task._id });
  } catch (error) {
    console.error("Error in deleteTask: ", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};
