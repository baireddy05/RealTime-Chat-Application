import { usePanelMotion } from "../hooks/usePanelMotion";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  X,
  Phone,
  Trash2,
  Loader,
  History,
  Search,
} from "lucide-react";
import { useCallStore } from "../store/useCallStore";
import { useAuthStore } from "../store/useAuthStore";
import { useBackHandler } from "../lib/backNavigation";
import { matchesCallFilter } from "../lib/callHistoryUtils";
import CallLogRow from "./call/CallLogRow";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "missed", label: "Missed" },
  { id: "video", label: "Video" },
  { id: "audio", label: "Voice" },
];

const CallsModal = ({ onClose }) => {
  const callHistory = useCallStore(s => s.callHistory);
  const isCallHistoryLoading = useCallStore(s => s.isCallHistoryLoading);
  const getCallHistory = useCallStore(s => s.getCallHistory);
  const clearCallHistory = useCallStore(s => s.clearCallHistory);
  const authUser = useAuthStore(s => s.authUser);
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  const { panelRef, dismiss } = usePanelMotion(onClose);
  useBackHandler(true, dismiss, "calls-history");

  useEffect(() => {
    getCallHistory();
  }, [getCallHistory]);

  const myId = authUser?._id?.toString();

  const filteredLogs = useMemo(
    () => (callHistory || []).filter((log) => matchesCallFilter(log, myId, filter, query)),
    [callHistory, myId, filter, query]
  );

  const handleClear = async () => {
    await clearCallHistory();
    setConfirmClear(false);
  };

  const modalContent = (
    <div
      data-testid="calls-modal"
      onClick={dismiss}
      ref={panelRef} className="panel-overlay fixed inset-0 z-[999] bg-[var(--modal-backdrop)] flex items-center justify-center p-4 max-md:p-0 motion-panel select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        data-panel="Calls" role="dialog" aria-modal="true" aria-label="Calls" className="bg-white dark:bg-[#121118] border border-black/10 dark:border-white/10 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl smooth-gpu text-theme-main flex flex-col max-h-[85vh] max-md:max-w-none max-md:h-[100dvh] max-md:max-h-[100dvh] max-md:rounded-none max-md:border-0"
      >
        {/* Header */}
        <div className="px-5 py-4 max-md:pt-[max(1rem,env(safe-area-inset-top))] border-b border-[var(--glass-border)] bg-[var(--glass-hover)] shrink-0 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-2xl bg-accent-primary/15 text-accent-primary flex items-center justify-center">
                <History size={17} />
              </div>
              <div>
                <h3 className="font-semibold text-sm text-theme-main">Call History</h3>
                <p className="text-[11px] text-theme-muted">Voice and video</p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              {(callHistory || []).length > 0 && !confirmClear && (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="p-2 rounded-full text-theme-muted hover:text-rose-400 hover:bg-rose-500/10 bouncy-icon cursor-pointer"
                  title="Clear history"
                 aria-label="Clear history">
                  <Trash2 size={15} />
                </button>
              )}
              <button aria-label="Close"
                type="button"
                onClick={dismiss}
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
                aria-label="Search call history" placeholder="Search contacts..."
                className="w-full pl-8 pr-3 py-1.5 rounded-full bg-[var(--glass-surface)] border border-[var(--glass-border)] text-xs text-theme-main placeholder:text-theme-muted focus:outline-none focus:border-accent-primary/50"
              />
            </div>

            <div className="panel-tabs flex items-center gap-1.5">
              {FILTERS.map((f) => {
                const active = filter === f.id;
                return (
                  <button
                    key={f.id}
                  aria-pressed={active}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={`px-3 py-1 rounded-full text-[11px] font-semibold bouncy-pill cursor-pointer transition-colors ${
                      active
                        ? "bg-[var(--mobile-action)] text-white shadow-sm"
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
            filteredLogs.map(log => (
            <CallLogRow key={log._id} log={log} user={authUser} onClose={onClose} />
          ))
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};

export default CallsModal;
