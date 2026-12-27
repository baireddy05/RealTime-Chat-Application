import twemoji from "@twemoji/api";

export const APPLE_EMOJI_VERSION = "16.0.0";
export const APPLE_EMOJI_BASE = `https://cdn.jsdelivr.net/npm/emoji-datasource-apple@${APPLE_EMOJI_VERSION}/img/apple/64/`;
export const TWEMOJI_FALLBACK_BASE = "https://cdn.jsdelivr.net/gh/jdecked/twemoji@17.0.3/assets/svg/";

export const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

const PREWARM_EMOJIS = [
  "😀", "😂", "😍", "🔥", "👍", "❤️", "🎉", "🚀",
  "💯", "👏", "✨", "🤔", "🥳", "😎", "🙌", "🙏",
  "💪", "👀", "⭐", "💡", "☕", "🍕", "🎈", "✅",
  "😮", "😢", "👋", "🔒", "🎤", "📎", "📍", "📊",
];

// Codepoints that carry a mandatory `-fe0f` segment in `emoji-datasource-apple@16.0.0`
// filenames (unless immediately followed by a skin-tone modifier 1f3fb–1f3ff).
// Verified against all 3,786 entries (base + skin variations) in emoji.json with 0 mismatches.
const APPLE_FE0F_CODEPOINTS = new Set([
  "0023", "002a", "0030", "0031", "0032", "0033", "0034", "0035", "0036", "0037", "0038", "0039",
  "00a9", "00ae", "1f170", "1f171", "1f17e", "1f17f", "1f202", "1f237", "1f321", "1f324", "1f325",
  "1f326", "1f327", "1f328", "1f329", "1f32a", "1f32b", "1f32c", "1f336", "1f37d", "1f396", "1f397",
  "1f399", "1f39a", "1f39b", "1f39e", "1f39f", "1f3cb", "1f3cc", "1f3cd", "1f3ce", "1f3d4", "1f3d5",
  "1f3d6", "1f3d7", "1f3d8", "1f3d9", "1f3da", "1f3db", "1f3dc", "1f3dd", "1f3de", "1f3df", "1f3f3",
  "1f3f5", "1f3f7", "1f43f", "1f441", "1f4fd", "1f549", "1f54a", "1f56f", "1f570", "1f573", "1f574",
  "1f575", "1f576", "1f577", "1f578", "1f579", "1f587", "1f58a", "1f58b", "1f58c", "1f58d", "1f590",
  "1f5a5", "1f5a8", "1f5b1", "1f5b2", "1f5bc", "1f5c2", "1f5c3", "1f5c4", "1f5d1", "1f5d2", "1f5d3",
  "1f5dc", "1f5dd", "1f5de", "1f5e1", "1f5e3", "1f5e8", "1f5ef", "1f5f3", "1f5fa", "1f6cb", "1f6cd",
  "1f6ce", "1f6cf", "1f6e0", "1f6e1", "1f6e2", "1f6e3", "1f6e4", "1f6e5", "1f6e9", "1f6f0", "1f6f3",
  "203c", "2049", "2122", "2139", "2194", "2195", "2196", "2197", "2198", "2199", "21a9", "21aa",
  "2328", "23cf", "23ed", "23ee", "23ef", "23f1", "23f2", "23f8", "23f9", "23fa", "24c2", "25aa",
  "25ab", "25b6", "25c0", "25fb", "25fc", "2600", "2601", "2602", "2603", "2604", "260e", "2611",
  "2618", "261d", "2620", "2622", "2623", "2626", "262a", "262e", "262f", "2638", "2639", "263a",
  "2640", "2642", "265f", "2660", "2663", "2665", "2666", "2668", "267b", "267e", "2692", "2694",
  "2695", "2696", "2697", "2699", "269b", "269c", "26a0", "26a7", "26b0", "26b1", "26c8", "26cf",
  "26d1", "26d3", "26e9", "26f0", "26f1", "26f4", "26f7", "26f8", "26f9", "2702", "2708", "2709",
  "270c", "270d", "270f", "2712", "2714", "2716", "271d", "2721", "2733", "2734", "2744", "2747",
  "2763", "2764", "27a1", "2934", "2935", "2b05", "2b06", "2b07", "3030", "303d", "3297", "3299",
]);

