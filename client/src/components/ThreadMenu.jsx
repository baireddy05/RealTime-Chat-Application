import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMenuPresence } from "../hooks/useMenuPresence";
import { useBackHandler } from "../lib/backNavigation";

// Keep opening, dismissal and the final unmount local to the header.
// None of these steps needs to render the transcript or composer.
export default function ThreadMenu({ children }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef(null);
  const panel = useRef(null);
  const [position, setPosition] = useState({});
  const present = useMenuPresence(open, panel);
  const close = () => setOpen(false);
  useBackHandler(open, close, "chat-dropdown-options");

  useLayoutEffect(() => {
    if (!open) return;
    const escape = event => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setOpen(false);
      anchor.current?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [open]);

  const toggle = event => {
    event.stopPropagation();
    if (!open) {
      const rect = event.currentTarget.getBoundingClientRect();
      setPosition({ top: rect.bottom + 6, right: Math.max(12, window.innerWidth - rect.right) });
    }
    setOpen(!open);
  };

  return (
    <div className="relative">
      <button ref={anchor} type="button" onClick={toggle}
        className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer no-bounce ${
          open ? "bg-accent-primary/15 text-accent-primary" : "text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)]"
        }`}
        aria-label="Thread details" title="Thread details" aria-expanded={open} aria-haspopup="dialog"
      >
        <span className="material-symbols-outlined text-[18px]">more_vert</span>
      </button>
      {present && createPortal(
        <>
          <div inert={!open} className="chat-menu-scrim fixed inset-0 z-[99998] bg-black/40"
            onClick={event => { event.stopPropagation(); close(); }} />
          <div ref={panel} inert={!open} data-chat-menu="" role="dialog" aria-label="Thread details"
            className="fixed z-[99999] w-[230px] rounded-2xl text-theme-main py-1.5 smooth-gpu text-[13px] overflow-hidden"
            style={position}
            onClick={event => event.stopPropagation()}
            onPointerDown={event => event.stopPropagation()}
            onTouchStart={event => event.stopPropagation()}
          >
            {children(close)}
          </div>
        </>, document.body
      )}
    </div>
  );
}
