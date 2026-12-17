import { createPortal } from "react-dom";
import { useLayoutEffect, useRef, useState } from "react";
import { LocateFixed, Radio, X } from "lucide-react";
import { useChatStore } from "../store/useChatStore";
import { useBackHandler } from "../lib/backNavigation";
import { showNotice } from "../lib/prompts";
import { useShareTime } from "../lib/useShareTime";

export function StopSharing({ messageId, compact }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function stop(event) {
    event.stopPropagation();
    if (busy) return;
    setBusy(true);
    const { success } = await useChatStore.getState().stopLiveLocation(messageId);
    if (!success && compact) showNotice("GPS updates stopped on this device. Open the location in chat and retry Stop to notify everyone.");
    setFailed(!success);
    setBusy(false);
  }
  return <>
    {failed && <small role="alert">Couldn’t confirm with the server. Try again.</small>}
    <button type="button" className="geo-stop" disabled={busy} onClick={stop} aria-label="Stop sharing">
      {busy ? "Stopping…" : failed ? "Retry stop" : compact ? "Stop" : "Stop sharing"}
    </button>
  </>;
}

export function LiveShareBar() {
  const session = useChatStore(state => state.liveShare);
  const { label } = useShareTime(session?.liveUntil);
  if (!session) return null;
  return <div className="geo-bar">
    <Radio size={17} />
    <div><strong>Live · {session.recipient}</strong><small>{session.status || label}</small></div>
    {session.messageId && <StopSharing compact messageId={session.messageId} />}
  </div>;
}

export function LocationSheet({ title, subtitle, onClose, children, expanded, busy }) {
  const ref = useRef(null);
  useBackHandler(true, onClose, "location-sheet");
  useLayoutEffect(() => {
    const node = ref.current;
    node.showModal();
    return () => node.close();
  }, []);
  return createPortal(<dialog className="geo-sheet" ref={ref} data-expanded={expanded} aria-label={title}
    onKeyDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
    onTouchStart={e => e.stopPropagation()} onTouchEnd={e => e.stopPropagation()}
    onContextMenu={e => e.stopPropagation()}
    onCancel={e => { e.preventDefault(); onClose(); }}
    onClick={e => {
      e.stopPropagation();
      if (e.target === ref.current) onClose();
    }}>
    <div className="geo-content">
      <header>
        <span><LocateFixed size={22} /></span>
        <div><h2>{title}</h2><p>{subtitle}</p></div>
        <button type="button" aria-label="Close location" onClick={onClose} disabled={busy}><X size={20} /></button>
      </header>
      {children}
    </div>
  </dialog>, document.body);
}
