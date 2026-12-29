import PulseBackdrop from "../PulseBackdrop";
import { useEffect, useRef, useState } from "react";
import {
  AudioLines, Bluetooth, Check, Headphones, ChevronDown, Ellipsis, Expand, LoaderCircle, Mic, MicOff, MonitorUp,
  Phone, PhoneOff, ScreenShareOff, SwitchCamera, Video, VideoOff, Volume2, VolumeX, X,
} from "lucide-react";
import { useBackHandler } from "../../lib/backNavigation";
import { useAudioLevel } from "../../hooks/useAudioLevel";
import { PulseBackground } from "../../lib/backgroundSync";
import { clampVideoAspectRatio } from "../../lib/videoLayout";
import CallAvatar from "./CallAvatar";
import EmojiSpan from "../EmojiSpan";
import "./call.css";

const native = Boolean(PulseBackground);
const reactions = ["❤️", "😂", "👏", "🔥", "👍", "🎉"];

export function CallSurface({ children, label, onBack, className = "", testId, onKeyDown }) {
  const ref = useRef(null);
  useBackHandler(true, onBack, testId);
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    el.focus();
    return () => el.close();
  }, []);
  return (
    <dialog ref={ref} data-testid={testId} onKeyDown={onKeyDown} aria-label={label} className={"pc-call " + className}
      onCancel={e => { e.preventDefault(); e.stopPropagation(); onBack(); }}>
      {children}
    </dialog>
  );
}

export function CallSheet({ title, close, children }) {
  return (
    <CallSurface label={title} className="pc-sheet" onBack={close} testId="call-sheet">
      <div className="pc-scrim" onClick={close} />
      <section>
        <header><h3>{title}</h3><button type="button" aria-label="Close" onClick={close}><X /></button></header>
        {children}
      </section>
    </CallSurface>
  );
}

export function CallHeader({ call, children, action }) {
  const group = Boolean(call.groupCallState);
  return (
    <header className="pc-head">
      <button type="button" title={group ? "Minimize Group Call" : "Minimize call to browse chats"}
        data-testid="call-minimize-btn" aria-label="Minimize call" onClick={() => call.setMinimized(true)}>
        <ChevronDown />
      </button>
      <div className="pc-title">{children}</div>
      {action || <span />}
    </header>
  );
}

export function FlipCamera({ call }) {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" title="Flip Camera" aria-label="Flip camera" disabled={busy} onClick={async () => {
      setBusy(true);
      try { await call.switchCamera(); } finally { setBusy(false); }
    }}>
      {busy ? <LoaderCircle className="pc-spin" /> : <SwitchCamera />}
    </button>
  );
}

export function PulseMark() {
  return <span className="pc-mark"><AudioLines aria-hidden="true" />Pulse</span>;
}

// A quiet baseline at rest, with amplitude driven by the remote microphone.
const wave = [4, 7, 11, 6, 13, 18, 11, 20, 32, 17, 9, 18, 28, 44, 32, 15, 21, 36, 25, 13, 22, 30, 18, 11, 15, 7, 12, 6, 4];

export function CallIdentity({ name, src, status, stream, muted, ringing, children }) {
  const halo = useRef(null);
  const meter = useRef(null);
  useAudioLevel(stream, !muted, level => {
    halo.current?.style.setProperty("--voice", level);
    meter.current?.style.setProperty("--level", level);
  });
  return (
    <div className="pc-identity">
      <PulseBackdrop />
      <div className="pc-orbit" data-ring={ringing} aria-hidden="true">
        <span className="pc-halo" ref={halo} />
        <CallAvatar name={name} src={src} className="pc-avatar" textSize="" />
      </div>
      <h2 dir="auto">{name}</h2>
      <div className="pc-status">{status}</div>
      {children}
      {stream && !muted && (
        <div className="pc-wave" aria-hidden="true" ref={meter}>
          {wave.map((height, index) => <i key={index} style={{height, opacity: .4 + height / 75}} />)}
        </div>
      )}
    </div>
  );
}

