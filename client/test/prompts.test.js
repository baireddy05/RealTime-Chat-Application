import { test } from "node:test";
import assert from "node:assert/strict";
import { answerPrompt, confirmAction, requestReport, showNotice, usePrompts } from "../src/lib/prompts.js";

test("an incoming notice cannot replace a confirmation or inherit its answer", async () => {
  const confirmation = confirmAction("Delete this list?", "Delete list");
  const first = usePrompts.getState()[0];
  const notice = showNotice("Download failed");
  assert.equal(usePrompts.getState()[0], first);
  answerPrompt(first);
  assert.equal(await confirmation, null);
  const second = usePrompts.getState()[0];
  answerPrompt(first, true);
  assert.equal(usePrompts.getState()[0], second);
  answerPrompt(second, true);
  assert.equal(await notice, true);
  assert.equal(usePrompts.getState().length, 0);
});

test("canceling a report is distinct from submitting without an optional reason", async () => {
  const canceled = requestReport("Ava");
  answerPrompt(usePrompts.getState()[0]);
  assert.equal(await canceled, null);
  const submitted = requestReport("Ava");
  answerPrompt(usePrompts.getState()[0], "");
  assert.equal(await submitted, "");
});
