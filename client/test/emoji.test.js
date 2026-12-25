import assert from "node:assert/strict";
import test from "node:test";
import {
  APPLE_EMOJI_BASE,
  getAppleEmojiUrl,
  hasEmoji,
  isOnlyEmojis,
  normalizeAppleCodepoint,
  parseEmojiToComposerHtml,
  parseEmojiToHtml,
} from "../src/lib/emoji.js";

test("normalizeAppleCodepoint restores required fe0f variation selectors and respects skin tones", () => {
  assert.equal(normalizeAppleCodepoint("1f600"), "1f600");
  assert.equal(normalizeAppleCodepoint("2764"), "2764-fe0f");
  assert.equal(normalizeAppleCodepoint("2764-fe0f"), "2764-fe0f");
  assert.equal(normalizeAppleCodepoint("270b"), "270b");
  assert.equal(normalizeAppleCodepoint("270b-fe0f"), "270b");
  assert.equal(normalizeAppleCodepoint("270c"), "270c-fe0f");
  assert.equal(normalizeAppleCodepoint("270c-1f3fb"), "270c-1f3fb");
  assert.equal(normalizeAppleCodepoint("0031-20e3"), "0031-fe0f-20e3");
  assert.equal(normalizeAppleCodepoint("31-20e3"), "0031-fe0f-20e3");
  assert.equal(normalizeAppleCodepoint("a9"), "00a9-fe0f");
  assert.equal(normalizeAppleCodepoint("00a9"), "00a9-fe0f");
  assert.equal(normalizeAppleCodepoint("1f3cb-200d-2640"), "1f3cb-fe0f-200d-2640-fe0f");
  assert.equal(normalizeAppleCodepoint("1f3cb-1f3fd-200d-2640-fe0f"), "1f3cb-1f3fd-200d-2640-fe0f");
  assert.equal(normalizeAppleCodepoint(""), "");
});

test("getAppleEmojiUrl returns pinned emoji-datasource-apple PNG URL", () => {
  assert.equal(getAppleEmojiUrl("1f525"), `${APPLE_EMOJI_BASE}1f525.png`);
  assert.equal(getAppleEmojiUrl("2764"), `${APPLE_EMOJI_BASE}2764-fe0f.png`);
  assert.equal(getAppleEmojiUrl("2600"), `${APPLE_EMOJI_BASE}2600-fe0f.png`);
  assert.equal(getAppleEmojiUrl(""), "");
});

test("parseEmojiToHtml outputs Apple PNG images with CSP-safe fallback metadata and escapes HTML", () => {
  const heartHtml = parseEmojiToHtml("❤️");
  assert.match(heartHtml, new RegExp(`src="${APPLE_EMOJI_BASE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}2764-fe0f\\.png"`));
  assert.match(heartHtml, /data-twemoji-id="2764"/);
  assert.match(heartHtml, /decoding="async"/);
  assert.doesNotMatch(heartHtml, /onerror=/i);

  const mixedHtml = parseEmojiToHtml("<script>alert(1)</script> 🔥");
  assert.match(mixedHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(mixedHtml, /1f525\.png/);
  assert.doesNotMatch(mixedHtml, /<script>/);

  assert.equal(parseEmojiToHtml("plain text"), "plain text");
  assert.equal(parseEmojiToHtml(""), "");
});

test("isOnlyEmojis handles standalone, combined, ZWJ, variation selector, and unsafe strings", () => {
  assert.equal(isOnlyEmojis("😂"), true);
  assert.equal(isOnlyEmojis("❤️"), true);
  assert.equal(isOnlyEmojis("🔥 🚀 💯"), true);
  assert.equal(isOnlyEmojis("👨‍👩‍👧‍👦"), true);
  assert.equal(isOnlyEmojis("✌️"), true);
  assert.equal(isOnlyEmojis("✌🏻"), true);
  assert.equal(isOnlyEmojis("🏋️‍♀️"), true);
  assert.equal(isOnlyEmojis("🏋🏻‍♀️"), true);
  assert.equal(isOnlyEmojis("©️"), true);
  assert.equal(isOnlyEmojis("1️⃣"), true);
  assert.equal(isOnlyEmojis("\uFE0F"), false);
  assert.match(parseEmojiToHtml("1️⃣"), /0031-fe0f-20e3\.png/);
  assert.match(parseEmojiToHtml("✌️"), /270c-fe0f\.png/);
  assert.match(parseEmojiToHtml("✌🏻"), /270c-1f3fb\.png/);
  assert.match(parseEmojiToHtml("🏋️‍♀️"), /1f3cb-fe0f-200d-2640-fe0f\.png/);
  assert.match(parseEmojiToHtml("©️"), /00a9-fe0f\.png/);
  assert.equal(isOnlyEmojis("hello 👋"), false);
  assert.equal(isOnlyEmojis("hello"), false);
  assert.equal(isOnlyEmojis("   "), false);
  assert.equal(isOnlyEmojis(""), false);
  assert.equal(isOnlyEmojis("<img>"), false);
});

test("hasEmoji and parseEmojiToComposerHtml support composer mirror slots safely", () => {
  assert.equal(hasEmoji(""), false);
  assert.equal(hasEmoji("hello world!"), false);
  assert.equal(hasEmoji("😄"), true);
  assert.equal(hasEmoji("hi ✌️"), true);
  assert.equal(hasEmoji("❤️"), true);

  const html = parseEmojiToComposerHtml("Hi <b>😄</b> ✌️", (raw) => (raw === "😄" ? 21.5 : 20.25));
  assert.match(html, /&lt;b&gt;/);
  assert.match(html, /<span class="composer-emoji-slot" style="width:21\.50px"><img class="emoji"[^>]+1f604\.png"[^>]*\/><\/span>/);
  assert.match(html, /<span class="composer-emoji-slot" style="width:20\.25px"><img class="emoji"[^>]+270c-fe0f\.png"[^>]*\/><\/span>/);
  assert.doesNotMatch(html, /data-slot-w=/);
  assert.equal(html.endsWith("\u200b"), true);
  assert.equal(parseEmojiToComposerHtml("", () => 20), "");
});
