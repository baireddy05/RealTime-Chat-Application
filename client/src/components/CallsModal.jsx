import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  X,
  Phone,
  Video,
  PhoneMissed,
  PhoneIncoming,
  PhoneOutgoing,
  Trash2,
  Loader,
  History,
  Search,
} from "lucide-react";
import { useCallStore } from "../store/useCallStore";
import { useAuthStore } from "../store/useAuthStore";
import { useChatStore } from "../store/useChatStore";
import { useBackHandler } from "../lib/backNavigation";
import { soundManager } from "../lib/sound";
import {
  describeCallLog,
  formatCallDuration,
  formatCallTimestamp,
  matchesCallFilter,
} from "../lib/callHistoryUtils";
import CallAvatar from "./call/CallAvatar";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "missed", label: "Missed" },
  { id: "video", label: "Video" },
  { id: "audio", label: "Voice" },
];

const CallsModal = ({ onClose }) => {
  const { callHistory, isCallHistoryLoading, getCallHistory, clearCallHistory, startCall } =
    useCallStore();
  const { authUser } = useAuthStore();
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  useBackHandler(true, onClose, "calls-history");

  useEffect(() => {
    getCallHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const myId = authUser?._id?.toString();

  const filteredLogs = useMemo(
    () => (callHistory || []).filter((log) => matchesCallFilter(log, myId, filter, query)),
    [callHistory, myId, filter, query]
  );

  const handleClear = async () => {
    await clearCallHistory();
    setConfirmClear(false);
  };

  const handleRedial = (other, otherId, type) => {
    if (!otherId) return;
    soundManager.initContext();
    startCall({
      targetUser: {
        _id: otherId,
        id: otherId,
        name: other?.username || other?.name || "User",
        username: other?.username || other?.name || "User",
        profilePic: other?.profilePic || "",
        authName: authUser?.username,
      },
      callType: type,
    });
    onClose();
  };

  const handleOpenChat = (other, otherId) => {
    if (!otherId) return;
    useChatStore.getState().openChatById?.(otherId, "user", other);
    onClose();
  };

  const iconForKind = (kind) => {
    if (kind === "missed" || kind === "rejected") return PhoneMissed;
    if (kind === "incoming") return PhoneIncoming;
    return PhoneOutgoing;
  };

  const modalContent = (
    <div
      data-testid="calls-modal"
      onClick={onClose}
      className="fixed inset-0 z-[999] bg-[var(--modal-backdrop)] flex items-center justify-center p-4 max-md:p-0 animate-backdropIn select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#121118] border border-black/10 dark:border-white/10 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl animate-modalIn smooth-gpu text-theme-main flex flex-col max-h-[85vh] max-md:max-w-none max-md:h-[100dvh] max-md:max-h-[100dvh] max-md:rounded-none max-md:border-0"
      >
        {/* Header */}
        <div className="px-5 py-4 max-md:pt-[max(1rem,env(safe-area-inset-top))] border-b border-[var(--glass-border)] bg-[var(--glass-hover)]/60 shrink-0 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-2xl bg-accent-primary/15 text-accent-primary flex items-center justify-center">
                <History size={17} />
              </div>
              <div>
                <h3 className="font-semibold text-sm text-theme-main">Call History</h3>
                <p className="text-[11px] text-theme-muted">Voice & HD video activity</p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              {(callHistory || []).length > 0 && !confirmClear && (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="p-2 rounded-full text-theme-muted hover:text-rose-400 hover:bg-rose-500/10 bouncy-icon cursor-pointer"
                  title="Clear history"
                >
                  <Trash2 size={15} />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-full text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] bouncy-icon cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {confirmClear && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-xs animate-scaleIn">
              <span className="text-rose-400 font-medium">Clear your copy of call logs?</span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="px-2.5 py-1 rounded-full bg-[var(--glass-surface)] text-theme-muted hover:text-theme-main cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleClear}
                  className="px-2.5 py-1 rounded-full bg-rose-500 text-white font-semibold cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {/* Search + Filter Pills */}
          <div className="space-y-2">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-theme-muted" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search contacts..."
                className="w-full pl-8 pr-3 py-1.5 rounded-full bg-[var(--glass-surface)] border border-[var(--glass-border)] text-xs text-theme-main placeholder:text-theme-muted focus:outline-none focus:border-accent-primary/50"
              />
            </div>

            <div className="flex items-center gap-1.5">
              {FILTERS.map((f) => {
                const active = filter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={`px-3 py-1 rounded-full text-[11px] font-semibold bouncy-pill cursor-pointer transition-colors ${
                      active
                        ? "bg-accent-primary text-white shadow-sm"
                        : "bg-[var(--glass-surface)] text-theme-muted hover:text-theme-main border border-[var(--glass-border)]"
                    }`}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2 min-h-0 custom-scrollbar">
          {isCallHistoryLoading && (callHistory || []).length === 0 ? (
            <div className="flex items-center justify-center py-14 gap-2 text-theme-muted">
              <Loader size={18} className="animate-spin text-accent-primary" />
              <span className="text-xs">Loading calls…</span>
            </div>
          ) : filteredLogs.length === 0 ? (
            <div className="text-center py-14 text-theme-muted px-6">
              <Phone size={26} className="mx-auto mb-2 opacity-40" />
              <p className="text-sm font-medium text-theme-main">
                {(callHistory || []).length === 0 ? "No calls yet" : "No matching calls"}
              </p>
              <p className="text-xs mt-1">
                {(callHistory || []).length === 0
                  ? "Start a voice or HD video call from any chat."
                  : "Try clearing the search or filter."}
              </p>
            </div>
          ) : (
            filteredLogs.map((log) => {
              const { other, otherId, label, kind, tone } = describeCallLog(log, myId);
              const Icon = iconForKind(kind);
              const name = other?.username || other?.name || "User";
              const isSelf = myId && otherId && String(otherId) === myId;
              const duration = formatCallDuration(log.durationSec);

              return (
                <div
                  key={log._id}
                  onClick={() => !isSelf && handleOpenChat(other, otherId)}
                  className="flex items-center justify-between gap-2.5 p-2.5 rounded-2xl bg-[var(--glass-surface)] hover:bg-[var(--glass-hover)] border border-[var(--glass-border)] bouncy-card cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="relative shrink-0">
                      <CallAvatar src={other?.profilePic} name={name} className="w-10 h-10" textSize="text-xs" />
                      <span
                        className={`absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full flex items-center justify-center ring-2 ring-[var(--glass-heavy-opaque)] ${tone} bg-[var(--glass-surface)]`}
                      >
                        <Icon size={10} strokeWidth={3} />
                      </span>
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-theme-main truncate">{name}</p>
                      <p className={`text-[11px] truncate flex items-center gap-1 ${tone}`}>
                        <span>{label}</span>
                        <span className="text-theme-muted">•</span>
                        <span className="text-theme-muted">{log.callType === "audio" ? "Voice" : "Video"}</span>
                        {duration && (
                          <>
                            <span className="text-theme-muted">•</span>
                            <span className="text-theme-muted font-mono">{duration}</span>
                          </>
                        )}
                      </p>
                      <span className="text-[10px] text-theme-muted font-mono">
                        {formatCallTimestamp(log.startedAt)}
                      </span>
                    </div>
                  </div>

                  {!isSelf && (
                    <div
                      className="flex items-center gap-1.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => handleRedial(other, otherId, "audio")}
                        className="w-8 h-8 rounded-full bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25 flex items-center justify-center bouncy-icon cursor-pointer"
                        title="Voice Call"
                      >
                        <Phone size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRedial(other, otherId, "video")}
                        className="w-8 h-8 rounded-full bg-accent-primary/15 text-accent-primary hover:bg-accent-primary/25 flex items-center justify-center bouncy-icon cursor-pointer"
                        title="Video Call"
                      >
                        <Video size={14} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};

export default CallsModal;
