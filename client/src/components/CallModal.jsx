import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "../lib/motion";
import { createPortal } from "react-dom";
import { Capacitor } from "@capacitor/core";
import {
  ArrowLeftRight, Expand, Maximize, MicOff, Minimize, Move, Phone, PhoneOff, Video, WifiOff, X,
} from "lucide-react";
import { useCallStore } from "../store/useCallStore";
import { useBackHandler } from "../lib/backNavigation";
import { formatCallTimer, getDeviceLayout, clampVideoAspectRatio } from "../lib/webrtcConfig";
import CallAvatar from "./call/CallAvatar";
import { CallDock, CallHeader, CallIdentity, CallSurface, FlipCamera, Media, MiniCall, PulseMark } from "./call/CallUI";

const corners = ["br", "bl", "tl", "tr"];
const hasVideo = stream => stream?.getVideoTracks().some(t => t.readyState === "live");

function Preview({ children, corner, move, swap, label, aspectRatio, orientation }) {
  const preview = useRef(null);
  const start = useRef(null);
  const dragged = useRef(false);
  const animation = useRef(null);
  const released = useRef(null);

  // Read geometry only at release. Once the corner changes, animate from
  // the last painted position without moving layout on the intervening frames.
  const settle = () => {
    const el = preview.current;
    const from = released.current;
    released.current = null;
    if (!from) return;
    const to = el.getBoundingClientRect();
    animation.current = el.animate([
      { transform: `translate(${from.left - to.left}px,${from.top - to.top}px)` },
      { transform: "none" },
    ], { duration: 195, easing: "cubic-bezier(.2,.8,.2,1)" });
  };
  useLayoutEffect(settle, [corner]);

  const release = e => {
    if (e.pointerId !== start.current?.id) return;
    start.current = null;
    if (!dragged.current) return;
    const el = e.currentTarget;
    const stage = el.parentElement.getBoundingClientRect();
    const next = e.type === "pointerup"
      ? (e.clientY > stage.top + stage.height / 2 ? "b" : "t") +
        (e.clientX > stage.left + stage.width / 2 ? "r" : "l")
      : corner;
    if (!prefersReducedMotion()) released.current = el.getBoundingClientRect();
    el.style.transform = "";
    if (next === corner) settle();
    else move(next);
  };
  return (
    <button type="button" ref={preview} className="pc-preview no-bounce" title="Swap Video" aria-label={"Swap video with " + label} data-corner={corner}
      data-orientation={orientation}
      style={aspectRatio ? { aspectRatio: String(aspectRatio) } : undefined}
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        dragged.current = false;
      }}
      onPointerMove={e => {
        if (e.pointerId !== start.current?.id) return;
        const origin = start.current;
        if (!dragged.current) {
          if (Math.hypot(e.clientX - origin.x, e.clientY - origin.y) <= 7) return;
          if (animation.current?.playState === "running") {
            const offset = new DOMMatrixReadOnly(getComputedStyle(e.currentTarget).transform);
            origin.x -= offset.m41;
            origin.y -= offset.m42;
            animation.current.cancel();
          }
          dragged.current = true;
        }
        e.currentTarget.style.transform = `translate3d(${e.clientX - origin.x}px,${e.clientY - origin.y}px,0)`;
      }}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onPointerUp={release}
      onClick={e => { if (!dragged.current || !e.detail) swap(); }}>
      {children}
      <span><b dir="auto">{label.trim().split(/\s+/)[0]}</b><ArrowLeftRight size={15} /></span>
    </button>
  );
}

function Signal({ quality }) {
  return <span className="pc-signal" role="img" aria-label={"Connection quality " + quality}
    data-quality={quality}><i /><i /><i /></span>;
}

