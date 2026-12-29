import { useLayoutEffect } from "react";
import { usePanelMotion } from "../hooks/usePanelMotion";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useBackHandler } from "../lib/backNavigation";

export default function MessageSheet({ title, summary, onClose, children }) {
  const { panelRef: ref, dismiss } = usePanelMotion(onClose);
  useBackHandler(true, dismiss, "sheet-" + title);
  useLayoutEffect(() => {
    const el = ref.current;
    el.showModal();
    el.focus({ preventScroll: true });
    return () => el.close();
  }, [ref]);
  // React portals still bubble up to the message that opened them.
  const stop = e => e.stopPropagation();
  return createPortal(
    <dialog ref={ref} className="message-sheet motion-panel" aria-label={title}
      onCancel={e => { e.preventDefault(); stop(e); dismiss(); }}
      onContextMenu={e => { stop(e); e.preventDefault(); }}
      onPointerDown={stop} onMouseDown={stop} onTouchStart={stop} onTouchEnd={stop}
      onDoubleClick={stop} onClick={e => { stop(e); if (e.target === e.currentTarget) dismiss(); }}>
      <section>
        <header>
          {summary || <h2>{title}</h2>}
          <button type="button" aria-label="Close" onClick={dismiss}><X size={21} /></button>
        </header>
        <div className="message-sheet-body">{children}</div>
      </section>
    </dialog>, document.body
  );
}
