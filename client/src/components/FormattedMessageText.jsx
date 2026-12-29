import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Terminal, TextWrap } from "lucide-react";
import { parseEmojiToHtml } from "../lib/emoji";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

export const CodeSnippetBlock = memo(({ code, language }) => {
  const [copied, setCopied] = useState(false);
  const [isWrapped, setIsWrapped] = useState(false);
  const copyTimerRef = useRef(null);

  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code)?.catch(() => {});
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 2000);
  };

  const detectedLang = language?.trim() || "code";

  return (
    <div className="not-prose code-snippet-block" data-code-block="true" data-no-swipe="true">
      <div className="snippet-toolbar">
        <span className="snippet-language">
          <Terminal size={14} aria-hidden="true" />
          <span className="truncate">{detectedLang}</span>
        </span>
        <div className="snippet-actions">
          <button type="button" aria-pressed={isWrapped} onClick={() => setIsWrapped(prev => !prev)}
            title={isWrapped ? "Scroll long lines" : "Wrap long lines"} aria-label={isWrapped ? "Scroll long lines" : "Wrap long lines"}>
            <TextWrap size={14} aria-hidden="true" />
            Wrap
          </button>
          <button type="button" onClick={handleCopy} title="Copy code" aria-label="Copy code">
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
      </div>
      <pre className="code-scroll-chain" data-wrapped={isWrapped}>
        <code>{code}</code>
      </pre>
    </div>
  );
});

export const SpoilerSpan = memo(({ children }) => {
  const [revealed, setRevealed] = useState(false);
  return (
    <span
      onClick={(e) => {
        e.stopPropagation();
        setRevealed((prev) => !prev);
      }}
      title={revealed ? "Click to conceal spoiler" : "Spoiler: Click to reveal"}
      className={`inline-block px-1.5 py-0.5 rounded-lg cursor-pointer transition-[background-color,border-color,color,opacity,transform] duration-200 select-none mx-0.5 font-medium ${
        revealed
          ? "text-inherit shadow-sm"
          : "bg-slate-700/80 dark:bg-slate-800/90 text-transparent blur-[5px] hover:blur-[3px] border border-white/10"
      }`}
      style={revealed ? { backgroundColor: "color-mix(in srgb, currentColor 15%, transparent)" } : undefined}
    >
      {children}
    </span>
  );
});

// Helper to recursively parse text nodes for Spoiler, Emoji, URLs, Mentions
// and Search Highlights. highlightNames lists group member usernames whose
// @mentions render as accent pills (E2EE-safe: pure render-time matching).
const processText = (textStr, searchQuery, highlightNames = [], isMine = false) => {
  if (typeof textStr !== "string") return textStr;

  const mentionSet = new Set((highlightNames || []).filter(Boolean).map((n) => String(n).toLowerCase()));
  const renderWithMentions = (raw, keyPrefix) => {
    if (mentionSet.size === 0) {
      return (
        <span key={keyPrefix} dangerouslySetInnerHTML={{ __html: parseEmojiToHtml(raw) }} />
      );
    }
    const parts = String(raw).split(/(@[\w.-]+)/g);
    return parts.map((chunk, k) => {
      const name = chunk.startsWith("@") ? chunk.slice(1).toLowerCase() : "";
      if (name && mentionSet.has(name)) {
        return (
          <span
            key={`${keyPrefix}-m-${k}`}
            className={
              isMine
                ? "font-bold text-current px-1 rounded-md whitespace-nowrap border"
                : "font-bold text-accent-primary bg-accent-primary/15 border border-accent-primary/30 px-1 rounded-md whitespace-nowrap"
            }
            style={
              isMine
                ? {
                    backgroundColor: "color-mix(in srgb, currentColor 14%, transparent)",
                    borderColor: "color-mix(in srgb, currentColor 28%, transparent)",
                  }
                : undefined
            }
          >
            {chunk}
          </span>
        );
      }
      return (
        <span
          key={`${keyPrefix}-t-${k}`}
          dangerouslySetInnerHTML={{ __html: parseEmojiToHtml(chunk) }}
        />
      );
    });
  };
  
  // Format Spoilers: ||spoiler||
  const spoilerRegex = /(\|\|[\s\S]+?\|\|)/g;
  const spoilerParts = textStr.split(spoilerRegex);

  return spoilerParts.map((part, sIdx) => {
    if (part.startsWith("||") && part.endsWith("||") && part.length >= 4) {
      const spoilerInner = part.slice(2, -2);
      return (
        <SpoilerSpan key={`spoiler-${sIdx}`}>
          {processText(spoilerInner, searchQuery, highlightNames, isMine)}
        </SpoilerSpan>
      );
    }

    // Format URLs
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const urlParts = part.split(urlRegex);

    return urlParts.map((urlSub, j) => {
      if (urlSub.match(urlRegex)) {
        return (
          <a
            key={j}
            href={urlSub}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2 break-all transition-opacity font-semibold opacity-95 hover:opacity-75"
            onClick={(e) => e.stopPropagation()}
          >
            {urlSub}
          </a>
        );
      }

      // Search match highlight
      if (searchQuery && searchQuery.trim()) {
        const trimmed = searchQuery.trim();
        const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const searchRegex = new RegExp(`(${escaped})`, "gi");
        const matchParts = urlSub.split(searchRegex);

        return matchParts.map((m, k) =>
          m.toLowerCase() === trimmed.toLowerCase() ? (
            <mark
              key={k}
              className="bg-yellow-400/35 text-current font-bold px-1 rounded border border-yellow-500/30"
              dangerouslySetInnerHTML={{ __html: parseEmojiToHtml(m) }}
            />
          ) : (
            <span key={k}>{renderWithMentions(m, `s-${sIdx}-${j}-${k}`)}</span>
          )
        );
      }

      return renderWithMentions(urlSub, `p-${sIdx}-${j}`);
    });
  });
};

