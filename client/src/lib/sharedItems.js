import { mediaItem } from "./mediaViewer.js";

const URL_RE = /\bhttps?:\/\/[^\s<>"')\]]+/gi;

function safeHref(raw) {
  try {
    const cleaned = raw.replace(/[.,;:!?]+$/, "");
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return { url: parsed.toString(), host: parsed.hostname.replace(/^www\./i, "") };
  } catch {
    return null;
  }
}

/** Collect non-private media, documents, and safe HTTP(S) links from a thread, newest first. */
export function collectSharedItems(messages = []) {
  const media = [];
  const docs = [];
  const links = [];
  const seenUrls = new Set();

  const ordered = [...messages].sort(
    (a, b) => new Date(b?.createdAt || 0).getTime() - new Date(a?.createdAt || 0).getTime()
  );

  for (const msg of ordered) {
    if (!msg || msg.isDeleted || msg.isSystemMessage) continue;
    const isPrivate = Boolean(msg.viewOnce || msg.isWhisper);

    const item = mediaItem(msg);
    if (item && !item.private) {
      media.push(item);
    } else if (msg.file?.url && !isPrivate) {
      const parsed = safeHref(msg.file.url);
      if (parsed || msg.file.url.startsWith("/")) {
        docs.push({
          id: msg.tempId || msg._id,
          messageId: msg._id,
          name: msg.file.name || "Document",
          size: msg.file.size || 0,
          url: parsed ? parsed.url : msg.file.url,
          createdAt: msg.createdAt,
        });
      }
    }

    const text = typeof msg.decryptedText === "string" ? msg.decryptedText : typeof msg.text === "string" ? msg.text : "";
    if (!text) continue;
    const matches = text.match(URL_RE);
    if (!matches) continue;
    for (const raw of matches) {
      const parsed = safeHref(raw);
      if (!parsed || seenUrls.has(parsed.url)) continue;
      seenUrls.add(parsed.url);
      links.push({
        id: `${msg._id || msg.tempId}-${parsed.url}`,
        messageId: msg._id,
        url: parsed.url,
        host: parsed.host,
        createdAt: msg.createdAt,
      });
    }
  }

  return { media, docs, links };
}