// Workaround for an upstream @twemoji/api@17.0.3 regex bug that drops these 10
// non-ZWJ emojis (with optional FE0F or skin tone). Negative lookahead lets ZWJ
// sequences (e.g. woman weightlifting) go through twemoji.parse normally.
const PATCHED_EMOJI_RE =
  /((?:\u{1F3CB}|\u{1F3CC}|\u{1F574}|\u{1F575}|\u{1F590}|\u{261D}|\u{26F7}|\u{26F9}|\u{270C}|\u{270D})(?:(?:[\u{1F3FB}-\u{1F3FF}]|\uFE0F)(?!\u200D)|(?!(?:[\u{1F3FB}-\u{1F3FF}]|\uFE0F|\u200D))))/gu;

const isSkinToneModifier = (cp) => cp.length === 5 && cp >= "1f3fb" && cp <= "1f3ff";

/**
 * Normalizes a hyphen-separated hex emoji codepoint to match
 * `emoji-datasource-apple@16.0.0` image filenames.
 */
export function normalizeAppleCodepoint(code) {
  if (!code) return "";
  const parts = String(code)
    .toLowerCase()
    .split("-")
    .filter((cp) => cp && cp !== "fe0f")
    .map((cp) => cp.padStart(4, "0"));
  const normalized = [];
  for (let i = 0; i < parts.length; i++) {
    const cp = parts[i];
    normalized.push(cp);
    if (APPLE_FE0F_CODEPOINTS.has(cp) && !isSkinToneModifier(parts[i + 1] || "")) {
      normalized.push("fe0f");
    }
  }
  return normalized.join("-");
}

/**
 * Builds the pinned Apple/WhatsApp-style emoji PNG URL (shared with EmojiPicker).
 */
export function getAppleEmojiUrl(unified) {
  const canonical = normalizeAppleCodepoint(unified);
  return canonical ? `${APPLE_EMOJI_BASE}${canonical}.png` : "";
}

const APPLE_PARSE_OPTIONS = {
  callback: (iconId) => getAppleEmojiUrl(iconId),
  attributes: (_rawText, iconId) => ({
    decoding: "async",
    "data-twemoji-id": iconId,
  }),
};

function renderEmojiImg(rawText, iconId, slotWidthPx = 0) {
  const src = getAppleEmojiUrl(iconId);
  const img = `<img class="emoji" draggable="false" alt="${rawText}" src="${src}" decoding="async" data-twemoji-id="${iconId}"/>`;
  if (slotWidthPx > 0 && Number.isFinite(slotWidthPx)) {
    return `<span class="composer-emoji-slot" style="width:${slotWidthPx.toFixed(2)}px">${img}</span>`;
  }
  return img;
}

function renderPatchedEmojiImg(rawText, measureWidth) {
  const rawCode = twemoji.convert.toCodePoint(rawText.replace(/\uFE0F/g, ""));
  const width = measureWidth ? measureWidth(rawText) : 0;
  return renderEmojiImg(rawText, rawCode, width);
}

// Fast check for whether text contains any emoji that needs image rendering.
const NON_ASCII_RE = /[^\x20-\x7E\r\n\t]/;
export function hasEmoji(str) {
  if (!str || !NON_ASCII_RE.test(str)) return false;
  PATCHED_EMOJI_RE.lastIndex = 0;
  if (PATCHED_EMOJI_RE.test(str)) return true;
  return twemoji.test(str);
}

// CSP-safe capture-phase fallback for any emoji PNG that fails to load:
// 1. Try Twemoji SVG once (covers brand-new Emoji 17.0 codepoints not yet in Apple 16.0).
// 2. Fall back to the native Unicode glyph if offline or blocked.
let fallbackListenerInstalled = false;
function installEmojiFallbackListener() {
  if (fallbackListenerInstalled || typeof document === "undefined") return;
  fallbackListenerInstalled = true;
  document.addEventListener(
    "error",
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLImageElement) || !target.classList.contains("emoji")) return;
      const fallbackId = target.dataset.twemojiId;
      if (fallbackId) {
        delete target.dataset.twemojiId;
        if (/^[0-9a-f-]+$/i.test(fallbackId)) {
          target.src = `${TWEMOJI_FALLBACK_BASE}${fallbackId.toLowerCase()}.svg`;
          return;
        }
      }
      if (target.parentNode) {
        target.parentNode.replaceChild(document.createTextNode(target.alt || ""), target);
      }
    },
    true
  );
}

