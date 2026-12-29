import { useState } from "react";
import { createPortal } from "react-dom";
import { LoaderCircle, MessageCircle, Phone, PhoneOff, Video } from "lucide-react";
import { useCallStore } from "../store/useCallStore";
import { soundManager } from "../lib/sound";
import { CallIdentity, CallSheet, CallSurface, PulseMark } from "./call/CallUI";

const replies = ["I'll call you right back.", "In a meeting — text me?", "Can't talk right now."];

export default function IncomingCallModal() {
  const incoming = useCallStore(s => s.callState === "incoming" && Boolean(s.peerUser));
  return incoming ? createPortal(<Incoming />, document.body) : null;
}

function Incoming() {
  const peerUser = useCallStore((s) => s.peerUser);
  const callType = useCallStore((s) => s.callType);
  const isAnswering = useCallStore((s) => s.isAnswering);
  const answerCall = useCallStore((s) => s.answerCall);
  const rejectCall = useCallStore((s) => s.rejectCall);
  const rejectCallWithMessage = useCallStore((s) => s.rejectCallWithMessage);
  const [showReplies, setShowReplies] = useState(false);
  const name = peerUser.name || peerUser.username || "Pulse User";
  const video = callType === "video";
  const decline = () => rejectCall("declined");
  const accept = (audioOnly = false) => {
    soundManager.initContext();
    answerCall({ audioOnly });
  };
  const status = isAnswering ? "Connecting…" : video ? "Incoming video call" : "Incoming voice call";
  return (
    <CallSurface testId="incoming-call-modal" className="pc-incoming" label={status + " from " + name} onBack={decline}
      onKeyDown={e => {
        if (e.key === "Enter" && !e.repeat && e.target === e.currentTarget && !isAnswering) accept();
      }}>
      <header className="pc-incoming-brand"><PulseMark /></header>
      <CallIdentity name={name} src={peerUser.profilePic} ringing={!isAnswering}
        status={<span role="status">{isAnswering ? <LoaderCircle className="pc-spin" /> : video ? <Video /> : <Phone />}{status}</span>} />
      <footer className="pc-answer">
        <button type="button" className="pc-reply" disabled={isAnswering} aria-haspopup="dialog" onClick={() => setShowReplies(true)}>
          <MessageCircle size={19} />Reply with message
        </button>
        <div className="pc-answer-actions">
          <button type="button" data-testid="incoming-decline-btn" title="Decline" onClick={decline} aria-label="Decline">
            <span className="pc-hang"><PhoneOff /></span>Decline
          </button>
          {video && <button type="button" data-testid="incoming-audio-only-btn" title="Answer with voice only"
            disabled={isAnswering} onClick={() => accept(true)} aria-label="Answer with voice only"><span><Phone /></span>Voice only</button>}
          <button type="button" data-testid="incoming-accept-btn" title="Accept" disabled={isAnswering} onClick={() => accept()} aria-label="Accept">
            <span className="pc-pickup">{isAnswering ? <LoaderCircle className="pc-spin" /> : video ? <Video /> : <Phone />}</span>
            {video ? "Accept video" : "Accept"}
          </button>
        </div>
      </footer>
      {showReplies && (
        <CallSheet title="Decline with a message" close={() => setShowReplies(false)}>
          <div className="pc-options">
            {replies.map(text => <button type="button" key={text} onClick={() => rejectCallWithMessage(text)}>{text}</button>)}
          </div>
        </CallSheet>
      )}
    </CallSurface>
  );
}
