// Client-side AES-256-GCM encryption/decryption for media, voice, video notes, and documents.
// Media keys and original filenames/MIME types live ONLY inside E2EE v2 message envelopes.
import { toBase64Url, fromBase64Url } from "./e2eeV2.js";

const MAX_BLOB_CACHE = 40;
const blobUrlCache = new Map(); // cacheKey -> objectUrl

function touchCache(key, url) {
  if (blobUrlCache.has(key)) blobUrlCache.delete(key);
  blobUrlCache.set(key, url);
  while (blobUrlCache.size > MAX_BLOB_CACHE) {
    const oldestKey = blobUrlCache.keys().next().value;
    const oldUrl = blobUrlCache.get(oldestKey);
    blobUrlCache.delete(oldestKey);
    try {
      if (oldUrl && typeof URL !== "undefined" && URL.revokeObjectURL) URL.revokeObjectURL(oldUrl);
    } catch {}
  }
}

export function clearDecryptedMediaCache() {
  for (const url of blobUrlCache.values()) {
    try {
      if (url && typeof URL !== "undefined" && URL.revokeObjectURL) URL.revokeObjectURL(url);
    } catch {}
  }
  blobUrlCache.clear();
}

export async function encryptBlob(fileOrBlob, { name = "", mime = "" } = {}) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("WebCrypto unavailable");
  const plainBuf = await fileOrBlob.arrayBuffer();
  const keyBytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const ivBytes = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt"]);
  const cipherBuf = await subtle.encrypt({ name: "AES-GCM", iv: ivBytes, tagLength: 128 }, aesKey, plainBuf);
  return {
    cipherBlob: new Blob([cipherBuf], { type: "application/octet-stream" }),
    keyB64u: toBase64Url(keyBytes),
    ivB64u: toBase64Url(ivBytes),
    mime: mime || fileOrBlob.type || "application/octet-stream",
    size: plainBuf.byteLength,
    name: name || fileOrBlob.name || "",
  };
}

export async function decryptArrayBuffer(cipherBuffer, { keyB64u, ivB64u }) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("WebCrypto unavailable");
  const aesKey = await subtle.importKey("raw", fromBase64Url(keyB64u), { name: "AES-GCM" }, false, ["decrypt"]);
  return subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64Url(ivB64u), tagLength: 128 },
    aesKey,
    cipherBuffer
  );
}

export async function decryptMediaToObjectUrl(media, fetchArrayBuffer) {
  if (!media?.fileId || !media?.key || !media?.iv) return null;
  const cacheKey = `${media.fileId}:${media.key.slice(0, 12)}`;
  if (blobUrlCache.has(cacheKey)) {
    const cached = blobUrlCache.get(cacheKey);
    touchCache(cacheKey, cached);
    return cached;
  }
  const cipherBuf = await fetchArrayBuffer(media);
  const plainBuf = await decryptArrayBuffer(cipherBuf, { keyB64u: media.key, ivB64u: media.iv });
  const blob = new Blob([plainBuf], { type: media.mime || "application/octet-stream" });
  const objectUrl = URL.createObjectURL(blob);
  touchCache(cacheKey, objectUrl);
  return objectUrl;
}

export async function generateEncryptedThumbnail(file, maxBytes = 12 * 1024) {
  if (typeof document === "undefined" || !file?.type?.startsWith?.("image/")) return null;
  try {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = url;
      });
      const scale = Math.min(1, 32 / Math.max(img.width || 1, img.height || 1));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round((img.width || 32) * scale));
      canvas.height = Math.max(1, Math.round((img.height || 32) * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.55);
      return dataUrl.length <= maxBytes ? dataUrl : null;
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}
