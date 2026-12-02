import { useEffect, useRef, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import { Capacitor } from "@capacitor/core";
import { useCallStore } from "../store/useCallStore";
import { useBackHandler } from "../lib/backNavigation";
import { useAudioLevel } from "../hooks/useAudioLevel";
import { formatCallTimer } from "../lib/webrtcConfig";
import CallAvatar from "./call/CallAvatar";
import {
  PhoneOff,
  Mic,
  MicOff,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Phone,
  Sparkles,
  Monitor,
  MonitorOff,
  SwitchCamera,
  Maximize2,
  Minimize2,
  ArrowLeftRight,
  ShieldCheck,
  WifiOff,
  X,
  Smartphone,
} from "lucide-react";

const REACTION_EMOJIS = ["🔥", "⚡", "👏", "🚀", "❤️", "💯"];

const CallQualityBars = ({ quality, isReconnecting }) => {
  if (isReconnecting) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-300">
        <WifiOff size={12} className="animate-pulse" />
        <span className="hidden sm:inline">Reconnecting</span>
      </span>
    );
  }
  const activeBars = quality === "poor" ? 1 : quality === "fair" ? 2 : 3;
  const barColor =
    quality === "poor" ? "bg-rose-400" : quality === "fair" ? "bg-amber-400" : "bg-emerald-400";
  return (
    <span className="inline-flex items-end gap-0.5 h-3.5 px-1" title={`Signal: ${quality}`}>
      {[1, 2, 3].map((idx) => (
        <span
          key={idx}
          className={`w-1 rounded-full transition-colors ${
            idx <= activeBars ? barColor : "bg-white/25"
          }`}
          style={{ height: `${idx * 4 + 2}px` }}
        />
      ))}
    </span>
  );
};

