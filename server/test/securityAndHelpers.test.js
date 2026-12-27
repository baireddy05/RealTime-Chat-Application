import test from "node:test";
import assert from "node:assert/strict";
import { isSafeUrl } from "../src/lib/safeUrl.js";
import { getRoomRole, serializePublicRoom } from "../src/lib/roomRole.js";
import { previewForMessage, formatUpdateNotification } from "../src/lib/notify.js";

test("isSafeUrl allows public HTTP/HTTPS URLs on standard ports", () => {
  assert.equal(isSafeUrl("https://example.com/page"), true);
  assert.equal(isSafeUrl("http://example.org:80/file.pdf"), true);
  assert.equal(isSafeUrl("https://cdn.example.com:443/a.png"), true);
});

test("isSafeUrl blocks SSRF targets, private networks, non-standard ports, and unsafe schemes", () => {
  const blocked = [
    "http://localhost/admin",
    "http://api.localhost/status",
    "http://router.local/",
    "http://metadata.internal/",
    "http://127.0.0.1/secret",
    "http://0.0.0.0/",
    "http://10.0.0.5/",
    "http://172.16.0.1/",
    "http://192.168.1.10/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
    "https://example.com:8080/internal",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "not-a-url",
  ];
  for (const url of blocked) {
    assert.equal(isSafeUrl(url), false, `expected blocked: ${url}`);
  }
});

test("serializePublicRoom strips admin-only fields without mutating input", () => {
  const original = {
    _id: "room1",
    name: "Design",
    inviteCode: "SECRET123",
    joinRequests: [{ userId: "u1" }],
  };
  const safe = serializePublicRoom(original);
  assert.equal(safe.name, "Design");
  assert.equal("inviteCode" in safe, false);
  assert.equal("joinRequests" in safe, false);
  assert.equal(original.inviteCode, "SECRET123");
  assert.equal(original.joinRequests.length, 1);
  assert.equal(serializePublicRoom(null), null);
});

test("getRoomRole rejects missing or invalid room ids safely", async () => {
  for (const badId of [null, undefined, "", "not-an-object-id"]) {
    const res = await getRoomRole(badId, "507f1f77bcf86cd799439001");
    assert.deepEqual(res, { room: null, isMember: false, isAdmin: false, isCreator: false });
  }
});

test("previewForMessage distinguishes stickers, GIFs, and photos accurately", () => {
  assert.equal(previewForMessage({ image: "https://res.cloudinary.com/demo/image/upload/pic.jpg" }), "📷 Photo");
  assert.equal(previewForMessage({ image: "https://media.giphy.com/media/abc/giphy.gif" }), "🎞️ GIF");
  assert.equal(previewForMessage({ image: "https://media.tenor.com/xyz/cool" }), "🎞️ GIF");
  assert.equal(previewForMessage({ image: "data:image/gif;base64,R0lGODlh" }), "🎞️ GIF");
  assert.equal(previewForMessage({ image: "https://media.giphy.com/media/abc/giphy.gif", isSticker: true }), "⭐ Sticker");
  assert.equal(previewForMessage({ image: "https://media.giphy.com/media/abc/stickers/wave.gif" }), "⭐ Sticker");
  assert.equal(previewForMessage({ image: "https://media.giphy.com/media/abc/giphy.gif", text: "Look at this" }), "Look at this");
  assert.equal(previewForMessage({ isSticker: true }), "⭐ Sticker");
});

test("formatUpdateNotification picks newest artifact and formats safe push metadata", () => {
  assert.equal(formatUpdateNotification({}), null);

  const apkNotif = formatUpdateNotification({
    web: { version: "2.4.13.28", size: 1401882, publishedAt: "2026-12-27T17:29:00Z" },
    apk: { versionName: "2.4.14", versionCode: 254, size: 3427131, notes: "Faster & smaller", publishedAt: "2026-12-27T17:42:00Z" },
  });
  assert.equal(apkNotif.title, "Pulse Chat Update v2.4.14");
  assert.match(apkNotif.body, /App update \(3\.27 MB\): Faster & smaller/);
  assert.equal(apkNotif.data.type, "update");
  assert.equal(apkNotif.data.updateKind, "apk");
  assert.equal(apkNotif.data.chatId, "app_updates");

  const webNotif = formatUpdateNotification({
    web: { version: "2.4.14.1", size: 1400000, notes: "x".repeat(200), publishedAt: "2026-12-28T00:00:00Z" },
    apk: { versionName: "2.4.14", versionCode: 254, size: 3427131, publishedAt: "2026-12-27T17:42:00Z" },
  });
  assert.equal(webNotif.title, "Pulse Chat Update v2.4.14.1");
  assert.equal(webNotif.data.updateKind, "web");
  assert.ok(webNotif.body.length <= 140);
  assert.ok(webNotif.body.endsWith("…"));
});
