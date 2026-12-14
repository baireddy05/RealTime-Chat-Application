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
