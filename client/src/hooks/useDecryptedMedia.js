import { useEffect, useState, useMemo } from "react";
import { axiosInstance } from "../lib/axios";
import { decryptMediaToObjectUrl } from "../lib/e2eeMedia";

// Resolves encrypted media descriptors inside E2EE v2 message envelopes into
// cached Blob URLs while keeping legacy plaintext message fields untouched.
export function useDecryptedMedia(rawMessage) {
  const media = rawMessage?.decryptedMedia || null;
  const mediaKey = media?.fileId && media?.key && media?.iv ? `${media.fileId}:${media.key.slice(0, 12)}` : "";
  const [resolved, setResolved] = useState({ key: "", url: null, failed: false });

  useEffect(() => {
    if (!mediaKey || !media) return undefined;
    let active = true;
    decryptMediaToObjectUrl(media, async (m) => {
      // Always fetch via relative API path so reverse-proxy/origin changes never break decryption.
      const res = await axiosInstance.get(`/upload/file/${encodeURIComponent(m.fileId)}`, {
        responseType: "arraybuffer",
        timeout: 60000,
      });
      return res.data;
    })
      .then((objectUrl) => {
        if (active && objectUrl) setResolved({ key: mediaKey, url: objectUrl, failed: false });
      })
      .catch((err) => {
        console.warn("[E2EE Media] Failed decrypting attachment:", media.fileId, err?.message || err);
        if (active) setResolved({ key: mediaKey, url: null, failed: true });
      });
    return () => {
      active = false;
    };
  }, [mediaKey, media]);

  return useMemo(() => {
    if (!media) return rawMessage;
    const isResolved = resolved.key === mediaKey;
    const url = (isResolved && resolved.url) || (media.kind === "image" ? media.thumb : null);
    if (!url) {
      return {
        ...rawMessage,
        mediaDecrypting: !isResolved,
        mediaDecryptFailed: isResolved && resolved.failed,
      };
    }
    const k = media.kind;
    if (k === "image" || k === "gif" || k === "sticker") {
      return {
        ...rawMessage,
        image: url,
        mediaDecrypting: !isResolved && Boolean(media.thumb),
        ...(media.isSticker ? { isSticker: true } : {}),
      };
    }
    if (k === "audio") return { ...rawMessage, audio: url };
    if (k === "videoNote") return { ...rawMessage, videoNote: url };
    if (k === "file") {
      return {
        ...rawMessage,
        file: {
          url,
          fileId: media.fileId,
          name: media.name || "Encrypted file",
          size: media.size || 0,
          fileType: media.mime || "application/octet-stream",
        },
      };
    }
    return rawMessage;
  }, [rawMessage, media, mediaKey, resolved]);
}
