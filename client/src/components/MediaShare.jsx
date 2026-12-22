import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Search, Send, X } from "lucide-react";
import ChatAvatar from "./ChatAvatar";
import { usePanelMotion } from "../hooks/usePanelMotion";
import { useBackHandler } from "../lib/backNavigation";
import { useChatStore } from "../store/useChatStore";
import { useFriendStore } from "../store/useFriendStore";
import { useAuthStore } from "../store/useAuthStore";

export default function MediaShare({ item, onClose }) {
  const { panelRef: dialog, dismiss } = usePanelMotion(onClose);
  useBackHandler(true, dismiss, "media-share");
  const timer = useRef(null);
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState(null);
  const [caption, setCaption] = useState("");
  const [status, setStatus] = useState("");
  const rooms = useChatStore(s => s.rooms);
  const friends = useFriendStore(s => s.friends);
  const me = useAuthStore(s => s.authUser);
  const busy = status === "sending" || status === "sent";

  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => {
      clearTimeout(timer.current);
      node.close();
    };
  }, [dialog]);

  const choices = [
    ...(me ? [{ id: me._id, name: "Saved Messages", type: "user", icon: "bookmark" }] : []),
    ...(rooms || []).map(r => ({ id: r._id, name: r.name, type: "room", photo: r.avatar, icon: "groups" })),
    ...(friends || []).map(f => ({ id: f._id, name: f.username, type: "user", photo: f.profilePic })),
  ].filter(choice => choice.id && choice.name?.toLowerCase().includes(query.trim().toLowerCase()));

  async function send(event) {
    event.preventDefault();
    if (!target || busy || item.private) return;
    setStatus("sending");
    const { image, videoNote, file } = item.message;
    const result = await useChatStore.getState().forwardMessage({
      message: { image, videoNote, file, isSticker: item.kind === "sticker", text: caption.trim() },
      targetChat: target,
    });
    if (!dialog.current) return;
    setStatus(result?.success ? "sent" : "failed");
    if (result?.success) timer.current = setTimeout(onClose, 750);
  }

  return (
    <dialog ref={dialog} className="media-share motion-panel" aria-label="Forward media"
      onCancel={e => { e.preventDefault(); e.stopPropagation(); dismiss(); }}
      onClick={e => { if (e.target === e.currentTarget) dismiss(); }}>
      <form onSubmit={send}>
        <header><strong>Forward to</strong><button type="button" aria-label="Close forwarding" onClick={dismiss}><X /></button></header>
        <label><Search /><input type="search" placeholder="Search contacts and groups" aria-label="Search contacts and groups"
          value={query} onChange={e => setQuery(e.target.value)} /></label>
        <section>
          {choices.map(person => {
            const selected = target?.id === person.id && target.type === person.type;
            return (
              <button key={person.type + person.id} type="button" aria-pressed={selected} disabled={busy}
                onClick={() => { setTarget(person); setStatus(""); }}>
                <ChatAvatar name={person.name} src={person.photo} icon={person.icon} />
                <span>{person.name}</span>{selected && <Check />}
              </button>
            );
          })}
          {!choices.length && <p>No matches</p>}
        </section>
        <input aria-label="Add a message" placeholder="Add a message…" value={caption}
          onChange={e => setCaption(e.target.value)} disabled={busy} />
        {status === "failed" && <p role="alert">Couldn’t forward this item. Try again.</p>}
        <button type="submit" disabled={!target || busy}>
          {status === "sending" ? <Loader2 className="animate-spin" /> : status === "sent" ? <Check /> : <Send />}
          {status === "sent" ? "Sent" : target ? "Send to " + target.name : "Select a recipient"}
        </button>
      </form>
    </dialog>
  );
}
