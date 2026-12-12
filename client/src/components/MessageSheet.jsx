import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useBackHandler } from "../lib/backNavigation";

export default function MessageSheet({ title, summary, onClose, children }) {
  const ref = useRef(null);
  useBackHandler(true, onClose, "sheet-" + title);
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    el.focus({ preventScroll: true });
    return () => el.close();
  }, []);
  // React portals still bubble up to the message that opened them.
  const stop = e => e.stopPropagation();
  return createPortal(
    <dialog ref={ref} className="message-sheet" aria-label={title}
      onCancel={e => { e.preventDefault(); stop(e); onClose(); }}
      onContextMenu={e => { stop(e); e.preventDefault(); }}
      onPointerDown={stop} onMouseDown={stop} onTouchStart={stop} onTouchEnd={stop}
      onDoubleClick={stop} onClick={e => { stop(e); if (e.target === e.currentTarget) onClose(); }}>
      <section>
        <header>
          {summary || <h2>{title}</h2>}
          <button aria-label="Close" onClick={onClose}><X size={21} /></button>
        </header>
        <div className="message-sheet-body">{children}</div>
      </section>
    </dialog>, document.body
  );
}