const CallModal = () => {
  const {
    callState,
    callType,
    peerUser,
    localStream,
    remoteStream,
    isMuted,
    isVideoOff,
    isPeerMuted,
    isPeerVideoOff,
    isSpeakerOn,
    isScreenSharing,
    screenStream,
    currentFacingMode,
    hasMultipleCameras,
    isSwapped,
    isMinimized,
    isReconnecting,
    connectionQuality,
    callNotice,
    callEndBanner,
    liveReactions,
    peerIsPortrait,
    callDuration,
    sendLayoutUpdate,
    endCall,
    toggleMute,
    toggleVideo,
    toggleSpeaker,
    toggleScreenShare,
    switchCamera,
    toggleSwapVideo,
    setMinimized,
    sendReaction,
    dismissEndBanner,
    clearNotice,
  } = useCallStore();

  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const miniVideoRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const stageRef = useRef(null);

  const [showReactionPicker, setShowReactionPicker] = useState(false);
  const [fillMode, setFillMode] = useState("contain"); // 'contain' | 'cover'
  const [pipCorner, setPipCorner] = useState("br"); // 'br' | 'bl' | 'tr' | 'tl'
  const [pipDragOffset, setPipDragOffset] = useState(null);
  const pipDragStart = useRef(null);
  const pipDidDrag = useRef(false);

  const [localVideoSize, setLocalVideoSize] = useState({ w: 0, h: 0 });
  const [remoteVideoSize, setRemoteVideoSize] = useState({ w: 0, h: 0 });
  const [isWindowPortrait, setIsWindowPortrait] = useState(
    typeof window !== "undefined" ? window.innerHeight > window.innerWidth : false
  );

  const isNative = Capacitor.isNativePlatform();
  const isConnected = callState === "connected";
  const isAudioActive = callState === "calling" || callState === "connected";
  const canScreenShare =
    typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getDisplayMedia);

  // Audio reactive halo levels for avatar voice visualization
  const remoteAudioLevel = useAudioLevel(remoteStream, isConnected && !isPeerMuted);
  const localAudioLevel = useAudioLevel(localStream, isAudioActive && !isMuted);

  // Mobile back button minimizes an active connected call (or ends if still ringing)
  useBackHandler(
    isAudioActive && !isMinimized,
    () => {
      if (callState === "connected") setMinimized(true);
      else endCall();
    },
    "active_call_modal"
  );

  // Desktop keyboard shortcuts (M = mute, V = video, Esc = close picker / minimize)
  useEffect(() => {
    if (!isAudioActive) return;
    const onKeyDown = (e) => {
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
      if (e.code === "KeyM" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        toggleMute();
      } else if (e.code === "KeyV" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        toggleVideo();
      } else if (e.key === "Escape") {
        if (showReactionPicker) {
          setShowReactionPicker(false);
        } else if (!isMinimized && callState === "connected") {
          setMinimized(true);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isAudioActive, isMinimized, callState, showReactionPicker, toggleMute, toggleVideo, setMinimized]);

  const readVideoSize = (videoEl) => {
    if (!videoEl) return null;
    const { videoWidth, videoHeight } = videoEl;
    if (videoWidth && videoHeight) return { w: videoWidth, h: videoHeight };
    return null;
  };

  const handleLocalMetadata = useCallback((e) => {
    const size = readVideoSize(e.target);
    if (size) setLocalVideoSize(size);
  }, []);

  const handleRemoteMetadata = useCallback((e) => {
    const size = readVideoSize(e.target);
    if (size) setRemoteVideoSize(size);
  }, []);

  const checkOrientation = useCallback(() => {
    if (typeof window !== "undefined") {
      setIsWindowPortrait(window.innerHeight > window.innerWidth);
    }
    const localSize = readVideoSize(localVideoRef.current);
    if (localSize) {
      setLocalVideoSize((prev) =>
        prev.w === localSize.w && prev.h === localSize.h ? prev : localSize
      );
    } else if (localStream) {
      const settings = localStream.getVideoTracks?.()?.[0]?.getSettings?.();
      if (settings?.width && settings?.height) {
        setLocalVideoSize((prev) =>
          prev.w === settings.width && prev.h === settings.height
            ? prev
            : { w: settings.width, h: settings.height }
        );
      }
    }
    const remoteSize = readVideoSize(remoteVideoRef.current);
    if (remoteSize) {
      setRemoteVideoSize((prev) =>
        prev.w === remoteSize.w && prev.h === remoteSize.h ? prev : remoteSize
      );
    }
  }, [localStream]);

  useEffect(() => {
    if (!isAudioActive) {
      queueMicrotask(() => {
        setLocalVideoSize({ w: 0, h: 0 });
        setRemoteVideoSize({ w: 0, h: 0 });
        setShowReactionPicker(false);
        setFillMode("contain");
        setPipCorner("br");
        setPipDragOffset(null);
      });
      return;
    }
    queueMicrotask(checkOrientation);
    const id = setInterval(checkOrientation, 1000);
    window.addEventListener("resize", checkOrientation);
    window.addEventListener("orientationchange", checkOrientation);
    return () => {
      clearInterval(id);
      window.removeEventListener("resize", checkOrientation);
      window.removeEventListener("orientationchange", checkOrientation);
    };
  }, [isAudioActive, checkOrientation]);

  const layoutEmitTimer = useRef(null);
  useEffect(() => {
    if (!isAudioActive) return;
    const emit = () => {
      if (layoutEmitTimer.current) clearTimeout(layoutEmitTimer.current);
      layoutEmitTimer.current = setTimeout(() => sendLayoutUpdate?.(), 280);
    };
    emit();
    window.addEventListener("resize", emit);
    window.addEventListener("orientationchange", emit);
    return () => {
      window.removeEventListener("resize", emit);
      window.removeEventListener("orientationchange", emit);
      if (layoutEmitTimer.current) clearTimeout(layoutEmitTimer.current);
    };
  }, [isAudioActive, sendLayoutUpdate]);

  const bindLocalVideo = useCallback(
    (node) => {
      localVideoRef.current = node;
      if (!node) return;
      const streamToBind = isScreenSharing && screenStream ? screenStream : localStream;
      if (node.srcObject !== streamToBind) node.srcObject = streamToBind;
      node.play?.().catch(() => {});
      const size = readVideoSize(node);
      if (size) setLocalVideoSize(size);
    },
    [localStream, screenStream, isScreenSharing]
  );

  const bindRemoteVideo = useCallback(
    (node) => {
      remoteVideoRef.current = node;
      if (!node) return;
      if (remoteStream) {
        if (node.srcObject !== remoteStream) node.srcObject = remoteStream;
        node.play?.().catch(() => {});
        const size = readVideoSize(node);
        if (size) setRemoteVideoSize(size);
      } else if (node.srcObject) {
        try {
          node.srcObject = null;
        } catch {}
      }
    },
    [remoteStream]
  );

  const hasRemoteVideo =
    isConnected &&
    callType === "video" &&
    !isPeerVideoOff &&
    Boolean(remoteStream && remoteStream.getVideoTracks().some((t) => t.readyState === "live"));

  const hasLocalVideo =
    callType === "video" &&
    !isVideoOff &&
    Boolean(
      (isScreenSharing && screenStream) ||
        (localStream && localStream.getVideoTracks().some((t) => t.readyState === "live"))
    );

  useEffect(() => {
    const el = localVideoRef.current;
    if (!el) return;
    const streamToBind = isScreenSharing && screenStream ? screenStream : localStream;
    if (el.srcObject !== streamToBind) el.srcObject = streamToBind;
    el.play?.().catch(() => {});
  }, [localStream, screenStream, isScreenSharing, isSwapped, isMinimized]);

  useEffect(() => {
    const el = remoteVideoRef.current;
    if (!el) return;
    if (remoteStream) {
      if (el.srcObject !== remoteStream) el.srcObject = remoteStream;
      el.play?.().catch(() => {});
    } else if (el.srcObject) {
      try {
        el.srcObject = null;
      } catch {}
    }
  }, [remoteStream, isSwapped, hasRemoteVideo, isMinimized]);

  useEffect(() => {
    const el = miniVideoRef.current;
    if (!el) return;
    if (!isMinimized) {
      if (el.srcObject) {
        try { el.srcObject = null; } catch {}
      }
      return;
    }
    const streamToBind = hasRemoteVideo
      ? remoteStream
      : isScreenSharing && screenStream
        ? screenStream
        : localStream;
    if (streamToBind && el.srcObject !== streamToBind) {
      el.srcObject = streamToBind;
      el.play?.().catch(() => {});
    } else if (!streamToBind && el.srcObject) {
      try { el.srcObject = null; } catch {}
    }
  }, [isMinimized, callType, hasRemoteVideo, hasLocalVideo, isScreenSharing, screenStream, remoteStream, localStream]);

  // Keep dedicated <audio> mounted at all times across full/minimized modes
  useEffect(() => {
    const el = remoteAudioRef.current;
    if (el && remoteStream) {
      if (el.srcObject !== remoteStream) el.srcObject = remoteStream;
      // On Android native AudioManager handles loudspeaker/earpiece routing cleanly; never mute incoming voice!
      el.muted = isNative ? false : !isSpeakerOn;
      el.play?.().catch(() => {});
    }
  }, [remoteStream, isSpeakerOn, isNative, callState]);

  // Brief end-of-call summary card
  if (callState === "ended" && callEndBanner) {
    const endCard = (
      <div
        data-testid="call-ended-banner"
        className="fixed inset-0 z-[99999] bg-black/70 backdrop-blur-xl flex items-center justify-center p-4 animate-backdropIn select-none"
        onClick={dismissEndBanner}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-xs rounded-[30px] border border-white/15 bg-zinc-900/90 backdrop-blur-3xl p-6 text-center text-white shadow-2xl animate-modalIn flex flex-col items-center gap-3"
        >
          <CallAvatar src={peerUser?.profilePic} name={peerUser?.name || "Pulse User"} className="w-16 h-16" textSize="text-xl" />
          <div>
            <p className="font-semibold text-base capitalize truncate max-w-[220px]">
              {peerUser?.name || peerUser?.username || "Pulse User"}
            </p>
            <p
              className={`text-sm font-medium mt-0.5 ${
                callEndBanner.tone === "danger"
                  ? "text-rose-400"
                  : callEndBanner.tone === "warning"
                    ? "text-amber-300"
                    : "text-white/75"
              }`}
            >
              {callEndBanner.title}
            </p>
            {callEndBanner.subtitle && (
              <p className="text-xs text-white/50 font-mono mt-0.5">{callEndBanner.subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={dismissEndBanner}
            className="mt-1 px-4 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-xs font-medium text-white/90 bouncy-pill cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    );
    return typeof document !== "undefined" ? createPortal(endCard, document.body) : endCard;
  }

  if (!isAudioActive) {
    return null;
  }

  const peerName = peerUser?.name || peerUser?.username || "Pulse User";

  const isLocalPortrait =
    localVideoSize.h > 0 && localVideoSize.w > 0
      ? localVideoSize.h > localVideoSize.w
      : isWindowPortrait;
  const isRemotePortrait =
    remoteVideoSize.h > 0 && remoteVideoSize.w > 0
      ? remoteVideoSize.h > remoteVideoSize.w
      : typeof peerIsPortrait === "boolean"
        ? peerIsPortrait
        : false;

  const isMainPortrait = isSwapped ? !isScreenSharing && isLocalPortrait : hasRemoteVideo && isRemotePortrait;
  const isPipPortrait = isSwapped ? isRemotePortrait : !isScreenSharing && isLocalPortrait;

  // PiP corner snapping drag handlers
  const onPipPointerDown = (e) => {
    if (e.target.closest("button")) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pipDragStart.current = { x: e.clientX, y: e.clientY };
    pipDidDrag.current = false;
  };
  const onPipPointerMove = (e) => {
    if (!pipDragStart.current) return;
    const dx = e.clientX - pipDragStart.current.x;
    const dy = e.clientY - pipDragStart.current.y;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
      pipDidDrag.current = true;
      setPipDragOffset({ x: dx, y: dy });
    }
  };
  const onPipPointerUp = (e) => {
    if (!pipDragStart.current) return;
    const wasDrag = pipDidDrag.current;
    pipDragStart.current = null;
    pipDidDrag.current = false;
    setPipDragOffset(null);
    if (wasDrag && stageRef.current) {
      const rect = stageRef.current.getBoundingClientRect();
      const isRight = e.clientX > rect.left + rect.width / 2;
      const isBottom = e.clientY > rect.top + rect.height / 2;
      setPipCorner(`${isBottom ? "b" : "t"}${isRight ? "r" : "l"}`);
    } else {
      toggleSwapVideo();
    }
  };
  const onPipPointerCancel = () => {
    pipDragStart.current = null;
    pipDidDrag.current = false;
    setPipDragOffset(null);
  };

  const pipCornerClasses = {
    br: "bottom-3 sm:bottom-4 right-3 sm:right-4",
    bl: "bottom-3 sm:bottom-4 left-3 sm:left-4",
    tr: "top-12 sm:top-14 right-3 sm:right-4",
    tl: "top-12 sm:top-14 left-3 sm:left-4",
  }[pipCorner];

  const mainVideoObjectClass = fillMode === "cover" ? "object-cover" : "object-contain";

  const speakerLabel = isNative
    ? isSpeakerOn
      ? "Speaker"
      : "Earpiece"
    : isSpeakerOn
      ? "Audio On"
      : "Audio Muted";

  const modalContent = (
    <>
      {/* Persistent audio tag outside conditional full/minimized trees so minimizing never stops voice */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {isMinimized ? (
        <div
          data-testid="call-minimized-pill"
          className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-3 sm:bottom-6 sm:right-6 z-[99999] w-72 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-white/15 bg-zinc-900/95 backdrop-blur-2xl shadow-2xl text-white overflow-hidden animate-scaleIn select-none"
        >
          <div className="flex items-center gap-3 p-2.5">
            {/* Click thumbnail to return to full screen */}
            <button
              type="button"
              onClick={() => setMinimized(false)}
              className="relative w-12 h-14 rounded-xl overflow-hidden bg-zinc-800 shrink-0 flex items-center justify-center cursor-pointer bouncy-icon"
              title="Expand call"
            >
              {callType === "video" && (hasRemoteVideo || hasLocalVideo) ? (
                <video
                  ref={miniVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
              ) : (
                <CallAvatar src={peerUser?.profilePic} name={peerName} className="w-10 h-10" textSize="text-sm" />
              )}
              <span className="absolute bottom-1 right-1 p-0.5 rounded bg-black/60 text-white">
                <Maximize2 size={10} />
              </span>
            </button>

            <div
              onClick={() => setMinimized(false)}
              className="flex-1 min-w-0 cursor-pointer"
            >
              <p className="text-xs font-semibold capitalize truncate">{peerName}</p>
              <p className="text-[11px] font-mono text-emerald-400 flex items-center gap-1.5 mt-0.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                {isReconnecting
                  ? "Reconnecting…"
                  : isConnected
                    ? formatCallTimer(callDuration)
                    : "Calling…"}
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={toggleMute}
                className={`p-2 rounded-full bouncy-icon cursor-pointer ${
                  isMuted ? "bg-rose-500 text-white" : "bg-white/10 hover:bg-white/20 text-white"
                }`}
                title={isMuted ? "Unmute" : "Mute"}
              >
                {isMuted ? <MicOff size={15} /> : <Mic size={15} />}
              </button>
              <button
                type="button"
                onClick={endCall}
                className="p-2 rounded-full bg-rose-500 hover:bg-rose-600 text-white bouncy-icon cursor-pointer"
                title="End Call"
              >
                <PhoneOff size={15} />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div
          data-testid="call-modal"
          className="fixed inset-0 z-[99999] w-screen h-[100dvh] bg-zinc-950/95 backdrop-blur-3xl flex flex-col items-center justify-between p-2.5 sm:p-4 md:p-6 pt-[max(0.65rem,env(safe-area-inset-top))] pb-[max(0.65rem,env(safe-area-inset-bottom))] text-white select-none overflow-hidden animate-fadeIn"
          onClick={() => {
            if (remoteAudioRef.current && remoteAudioRef.current.paused) {
              remoteAudioRef.current.play().catch(() => {});
            }
          }}
        >
          {/* Ambient Lighting Orbs */}
          <div className="pointer-events-none fixed inset-0 overflow-hidden">
            <div className="absolute -top-36 -left-36 w-[460px] h-[460px] rounded-full bg-sky-500/15 blur-3xl" />
            <div className="absolute -bottom-36 -right-36 w-[480px] h-[480px] rounded-full bg-indigo-500/15 blur-3xl" />
          </div>

          {/* Floating Top Glass HUD Capsule */}
          <div className="w-full max-w-5xl flex items-center justify-between gap-2 z-20 rounded-2xl bg-white/[0.07] border border-white/[0.12] px-3 sm:px-4 py-2 sm:py-2.5 backdrop-blur-2xl shadow-lg">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                data-testid="call-minimize-btn"
                onClick={() => setMinimized(true)}
                className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white/90 bouncy-icon cursor-pointer shrink-0"
                title="Minimize call to browse chats"
              >
                <Minimize2 size={16} />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <h3 className="font-semibold text-sm sm:text-base tracking-tight capitalize truncate">
                    {peerName}
                  </h3>
                  <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/10 text-[10px] font-medium text-white/80 shrink-0">
                    <ShieldCheck size={11} className="text-emerald-400" />
                    {callType === "video" ? "HD Video" : "Voice"}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-white/65">
                  <span>
                    {isReconnecting
                      ? "Weak connection — reconnecting…"
                      : isConnected
                        ? "Connected"
                        : "Calling…"}
                  </span>
                  {isPeerMuted && (
                    <span className="inline-flex items-center gap-0.5 text-rose-300 font-medium">
                      <MicOff size={11} /> Muted
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isConnected && (
                <CallQualityBars quality={connectionQuality} isReconnecting={isReconnecting} />
              )}
              <div className="px-2.5 sm:px-3 py-1 rounded-full bg-black/35 border border-white/[0.12] text-xs font-mono font-medium">
                {isConnected ? (
                  <span className="text-emerald-400 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    {formatCallTimer(callDuration)}
                  </span>
                ) : (
                  <span className="text-amber-300 animate-pulse">Ringing…</span>
                )}
              </div>
            </div>
          </div>

          {/* Non-blocking Notice Pill */}
          {(callNotice || isReconnecting) && (
            <div className="fixed top-20 left-1/2 -translate-x-1/2 z-40 px-3.5 py-1.5 rounded-full bg-zinc-900/90 border border-amber-400/35 text-amber-200 text-xs font-medium shadow-xl backdrop-blur-xl flex items-center gap-2 animate-slideDown max-w-[90vw]">
              <span className="truncate">
                {callNotice || "Connection hiccup — attempting automatic ICE recovery…"}
              </span>
              {callNotice && (
                <button
                  type="button"
                  onClick={clearNotice}
                  className="text-white/60 hover:text-white cursor-pointer"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          )}

          {/* Main Stage */}
          <div
            ref={stageRef}
            data-layout={isMainPortrait ? "portrait" : "landscape"}
            className="w-full max-w-5xl flex-1 my-2 sm:my-3 relative rounded-3xl overflow-hidden border border-white/[0.12] bg-black/80 shadow-2xl flex items-center justify-center min-h-0 z-10"
          >
            {callType === "video" ? (
              <>
                {/* Main Stage Content */}
                {callState === "calling" ? (
                  /* Outgoing Ringing Video Stage: blurred self-preview behind crisp caller target card */
                  <div className="relative w-full h-full flex items-center justify-center overflow-hidden">
                    {!isVideoOff && localStream && (
                      <video
                        ref={bindLocalVideo}
                        autoPlay
                        playsInline
                        muted
                        onLoadedMetadata={handleLocalMetadata}
                        className={`absolute inset-0 w-full h-full object-cover opacity-55 scale-105 blur-[6px] ${
                          currentFacingMode === "user" ? "-scale-x-100" : ""
                        }`}
                      />
                    )}
                    <div className="relative z-10 flex flex-col items-center gap-4 p-6 text-center">
                      <div className="relative flex items-center justify-center">
                        <span className="absolute inset-0 rounded-full border-2 border-sky-400/50 animate-call-sonar pointer-events-none" />
                        <span className="absolute inset-0 rounded-full border border-white/30 animate-call-sonar-delayed pointer-events-none" />
                        <CallAvatar
                          src={peerUser?.profilePic}
                          name={peerName}
                          className="w-28 h-28 sm:w-32 sm:h-32 ring-2 ring-white/25 shadow-2xl"
                          textSize="text-3xl"
                        />
                      </div>
                      <div>
                        <h2 className="text-xl sm:text-2xl font-bold capitalize tracking-tight">
                          {peerName}
                        </h2>
                        <p className="text-xs sm:text-sm text-white/75 mt-1">
                          Waiting for recipient to answer…
                        </p>
                      </div>
                    </div>
                  </div>
                ) : !isSwapped ? (
                  hasRemoteVideo ? (
                    <div className="relative w-full h-full flex items-center justify-center bg-zinc-950">
                      <video
                        ref={bindRemoteVideo}
                        autoPlay
                        playsInline
                        muted
                        onLoadedMetadata={handleRemoteMetadata}
                        className={`w-full h-full bg-black transition-all ${mainVideoObjectClass}`}
                      />
                      {remoteVideoSize.w === 0 && (
                        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 bg-zinc-950/90">
                          <CallAvatar src={peerUser?.profilePic} name={peerName} className="w-24 h-24 ring-2 ring-white/15 shadow-2xl" textSize="text-3xl" />
                          <p className="text-xs font-medium text-white/70">Connecting video…</p>
                        </div>
                      )}
                    </div>
                  ) : (
                    /* Peer camera is off — show voice-reactive peer avatar */
                    <div className="flex flex-col items-center gap-4 text-center p-6">
                      <div className="relative flex items-center justify-center">
                        <div
                          className="absolute inset-0 rounded-full bg-sky-500/25 transition-transform duration-100 pointer-events-none"
                          style={{
                            transform: `scale(${1 + remoteAudioLevel * 0.45})`,
                            opacity: remoteAudioLevel > 0.04 ? 0.85 : 0,
                          }}
                        />
                        <CallAvatar
                          src={peerUser?.profilePic}
                          name={peerName}
                          className="w-28 h-28 sm:w-32 sm:h-32 ring-2 ring-white/20 shadow-2xl"
                          textSize="text-3xl"
                        />
                      </div>
                      <div>
                        <h2 className="text-xl font-semibold capitalize">{peerName}</h2>
                        <p className="text-xs text-white/65 mt-1">
                          {isPeerVideoOff ? "Camera is turned off" : "Waiting for peer video…"}
                        </p>
                      </div>
                    </div>
                  )
                ) : hasLocalVideo ? (
                  <video
                    ref={bindLocalVideo}
                    autoPlay
                    playsInline
                    muted
                    onLoadedMetadata={handleLocalMetadata}
                    className={`w-full h-full bg-black ${mainVideoObjectClass} ${
                      currentFacingMode === "user" && !isScreenSharing ? "-scale-x-100" : ""
                    }`}
                  />
                ) : (
                  /* Fixed swapped blank-black bug: explicit local camera-off stage */
                  <div className="flex flex-col items-center gap-3 text-center p-6">
                    <div className="w-20 h-20 rounded-full bg-white/10 border border-white/15 flex items-center justify-center text-white/75">
                      <VideoOff size={30} />
                    </div>
                    <p className="text-sm font-medium text-white/85">Your camera is off</p>
                    <button
                      type="button"
                      onClick={toggleVideo}
                      className="px-3.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-xs font-semibold bouncy-pill cursor-pointer"
                    >
                      Turn Camera On
                    </button>
                  </div>
                )}

                {/* Screen Share & Portrait Badges */}
                <div className="absolute top-3 left-3 z-20 flex items-center gap-2">
                  {isScreenSharing && (
                    <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-emerald-300 text-[11px] font-medium backdrop-blur-md">
                      <Monitor size={13} />
                      <span>Sharing Screen</span>
                    </div>
                  )}
                  {!isScreenSharing && isMainPortrait && isConnected && (
                    <div className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/55 border border-white/15 text-white/85 text-[10px] font-medium backdrop-blur-md">
                      <Smartphone size={11} />
                      <span>Portrait</span>
                    </div>
                  )}
                </div>

                {/* Main Fit Mode Toggle (Contain vs Fill) when connected video active */}
                {isConnected && (hasRemoteVideo || (isSwapped && hasLocalVideo)) && (
                  <button
                    type="button"
                    onClick={() => setFillMode((m) => (m === "contain" ? "cover" : "contain"))}
                    className="absolute top-3 right-3 z-20 px-2.5 py-1 rounded-full bg-black/55 hover:bg-black/75 border border-white/15 text-[11px] font-medium text-white/85 backdrop-blur-md bouncy-pill cursor-pointer"
                    title="Toggle Fit / Fill framing"
                  >
                    {fillMode === "contain" ? "Fill Screen" : "Fit Frame"}
                  </button>
                )}

                {/* Draggable 4-Corner Snapping Picture-in-Picture (Visible when connected) */}
                {isConnected && (
                  <div
                    onPointerDown={onPipPointerDown}
                    onPointerMove={onPipPointerMove}
                    onPointerUp={onPipPointerUp}
                    onPointerCancel={onPipPointerCancel}
                    data-layout={isPipPortrait ? "portrait" : "landscape"}
                    style={
                      pipDragOffset
                        ? { transform: `translate3d(${pipDragOffset.x}px, ${pipDragOffset.y}px, 0)` }
                        : undefined
                    }
                    className={`absolute ${pipCornerClasses} z-20 cursor-grab active:cursor-grabbing overflow-hidden rounded-2xl border border-white/25 shadow-2xl bg-zinc-900/95 backdrop-blur-xl touch-none ${
                      pipDragOffset ? "" : "transition-all duration-300"
                    } ${
                      isPipPortrait
                        ? "w-24 sm:w-32 md:w-36 aspect-[3/4]"
                        : "w-32 sm:w-44 md:w-48 aspect-video"
                    }`}
                  >
                    {!isSwapped ? (
                      hasLocalVideo ? (
                        <video
                          ref={bindLocalVideo}
                          autoPlay
                          playsInline
                          muted
                          onLoadedMetadata={handleLocalMetadata}
                          className={`w-full h-full object-cover ${
                            currentFacingMode === "user" && !isScreenSharing ? "-scale-x-100" : ""
                          }`}
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center bg-zinc-900 text-white/65 text-[10px] gap-1 p-2 text-center">
                          <VideoOff size={16} />
                          <span>Cam Off</span>
                        </div>
                      )
                    ) : hasRemoteVideo ? (
                      <video
                        ref={bindRemoteVideo}
                        autoPlay
                        playsInline
                        muted
                        onLoadedMetadata={handleRemoteMetadata}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center bg-zinc-900 text-white/75 text-[10px] gap-1 p-2 text-center">
                        <CallAvatar src={peerUser?.profilePic} name={peerName} className="w-8 h-8" textSize="text-xs" />
                        <span className="truncate max-w-full">{peerName}</span>
                      </div>
                    )}

                    {/* Always touch-accessible mini PiP action pills */}
                    <div className="absolute top-1.5 right-1.5 flex items-center gap-1 bg-black/55 backdrop-blur-md p-0.5 rounded-lg border border-white/10">
                      {!isSwapped && hasLocalVideo && !isScreenSharing && (hasMultipleCameras || isNative) && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            switchCamera();
                          }}
                          className="p-1 rounded text-white/85 hover:text-white hover:bg-white/20 cursor-pointer"
                          title="Switch Camera"
                        >
                          <SwitchCamera size={12} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSwapVideo();
                        }}
                        className="p-1 rounded text-white/85 hover:text-white hover:bg-white/20 cursor-pointer"
                        title="Swap Video"
                      >
                        <ArrowLeftRight size={12} />
                      </button>
                    </div>

                    <div className="absolute bottom-1.5 left-1.5 flex items-center gap-1 text-[10px] font-medium text-white bg-black/60 backdrop-blur-md px-1.5 py-0.5 rounded-md max-w-[85%]">
                      <span className="truncate">{!isSwapped ? "You" : peerName}</span>
                    </div>
                  </div>
                )}
              </>
            ) : (
              /* Voice Call Stage with Live Web Audio Activity Rings */
              <div className="flex flex-col items-center justify-center gap-6 p-6 w-full h-full">
                <div className="relative flex items-center justify-center">
                  {callState === "calling" && (
                    <>
                      <span className="absolute inset-0 rounded-full border-2 border-sky-400/50 animate-call-sonar pointer-events-none" />
                      <span className="absolute inset-0 rounded-full border border-white/25 animate-call-sonar-delayed pointer-events-none" />
                    </>
                  )}
                  {isConnected && (
                    <>
                      <div
                        className="absolute inset-0 rounded-full bg-emerald-400/20 transition-transform duration-100 pointer-events-none"
                        style={{
                          transform: `scale(${1.08 + remoteAudioLevel * 0.55})`,
                          opacity: remoteAudioLevel > 0.03 ? 0.85 : 0.25,
                        }}
                      />
                      <div
                        className="absolute inset-0 rounded-full border-2 border-sky-400/40 transition-transform duration-100 pointer-events-none"
                        style={{
                          transform: `scale(${1.02 + localAudioLevel * 0.35})`,
                          opacity: localAudioLevel > 0.03 ? 0.8 : 0.15,
                        }}
                      />
                    </>
                  )}
                  <div className="relative z-10 p-1 rounded-full bg-white/15 shadow-2xl">
                    <CallAvatar
                      src={peerUser?.profilePic}
                      name={peerName}
                      className="w-28 h-28 sm:w-36 sm:h-36"
                      textSize="text-4xl"
                    />
                  </div>
                </div>

                <div className="text-center z-10">
                  <h2 className="text-2xl sm:text-3xl font-bold capitalize tracking-tight">
                    {peerName}
                  </h2>
                  <p className="text-sm text-white/75 mt-1 font-mono">
                    {isReconnecting
                      ? "Reconnecting…"
                      : isConnected
                        ? formatCallTimer(callDuration)
                        : "Calling…"}
                  </p>
                  <div className="flex items-center justify-center gap-2 mt-3 flex-wrap">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 text-[11px] font-medium text-white/80">
                      {isSpeakerOn ? <Volume2 size={12} /> : isNative ? <Phone size={12} /> : <VolumeX size={12} />}
                      {speakerLabel}
                    </span>
                    {isPeerMuted && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-500/20 text-rose-300 text-[11px] font-medium">
                        <MicOff size={12} /> Peer Muted
                      </span>
                    )}
                    {isConnected && (
                      <button
                        type="button"
                        onClick={toggleVideo}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/30 text-sky-200 text-[11px] font-semibold bouncy-pill cursor-pointer"
                      >
                        <Video size={12} />
                        <span>Turn On Video</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Floating Live Synced Reactions */}
            <div className="absolute inset-0 pointer-events-none z-30 overflow-hidden">
              {liveReactions.map((r) => (
                <div
                  key={r.id}
                  style={{ left: `${r.left}%` }}
                  className="absolute bottom-14 text-3xl sm:text-4xl animate-call-reaction drop-shadow-lg"
                >
                  {r.emoji}
                </div>
              ))}
            </div>
          </div>

          {/* Floating Bottom Control Dock */}
          <div className="relative z-30 w-full flex justify-center call-safe-bottom">
            {showReactionPicker && (
              <div className="absolute bottom-full mb-3 bg-zinc-900/95 backdrop-blur-2xl border border-white/15 rounded-full px-3 py-1.5 flex items-center gap-1.5 shadow-2xl animate-scaleIn">
                {REACTION_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      sendReaction(emoji);
                      setShowReactionPicker(false);
                    }}
                    className="text-xl hover:scale-125 transition-transform p-1 cursor-pointer"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center justify-center gap-2 sm:gap-3 bg-white/[0.09] backdrop-blur-3xl border border-white/15 px-3 sm:px-5 py-2.5 sm:py-3 rounded-full shadow-2xl max-w-[96vw] overflow-x-auto no-scrollbar">
              {/* Mute Mic */}
              <button
                type="button"
                data-testid="call-mute-btn"
                onClick={toggleMute}
                className={`p-3 sm:p-3.5 rounded-full bouncy-icon cursor-pointer shrink-0 ${
                  isMuted
                    ? "bg-rose-500 text-white shadow-lg shadow-rose-500/30"
                    : "bg-white/[0.12] hover:bg-white/[0.22] text-white"
                }`}
                title={isMuted ? "Unmute (M)" : "Mute (M)"}
              >
                {isMuted ? <MicOff size={18} /> : <Mic size={18} />}
              </button>

              {/* Camera On/Off & Voice->Video upgrade */}
              <button
                type="button"
                data-testid="call-video-btn"
                onClick={toggleVideo}
                className={`p-3 sm:p-3.5 rounded-full bouncy-icon cursor-pointer shrink-0 ${
                  isVideoOff || callType !== "video"
                    ? "bg-white/[0.12] hover:bg-white/[0.22] text-white/80"
                    : "bg-sky-500/25 border border-sky-400/40 text-sky-200"
                }`}
                title={isVideoOff || callType !== "video" ? "Turn Camera On (V)" : "Turn Camera Off (V)"}
              >
                {isVideoOff || callType !== "video" ? <VideoOff size={18} /> : <Video size={18} />}
              </button>

              {/* Flip Camera */}
              {callType === "video" && !isVideoOff && (hasMultipleCameras || isNative) && (
                <button
                  type="button"
                  onClick={switchCamera}
                  className="p-3 sm:p-3.5 rounded-full bg-white/[0.12] hover:bg-white/[0.22] text-white bouncy-icon cursor-pointer shrink-0"
                  title="Flip Camera"
                >
                  <SwitchCamera size={18} />
                </button>
              )}

              {/* Screen Share (Desktop / Supported browsers) */}
              {canScreenShare && (
                <button
                  type="button"
                  onClick={toggleScreenShare}
                  className={`hidden sm:flex p-3.5 rounded-full bouncy-icon cursor-pointer shrink-0 ${
                    isScreenSharing
                      ? "bg-emerald-500 text-white shadow-lg shadow-emerald-500/30"
                      : "bg-white/[0.12] hover:bg-white/[0.22] text-white"
                  }`}
                  title={isScreenSharing ? "Stop Screen Share" : "Share Screen"}
                >
                  {isScreenSharing ? <MonitorOff size={18} /> : <Monitor size={18} />}
                </button>
              )}

              {/* Live Synced Reactions */}
              <button
                type="button"
                onClick={() => setShowReactionPicker((v) => !v)}
                className={`p-3 sm:p-3.5 rounded-full bouncy-icon cursor-pointer shrink-0 ${
                  showReactionPicker
                    ? "bg-amber-400/25 text-amber-300 border border-amber-400/40"
                    : "bg-white/[0.12] hover:bg-white/[0.22] text-white"
                }`}
                title="Send Reaction"
              >
                <Sparkles size={18} className="text-amber-300" />
              </button>

              {/* Speaker / Audio Output */}
              <button
                type="button"
                data-testid="call-speaker-btn"
                onClick={toggleSpeaker}
                className={`p-3 sm:p-3.5 rounded-full bouncy-icon cursor-pointer shrink-0 ${
                  isSpeakerOn
                    ? "bg-white/20 text-white border border-white/25"
                    : "bg-white/10 text-white/60 hover:text-white"
                }`}
                title={speakerLabel}
              >
                {isSpeakerOn ? <Volume2 size={18} /> : isNative ? <Phone size={18} /> : <VolumeX size={18} />}
              </button>

              {/* End Call */}
              <button
                type="button"
                data-testid="call-end-btn"
                onClick={endCall}
                className="px-5 py-3 sm:py-3.5 rounded-full bg-rose-500 hover:bg-rose-600 text-white shadow-[0_8px_24px_-4px_rgba(244,63,94,0.65)] bouncy-icon cursor-pointer ml-1 shrink-0 flex items-center gap-1.5 font-semibold text-xs sm:text-sm"
                title="End Call"
              >
                <PhoneOff size={18} />
                <span className="hidden sm:inline">End</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};

export default CallModal;
