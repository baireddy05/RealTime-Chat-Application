import assert from "node:assert/strict";
import test from "node:test";
import { isNewerBundle } from "../src/lib/updateVersion.js";

test("a stale manifest cannot downgrade the APK, active bundle or staged update", () => {
  assert.equal(isNewerBundle("2.4.5.8", "2.4.6"), false);
  assert.equal(isNewerBundle("2.4.6.0", "2.4.6"), false);
  assert.equal(isNewerBundle("2.4.6.1", "2.4.6", "2.4.6.2"), false);
  assert.equal(isNewerBundle("2.4.6.9", "2.4.6", null, "2.4.6.10"), false);
  assert.equal(isNewerBundle("2.4.6.10", "2.4.6", "2.4.6.9"), true);
  assert.equal(isNewerBundle("2.5.0", "2.4.6", "2.4.6.10"), true);
  assert.equal(isNewerBundle("2.5.bad", "2.4.6"), false);
});
