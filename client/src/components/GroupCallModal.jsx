import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Capacitor } from "@capacitor/core";
import { AudioLines, LayoutGrid, MicOff, Pin, Users } from "lucide-react";
import { useGroupCallStore } from "../store/useGroupCallStore";
import { useChatStore } from "../store/useChatStore";
import { useFriendStore } from "../store/useFriendStore";
import { useAuthStore } from "../store/useAuthStore";
import { useAudioLevel } from "../hooks/useAudioLevel";
import { formatCallTimer } from "../lib/webrtcConfig";
import CallAvatar from "./call/CallAvatar";
import { CallDock, CallHeader, CallSurface, FlipCamera, Media, MiniCall } from "./call/CallUI";

function Participant({ member, pinned, onPin }) {
  const { stream, isMuted, isVideoOff, name, mirror, profilePic } = member;
  const [speaking, setSpeaking] = useState(false);
  useAudioLevel(stream, !isMuted, level => {
    const active = level > 0.08;
    if (speaking !== active) setSpeaking(active);
  });
  const visible = !isVideoOff && stream?.getVideoTracks().some(t => t.readyState === "live");
  return (
    <button type="button" className="pc-tile" onClick={onPin} data-speaking={speaking} data-pinned={pinned}
      aria-pressed={pinned} aria-label={(pinned ? "Unpin " : "Pin ") + name + (isMuted ? ", muted" : "")}>
      {visible ? <Media stream={stream} mirror={mirror} fit={true} /> :
        <CallAvatar name={member.initials || name} src={profilePic} className="pc-member" textSize="" />}
      {pinned && <span className="pc-pin"><Pin size={17} /></span>}
      <span className="pc-caption">
        {isMuted ? <MicOff size={16} /> : speaking && <AudioLines size={17} />}
        <b dir="auto">{name}</b>
      </span>
    </button>
  );
}

function Group({ call }) {
  const me = useAuthStore(s => s.authUser);
  const users = useChatStore(s => s.users);
  const friends = useFriendStore(s => s.friends);
  const [pinnedId, pin] = useState(null);
  const { participants, remoteStreams, roomName, isMuted, isVideoOff, syncVideoOrientation } = call;
  useEffect(() => {
    let timer;
    const sync = () => {
      clearTimeout(timer);
      timer = setTimeout(() => syncVideoOrientation?.(), 220);
    };
    sync();
    window.addEventListener("resize", sync);
    window.addEventListener("orientationchange", sync);
    const screenOrientation = typeof screen !== "undefined" ? screen?.orientation : null;
    screenOrientation?.addEventListener?.("change", sync);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", sync);
      window.removeEventListener("orientationchange", sync);
      screenOrientation?.removeEventListener?.("change", sync);
    };
  }, [syncVideoOrientation]);
  const members = Object.entries(remoteStreams).map(([id, stream]) => {
    const meta = participants[id];
    const contact = meta?.username ? meta : [...(users || []), ...(friends || [])].find(u => String(u._id || u.id) === id);
    return { ...meta, id, stream, name: contact?.username || "Member " + id.slice(-4), profilePic: contact?.profilePic };
  });
  const self = { id: "self", name: "You", initials: me?.username, stream: call.localStream, profilePic: me?.profilePic,
    mirror: call.currentFacingMode === "user", isMuted, isVideoOff };
  const all = [...members, self];
  const pinned = all.find(m => m.id === pinnedId);
  const time = formatCallTimer(call.callDuration);
  const status = <><Users size={15} /> {all.length} · {time}</>;
  const name = roomName || "Group call";
  return (
    <>
      {members.map(m => <Media key={m.id} audio stream={m.stream}
        muted={!Capacitor.isNativePlatform() && !call.isSpeakerOn} />)}
      {call.isMinimized ? (
        <MiniCall call={call} name={name} status={status}><Users /></MiniCall>
      ) : (
        <CallSurface className="pc-group" label={"Group call with " + name} testId="group-call-modal"
          onBack={() => call.setMinimized(true)}>
          <CallHeader call={call} action={!isVideoOff && <FlipCamera call={call} />}>
            <strong dir="auto">{name}</strong>
            <small>{status}</small>
          </CallHeader>
          <div className="pc-grid" data-count={all.length} data-focus={Boolean(pinned)}>
            {all.map(member => (
              <Participant key={member.id} member={member} pinned={member === pinned}
                onPin={() => pin(member === pinned ? null : member.id)} />
            ))}
          </div>
          <CallDock call={call}>
            {pinned && <button type="button" onClick={() => pin(null)}><LayoutGrid />Show everyone</button>}
          </CallDock>
        </CallSurface>
      )}
    </>
  );
}

function GroupCallModalContent() {
  const call = useGroupCallStore();
  return createPortal(<Group call={call} />, document.body);
}

export default function GroupCallModal() {
  const active = useGroupCallStore((s) => s.groupCallState !== "idle");
  return active ? <GroupCallModalContent /> : null;
}
