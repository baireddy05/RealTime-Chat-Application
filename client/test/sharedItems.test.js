import test from "node:test";
import assert from "node:assert/strict";
import { collectSharedItems } from "../src/lib/sharedItems.js";

test("collectSharedItems groups media, docs, and deduplicated safe links newest first", () => {
  const messages = [
    {
      _id: "m1",
      createdAt: "2026-12-01T10:00:00Z",
      image: "https://cdn.example.com/a.jpg",
      text: "Check https://example.com/one and javascript:alert(1)",
    },
    {
      _id: "m2",
      createdAt: "2026-12-02T10:00:00Z",
      viewOnce: true,
      image: "https://cdn.example.com/secret.jpg",
    },
    {
      _id: "m3",
      createdAt: "2026-12-03T10:00:00Z",
      isDeleted: true,
      image: "https://cdn.example.com/deleted.jpg",
      text: "https://deleted.example.com",
    },
    {
      _id: "m4",
      createdAt: "2026-12-04T10:00:00Z",
      file: { name: "report.pdf", size: 2048, url: "https://cdn.example.com/report.pdf" },
    },
    {
      _id: "m5",
      createdAt: "2026-12-05T10:00:00Z",
      decryptedText: "See https://www.example.com/two and https://example.com/one.",
    },
  ];

  const { media, docs, links } = collectSharedItems(messages);
  assert.equal(media.length, 1);
  assert.equal(media[0].id, "m1");
  assert.equal(docs.length, 1);
  assert.equal(docs[0].name, "report.pdf");
  assert.deepEqual(
    links.map((l) => l.url),
    ["https://www.example.com/two", "https://example.com/one"]
  );
  assert.equal(links[0].host, "example.com");
});
