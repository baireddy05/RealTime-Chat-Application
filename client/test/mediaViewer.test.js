import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGallery, mediaItem, fitMedia } from "../src/lib/mediaViewer.js";

test("gallery uses message identity, preserves attachment types, and excludes private media", () => {
  const messages = [
    { _id: "a", image: "/lake.jpg" },
    { _id: "b", image: "/lake.jpg" },
    { _id: "s", image: "/cat.webp", isSticker: true },
    { _id: "v", videoNote: "/note.webm" },
    { _id: "g", image: "data:image/gif;base64,AA==" },
    { _id: "d", file: { name: "movie.mp4", fileType: "video/mp4", url: "/api/upload/file/abc" } },
    { _id: "pdf", file: { name: "file.pdf", url: "/file.pdf" } },
    { _id: "gone", image: "/deleted.png", isDeleted: true },
    { _id: "once", image: "/lake.jpg", viewOnce: true },
    { _id: "whisper", image: "/hidden.jpg", isWhisper: true },
  ];
  const gallery = buildGallery(messages, messages[1]);
  assert.deepEqual(gallery.map(item => item.kind), ["photo", "photo", "sticker", "video", "gif", "video"]);
  assert.equal(gallery[1].id, "b");
  assert.equal(gallery.at(-1).name, "movie.mp4");
  for (const privateMessage of messages.slice(-2)) {
    const isolated = buildGallery(messages, privateMessage);
    assert.equal(isolated.length, 1);
    assert.equal(isolated[0].private, true);
  }
});

test("downloads retain their extension and invalid sources never become links", () => {
  assert.match(mediaItem({ image: "https://example.org/clip.gif?foo=42" }).name, /\.gif$/);
  assert.match(mediaItem({ image: "data:image/webp;base64,AA==" }).name, /\.webp$/);
  assert.equal(mediaItem({ file: { url: 42 } }), null);
  assert.equal(mediaItem({ image: "https://example.org/api/upload/file/bad/route" }), null);
  assert.equal(mediaItem({ image: "javascript:alert(0)" }), null);
  assert.equal(mediaItem({ image: "data:text/html,test" }), null);
  assert.equal(mediaItem({ file: { url: "/foo.mp4", fileType: "video/mp4" } }).kind, "video");
});

test("rotating a landscape image into a short viewport still fits the whole photo", () => {
  assert.deepEqual(fitMedia(1600, 800, 800, 400, 0), { width: 800, height: 400 });
  assert.deepEqual(fitMedia(1600, 800, 800, 400, 90), { width: 400, height: 200 });
});

test("gallery includes encrypted media messages (image, GIF, sticker, video note, video file) and preserves selected blob URL", () => {
  const encPhoto = {
    _id: "e1",
    text: "[e2ee2]:",
    decryptedText: "",
    decryptedMedia: { kind: "image", fileId: "6b33e08a", key: "k1", iv: "i1", mime: "image/png", name: "shot.png" },
  };
  const encGif = {
    _id: "e2",
    text: "[e2ee2]:",
    decryptedText: "",
    decryptedMedia: { kind: "gif", fileId: "6b33e08b", key: "k2", iv: "i2", mime: "image/gif", name: "clip.gif" },
  };
  const encSticker = {
    _id: "e3",
    text: "[e2ee2]:",
    decryptedText: "",
    decryptedMedia: { kind: "sticker", fileId: "6b33e08c", key: "k3", iv: "i3", mime: "image/webp", isSticker: true },
  };
  const encDoc = {
    _id: "e4",
    text: "[e2ee2]:",
    decryptedText: "",
    decryptedMedia: { kind: "file", fileId: "6b33e08d", key: "k4", iv: "i4", mime: "application/pdf", name: "doc.pdf" },
  };
  const encAudio = {
    _id: "e5",
    text: "[e2ee2]:",
    decryptedText: "",
    decryptedMedia: { kind: "audio", fileId: "6b33e08e", key: "k5", iv: "i5", mime: "audio/webm" },
  };
  const selectedPhoto = { ...encPhoto, image: "blob:https://app/decrypted-e1" };
  const gallery = buildGallery([encPhoto, encGif, encSticker, encDoc, encAudio], selectedPhoto);
  assert.deepEqual(gallery.map(item => item.kind), ["photo", "gif", "sticker"]);
  assert.equal(gallery[0].id, "e1");
  assert.equal(gallery[0].url, "blob:https://app/decrypted-e1");
  assert.equal(gallery[0].uploadId, undefined);
  assert.equal(gallery[0].name, "shot.png");
  assert.equal(gallery[1].encryptedMedia.fileId, "6b33e08b");
  assert.equal(gallery[1].uploadId, undefined);
  assert.equal(gallery[1].name, "clip.gif");
});
