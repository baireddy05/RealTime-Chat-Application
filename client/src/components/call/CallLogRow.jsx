import { memo } from "react";
import { Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Video } from "lucide-react";
import ChatAvatar from "../ChatAvatar";
import { describeCallLog, formatCallDuration, formatCallTimestamp } from "../../lib/callHistoryUtils";
import { soundManager } from "../../lib/sound";
import { useCallStore } from "../../store/useCallStore";
import { useChatStore } from "../../store/useChatStore";

const CallLogRow = memo(function CallLogRow({ log, user, onClose }) {
  const myId = user?._id?.toString();
  const { other, otherId, missed, outgoing, label } = describeCallLog(log, myId);
  const name = other?.username || other?.name || "User";
  const canContact = otherId && String(otherId) !== myId;
  const duration = formatCallDuration(log.durationSec);
  const Direction = missed ? PhoneMissed : outgoing ? PhoneOutgoing : PhoneIncoming;

  const handleRedial = (type) => {
    if (!otherId) return;
    soundManager.initContext();
    useCallStore.getState().startCall({
      targetUser: {
        _id: otherId,
        id: otherId,
        name,
        username: name,
        profilePic: other?.profilePic || "",
        authName: user?.username,
      },
      callType: type,
    });
    onClose?.();
  };

  const handleOpenChat = () => {
    if (!otherId) return;
    useChatStore.getState().openChatById?.(otherId, "user", other);
    onClose?.();
  };

  return (
    <div className="call-row flex items-center gap-1 py-2" data-missed={missed}>
      <button type="button" className="flex items-center gap-3 text-left flex-1 min-w-0"
        disabled={!canContact} onClick={handleOpenChat}>
        <span className="w-11 h-11 shrink-0"><ChatAvatar name={name} src={other?.profilePic} /></span>
        <span className="min-w-0">
          <strong className="block truncate text-sm">{name}</strong>
          <span className="call-kind flex items-center gap-1 text-xs text-theme-muted">
            <Direction size={14} className="shrink-0" />
            {label} · {log.callType === "audio" ? "Voice" : "Video"}
          </span>
          <span className="block text-xs text-theme-muted">
            {formatCallTimestamp(log.startedAt)}{duration && " · " + duration}
          </span>
        </span>
      </button>
      {canContact && <>
        <button type="button" onClick={() => handleRedial("audio")} title="Voice Call" aria-label={"Voice call with " + name}>
          <Phone size={19} />
        </button>
        <button type="button" onClick={() => handleRedial("video")} title="Video Call" aria-label={"Video call with " + name}>
          <Video size={21} />
        </button>
      </>}
    </div>
  );
});

export default CallLogRow;