function ActiveCall({ call, name }) {
  const { callState, localStream, remoteStream, isScreenSharing, screenStream, isMuted, isPeerMuted,
    isMinimized, isReconnecting, callDuration, currentFacingMode, callNotice, sendLayoutUpdate, syncVideoOrientation,
    toggleMute, toggleVideo, toggleSwapVideo, setMinimized, endCall } = call;
  const [fitMode, setFitMode] = useState(true);
  const [localAspect, setLocalAspect] = useState(() => {
    const layout = getDeviceLayout();
    return clampVideoAspectRatio(0, 0, layout.isMobile && layout.isPortrait);
  });
  const [remoteAspect, setRemoteAspect] = useState(() =>
    clampVideoAspectRatio(0, 0, Boolean(call.peerIsPortrait))
  );
  const [immersive, setImmersive] = useState(false);
  const [corner, setCorner] = useState("br");
  const connected = callState === "connected";
  const video = call.callType === "video";
  const local = isScreenSharing ? screenStream : !call.isVideoOff && hasVideo(localStream) ? localStream : null;
  const remote = connected && !call.isPeerVideoOff && hasVideo(remoteStream) ? remoteStream : null;
  const mirror = currentFacingMode === "user" && !isScreenSharing;
  const both = Boolean(local && remote);
  const swapped = both && call.isSwapped;
  const showVideo = video && (remote || (!connected && local) || isScreenSharing);
  const main = swapped || !remote ? local : remote;
  const isFitted = main === screenStream || fitMode;
  const pipAspect = swapped ? remoteAspect : localAspect;
  const pipOrientation = pipAspect < 1 ? "portrait" : "landscape";
  const localOrientation = localAspect < 1 ? "portrait" : "landscape";
  const time = formatCallTimer(callDuration);
  const status = !connected ? "Calling…" : isReconnecting ? "Reconnecting…" : time;
  const canFlip = local && !isScreenSharing && (call.hasMultipleCameras || Capacitor.isNativePlatform());
  const swapVideos = () => {
    setFitMode(true);
    toggleSwapVideo();
  };

  useEffect(() => {
    let timer;
    const emit = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        syncVideoOrientation?.();
        sendLayoutUpdate();
      }, 220);
    };
    emit();
    window.addEventListener("resize", emit);
    window.addEventListener("orientationchange", emit);
    const screenOrientation = typeof screen !== "undefined" ? screen?.orientation : null;
    screenOrientation?.addEventListener?.("change", emit);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", emit);
      window.removeEventListener("orientationchange", emit);
      screenOrientation?.removeEventListener?.("change", emit);
    };
  }, [sendLayoutUpdate, syncVideoOrientation]);

  const hidden = Boolean(immersive && connected && showVideo && !isReconnecting && !isMinimized);
  useBackHandler(hidden, () => setImmersive(false), "call-video-controls");
  useEffect(() => {
    if (immersive && !hidden) queueMicrotask(() => setImmersive(false));
  }, [immersive, hidden]);

  const shortcuts = e => {
    if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.target.closest(".pc-sheet")) return;
    if (hidden && e.key === "Escape") {
      e.preventDefault();
      setImmersive(false);
      return;
    }
    if (e.code === "KeyM") toggleMute();
    if (e.code === "KeyV" && !isScreenSharing) toggleVideo();
  };
  const collapse = () => setMinimized(true);
  return (
    <>
      <Media audio stream={remoteStream} muted={!Capacitor.isNativePlatform() && !call.isSpeakerOn} />
      {isMinimized ? (
        <MiniCall call={call} name={name} status={status}>
          {video && (remote || local) ? <Media stream={remote || local} mirror={!remote && mirror} fit={true} /> :
            <CallAvatar src={call.peerUser?.profilePic} name={name} className="pc-thumb-avatar" textSize="" />}
        </MiniCall>
      ) : (
        <CallSurface testId="call-modal" className={showVideo ? "pc-video" : "pc-voice"}
          label={(video ? "Video" : "Voice") + " call with " + name} onBack={connected ? collapse : endCall} onKeyDown={shortcuts}>
          <div className="pc-layout" data-immersive={hidden}>
            {showVideo && <div className="pc-main-video">
              <Media
                stream={main}
                mirror={main === local && mirror}
                fit={main === screenStream ? true : fitMode}
                peerIsPortrait={main === remote ? call.peerIsPortrait : null}
                onAspectChange={main === remote ? setRemoteAspect : setLocalAspect}
              />
            </div>}
            <CallHeader call={call} action={canFlip ? <FlipCamera call={call} /> :
              connected && !isReconnecting && <Signal quality={call.connectionQuality} />}>
              {showVideo ? <>
                <strong dir="auto">{name}</strong>
                <small>{isPeerMuted && <MicOff size={14} aria-label="Muted" />}{status}</small>
              </> : <PulseMark />}
            </CallHeader>
            <div className="pc-stage" data-preview={Boolean(connected && local && !isScreenSharing && !remote)}>
              {showVideo && connected && !isReconnecting && (
                <button type="button" className="pc-visibility" aria-label={hidden ? "Show call controls" : "Hide call controls"}
                  onClick={() => setImmersive(!hidden)} />
              )}
              {!showVideo && (
                <CallIdentity name={name} src={call.peerUser?.profilePic} ringing={!connected}
                  stream={connected ? remoteStream : null} muted={isPeerMuted}
                  status={<span>{isReconnecting ? <WifiOff /> : video ? <Video /> : <Phone />}{status}</span>}>
                  {connected && (video || isPeerMuted) && <div className="pc-peer-state">
                    {isPeerMuted && <span><MicOff size={15} />Muted</span>}
                    {video && <span>{call.isPeerVideoOff ? "Camera off" : "Connecting video…"}</span>}
                  </div>}
                </CallIdentity>
              )}
              {connected && local && !isScreenSharing && !remote &&
                <div className="pc-preview" data-corner="br" data-orientation={localOrientation} style={{ aspectRatio: String(localAspect) }}>
                  <Media stream={local} mirror={mirror} fit={true} onAspectChange={setLocalAspect} /><span>You</span>
                </div>}
              {both && <Preview corner={corner} move={setCorner} swap={swapVideos}
                aspectRatio={pipAspect} orientation={pipOrientation}
                label={swapped ? name : isScreenSharing ? "Screen" : "You"}>
                <Media
                  stream={swapped ? remote : local}
                  mirror={!swapped && mirror}
                  fit={true}
                  peerIsPortrait={swapped ? call.peerIsPortrait : null}
                  onAspectChange={swapped ? setRemoteAspect : setLocalAspect}
                />
              </Preview>}
              {callNotice && <button type="button" className="pc-notice" onClick={call.clearNotice}>
                <span role="status">{callNotice}</span><X size={18} />
              </button>}
              {!callNotice && (isMuted || isScreenSharing) && (
                <div className="pc-self-state" role="status">
                  {isMuted && <span><MicOff size={15} />You're muted</span>}
                  {isScreenSharing && <span>Sharing screen</span>}
                </div>
              )}
            </div>
            <CallDock call={call}>
              {showVideo && main !== screenStream && <button type="button" onClick={() => setFitMode(isFitted ? false : true)}>
                {isFitted ? <Maximize /> : <Minimize />}{isFitted ? "Fill screen" : "Fit video to screen"}</button>}
              {both && <button type="button" onClick={swapVideos}><Expand />Swap videos</button>}
              {both && <button type="button" onClick={() => setCorner(corners[(corners.indexOf(corner) + 1) % 4])}>
                <Move />Move preview</button>}
            </CallDock>
          </div>
        </CallSurface>
      )}
    </>
  );
}

function CallModalContent() {
  const call = useCallStore();
  const name = call.peerUser?.name || call.peerUser?.username || "Pulse User";
  const banner = call.callEndBanner;
  if (call.callState === "ended" && banner) {
    return createPortal(
      <aside className="pc-call pc-mini pc-ended" data-testid="call-ended-banner">
        <PhoneOff aria-hidden="true" />
        <div role="status"><strong dir="auto">{name}</strong>
          <small>{banner.title}{banner.subtitle && " · " + banner.subtitle}</small></div>
        <button type="button" aria-label="Dismiss call summary" onClick={call.dismissEndBanner}><X /></button>
      </aside>, document.body);
  }
  return createPortal(<ActiveCall call={call} name={name} />, document.body);
}

export default function CallModal() {
  const active = useCallStore((s) =>
    ["calling", "connected"].includes(s.callState) || (s.callState === "ended" && Boolean(s.callEndBanner))
  );
  return active ? <CallModalContent /> : null;
}
