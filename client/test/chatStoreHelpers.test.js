import assert from "node:assert/strict";
import test from "node:test";
import { sendKeyFor, storyTime } from "../src/lib/chatStoreHelpers.js";
import { safeStorageGet, safeStorageRemove, safeStorageSet } from "../src/lib/storage.js";

test("sendKeyFor and storyTime format keys and times safely", () => {
  assert.equal(sendKeyFor({ type: "user", id: "123" }), "sending:user:123");
  assert.equal(sendKeyFor({ type: "room", id: "abc" }), "sending:room:abc");
  assert.equal(storyTime("invalid-date"), "");
  assert.ok(storyTime("2026-12-25T10:30:00Z").length > 0);
});

test("safeStorage helpers round-trip values and warn cleanly on storage errors", () => {
  const prev = globalThis.localStorage;
  const warnings = [];
  const prevWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));

  try {
    const map = new Map();
    globalThis.localStorage = {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
    };
    assert.equal(safeStorageSet("pulse-test", "secret-val"), true);
    assert.equal(safeStorageGet("pulse-test"), "secret-val");
    assert.equal(safeStorageRemove("pulse-test"), true);
    assert.equal(safeStorageGet("pulse-test"), null);
    assert.equal(warnings.length, 0);

    globalThis.localStorage = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("quota"); },
      removeItem: () => { throw new Error("blocked"); },
    };
    assert.equal(safeStorageGet("pulse-token"), null);
    assert.equal(safeStorageSet("pulse-token", "do-not-leak-this"), false);
    assert.equal(safeStorageRemove("pulse-token"), false);
    assert.equal(warnings.length, 3);
    // Ensure stored secret values are never logged in warnings.
    assert.ok(warnings.every((w) => !w.includes("do-not-leak-this")));
  } finally {
    console.warn = prevWarn;
    if (prev === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prev;
  }
});
