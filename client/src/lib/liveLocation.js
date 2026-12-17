import { validPoint } from "../utils/location.js";

// One watcher per share. Keep the newest fix during the cooldown, including
// the final fix when the sender stops moving. Never overlap uploads.
export function watchLiveLocation({ gps, until, upload, status, finish }) {
  const controller = new AbortController();
  const { signal } = controller;
  let watchId, scheduled, pending, busy = false, next = 0;
  const expiry = setTimeout(() => finish("expired"), Math.max(0, until - Date.now()));

  function dispose() {
    controller.abort();
    clearTimeout(expiry);
    clearTimeout(scheduled);
    if (watchId != null) gps.clearWatch(watchId);
    watchId = null;
  }

  function schedule() {
    if (busy || !pending || signal.aborted) return;
    clearTimeout(scheduled);
    scheduled = setTimeout(push, Math.max(0, next - Date.now()));
  }

  async function push() {
    if (signal.aborted) return;
    if (Date.now() >= until) return finish("expired");
    const point = pending;
    pending = null;
    busy = true;
    next = Date.now() + 8000;
    const result = await upload(point, signal);
    if (signal.aborted) return;
    busy = false;
    if (result.expired) return finish("expired");
    if (!result.success) {
      pending ??= point;
      next = Date.now() + 15000;
      status("Reconnecting");
    } else {
      status("");
    }
    schedule();
  }

  try {
    watchId = gps.watchPosition(({ coords }) => {
      if (signal.aborted) return;
      const { latitude: lat, longitude: lng } = coords;
      if (!validPoint(lat, lng)) return status("Waiting for GPS");
      pending = { lat, lng };
      schedule();
    }, error => {
      if (signal.aborted) return;
      if (error.code === 1) finish("denied");
      else status("Waiting for GPS");
    }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  } catch {
    queueMicrotask(() => { if (!signal.aborted) finish("denied"); });
  }

  return dispose;
}
