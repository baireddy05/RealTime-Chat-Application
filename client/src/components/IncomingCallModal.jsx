import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useCallStore } from "../store/useCallStore";
import { useBackHandler } from "../lib/backNavigation";
import { soundManager } from "../lib/sound";
import { Phone, PhoneOff, Video, MessageSquare, ShieldCheck, Mic } from "lucide-react";
import CallAvatar from "./call/CallAvatar";

const QUICK_REPLIES = [
  "I'll call you right back.",
  "In a meeting — text me?",
  "Can't talk right now.",
];

const IncomingCallModal = () => {
  const {
    callState,
    callType,
    peerUser,
    answerCall,
    rejectCall,
    rejectCallWithMessage,
  } = useCallStore();
  const [showReplies, setShowReplies] = useState(false);

  // Mobile hardware back declines rather than trapping the user
  useBackHandler(callState === "incoming", () => rejectCall("declined"), "incoming_call_modal");

  useEffect(() => {
    if (callState !== "incoming") {
      queueMicrotask(() => setShowReplies(false));
      return;
    }
    const onKeyDown = (e) => {
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
      if (e.key === "Enter") {
        e.preventDefault();
        soundManager.initContext();
        answerCall();
      } else if (e.key === "Escape") {
        e.preventDefault();
        rejectCall("declined");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [callState, answerCall, rejectCall]);

  if (callState !== "incoming" || !peerUser) {
    return null;
  }

  const displayName = peerUser?.name || peerUser?.username || "Pulse User";
  const isVideo = callType === "video";

  const handleAccept = (audioOnly = false) => {
    soundManager.initContext();
    answerCall({ audioOnly });
  };

  const modalContent = (
    <div
      data-testid="incoming-call-modal"
      className="fixed inset-0 z-[99999] w-screen h-[100dvh] bg-[#07090f]/95 md:bg-black/70 backdrop-blur-2xl flex items-center justify-center p-0 md:p-6 animate-backdropIn select-none overflow-hidden"
    >
      {/* Ambient Aurora Orbs */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-28 -left-24 w-96 h-96 rounded-full bg-sky-500/20 blur-3xl" />
        <div className="absolute -bottom-28 -right-24 w-96 h-96 rounded-full bg-emerald-500/20 blur-3xl" />
      </div>

      {/* Adaptive Spotlight Card: Fullscreen edge-to-edge glass on phone, sleek spotlight card on desktop */}
      <div className="relative z-10 w-full h-full md:h-auto md:max-w-md md:rounded-[34px] border-0 md:border md:border-white/15 bg-zinc-950/75 md:bg-zinc-900/85 backdrop-blur-3xl shadow-2xl text-white flex flex-col justify-between items-center px-6 pt-[max(2.25rem,env(safe-area-inset-top))] pb-[max(2.25rem,env(safe-area-inset-bottom))] md:py-9 md:px-8 animate-modalIn">
        {/* Top Encrypted & Call Type Capsule */}
        <div className="flex flex-col items-center gap-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.08] border border-white/[0.12] text-[11px] font-medium text-white/80 tracking-wide">
            <ShieldCheck size={13} className="text-emerald-400" />
            <span>Pulse {isVideo ? "HD Video" : "Voice"} Call</span>
          </div>
          <span className="text-[11px] text-white/50 hidden md:inline">
            Press <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-white/80 font-mono text-[10px]">Enter</kbd> to answer or{" "}
            <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-white/80 font-mono text-[10px]">Esc</kbd> to decline
          </span>
        </div>

        {/* Center Caller Identity + Sonar Waves */}
        <div className="flex flex-col items-center text-center my-6 md:my-8">
          <div className="relative flex items-center justify-center mb-6">
            <span className="absolute inset-0 rounded-full border-2 border-sky-400/50 animate-call-sonar pointer-events-none" />
            <span className="absolute inset-0 rounded-full border border-emerald-400/40 animate-call-sonar-delayed pointer-events-none" />
            <div className="relative z-10 p-1 rounded-full bg-gradient-to-br from-white/25 to-white/5 shadow-2xl">
              <CallAvatar
                src={peerUser?.profilePic}
                name={displayName}
                className="w-28 h-28 md:w-28 md:h-28"
                textSize="text-3xl"
              />
            </div>
          </div>

          <h2 className="text-2xl md:text-[26px] font-bold tracking-tight capitalize text-white max-w-[85vw] md:max-w-xs truncate">
            {displayName}
          </h2>
          <p className="mt-1.5 text-sm font-medium text-sky-300/90 flex items-center justify-center gap-1.5">
            {isVideo ? <Video size={15} /> : <Phone size={15} />}
            <span>Incoming {isVideo ? "video" : "voice"} call…</span>
          </p>
        </div>

        {/* Bottom Dock: Quick-Reply Tray + Tactile Answer/Decline Actions */}
        <div className="w-full flex flex-col items-center gap-4">
          {/* Quick-Reply Chips */}
          {showReplies ? (
            <div className="w-full flex flex-col gap-1.5 bg-white/[0.06] border border-white/10 rounded-2xl p-2 animate-scaleIn">
              {QUICK_REPLIES.map((msg) => (
                <button
                  key={msg}
                  type="button"
                  onClick={() => rejectCallWithMessage(msg)}
                  className="w-full text-left px-3 py-2 rounded-xl text-xs font-medium text-white/90 hover:bg-white/15 transition-colors bouncy-card cursor-pointer"
                >
                  {msg}
                </button>
              ))}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowReplies(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/15 border border-white/[0.12] text-xs font-medium text-white/80 bouncy-pill cursor-pointer"
            >
              <MessageSquare size={13} />
              <span>Reply with message</span>
            </button>
          )}

          {/* Main Action Buttons */}
          <div className="flex items-center justify-center gap-7 sm:gap-9 pt-2 w-full">
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                data-testid="incoming-decline-btn"
                onClick={() => rejectCall("declined")}
                className="w-16 h-16 rounded-full bg-rose-500 hover:bg-rose-600 text-white flex items-center justify-center shadow-[0_12px_30px_-6px_rgba(244,63,94,0.65)] bouncy-icon cursor-pointer"
                title="Decline"
              >
                <PhoneOff size={24} />
              </button>
              <span className="text-xs font-medium text-white/75">Decline</span>
            </div>

            {isVideo && (
              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  data-testid="incoming-audio-only-btn"
                  onClick={() => handleAccept(true)}
                  className="w-[52px] h-[52px] rounded-full bg-white/[0.12] hover:bg-white/20 border border-white/20 text-white flex items-center justify-center shadow-lg bouncy-icon cursor-pointer"
                  title="Answer with voice only"
                >
                  <Mic size={20} />
                </button>
                <span className="text-[11px] font-medium text-white/70">Voice only</span>
              </div>
            )}

            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                data-testid="incoming-accept-btn"
                onClick={() => handleAccept(false)}
                className="w-16 h-16 rounded-full bg-emerald-500 hover:bg-emerald-400 text-white flex items-center justify-center shadow-[0_12px_30px_-6px_rgba(16,185,129,0.65)] bouncy-icon cursor-pointer"
                title="Accept"
              >
                {isVideo ? <Video size={24} /> : <Phone size={24} />}
              </button>
              <span className="text-xs font-semibold text-emerald-400">Accept</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};

export default IncomingCallModal;
