import test from "node:test";
import assert from "node:assert/strict";
import { parseValidDate, formatSafeTime, formatSafeDate, formatSafeDateTime } from "../src/lib/formatDate.js";

test("parseValidDate handles valid dates and rejects corrupt/missing values", () => {
  assert.ok(parseValidDate("2026-12-29T10:30:00.000Z") instanceof Date);
  assert.ok(parseValidDate(1700000000000) instanceof Date);
  assert.equal(parseValidDate(null), null);
  assert.equal(parseValidDate(undefined), null);
  assert.equal(parseValidDate(""), null);
  assert.equal(parseValidDate("not-a-date"), null);
  assert.equal(parseValidDate(NaN), null);
  assert.equal(parseValidDate({}), null);
});

test("formatSafeTime/Date/DateTime never return Invalid Date", () => {
  const iso = "2026-12-29T10:30:00.000Z";
  for (const fn of [formatSafeTime, formatSafeDate, formatSafeDateTime]) {
    const out = fn(iso);
    assert.ok(typeof out === "string" && out.length > 0);
    assert.equal(out.includes("Invalid Date"), false);
  }
  for (const bad of [null, undefined, "", "not-a-date", NaN, {}]) {
    assert.equal(formatSafeTime(bad), "");
    assert.equal(formatSafeDate(bad, undefined, "—"), "—");
    assert.equal(formatSafeDateTime(bad, undefined, "—"), "—");
  }
});
