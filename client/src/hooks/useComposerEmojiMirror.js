import { useCallback, useRef } from "react";
import { hasEmoji, parseEmojiToComposerHtml } from "../lib/emoji";

/**
 * Synchronizes a mirror overlay beneath a native <textarea> so emojis render
 * using the app's Apple/WhatsApp-style PNGs without breaking IME, selection,
 * copy/paste, or caret alignment.
 */
export function useComposerEmojiMirror(inputRef) {
  const mirrorRef = useRef(null);
  const emojiCtxRef = useRef(null);
  const emojiWidthCacheRef = useRef(new Map());
  const fontKeyCacheRef = useRef({ el: null, fontKey: "" });

  const syncEmojiMirror = useCallback(
    (value) => {
      const mirror = mirrorRef.current;
      const input = inputRef.current;
      const field = input?.parentElement;
      if (!mirror || !input || !field) return;

      if (!hasEmoji(value)) {
        if (field.hasAttribute("data-has-emoji")) field.removeAttribute("data-has-emoji");
        if (mirror.innerHTML) mirror.innerHTML = "";
        return;
      }

      if (fontKeyCacheRef.current.el !== input || !fontKeyCacheRef.current.fontKey) {
        const cs = getComputedStyle(input);
        fontKeyCacheRef.current = {
          el: input,
          fontKey: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`,
        };
      }
      const { fontKey } = fontKeyCacheRef.current;
      if (!emojiCtxRef.current && typeof document !== "undefined") {
        emojiCtxRef.current = document.createElement("canvas").getContext("2d");
      }
      const ctx = emojiCtxRef.current;
      if (ctx) ctx.font = fontKey;

      const cache = emojiWidthCacheRef.current;
      const measureWidth = ctx
        ? (raw) => {
            const key = `${fontKey}|${raw}`;
            if (cache.has(key)) return cache.get(key);
            const width = ctx.measureText(raw).width;
            if (cache.size > 512) cache.clear();
            cache.set(key, width);
            return width;
          }
        : undefined;

      field.setAttribute("data-has-emoji", "true");
      mirror.innerHTML = parseEmojiToComposerHtml(value, measureWidth);
      mirror.scrollTop = input.scrollTop;
      mirror.scrollLeft = input.scrollLeft;
    },
    [inputRef]
  );

  const syncMirrorScroll = useCallback((event) => {
    const mirror = mirrorRef.current;
    if (!mirror) return;
    mirror.scrollTop = event.currentTarget.scrollTop;
    mirror.scrollLeft = event.currentTarget.scrollLeft;
  }, []);

  return { mirrorRef, syncEmojiMirror, syncMirrorScroll };
}