export function Media({
  stream,
  audio = false,
  muted = true,
  mirror = false,
  fit = true,
  peerIsPortrait = null,
  onEffectiveFit,
  onAspectChange,
}) {
  const ref = useRef(null);
  const [autoFit, setAutoFit] = useState(true);
  const lastReportedFitRef = useRef(null);
  const lastReportedAspectRef = useRef(null);

  useEffect(() => {
    const el = ref.current;
    el.srcObject = stream || null;
    if (stream) el.play().catch(() => {});
    return () => { el.srcObject = null; };
  }, [stream]);

  useEffect(() => {
    if (audio) return;
    const el = ref.current;
    if (!el) return;
    lastReportedAspectRef.current = null;

    const measure = () => {
      const vw = el.videoWidth;
      const vh = el.videoHeight;
      const cw = el.clientWidth;
      const ch = el.clientHeight;

      if (typeof onAspectChange === "function" && vw > 0 && vh > 0) {
        const aspect = clampVideoAspectRatio(vw, vh, Boolean(peerIsPortrait));
        if (lastReportedAspectRef.current !== aspect) {
          lastReportedAspectRef.current = aspect;
          onAspectChange(aspect);
        }
      }

      if (fit !== "auto" || !cw || !ch) return;

      let shouldContain;
      if (vw > 0 && vh > 0) {
        shouldContain = Math.abs((vw / vh) - (cw / ch)) > 0.04;
      } else if (typeof peerIsPortrait === "boolean") {
        shouldContain = peerIsPortrait !== (ch > cw);
      } else {
        return;
      }
      setAutoFit((prev) => (prev === shouldContain ? prev : shouldContain));
    };

    measure();
    el.addEventListener("loadedmetadata", measure);
    el.addEventListener("resize", measure);
    let ro = null;
    if (fit === "auto" && typeof ResizeObserver === "function") {
      ro = new ResizeObserver(measure);
      ro.observe(el);
    } else if (fit === "auto") {
      window.addEventListener("resize", measure);
    }
    return () => {
      el.removeEventListener("loadedmetadata", measure);
      el.removeEventListener("resize", measure);
      if (ro) ro.disconnect();
      else if (fit === "auto") window.removeEventListener("resize", measure);
    };
  }, [audio, fit, stream, peerIsPortrait, onAspectChange]);

  const effectiveFit = fit === "auto" ? autoFit : Boolean(fit);

  useEffect(() => {
    if (audio || typeof onEffectiveFit !== "function") return;
    if (lastReportedFitRef.current === effectiveFit) return;
    lastReportedFitRef.current = effectiveFit;
    onEffectiveFit(effectiveFit);
  }, [audio, effectiveFit, onEffectiveFit]);

  return audio ? <audio ref={ref} autoPlay muted={muted} hidden /> :
    <video ref={ref} autoPlay playsInline muted data-mirror={mirror} data-fit={effectiveFit} />;
}

export function MiniCall({ call, name, status, children }) {
  const group = Boolean(call.groupCallState);
  return (
    <aside className="pc-call pc-mini" data-testid={group ? "group-call-minimized-pill" : "call-minimized-pill"}>
      <button type="button" title={group ? "Expand Group Call" : "Expand call"} onClick={() => call.setMinimized(false)} aria-label={group ? "Expand Group Call" : "Expand call"}>
        <span className="pc-thumb">{children}</span>
        <span><strong dir="auto">{name}</strong><small>{status}</small></span>
        <Expand size={17} />
      </button>
      <button type="button" title={call.isMuted ? "Unmute" : "Mute"} onClick={call.toggleMute} aria-label={call.isMuted ? "Unmute" : "Mute"}>
        {call.isMuted ? <MicOff /> : <Mic />}
      </button>
      <button type="button" className="pc-hang" title={group ? "Leave Group Call" : "End Call"} onClick={group ? call.leaveGroupCall : call.endCall} aria-label={group ? "Leave Group Call" : "End Call"}>
        <PhoneOff />
      </button>
    </aside>
  );
}

function Control({ icon: Icon, label, tone, title, ...props }) {
  return (
    <button type="button" title={title} aria-label={title} data-tone={tone} {...props}>
      <span><Icon aria-hidden="true" /></span>{label}
    </button>
  );
}

const outputs = {
  bluetooth: ["Bluetooth", Bluetooth],
  wired: ["Headset", Headphones],
  earpiece: ["Earpiece", Phone],
  speaker: ["Speaker", Volume2],
  audio: ["Audio", AudioLines],
};

function useCallAudio() {
  const [audio, setAudio] = useState({});
  useEffect(() => {
    if (!native) return;
    let disposed = false;
    const listen = PulseBackground.addListener("callAudioChanged", data => {
      if (!disposed) setAudio(data);
    });
    listen.then(() => PulseBackground.getCallAudio()).then(data => {
      if (!disposed) setAudio(data);
    }).catch(() => {
      if (!disposed) setAudio({error: "Could not check call audio."});
    });
    return () => {
      disposed = true;
      listen.then(handle => handle.remove()).catch(() => {});
    };
  }, []);
  return audio;
}