// Plain-text fast path: most chat messages contain no markdown. Running the
// full remark-gfm parser on every bubble on every render is the single
// biggest main-thread cost in long conversations, so plain messages skip
// ReactMarkdown entirely and render through the lightweight processText.
const MARKDOWN_HINT = /(\*\*|__|~~|`|#{1,6}\s|^\s*[-+*]\s|^\s*\d+\.\s|\[.+?\]\(.+?\)|^>\s|\|.+\||!\[)/m;

export const FormattedMessageText = memo(({ text, isMine, searchQuery, highlightNames }) => {
  const plain = useMemo(() => {
    if (typeof text !== "string") return false;
    if (text.includes("||")) return false; // spoiler syntax needs parser path
    return !MARKDOWN_HINT.test(text);
  }, [text]);

  const plainContent = useMemo(
    () => (plain && text ? processText(text, searchQuery, highlightNames, isMine) : null),
    [plain, text, searchQuery, highlightNames, isMine]
  );

  if (!text) return null;

  const proseClass =
    "space-y-1 select-text break-words [overflow-wrap:anywhere] [word-break:break-word] min-w-0 max-w-full prose prose-sm text-inherit [--tw-prose-body:currentColor] [--tw-prose-headings:currentColor] [--tw-prose-lead:currentColor] [--tw-prose-links:currentColor] [--tw-prose-bold:currentColor] [--tw-prose-counters:currentColor] [--tw-prose-bullets:currentColor] [--tw-prose-hr:currentColor] [--tw-prose-quotes:currentColor] [--tw-prose-quote-borders:currentColor] [--tw-prose-captions:currentColor] [--tw-prose-code:currentColor] [--tw-prose-th-borders:currentColor] [--tw-prose-td-borders:currentColor] prose-p:my-1 prose-a:text-current prose-a:underline hover:prose-a:opacity-80";

  if (plain) {
    return (
      <div className="plain-message select-text whitespace-pre-wrap leading-relaxed my-1 min-w-0 max-w-full [overflow-wrap:anywhere] [word-break:break-word]">
        {plainContent}
      </div>
    );
  }

  return (
    <div className={proseClass} style={{ color: "inherit" }}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code({_node, className, children, ...props}) {
            const match = /language-(\S+)/.exec(className || '');
            // In react-markdown v10, block code is wrapped in <pre> or has newlines/language class
            const isMultiLine = String(children).includes('\n');
            const hasLang = Boolean(match);
            if (hasLang || isMultiLine) {
              return (
                <CodeSnippetBlock
                  code={String(children).replace(/\n$/, '')}
                  language={match ? match[1] : 'code'}
                />
              );
            }
            return (
              <code
                className="px-1.5 py-0.5 mx-0.5 rounded-md font-mono text-[12px] font-semibold inline-block align-baseline border"
                style={{
                  backgroundColor: "color-mix(in srgb, currentColor 10%, transparent)",
                  borderColor: "color-mix(in srgb, currentColor 16%, transparent)",
                }}
                {...props}
              >
                {children}
              </code>
            );
          },
          pre({children}) {
            return <>{children}</>;
          },
          p({children}) {
            return (
              <div className="whitespace-pre-wrap leading-relaxed my-1">
                {Array.isArray(children)
                  ? children.map((child, i) => (
                      <span key={i}>
                        {typeof child === 'string' ? processText(child, searchQuery, highlightNames, isMine) : child}
                      </span>
                    ))
                  : typeof children === 'string'
                  ? processText(children, searchQuery, highlightNames, isMine)
                  : children}
              </div>
            );
          },
          li({children}) {
            return (
              <li className="leading-relaxed m-0">
                {Array.isArray(children)
                  ? children.map((child, i) => (
                      <span key={i}>
                        {typeof child === 'string' ? processText(child, searchQuery, highlightNames, isMine) : child}
                      </span>
                    ))
                  : typeof children === 'string'
                  ? processText(children, searchQuery, highlightNames, isMine)
                  : children}
              </li>
            );
          },
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});

export default FormattedMessageText;
