import { io } from "./socket.js";
import { serializePublicRoom } from "./roomRole.js";

// Scoped group fan-out: room events go to the socket.io room plus every
// affected user's personal room — never a global broadcast.
export const emitRoomUpdated = (room, extraUserIds = []) => {
  const roomId = (room?._id || room)?.toString();
  if (!roomId) return;
  const publicRoom = serializePublicRoom(room);
  io.to(roomId).emit("roomUpdated", publicRoom);
  const ids = new Set([
    ...((room.members || []).map((m) => (m?._id || m)?.toString())),
    ...(extraUserIds || []).map((id) => id?.toString()),
  ]);
  ids.forEach((id) => {
    if (id) io.to(id).emit("roomUpdated", publicRoom);
  });
};
