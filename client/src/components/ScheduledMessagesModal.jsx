import { usePanelMotion } from "../hooks/usePanelMotion";
import EmojiSpan from "./EmojiSpan";
import { useEffect, useState } from "react";
import { useChatStore } from "../store/useChatStore";
import { X, Clock, Trash2, Calendar, Loader, BellRing, ExternalLink } from "lucide-react";
import { isEncryptedMessage } from "../lib/crypto";
import { imageSnippet } from "../lib/attachments";
import { useBackHandler } from "../lib/backNavigation";
import { formatSafeDateTime } from "../lib/formatDate";

const ScheduledMessagesModal = ({ isOpen, onClose }) => {
  const selectedChat = useChatStore((s) => s.selectedChat);
  const scheduledMessages = useChatStore((s) => s.scheduledMessages);
  const getScheduledMessages = useChatStore((s) => s.getScheduledMessages);
  const cancelScheduledMessage = useChatStore((s) => s.cancelScheduledMessage);
  const reminders = useChatStore((s) => s.reminders);
  const getReminders = useChatStore((s) => s.getReminders);
  const cancelReminder = useChatStore((s) => s.cancelReminder);
  const jumpToMessage = useChatStore((s) => s.jumpToMessage);
  const [loading, setLoading] = useState(false);
  const [cancellingId, setCancellingId] = useState(null);
  const [tab, setTab] = useState("scheduled");

  useEffect(() => {
    if (isOpen && selectedChat?.id) {
      queueMicrotask(() => setLoading(true));
      getScheduledMessages(selectedChat.id, selectedChat.type).finally(() => setLoading(false));
    }
    if (isOpen) {
      getReminders();
    }
    // Deps use stable chat id/type: the whole selectedChat object identity
    // changes on unrelated store updates and used to refire these fetches.
  }, [isOpen, selectedChat?.id, selectedChat?.type, getScheduledMessages, getReminders]);

  const { panelRef, dismiss } = usePanelMotion(onClose);
  useBackHandler(isOpen, dismiss, "scheduled-messages-modal");

  if (!isOpen) return null;

  const handleCancel = async (id) => {
    setCancellingId(id);
    await cancelScheduledMessage(id);
    setCancellingId(null);
  };

  const handleCancelReminder = async (id) => {
    setCancellingId(id);
    await cancelReminder(id);
    setCancellingId(null);
  };

  const handleJump = (reminder) => {
    if (reminder?.messageId) {
      onClose();
      jumpToMessage(reminder.messageId);
    }
  };

  const formatScheduledTime = (dateStr) => formatSafeDateTime(dateStr, undefined, "—");

  return (
    <div 
      ref={panelRef} className="panel-overlay panel-sheet fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--modal-backdrop)] motion-panel"
      onClick={dismiss}
    >
      <div
        data-panel="ScheduledMessages" role="dialog" aria-modal="true" aria-label="Scheduled Messages" className="w-full max-w-md bg-[var(--glass-heavy-opaque)] border border-[var(--glass-border)] rounded-3xl shadow-glass overflow-hidden flex flex-col max-h-[80vh] smooth-gpu"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--glass-border)] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-accent-primary/20 text-accent-primary border border-accent-primary/30">
              <Clock size={17} />
            </div>
            <div>
              <h3 className="text-[15px] font-semibold text-theme-main">Scheduled Messages</h3>
              <p className="text-[11px] text-theme-muted">
                {selectedChat ? `Pending for ${selectedChat.name}` : "Pending messages"}
              </p>
            </div>
          </div>
          <button type="button" aria-label="Close"
            onClick={dismiss}
            className="p-1.5 rounded-full hover:bg-[var(--glass-hover)] text-theme-muted hover:text-theme-main transition-colors"
          >
            <X size={17} />
          </button>
        </div>

        {/* Content */}
        <div className="px-4 pt-3 flex items-center gap-1.5">
          {[
            { id: "scheduled", label: "Scheduled" },
            { id: "reminders", label: `Reminders (${reminders.filter((r) => !r.isSent).length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-[background-color,border-color,color,opacity,transform] ${
                tab === t.id
                  ? "bg-accent-primary/20 text-accent-primary border border-accent-primary/30"
                  : "text-theme-muted hover:text-theme-main border border-transparent"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="p-4 overflow-y-auto space-y-2.5 flex-1 min-h-[160px]">
          {tab === "reminders" ? (
            reminders.length === 0 ? (
              <div className="text-center py-12 px-4">
                <BellRing size={32} className="mx-auto mb-2.5 text-theme-muted/40" />
                <p className="text-[13px] font-medium text-theme-main">No reminders</p>
                <p className="text-[11px] text-theme-muted mt-0.5">
                  Open any message menu and choose "Remind Me Later".
                </p>
              </div>
            ) : (
              reminders.map((r) => (
                <div
                  key={r._id}
                  className={`p-3.5 rounded-2xl bg-[var(--glass-surface)] border border-[var(--glass-border)] flex items-start justify-between gap-3 group hover:border-accent-primary/40 transition-[background-color,border-color,color,opacity,transform] ${r.isSent ? "opacity-60" : ""}`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[11px] text-accent-primary font-medium mb-1">
                      <BellRing size={12} />
                      <span>{r.isSent ? `Reminded ${formatScheduledTime(r.sentAt)}` : `Reminds ${formatScheduledTime(r.remindAt)}`}</span>
                    </div>
                    <p className="text-[13px] text-theme-main break-words">
                      {r.preview || "Saved message"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    {!r.isSent && r.messageId && (
                      <button type="button"
                        onClick={() => handleJump(r)}
                        className="p-2 rounded-xl text-theme-muted/70 hover:text-accent-primary hover:bg-accent-primary/15 transition-[background-color,border-color,color,opacity,transform]"
                        title="Jump to message"
                       aria-label="Jump to message">
                        <ExternalLink size={14} />
                      </button>
                    )}
                    <button type="button"
                      onClick={() => handleCancelReminder(r._id)}
                      disabled={cancellingId === r._id}
                      className="p-2 rounded-xl text-theme-muted/70 hover:text-red-400 hover:bg-red-500/15 transition-[background-color,border-color,color,opacity,transform]"
                      title="Delete reminder"
                     aria-label="Delete reminder">
                      {cancellingId === r._id ? (
                        <Loader size={14} className="animate-spin" />
                      ) : (
                        <Trash2 size={14} />
                      )}
                    </button>
                  </div>
                </div>
              ))
            )
          ) : loading ? (
            <div className="flex items-center justify-center py-12 text-theme-muted gap-2">
              <Loader size={18} className="animate-spin text-accent-primary" />
              <span className="text-[13px]">Loading scheduled messages...</span>
            </div>
          ) : scheduledMessages.length === 0 ? (
            <div className="text-center py-12 px-4">
              <Calendar size={32} className="mx-auto mb-2.5 text-theme-muted/40" />
              <p className="text-[13px] font-medium text-theme-main">No scheduled messages</p>
              <p className="text-[11px] text-theme-muted mt-0.5">
                Use the clock icon next to the send button to schedule a message for later.
              </p>
            </div>
          ) : (
            scheduledMessages.map((msg) => (
              <div
                key={msg._id}
                className="p-3.5 rounded-2xl bg-[var(--glass-surface)] border border-[var(--glass-border)] flex items-start justify-between gap-3 group hover:border-accent-primary/40 transition-[background-color,border-color,color,opacity,transform]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[11px] text-accent-primary font-medium mb-1">
                    <Clock size={12} />
                    <span>{msg.scheduleFailed ? "Could not send. This draft will not retry." : "Sends " + formatScheduledTime(msg.scheduledFor)}</span>
                  </div>
                  <p className="text-[13px] text-theme-main break-words">
                    <EmojiSpan text={(msg.decryptedText || (isEncryptedMessage(msg.text) ? "🔒 Encrypted Message" : msg.text)) || (msg.image ? imageSnippet(msg) : msg.file ? `📎️ ${msg.file.name}` : "Attachment")} />
                  </p>
                </div>
                <button type="button"
                  onClick={() => handleCancel(msg._id)}
                  disabled={cancellingId === msg._id}
                  className="p-2 rounded-xl text-theme-muted/70 hover:text-red-400 hover:bg-red-500/15 transition-[background-color,border-color,color,opacity,transform] flex-shrink-0"
                  title="Cancel scheduled send"
                 aria-label="Cancel scheduled send">
                  {cancellingId === msg._id ? (
                    <Loader size={14} className="animate-spin" />
                  ) : (
                    <Trash2 size={14} />
                  )}
                </button>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[var(--glass-border)] flex justify-end">
          <button type="button"
            onClick={dismiss}
            className="px-4 py-1.5 rounded-xl bg-[var(--mobile-action)] text-white text-[12px] font-medium hover:bg-[var(--mobile-action)] hover:opacity-90 transition-[background-color,border-color,color,opacity,transform] shadow"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

export default ScheduledMessagesModal;
