import assert from "node:assert/strict";
import test from "node:test";
import { isOriginAllowed } from "../src/lib/corsConfig.js";

test("credentialed origins allow the app, configured previews and local devices only", () => {
  const original = process.env.CLIENT_URL;
  try {
    process.env.CLIENT_URL = "https://example.org, https://preview.vercel.app/";
    for (const origin of ["https://pulsechatmessenger.vercel.app", "https://preview.vercel.app",
      "http://192.168.1.42:5173", "http://localhost:5173", "capacitor://localhost"]) {
      assert.equal(isOriginAllowed(origin), true, origin);
    }
    for (const origin of ["https://unrelated.vercel.app", "http://10.attacker.example",
      "http://192.168.1.1.example.org", "http://localhost:1234@example.org"]) {
      assert.equal(isOriginAllowed(origin), false, origin);
    }
  } finally {
    if (original === undefined) delete process.env.CLIENT_URL;
    else process.env.CLIENT_URL = original;
  }
});
