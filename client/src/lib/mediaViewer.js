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

export function mediaItem(message) {
  if (!message || message.isDeleted) return null;
  const { image, videoNote, file } = message;
  const url = image || videoNote || file?.url;
  const kind = image ? imageKind(message) : videoNote ? "video" : fileKind(file);
  if (!kind || typeof url !== "string" || !/^(https?:\/\/|blob:|data:(image|video)\/|\/(?!\/))/i.test(url)) return null;
  const uploadId = url.match(/\/api\/upload\/file\/([a-z\d_-]+)(?:[?#]|$)/i)?.[1];
  if (url.includes("/api/upload/file/") && !uploadId) return null;
  const ext = url.match(/\.(png|jpe?g|gif|webp|avif|bmp|heic|mp4|mov|webm|m4v|ogv)(?:[?#]|$)/i)?.[1]
    || url.match(/^data:(?:image|video)\/([a-z\d]+)[;,]/i)?.[1]
    || ({ gif: "gif", video: "mp4", photo: "jpg", sticker: "webp" })[kind];
  const id = message.tempId || message._id || "preview";
  return {
    id, kind, url, uploadId, message,
    private: Boolean(message.viewOnce || message.isWhisper),
    name: file?.name || kind + "-" + id + "." + ext,
  };
}

export function buildGallery(messages, selected) {
  const first = mediaItem(selected);
  if (!first) return [];
  if (first.private) return [first];
  return messages.map(mediaItem).filter(item => item && !item.private);
}

export function fitMedia(width, height, availableWidth, availableHeight, rotation) {
  const sideways = rotation % 180 !== 0;
  const fit = Math.min(availableWidth / (sideways ? height : width), availableHeight / (sideways ? width : height));
  return { width: width * fit, height: height * fit };
}
