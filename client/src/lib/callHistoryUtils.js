export const formatCallDuration = (secs) => {
  if (!secs || secs <= 0) return "";
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
};

const callClock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const callDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

export const formatCallTimestamp = (d) => {
  try {
    const date = new Date(d);
    const now = new Date();
    if (date.toDateString() === now.toDateString()) {
      return callClock.format(date);
    }
    return callDate.format(date);
  } catch {
    return "";
  }
};

export const describeCallLog = (log, myId) => {
  const callerId = (log?.callerId?._id || log?.callerId)?.toString();
  const outgoing = Boolean(myId && callerId === myId.toString());
  const other = outgoing ? log?.receiverId : log?.callerId;
  const otherId = other?._id || other || null;
  const missed = log?.status === "missed" || log?.status === "rejected";

  let label = outgoing ? "Outgoing" : "Incoming";
  let kind = outgoing ? "outgoing" : "incoming";
  let tone = "text-emerald-500";

  if (log?.status === "missed") {
    label = "Missed";
    kind = "missed";
    tone = "text-rose-500 dark:text-rose-400";
  } else if (log?.status === "rejected") {
    label = outgoing ? "Declined" : "You declined";
    kind = "rejected";
    tone = "text-rose-500 dark:text-rose-400";
  } else if (log?.status === "cancelled") {
    label = "Cancelled";
    kind = "cancelled";
    tone = "text-theme-muted";
  }

  return {
    other,
    otherId,
    outgoing,
    missed,
    label,
    kind,
    tone,
  };
};

export const matchesCallFilter = (log, myId, filter = "all", query = "") => {
  const { other, missed } = describeCallLog(log, myId);
  if (filter === "missed" && !missed) return false;
  if (filter === "video" && log?.callType === "audio") return false;
  if (filter === "audio" && log?.callType !== "audio") return false;

  const trimmed = String(query || "").trim().toLowerCase();
  if (trimmed) {
    const name = String(other?.username || other?.name || "User").toLowerCase();
    if (!name.includes(trimmed)) return false;
  }
  return true;
};
