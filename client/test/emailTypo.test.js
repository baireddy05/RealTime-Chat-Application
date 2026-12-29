import test from "node:test";
import assert from "node:assert/strict";
import { suggestEmailCorrection } from "../src/lib/emailTypo.js";

test("suggestEmailCorrection flags common provider typos without mutating local part", () => {
  assert.equal(suggestEmailCorrection("Alice@gmial.com"), "Alice@gmail.com");
  assert.equal(suggestEmailCorrection("bob@yaho.com"), "bob@yahoo.com");
  assert.equal(suggestEmailCorrection("carol@hotmal.com"), "carol@hotmail.com");
  assert.equal(suggestEmailCorrection("dan@outlok.com"), "dan@outlook.com");
  assert.equal(suggestEmailCorrection("eve@iclould.com"), "eve@icloud.com");
  assert.equal(suggestEmailCorrection("frank@gmail.co"), "frank@gmail.com");
});

test("suggestEmailCorrection returns null for valid or unknown domains", () => {
  assert.equal(suggestEmailCorrection("alice@gmail.com"), null);
  assert.equal(suggestEmailCorrection("bob@customcompany.io"), null);
  assert.equal(suggestEmailCorrection("not-an-email"), null);
  assert.equal(suggestEmailCorrection(""), null);
  assert.equal(suggestEmailCorrection(null), null);
});
