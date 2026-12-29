import { usePanelMotion } from "../hooks/usePanelMotion";
import { useState, useRef, useMemo, useEffect } from "react";
import { createPortal } from "react-dom";
import { X, Code2, Send, Terminal, FileCode } from "lucide-react";
import { soundManager } from "../lib/sound";
import { useBackHandler } from "../lib/backNavigation";

const LANGUAGES = [
  { id: "javascript", label: "JavaScript (.js)" },
  { id: "typescript", label: "TypeScript (.ts)" },
  { id: "python", label: "Python (.py)" },
  { id: "html", label: "HTML (.html)" },
  { id: "css", label: "CSS (.css)" },
  { id: "sql", label: "SQL (.sql)" },
  { id: "json", label: "JSON (.json)" },
  { id: "rust", label: "Rust (.rs)" },
  { id: "go", label: "Go (.go)" },
  { id: "cpp", label: "C++ (.cpp)" },
  { id: "java", label: "Java (.java)" },
  { id: "bash", label: "Bash / Shell (.sh)" },
  { id: "markdown", label: "Markdown (.md)" },
];

// Best-effort language guess so pasted code isn't mislabeled when the sender
// never touches the dropdown (which defaults to JavaScript). Conservative:
// returns null unless a distinctive signature matches.
const detectLanguage = (src) => {
  if (!src || typeof src !== "string") return null;
  const t = src.trim();
  if (!t) return null;
  if (/^#!(.*\b(bash|sh)\b)/m.test(t)) return "bash";
  if (/<\s*!doctype|<\s*html[\s>]|<\s*div[\s>]/i.test(t)) return "html";
  if (/\bSELECT\b[\s\S]*\bFROM\b|\bCREATE\s+TABLE\b/i.test(t)) return "sql";
  try {
    if (/^[{[]/.test(t)) {
      JSON.parse(t);
      return "json";
    }
  } catch {}
  if (/^\s*import\s+java\.|public\s+class\s|System\.out\.|public\s+static\s+void\s+main/i.test(t)) return "java";
  if (/^\s*#include\b|std::|cout\s*<<|cin\s*>>/m.test(t)) return "cpp";
  if (/^\s*package\s+\w+|^func\s+\w+\s*\(|fmt\.Print/m.test(t)) return "go";
  if (/^\s*fn\s+\w+|let\s+mut\s|println!\s*\(/m.test(t)) return "rust";
  if (/^\s*def\s+\w+\s*\(|^\s*from\s+\w+\s+import\s|^\s*import\s+\w+\s*$/m.test(t)) return "python";
  if (/^\s*[.#]?[a-zA-Z-]+\s*\{[^}]*:[^}]*;/m.test(t)) return "css";
  if (/:\s*(string|number|boolean)\b|\binterface\s+\w+/m.test(t)) return "typescript";
  return null;
};
const CodeSnippetModal = ({ isOpen, onClose, onSendSnippet }) => {
  const [language, setLanguage] = useState("javascript");
  const [languageTouched, setLanguageTouched] = useState(false);
  const [title, setTitle] = useState("");
  const [code, setCode] = useState("");
  const lineNumbersRef = useRef(null);
  const tabTimerRef = useRef(null);
  // Keep below backend 8000-char cap including markdown wrapper & optional title
  const MAX_SNIPPET_CHARS = 7500;

  useEffect(() => () => {
    if (tabTimerRef.current) clearTimeout(tabTimerRef.current);
  }, []);

  // Live preview of what the badge will say: explicit pick wins, otherwise a
  // confident guess (shown with "auto" hint in the footer).
  // NOTE: above the early return — hooks must run unconditionally.
  const effectiveLanguage = useMemo(
    () => (languageTouched ? { id: language, auto: false } : { id: detectLanguage(code) || language, auto: !!detectLanguage(code) }),
    [language, languageTouched, code]
  );

  // Keep the dropdown in sync with auto-detection (until the user picks
  // manually): no more "JavaScript dropdown + JAVA badge" mismatch.
  useEffect(() => {
    if (!isOpen || languageTouched) return;
    const guessed = detectLanguage(code);
    if (guessed && guessed !== language) {
      queueMicrotask(() => setLanguage(guessed));
    }
  }, [isOpen, code, languageTouched, language]);

  const { panelRef, dismiss } = usePanelMotion(onClose);
  useBackHandler(isOpen, dismiss, "code-snippet-modal");

  if (!isOpen) return null;

  const lineCount = code ? code.split("\n").length : 1;

  const handleKeyDown = (e) => {
    if (e.key === "Tab") {
      e.preventDefault();
      const targetEl = e.target;
      const start = targetEl.selectionStart;
      const end = targetEl.selectionEnd;
      const newCode = (code.substring(0, start) + "  " + code.substring(end)).slice(0, MAX_SNIPPET_CHARS);
      setCode(newCode);
      if (tabTimerRef.current) clearTimeout(tabTimerRef.current);
      tabTimerRef.current = setTimeout(() => {
        tabTimerRef.current = null;
        try {
          const nextPos = Math.min(start + 2, newCode.length);
          targetEl.selectionStart = targetEl.selectionEnd = nextPos;
        } catch {}
      }, 0);
    }
  };

  const handleSend = () => {
    if (!code.trim()) return;
    soundManager.playSendSound();

    // If the sender never touched the dropdown, trust a confident guess over
    // the JavaScript default — otherwise Java pastes get labeled JavaScript.
    const finalLanguage = languageTouched ? language : detectLanguage(code) || language;
    
    // Format snippet as markdown code block
    let formatted = "";
    if (title.trim()) {
      formatted += `### 📄 \`${title.trim()}\`\n`;
    }
    formatted += "```" + finalLanguage + "\n" + code + "\n```";

    onSendSnippet(formatted);
    setCode("");
    setTitle("");
    onClose();
  };

  // Portaled to document.body: ancestor backdrop-blur/filter would otherwise
  // hijack `fixed` positioning and clip the modal to the chat pane.
  const modalContent = (
    <div ref={panelRef} className="panel-overlay fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-[var(--modal-backdrop)] motion-panel">
      <div data-panel="CodeSnippet" role="dialog" aria-modal="true" aria-label="Code Snippet" className="bg-[var(--glass-heavy-opaque)] border border-[var(--glass-border)] text-theme-main rounded-3xl w-full max-w-2xl max-h-[94dvh] shadow-2xl flex flex-col overflow-hidden">
        {/* Header Bar */}
        <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-[var(--glass-border)] flex items-center justify-between gap-2 bg-[var(--glass-hover)] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-accent-primary/20 text-accent-primary flex items-center justify-center shrink-0">
              <Code2 size={16} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-theme-main flex items-center gap-1.5 flex-wrap">
                <span className="truncate">Share Code Snippet</span>
                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-accent-primary/20 text-accent-primary uppercase tracking-wider shrink-0">
                  Syntax Highlighted
                </span>
              </h3>
              <p className="text-[11px] text-theme-muted truncate">Paste code with syntax highlighting and line numbers</p>
            </div>
          </div>

          <button
            type="button"
            onClick={dismiss}
            className="p-2 rounded-xl text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-[background-color,border-color,color,opacity,transform] cursor-pointer shrink-0"
            title="Close"
           aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {/* Options Bar: Language & Optional Filename */}
        <div className="p-3 sm:p-3.5 border-b border-[var(--glass-border)] bg-[var(--glass-hover)] grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3 shrink-0">
          {/* Language Selector */}
          <div>
            <label className="block text-[11px] font-semibold text-theme-main mb-1 flex items-center gap-1">
              <Terminal size={12} className="text-accent-primary" />
              <span>Language:</span>
            </label>
            <select
              value={language}
              onChange={(e) => { setLanguage(e.target.value); setLanguageTouched(true); }}
              className="w-full bg-[var(--glass-input)] border border-[var(--glass-border)] rounded-xl px-3 py-1.5 text-xs text-theme-main focus:outline-none focus:border-accent-primary transition-colors cursor-pointer"
            >
              {LANGUAGES.map((lang) => (
                <option key={lang.id} value={lang.id} className="bg-[var(--bg-secondary)] text-theme-main">
                  {lang.label}
                </option>
              ))}
            </select>
          </div>

          {/* Optional Filename / Title */}
          <div>
            <label className="block text-[11px] font-semibold text-theme-main mb-1 flex items-center gap-1">
              <FileCode size={12} className="text-accent-secondary" />
              <span>Title / Filename (optional):</span>
            </label>
            <input
              type="text"
              placeholder="e.g. authMiddleware.js or Query.sql"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full bg-[var(--glass-input)] border border-[var(--glass-border)] rounded-xl px-3 py-1.5 text-xs text-theme-main placeholder:text-theme-muted focus:outline-none focus:border-accent-secondary transition-colors"
            />
          </div>
        </div>

        {/* Code Input Area with synchronized line numbers */}
        <div className="snippet-editor relative flex flex-1 min-h-[140px] sm:min-h-[180px] max-h-[380px] overflow-hidden font-mono leading-relaxed select-text border-b border-[var(--glass-border)]">
          {/* Line Numbers column (Synced scrolling) */}
          <div
            ref={lineNumbersRef}
            className="w-12 py-3 bg-black/20 text-right pr-3 select-none flex-shrink-0 leading-relaxed border-r border-white/10 overflow-hidden"
          >
            {Array.from({ length: lineCount }).map((_, i) => (
              <div key={i}>{i + 1}</div>
            ))}
          </div>

          {/* Textarea */}
          <textarea
            value={code}
            onChange={(e) => setCode(e.target.value.slice(0, MAX_SNIPPET_CHARS))}
            onKeyDown={handleKeyDown}
            onScroll={(e) => {
              if (lineNumbersRef.current) {
                lineNumbersRef.current.scrollTop = e.target.scrollTop;
              }
            }}
            placeholder="// Paste or write your code here...&#10;function helloWorld() {&#10;  console.log('Hello Pulse!');&#10;}"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            className="flex-1 py-3 px-3.5 resize-none font-mono leading-relaxed overflow-y-auto custom-scrollbar"
          />
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-[var(--glass-hover)] flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between shrink-0">
          <div className="text-[11px] text-theme-muted flex items-center gap-2 min-w-0 overflow-hidden whitespace-nowrap">
            <span className="shrink-0">{lineCount} {lineCount === 1 ? "line" : "lines"}</span>
            <span className="shrink-0">•</span>
            <span className={`shrink-0 ${code.length >= MAX_SNIPPET_CHARS ? "text-red-400 font-semibold" : ""}`}>
              {code.length.toLocaleString()}{code.length >= MAX_SNIPPET_CHARS ? " (max)" : ""}
            </span>
            <span className="hidden min-[420px]:inline shrink-0">•</span>
            <span className="hidden min-[420px]:inline text-accent-primary uppercase font-bold truncate" title={effectiveLanguage.auto ? "Auto-detected — change the dropdown to override" : "Selected language"}>
              {effectiveLanguage.id}{effectiveLanguage.auto ? " (auto)" : ""}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={dismiss}
              className="flex-1 sm:flex-none px-4 py-2.5 sm:py-2 rounded-2xl text-xs font-medium text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-[background-color,border-color,color,opacity,transform] text-center"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSend}
              disabled={!code.trim()}
              className="flex-[2] sm:flex-none flex items-center justify-center gap-2 px-5 py-2.5 sm:py-2 rounded-2xl bg-[var(--mobile-action)] hover:bg-[var(--mobile-action)] hover:opacity-90 text-white text-xs font-semibold shadow-glow active:scale-95 disabled:opacity-40 disabled:pointer-events-none transition-[background-color,border-color,color,opacity,transform] whitespace-nowrap"
            >
              <Send size={13} />
              <span>Send Snippet</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};

export default CodeSnippetModal;
