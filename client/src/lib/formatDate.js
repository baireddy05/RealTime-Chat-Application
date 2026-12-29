export function parseValidDate(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return null;
  if (typeof value === "object" && !(value instanceof Date)) return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatSafeTime(value, options = { hour: "2-digit", minute: "2-digit" }, fallback = "") {
  const date = parseValidDate(value);
  if (!date) return fallback;
  try {
    return date.toLocaleTimeString([], options);
  } catch {
    return fallback;
  }
}

export function formatSafeDate(value, options = { month: "short", day: "numeric" }, fallback = "") {
  const date = parseValidDate(value);
  if (!date) return fallback;
  try {
    return date.toLocaleDateString([], options);
  } catch {
    return fallback;
  }
}

export function formatSafeDateTime(
  value,
  options = { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" },
  fallback = ""
) {
  const date = parseValidDate(value);
  if (!date) return fallback;
  try {
    return date.toLocaleString([], options);
  } catch {
    return fallback;
  }
}
