// Shared attachment-type helpers so GIFs, stickers, and photos are labeled
// and rendered consistently everywhere (chat bubbles, sidebar previews,
// reply quotes, search snippets, exports).

export const isGifUrl = (url) => {
  if (typeof url !== "string" || !url) return false;
  if (/^data:/i.test(url)) return /^data:image\/gif[;,]/i.test(url);
  const u = url.toLowerCase();
  // Covers Giphy (.gif, /media/ page-style URLs with or without extension),
  // Tenor (page + direct media URLs), and plain .gif files.
  return (
    /\.gif(\?|#|$)/.test(u) ||
    u.includes("giphy.com") ||
    u.includes("tenor.com") ||
    u.includes("giphy.gif")
  );
};

export const isStickerUrl = (url) => {
  if (typeof url !== "string" || !url) return false;
  return url.includes("/stickers/") || url.includes("giphy-preview.gif") || url.includes("sticker");
};

/** "gif" | "sticker" | "photo" | null for an image-bearing message. */
export const imageKind = (msg) => {
  const url = msg?.image;
  if (!url) return null;
  if (msg?.isSticker || isStickerUrl(url)) return "sticker";
  if (isGifUrl(url)) return "gif";
  return "photo";
};

export const imageSnippet = (msg) => {
  switch (imageKind(msg)) {
    case "gif":
      return "🎞️ GIF";
    case "sticker":
      return "Sticker";
    default:
      return "📷 Photo";
  }
};
