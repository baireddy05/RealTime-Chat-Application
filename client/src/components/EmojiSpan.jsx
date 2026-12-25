import { memo } from "react";
import { parseEmojiToHtml } from "../lib/emoji";

export const EmojiSpan = memo(({ text, className = "", style = {} }) => {
  if (!text) return null;
  const html = parseEmojiToHtml(text, true);
  return (
    <span
      className={`inline-emoji-container ${className}`}
      style={style}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

EmojiSpan.displayName = "EmojiSpan";

export default EmojiSpan;
