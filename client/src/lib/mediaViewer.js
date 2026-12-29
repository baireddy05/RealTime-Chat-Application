import { imageKind } from "./attachments.js";

export function fileKind(file) {
  if (typeof file?.url !== "string" || !file.url) return null;
  const type = file.fileType || file.type || "";
  const name = file.name || file.url.split(/[?#]/)[0];
  if (/^video\//i.test(type) || /\.(mp4|webm|mov|m4v|ogv)$/i.test(name)) return "video";
  if (type === "image/gif" || /\.gif$/i.test(name)) return "gif";
  if (/^image\//i.test(type) || /\.(avif|webp|png|jpe?g|bmp|heic)$/i.test(name)) return "photo";
  return null;
}

const SAFE_MEDIA_URL = /^(https?:\/\/|blob:|data:(image|video)\/|\/(?!\/))/i;

function encryptedMediaKind(enc) {
  if (!enc || typeof enc !== "object") return null;
  if (enc.isSticker || enc.kind === "sticker") return "sticker";
  if (enc.kind === "gif") return "gif";
  if (enc.kind === "image") return "photo";
  if (enc.kind === "videoNote") return "video";
  if (enc.kind === "file") {
    return fileKind({ url: enc.url || enc.name || "file", name: enc.name, fileType: enc.mime });
  }
  return null;
}

export function mediaItem(message) {
  if (!message || message.isDeleted) return null;
  const enc = message.decryptedMedia;
  const hasEnc = Boolean(enc?.fileId && enc?.key && enc?.iv);
  const { image, videoNote, file } = message;
  const rawUrl = image || videoNote || file?.url || "";
  const safeUrl = typeof rawUrl === "string" && SAFE_MEDIA_URL.test(rawUrl) ? rawUrl : "";
  const encKind = hasEnc ? encryptedMediaKind(enc) : null;
  const kind = encKind || (image ? imageKind(message) : videoNote ? "video" : fileKind(file));
  if (!kind || (!safeUrl && !hasEnc)) return null;
  const uploadId = hasEnc ? undefined : safeUrl.match(/\/api\/upload\/file\/([a-z\d_-]+)(?:[?#]|$)/i)?.[1];
  if (!hasEnc && safeUrl.includes("/api/upload/file/") && !uploadId) return null;
  const ext = (safeUrl && safeUrl.match(/\.(png|jpe?g|gif|webp|avif|bmp|heic|mp4|mov|webm|m4v|ogv)(?:[?#]|$)/i)?.[1])
    || (safeUrl && safeUrl.match(/^data:(?:image|video)\/([a-z\d]+)[;,]/i)?.[1])
    || ({ gif: "gif", video: "mp4", photo: "jpg", sticker: "webp" })[kind];
  const id = message.tempId || message._id || "preview";
  return {
    id,
    kind,
    url: safeUrl,
    uploadId,
    ...(hasEnc ? { encryptedMedia: enc } : {}),
    message,
    private: Boolean(message.viewOnce || message.isWhisper),
    name: file?.name || enc?.name || kind + "-" + id + "." + ext,
  };
}

export function buildGallery(messages, selected) {
  const first = mediaItem(selected);
  if (!first) return [];
  if (first.private) return [first];
  const mapped = [];
  let matched = false;
  for (const msg of messages || []) {
    const entry = mediaItem(msg);
    if (!entry || entry.private) continue;
    if (entry.id === first.id) {
      mapped.push(first);
      matched = true;
    } else {
      mapped.push(entry);
    }
  }
  if (!matched) mapped.push(first);
  return mapped;
}

export function fitMedia(width, height, availableWidth, availableHeight, rotation) {
  const sideways = rotation % 180 !== 0;
  const fit = Math.min(availableWidth / (sideways ? height : width), availableHeight / (sideways ? width : height));
  return { width: width * fit, height: height * fit };
}
