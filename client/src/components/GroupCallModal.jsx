import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Capacitor } from "@capacitor/core";
import { useGroupCallStore } from "../store/useGroupCallStore";
import { useChatStore } from "../store/useChatStore";
import { useFriendStore } from "../store/useFriendStore";
import { useAuthStore } from "../store/useAuthStore";
import { useBackHandler } from "../lib/backNavigation";
import { useAudioLevel } from "../hooks/useAudioLevel";
import { formatCallTimer } from "../lib/webrtcConfig";
import CallAvatar from "./call/CallAvatar";
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  PhoneOff,
  Volume2,
  VolumeX,
  Phone,
  Minimize2,
  Maximize2,
  SwitchCamera,
  Sparkles,
  Users,
} from "lucide-react";

const GROUP_REACTIONS = ["🔥", "👏", "❤️", "😂", "🚀", "💯"];

export default function GroupCallModal() {
  const {
    groupCallState,
    roomName,
    localStream,
    remoteStreams,
    participants,
    isMuted,
    isVideoOff,
    isSpeakerOn,
    isMinimized,
    currentFacingMode,
    callDuration,
    liveReactions,
    toggleMute,
    toggleVideo,
    toggleSpeaker,
    switchCamera,
    setMinimized,
    sendGroupReaction,
    leaveGroupCall,
  } = useGroupCallStore();

  const users = useChatStore((s) => s.users);
  const friends = useFriendStore((s) => s.friends);
  const authUser = useAuthStore((s) => s.authUser);

  const [spotlightId, setSpotlightId] = useState(null);
  const [showReactions, setShowReactions] = useState(false);

  const isNative = Capacitor.isNativePlatform();

  useEffect(() => {
    if (groupCallState !== "idle") return undefined;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setSpotlightId(null);
      setShowReactions(false);
    });
    return () => {
      active = false;
    };
  }, [groupCallState]);

  useBackHandler(
    groupCallState !== "idle" && !isMinimized,
    () => setMinimized(true),
    "group-call-modal"
  );

  if (groupCallState === "idle") return null;

  const resolveMember = (uid) => {
    const meta = participants[uid];
    if (meta?.username) return meta;
    const found = [...(users || []), ...(friends || [])].find(
      (u) => (u._id || u.id)?.toString() === String(uid)
    );
    return {
      userId: uid,
      username: found?.username || `Member ${String(uid).slice(-4)}`,
      profilePic: found?.profilePic || "",
      isMuted: meta?.isMuted ?? false,
      isVideoOff: meta?.isVideoOff ?? false,
    };
  };

  const remoteEntries = Object.entries(remoteStreams || {});
  const totalCount = 1 + remoteEntries.length;

  const gridClass =
    totalCount <= 1
      ? "grid-cols-1 max-w-2xl mx-auto"
      : totalCount === 2
        ? "grid-cols-1 md:grid-cols-2 max-w-5xl mx-auto"
        : totalCount <= 4
          ? "grid-cols-2 max-w-5xl mx-auto"
          : "grid-cols-2 md:grid-cols-3 lg:grid-cols-4";

  const content = (
    <>
      {/* Always keep remote audio alive even when minimized or tiles toggle */}
      {remoteEntries.map(([uid, stream]) => (
        <GroupAudioSink key={`audio-${uid}`} stream={stream} muted={!isNative && !isSpeakerOn} />
      ))}

      {isMinimized ? (
        <div
          data-testid="group-call-minimized-pill"
          className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-3 sm:bottom-6 sm:right-6 z-[99999] w-72 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-white/15 bg-zinc-900/95 backdrop-blur-2xl shadow-2xl text-white p-2.5 flex items-center gap-3 animate-scaleIn select-none"
        >
          <button
            type="button"
            onClick={() => setMinimized(false)}
            className="w-11 h-11 rounded-xl bg-sky-500/20 border border-sky-400/30 text-sky-300 flex items-center justify-center shrink-0 bouncy-icon cursor-pointer"
            title="Expand Group Call"
          >
            <Maximize2 size={18} />
          </button>
          <div onClick={() => setMinimized(false)} className="flex-1 min-w-0 cursor-pointer">
            <p className="text-xs font-semibold truncate">{roomName || "Group Call"}</p>
            <p className="text-[11px] text-emerald-400 font-mono flex items-center gap-1.5">
              <span>{totalCount} live</span>
              <span>•</span>
              <span>{formatCallTimer(callDuration)}</span>
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleMute}
              className={`p-2 rounded-full bouncy-icon cursor-pointer ${
                isMuted ? "bg-rose-500 text-white" : "bg-white/10 hover:bg-white/20 text-white"
              }`}
            >
              {isMuted ? <MicOff size={15} /> : <Mic size={15} />}
            </button>
            <button
              type="button"
              onClick={leaveGroupCall}
              className="p-2 rounded-full bg-rose-500 hover:bg-rose-600 text-white bouncy-icon cursor-pointer"
            >
              <PhoneOff size={15} />
            </button>
          </div>
        </div>
      ) : (
        <div
          data-testid="group-call-modal"
          className="fixed inset-0 z-[99999] w-screen h-[100dvh] bg-zinc-950/95 backdrop-blur-3xl flex flex-col justify-between p-2.5 sm:p-4 md:p-6 pt-[max(0.65rem,env(safe-area-inset-top))] pb-[max(0.65rem,env(safe-area-inset-bottom))] text-white select-none overflow-hidden animate-fadeIn"
        >
          {/* Top Bar */}
          <div className="w-full max-w-6xl mx-auto flex items-center justify-between gap-2 z-20 rounded-2xl bg-white/[0.07] border border-white/[0.12] px-3 sm:px-4 py-2 backdrop-blur-2xl">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMinimized(true)}
                className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white/90 bouncy-icon cursor-pointer shrink-0"
                title="Minimize Group Call"
              >
                <Minimize2 size={16} />
              </button>
              <div className="min-w-0">
                <h3 className="font-semibold text-sm sm:text-base truncate">{roomName || "Group Call"}</h3>
                <p className="text-[11px] text-white/65 flex items-center gap-1.5">
                  <Users size={11} className="text-sky-400" />
                  <span>{totalCount} {totalCount === 1 ? "participant" : "participants"}</span>
                </p>
              </div>
            </div>
            <div className="px-3 py-1 rounded-full bg-black/35 border border-white/[0.12] text-xs font-mono text-emerald-400 flex items-center gap-1.5 shrink-0">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              {formatCallTimer(callDuration)}
            </div>
          </div>

          {/* Participant Grid */}
          <div className="relative flex-1 w-full max-w-6xl mx-auto my-2 sm:my-3 overflow-y-auto custom-scrollbar min-h-0 flex items-center">
            <div className={`w-full grid ${gridClass} gap-2.5 sm:gap-3.5 auto-rows-fr`}>
              {/* Local Participant Tile */}
              <ParticipantTile
                stream={localStream}
                name={authUser?.username || "You"}
                profilePic={authUser?.profilePic || ""}
                isSelf
                mirror={currentFacingMode === "user"}
                isMuted={isMuted}
                isVideoOff={isVideoOff}
                isSpotlight={spotlightId === "self"}
                onToggleSpotlight={() => setSpotlightId((prev) => (prev === "self" ? null : "self"))}
              />

              {/* Remote Participants */}
              {remoteEntries.map(([uid, stream]) => {
                const member = resolveMember(uid);
                return (
                  <ParticipantTile
                    key={uid}
                    stream={stream}
                    name={member.username}
                    profilePic={member.profilePic}
                    isMuted={member.isMuted}
                    isVideoOff={member.isVideoOff}
                    isSpotlight={spotlightId === uid}
                    onToggleSpotlight={() => setSpotlightId((prev) => (prev === uid ? null : uid))}
                  />
                );
              })}
            </div>

            {/* Live Group Reactions */}
            <div className="absolute inset-0 pointer-events-none z-30 overflow-hidden">
              {liveReactions.map((r) => (
                <div
                  key={r.id}
                  style={{ left: `${r.left}%` }}
                  className="absolute bottom-14 flex flex-col items-center animate-call-reaction"
                >
                  <span className="text-3xl drop-shadow-lg">{r.emoji}</span>
                  <span className="text-[10px] font-medium bg-black/60 px-2 py-0.5 rounded-full text-white/90">
                    {r.senderName}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Control Dock */}
          <div className="relative z-30 w-full flex justify-center call-safe-bottom">
            {showReactions && (
              <div className="absolute bottom-full mb-3 bg-zinc-900/95 backdrop-blur-2xl border border-white/15 rounded-full px-3 py-1.5 flex items-center gap-1.5 shadow-2xl animate-scaleIn">
                {GROUP_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      sendGroupReaction(emoji);
                      setShowReactions(false);
                    }}
                    className="text-xl hover:scale-125 transition-transform p-1 cursor-pointer"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center justify-center gap-2 sm:gap-3 bg-white/[0.09] backdrop-blur-3xl border border-white/15 px-3 sm:px-5 py-2.5 sm:py-3 rounded-full shadow-2xl">
              <button
                type="button"
                onClick={toggleMute}
                className={`p-3 sm:p-3.5 rounded-full bouncy-icon cursor-pointer ${
                  isMuted ? "bg-rose-500 text-white" : "bg-white/[0.12] hover:bg-white/[0.22] text-white"
                }`}
                title={isMuted ? "Unmute" : "Mute"}
              >
                {isMuted ? <MicOff size={18} /> : <Mic size={18} />}
              </button>

              <button
                type="button"
                onClick={toggleVideo}
                className={`p-3 sm:p-3.5 rounded-full bouncy-icon cursor-pointer ${
                  isVideoOff ? "bg-rose-500 text-white" : "bg-white/[0.12] hover:bg-white/[0.22] text-white"
                }`}
                title={isVideoOff ? "Turn Camera On" : "Turn Camera Off"}
              >
                {isVideoOff ? <VideoOff size={18} /> : <Video size={18} />}
              </button>

              {!isVideoOff && (
                <button
                  type="button"
                  onClick={switchCamera}
                  className="p-3 sm:p-3.5 rounded-full bg-white/[0.12] hover:bg-white/[0.22] text-white bouncy-icon cursor-pointer"
                  title="Flip Camera"
                >
                  <SwitchCamera size={18} />
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowReactions((v) => !v)}
                className="p-3 sm:p-3.5 rounded-full bg-white/[0.12] hover:bg-white/[0.22] text-amber-300 bouncy-icon cursor-pointer"
                title="Send Reaction"
              >
                <Sparkles size={18} />
              </button>

              <button
                type="button"
                onClick={toggleSpeaker}
                className={`p-3 sm:p-3.5 rounded-full bouncy-icon cursor-pointer ${
                  isSpeakerOn ? "bg-white/20 text-white" : "bg-white/10 text-white/60"
                }`}
                title={isSpeakerOn ? "Speaker On" : "Speaker Off"}
              >
                {isSpeakerOn ? <Volume2 size={18} /> : isNative ? <Phone size={18} /> : <VolumeX size={18} />}
              </button>

              <button
                type="button"
                onClick={leaveGroupCall}
                className="px-4 sm:px-5 py-3 sm:py-3.5 rounded-full bg-rose-500 hover:bg-rose-600 text-white font-semibold text-xs sm:text-sm flex items-center gap-1.5 shadow-lg shadow-rose-500/35 bouncy-icon cursor-pointer ml-1"
                title="Leave Group Call"
              >
                <PhoneOff size={18} />
                <span className="hidden sm:inline">Leave</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
}

function GroupAudioSink({ stream, muted }) {
  const audioRef = useRef(null);
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !stream) return undefined;
    if (el.srcObject !== stream) el.srcObject = stream;
    el.muted = !!muted;
    el.play?.().catch(() => {});
    return () => {
      try {
        el.pause?.();
        el.srcObject = null;
      } catch {}
    };
  }, [stream, muted]);
  return <audio ref={audioRef} autoPlay playsInline className="hidden" />;
}

function ParticipantTile({
  stream,
  name,
  profilePic,
  isSelf = false,
  mirror = false,
  isMuted = false,
  isVideoOff = false,
  isSpotlight = false,
  onToggleSpotlight,
}) {
  const videoRef = useRef(null);
  const level = useAudioLevel(stream, !isMuted);
  const hasVideo =
    !isVideoOff && Boolean(stream && stream.getVideoTracks?.().some((t) => t.readyState === "live"));

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (stream && hasVideo) {
      if (el.srcObject !== stream) el.srcObject = stream;
      el.play?.().catch(() => {});
    } else if (el.srcObject) {
      try {
        el.srcObject = null;
      } catch {}
    }
    return () => {
      try {
        if (el) el.srcObject = null;
      } catch {}
    };
  }, [stream, hasVideo]);

  const speaking = !isMuted && level > 0.08;

  return (
    <div
      onClick={onToggleSpotlight}
      className={`relative aspect-video min-h-[150px] sm:min-h-[200px] rounded-2xl overflow-hidden bg-zinc-900 border transition-all cursor-pointer select-none flex items-center justify-center ${
        isSpotlight ? "col-span-full row-span-2 aspect-video max-h-[60vh]" : ""
      } ${
        speaking
          ? "border-emerald-400/75 ring-2 ring-emerald-400/35 shadow-[0_0_24px_-4px_rgba(16,185,129,0.5)]"
          : "border-white/[0.12] shadow-xl"
      }`}
    >
      {hasVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`w-full h-full object-cover ${mirror ? "-scale-x-100" : ""}`}
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 p-4">
          <div className="relative flex items-center justify-center">
            <div
              className="absolute inset-0 rounded-full bg-emerald-400/25 transition-transform duration-100"
              style={{ transform: `scale(${1 + level * 0.45})`, opacity: speaking ? 0.9 : 0 }}
            />
            <CallAvatar src={profilePic} name={name} className="w-16 h-16 sm:w-20 sm:h-20" textSize="text-xl" />
          </div>
          {isVideoOff && <span className="text-[11px] text-white/55">Camera off</span>}
        </div>
      )}

      <div className="absolute bottom-2.5 left-2.5 flex items-center gap-1.5 bg-black/60 backdrop-blur-md border border-white/10 px-2.5 py-1 rounded-full text-xs font-medium text-white max-w-[85%]">
        <span className="truncate">{isSelf ? `${name} (You)` : name}</span>
        {isMuted && <MicOff size={12} className="text-rose-400 shrink-0" />}
      </div>
    </div>
  );
}
