import test from "node:test";
import assert from "node:assert/strict";
import {
  clearPendingDisconnectTimer,
  setPendingDisconnectTimer,
  clearAllPendingDisconnectTimers,
} from "../src/lib/socket.js";

test("dual-disconnect timers track each participant independently", () => {
  const pending = { disconnectTimers: new Map() };
  const fired = [];
  const fakeTimers = new Map();
  let seq = 1;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;

  globalThis.setTimeout = (fn) => {
    const id = seq++;
    fakeTimers.set(id, fn);
    return id;
  };
  globalThis.clearTimeout = (id) => {
    fakeTimers.delete(id);
  };

  try {
    setPendingDisconnectTimer(pending, "userA", () => fired.push("A"), 8000);
    setPendingDisconnectTimer(pending, "userB", () => fired.push("B"), 8000);
    assert.equal(pending.disconnectTimers.size, 2);

    // User B reconnects: only B's timer clears; A's must still fire.
    clearPendingDisconnectTimer(pending, "userB");
    assert.equal(pending.disconnectTimers.size, 1);

    for (const [id, fn] of [...fakeTimers.entries()]) {
      fakeTimers.delete(id);
      fn();
    }
    assert.deepEqual(fired, ["A"]);

    // Cleanup clears all remaining timers
    setPendingDisconnectTimer(pending, "userA", () => fired.push("A2"), 8000);
    setPendingDisconnectTimer(pending, "userB", () => fired.push("B2"), 8000);
    clearAllPendingDisconnectTimers(pending);
    assert.equal(pending.disconnectTimers.size, 0);
    assert.equal(fakeTimers.size, 0);
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }
});