installEmojiFallbackListener();

let prewarmScheduled = false;
/**
 * Lazily warms the service-worker emoji cache during idle time so common
 * emojis and quick reactions appear instantaneously (including offline).
 */
export function prewarmCommonEmojis() {
  if (prewarmScheduled || typeof window === "undefined" || typeof fetch !== "function") return;
  if (typeof navigator !== "undefined") {
    if (navigator.onLine === false || navigator.connection?.saveData) return;
  }
  prewarmScheduled = true;
  const run = () => {
    const seen = new Set();
    for (const emoji of PREWARM_EMOJIS) {
      const html = parseEmojiToHtml(emoji, true);
      const match = html.match(/src="([^"]+)"/);
      const url = match?.[1];
      if (!url || seen.has(url)) continue;
      seen.add(url);
      fetch(url, { mode: "cors", credentials: "omit" }).catch(() => {});
    }
  };
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(run, { timeout: 4000 });
  } else {
    window.setTimeout(run, 2500);
  }
}

/**
 * Escapes HTML characters to prevent XSS before parsing emojis
 */
export function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/**
 * Parses any string into safe HTML with glossy Apple/WhatsApp-style emoji images
 */
export function parseEmojiToHtml(str, escape = true) {
  if (!str) return "";
  const safeStr = escape ? escapeHtml(str) : str;
  return safeStr
    .split(PATCHED_EMOJI_RE)
    .map((part, idx) =>
      idx % 2 === 1 ? renderPatchedEmojiImg(part) : twemoji.parse(part, APPLE_PARSE_OPTIONS)
    )
    .join("");
}

/**
 * Parses composer draft text into safe HTML for the synchronized textarea mirror
 * overlay, locking each emoji inside a slot matching its OS glyph advance width
 * so the native textarea caret stays perfectly aligned.
 */
export function parseEmojiToComposerHtml(str, measureWidth) {
  if (!str) return "";
  const safeStr = escapeHtml(str);
  const options = {
    callback: (iconId) => getAppleEmojiUrl(iconId),
    attributes: (rawText, iconId) => ({
      decoding: "async",
      "data-twemoji-id": iconId,
      "data-slot-w": String(measureWidth ? measureWidth(rawText) : 0),
    }),
  };
  const parsed = safeStr
    .split(PATCHED_EMOJI_RE)
    .map((part, idx) => {
      if (idx % 2 === 1) return renderPatchedEmojiImg(part, measureWidth);
      const chunk = twemoji.parse(part, options);
      return chunk.replace(/<img [^>]*data-slot-w="([^"]+)"[^>]*\/>/g, (imgTag, wStr) => {
        const w = Number(wStr);
        const cleanTag = imgTag.replace(/\s*data-slot-w="[^"]+"/, "");
        if (w > 0 && Number.isFinite(w)) {
          return `<span class="composer-emoji-slot" style="width:${w.toFixed(2)}px">${cleanTag}</span>`;
        }
        return cleanTag;
      });
    })
    .join("");
  return `${parsed}\u200b`;
}

// Excludes keycap bases (0-9, *, #) so sequences like 1️⃣, *️⃣, #️⃣ remain valid.
const ASCII_NON_KEYCAP_RE = /[\x21-\x22\x24-\x29\x2B-\x2F\x3A-\x7E]/;
/**
 * Checks if a string consists strictly of emojis and whitespace
 */
export function isOnlyEmojis(str) {
  if (!str) return false;
  const trimmed = str.trim();
  if (!trimmed || !NON_ASCII_RE.test(trimmed) || ASCII_NON_KEYCAP_RE.test(trimmed)) return false;
  try {
    const parsed = parseEmojiToHtml(trimmed, true);
    if (!parsed.includes("<img")) return false;
    const withoutImgs = parsed.replace(/<img[^>]+>/g, "").replace(/[\s\r\n\t]|\uFE0F/g, "");
    return withoutImgs.length === 0;
  } catch {
    return false;
  }
}
