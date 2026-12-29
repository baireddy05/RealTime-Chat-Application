import test from "node:test";
import assert from "node:assert/strict";
import { shouldReportClientError, resetClientErrorReporterForTest } from "../src/lib/errorReporter.js";

test("shouldReportClientError deduplicates, ignores noisy errors, and enforces session cap", () => {
  resetClientErrorReporterForTest();
  assert.equal(shouldReportClientError(""), false);
  assert.equal(shouldReportClientError("ResizeObserver loop limit exceeded"), false);
  assert.equal(shouldReportClientError("Script error."), false);
  assert.equal(shouldReportClientError("AbortError: cancelled"), false);

  assert.equal(shouldReportClientError("TypeError: boom 1"), true);
  assert.equal(shouldReportClientError("TypeError: boom 1"), false);
  assert.equal(shouldReportClientError("TypeError: boom 2"), true);
  assert.equal(shouldReportClientError("TypeError: boom 3"), true);
  assert.equal(shouldReportClientError("TypeError: boom 4"), true);
  assert.equal(shouldReportClientError("TypeError: boom 5"), true);
  assert.equal(shouldReportClientError("TypeError: boom 6"), false);
});
