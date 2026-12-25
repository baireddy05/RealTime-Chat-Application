/**
 * Safe localStorage wrappers that never crash the UI in private/quota-limited
 * contexts while logging a warning (key name only, never the stored value).
 */
export function safeStorageGet(key) {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(key);
  } catch (err) {
    console.warn(`[Storage] Failed to read "${key}":`, err?.message || err);
    return null;
  }
}

export function safeStorageSet(key, value) {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(key, value);
    return true;
  } catch (err) {
    console.warn(`[Storage] Failed to write "${key}":`, err?.message || err);
    return false;
  }
}

export function safeStorageRemove(key) {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.removeItem(key);
    return true;
  } catch (err) {
    console.warn(`[Storage] Failed to remove "${key}":`, err?.message || err);
    return false;
  }
}
