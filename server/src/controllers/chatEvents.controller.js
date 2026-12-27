import mongoose from "mongoose";
import Event from "../models/Event.model.js";
import { io } from "../lib/socket.js";
import { getRoomRole } from "../lib/roomRole.js";

const populateEvent = (query) =>
  query
    .populate("createdBy", "username profilePic")
    .populate("rsvps.userId", "username profilePic");

export const createEvent = async (req, res) => {
  try {
    const { roomId, title, description, startsAt, endsAt, location } = req.body || {};
    const myId = req.user._id;
    if (!roomId || !mongoose.Types.ObjectId.isValid(roomId)) {
      return res.status(400).json({ error: "Valid roomId is required" });
    }
    if (typeof title !== "string" || !title.trim()) {
      return res.status(400).json({ error: "Event title is required" });
    }
    const start = new Date(startsAt);
    if (isNaN(start.getTime())) {
      return res.status(400).json({ error: "Valid start date is required" });
    }
    let end = null;
    if (endsAt) {
      end = new Date(endsAt);
      if (isNaN(end.getTime()) || end <= start) {
        return res.status(400).json({ error: "End date must be after start date" });
      }
    }
    const { room, isMember } = await getRoomRole(roomId, myId);
    if (!room) return res.status(404).json({ error: "Room not found" });
    if (!isMember) return res.status(403).json({ error: "You are not a member of this room" });

    const event = await Event.create({
      roomId,
      title: title.trim().slice(0, 120),
      description: (description || "").slice(0, 1000),
      startsAt: start,
      endsAt: end,
      location: (location || "").slice(0, 200),
      createdBy: myId,
      rsvps: [{ userId: myId, status: "going" }],
    });
    const populated = await populateEvent(Event.findById(event._id)).lean();
    io.to(roomId.toString()).emit("eventCreated", { event: populated });
    res.status(201).json(populated);
  } catch (error) {
    console.error("Error in createEvent: ", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const getEvents = async (req, res) => {
  try {
    const { roomId } = req.params;
    const myId = req.user._id;
    const includePast = req.query.includePast === "true";
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return res.status(400).json({ error: "Invalid room id" });
    }
    const { room, isMember } = await getRoomRole(roomId, myId);
    if (!room) return res.status(404).json({ error: "Room not found" });
    if (!isMember) return res.status(403).json({ error: "You are not a member of this room" });

    const filter = { roomId, isCancelled: false };
    if (!includePast) filter.startsAt = { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) };
    const events = await populateEvent(Event.find(filter).sort({ startsAt: 1 }).limit(100)).lean();
    res.status(200).json(events);
  } catch (error) {
    console.error("Error in getEvents: ", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const updateEvent = async (req, res) => {
  try {
    const { eventId } = req.params;
    const { title, description, startsAt, endsAt, location } = req.body || {};
    const myId = req.user._id;
    if (!mongoose.Types.ObjectId.isValid(eventId)) {
      return res.status(400).json({ error: "Invalid event id" });
    }
    const event = await Event.findById(eventId);
    if (!event || event.isCancelled) {
      return res.status(404).json({ error: "Event not found" });
    }
    const { room, isMember, isAdmin } = await getRoomRole(event.roomId, myId);
    if (!room) return res.status(404).json({ error: "Room not found" });
    if (!isMember) return res.status(403).json({ error: "You are not a member of this room" });
    const isOwner = event.createdBy.toString() === myId.toString();
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ error: "Only the organizer or admins can edit this event" });
    }
    if (title !== undefined) {
      if (typeof title !== "string" || !title.trim()) {
        return res.status(400).json({ error: "Event title cannot be empty" });
      }
      event.title = title.trim().slice(0, 120);
    }
    if (description !== undefined) event.description = String(description).slice(0, 1000);
    if (startsAt !== undefined) {
      const start = new Date(startsAt);
      if (isNaN(start.getTime())) return res.status(400).json({ error: "Invalid start date" });
      event.startsAt = start;
    }
    if (endsAt !== undefined) {
      if (!endsAt) {
        event.endsAt = null;
      } else {
        const end = new Date(endsAt);
        if (isNaN(end.getTime()) || end <= event.startsAt) {
          return res.status(400).json({ error: "End date must be after start date" });
        }
        event.endsAt = end;
      }
    }
    if (location !== undefined) event.location = String(location).slice(0, 200);
    await event.save();
    const populated = await populateEvent(Event.findById(event._id)).lean();
    io.to(event.roomId.toString()).emit("eventUpdated", { event: populated });
    res.status(200).json(populated);
  } catch (error) {
    console.error("Error in updateEvent: ", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const cancelEvent = async (req, res) => {
  try {
    const { eventId } = req.params;
    const myId = req.user._id;
    if (!mongoose.Types.ObjectId.isValid(eventId)) {
      return res.status(400).json({ error: "Invalid event id" });
    }
    const event = await Event.findById(eventId);
    if (!event || event.isCancelled) {
      return res.status(404).json({ error: "Event not found" });
    }
    const { room, isMember, isAdmin } = await getRoomRole(event.roomId, myId);
    if (!room) return res.status(404).json({ error: "Room not found" });
    if (!isMember) return res.status(403).json({ error: "You are not a member of this room" });
    const isOwner = event.createdBy.toString() === myId.toString();
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ error: "Only the organizer or admins can cancel this event" });
    }
    event.isCancelled = true;
    await event.save();
    io.to(event.roomId.toString()).emit("eventDeleted", { eventId: event._id, roomId: event.roomId });
    res.status(200).json({ success: true, eventId: event._id });
  } catch (error) {
    console.error("Error in cancelEvent: ", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const rsvpEvent = async (req, res) => {
  try {
    const { eventId } = req.params;
    const { status } = req.body || {};
    const myId = req.user._id;
    if (!["going", "maybe", "declined"].includes(status)) {
      return res.status(400).json({ error: "Status must be going, maybe, or declined" });
    }
    if (!mongoose.Types.ObjectId.isValid(eventId)) {
      return res.status(400).json({ error: "Invalid event id" });
    }
    const event = await Event.findById(eventId);
    if (!event || event.isCancelled) {
      return res.status(404).json({ error: "Event not found" });
    }
    const { room, isMember } = await getRoomRole(event.roomId, myId);
    if (!room) return res.status(404).json({ error: "Room not found" });
    if (!isMember) return res.status(403).json({ error: "You are not a member of this room" });

    const existing = event.rsvps.find((r) => r.userId.toString() === myId.toString());
    if (existing) {
      existing.status = status;
      existing.at = new Date();
    } else {
      event.rsvps.push({ userId: myId, status });
    }
    await event.save();
    const populated = await populateEvent(Event.findById(event._id)).lean();
    io.to(event.roomId.toString()).emit("eventRsvp", { event: populated });
    res.status(200).json(populated);
  } catch (error) {
    console.error("Error in rsvpEvent: ", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};
