import { useEffect, useState, useMemo } from "react";
import { axiosInstance } from "../lib/axios";
import { decryptMediaToObjectUrl } from "../lib/e2eeMedia";

// Resolves encrypted media descriptors inside E2EE v2 message envelopes into
// cached Blob URLs while keeping legacy plaintext message fields untouched.
export function useDecryptedMedia(rawMessage) {
  const media = rawMessage?.decryptedMedia || null;
  const mediaKey = media?.fileId && media?.key && media?.iv ? `${media.fileId}:${media.key.slice(0, 12)}` : "";
  const [resolved, setResolved] = useState({ key: "", url: null });

  useEffect(() => {
    if (!mediaKey || !media) return undefined;
    let active = true;
    decryptMediaToObjectUrl(media, async (m) => {
      const target = m.url || `/upload/file/${m.fileId}`;
      const res = await axiosInstance.get(target, { responseType: "arraybuffer", timeout: 60000 });
      return res.data;
    })
      .then((objectUrl) => {
        if (active && objectUrl) setResolved({ key: mediaKey, url: objectUrl });
      })
      .catch((err) => {
        console.warn("[E2EE Media] Failed decrypting attachment:", media.fileId, err?.message || err);
      });
    return () => {
      active = false;
    };
  }, [mediaKey, media]);

  return useMemo(() => {
    if (!media) return rawMessage;
    const url = (resolved.key === mediaKey && resolved.url) || (media.kind === "image" ? media.thumb : null);
    if (!url) return rawMessage;
    const k = media.kind;
    if (k === "image" || k === "gif" || k === "sticker") {
      return {
        ...rawMessage,
        image: url,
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