export function CallDock({ call, children }) {
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const { isMuted, isVideoOff, isSpeakerOn, isScreenSharing, toggleScreenShare } = call;
  const group = Boolean(call.groupCallState);
  const audio = useCallAudio();
  const [picker, setPicker] = useState(false);
  const [switchError, setSwitchError] = useState("");
  const [label, DeviceIcon] = outputs[audio.route] || outputs.audio;
  const audioLabel = native ? label : (isSpeakerOn ? "Sound" : "Sound off");
  const audioTitle = native ? "Choose audio output, currently " + label :
    (isSpeakerOn ? "Mute incoming audio" : "Enable incoming audio");
  const changeAudio = () => {
    if (!native) return call.toggleSpeaker();
    setSwitchError("");
    setPicker(true);
  };
  const canShare = toggleScreenShare && (isScreenSharing || navigator.mediaDevices?.getDisplayMedia);
  const changeCamera = async () => {
    setBusy(true);
    try { await call.toggleVideo(); } finally { setBusy(false); }
  };
  return (
    <footer className="pc-footer">
      <div className="pc-reactions" aria-hidden="true">
        {call.liveReactions.map(r => (
          <span key={r.id} style={{left: r.left + "%"}} className="animate-call-reaction">
            <EmojiSpan text={r.emoji} />{group && <small>{r.senderName}</small>}
          </span>
        ))}
      </div>
      <div className="pc-dock">
        <Control icon={isMuted ? MicOff : Mic} label={isMuted ? "Unmute" : "Mute"}
          title={(isMuted ? "Unmute" : "Mute") + (group ? "" : " (M)")} data-testid="call-mute-btn"
          tone={isMuted ? "muted" : undefined} onClick={call.toggleMute} />
        {isScreenSharing ?
          <Control icon={ScreenShareOff} title="Stop Screen Share" label="Stop share" tone="active" onClick={toggleScreenShare} /> :
          <Control icon={busy ? LoaderCircle : isVideoOff ? VideoOff : Video} label="Camera"
            title={(isVideoOff ? "Turn Camera On" : "Turn Camera Off") + (group ? "" : " (V)")}
            tone={isVideoOff ? undefined : "active"} data-testid="call-video-btn"
            disabled={busy} aria-busy={busy} onClick={changeCamera} />}
        <Control icon={native ? DeviceIcon : isSpeakerOn ? Volume2 : VolumeX} label={audioLabel}
          title={audioTitle} aria-haspopup={native ? "dialog" : undefined}
          tone={(native ? audio.route === "speaker" : isSpeakerOn) ? "active" : undefined}
          data-testid="call-speaker-btn" onClick={changeAudio} />
        <Control icon={Ellipsis} label="More" title="More call options" aria-haspopup="dialog"
          onClick={() => setMore(true)} />
        <Control icon={PhoneOff} label={group ? "Leave" : "End"} title={group ? "Leave Group Call" : "End Call"}
          data-testid="call-end-btn" tone="end" onClick={group ? call.leaveGroupCall : call.endCall} />
      </div>
      {picker && (
        <CallSheet title="Call audio" close={() => setPicker(false)}>
          <div className="pc-options">
            {(audio.routes || []).map(route => {
              const [name, Icon] = outputs[route];
              return <button type="button" key={route} aria-pressed={route === audio.route}
                onClick={async () => {
                  setSwitchError("");
                  try { await PulseBackground.selectCallAudio({route}); }
                  catch { setSwitchError("Could not change call audio."); }
                }}>
                <Icon />{name}
                {audio.pending === route ? <LoaderCircle className="pc-spin" /> :
                  audio.route === route && <Check aria-label="Selected" />}
              </button>;
            })}
          </div>
          <p className="pc-output-hint" role="status">
            {switchError || audio.error || (audio.pending ? "Switching audio…" :
              !audio.routes?.includes("bluetooth") ? "For Bluetooth, connect your earphones and enable calls in Android Bluetooth settings." :
              "Using " + label)}
          </p>
        </CallSheet>
      )}
      {more && (
        <CallSheet title="Call options" close={() => setMore(false)}>
          {call.callState !== "calling" && (
            <div className="pc-emotes" aria-label="Send reaction" role="group">
              {reactions.map(emoji => (
                <button type="button" key={emoji} aria-label={"Send " + emoji} onClick={() => {
                  (call.sendGroupReaction || call.sendReaction)(emoji);
                  setMore(false);
                }}><EmojiSpan text={emoji} /></button>
              ))}
            </div>
          )}
          <div className="pc-options" onClick={e => { if (e.target.closest("button")) setMore(false); }}>
            {children}
            {canShare && <button type="button" onClick={toggleScreenShare}>{isScreenSharing ? <ScreenShareOff /> : <MonitorUp />}
              {isScreenSharing ? "Stop sharing" : "Share screen"}</button>}
            <button type="button" onClick={changeAudio}>{native ? <DeviceIcon /> : isSpeakerOn ? <Volume2 /> : <VolumeX />}
              {native ? "Call audio · " + label : audioTitle}</button>
          </div>
        </CallSheet>
      )}
    </footer>
  );
}
