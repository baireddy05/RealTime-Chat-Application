import { parseEmojiToHtml } from "../lib/emoji";

export const EmojiSpan = ({ text, className = "", style = {} }) => {
  if (!text) return null;
  const html = parseEmojiToHtml(text, true);
  return (
    <span
      className={`inline-emoji-container ${className}`}
      style={style}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};

export default EmojiSpan;

