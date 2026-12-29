import { usePanelMotion } from "../hooks/usePanelMotion";
import { confirmAction, requestReport } from "../lib/prompts";
import ChatAvatar from "./ChatAvatar";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X, Loader, Phone, Video, Mail, Info, Users, Ban, Flag, MessageCircle, ShieldCheck, Copy, Check } from "lucide-react";
import { axiosInstance } from "../lib/axios";
import { useAuthStore } from "../store/useAuthStore";
import { useChatStore } from "../store/useChatStore";
import { useCallStore } from "../store/useCallStore";
import { useFriendStore } from "../store/useFriendStore";
import { soundManager } from "../lib/sound";
import { useBackHandler } from "../lib/backNavigation";
import { normalizeLegacyBio } from "../lib/bio";
import {
  getPeerSafetyNumber,
  getSavedSafetyVerification,
  setSavedSafetyVerification,
} from "../lib/e2eeClient";

// WhatsApp-style contact details: identity, presence, shared groups and
// quick actions. Opened by tapping a person's name/avatar in the chat header.
const ContactInfoModal = ({ userId, onClose }) => {
  const authUser = useAuthStore((s) => s.authUser);
  const onlineUsers = useAuthStore((s) => s.onlineUsers);
  const rooms = useChatStore((s) => s.rooms);
  const setSelectedChat = useChatStore((s) => s.setSelectedChat);
  const startCall = useCallStore((s) => s.startCall);
  const blockUser = useFriendStore((s) => s.blockUser);
  const reportUser = useFriendStore((s) => s.reportUser);

  const [profile, setProfile] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionLoading, setActionLoading] = useState(false);
  const [safetyInfo, setSafetyInfo] = useState(null);
  const [safetyVerified, setSafetyVerified] = useState(null);
  const [copiedSafety, setCopiedSafety] = useState(false);

  const { panelRef, dismiss } = usePanelMotion(onClose);
  useBackHandler(true, dismiss, "contact-info");

  useEffect(() => {
    let active = true;
    const fetchProfile = async () => {
      if (!userId) return;
      setProfile(null);
      setIsLoading(true);
      setError("");
      try {
        const res = await axiosInstance.get(`/auth/user/${userId}`);
        if (active) setProfile(res.data);
      } catch (err) {
        if (active) {
          setError(err.response?.data?.message || "Could not load profile");
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };
    fetchProfile();
    if (authUser?._id && userId && String(authUser._id) !== String(userId)) {
      getPeerSafetyNumber(authUser._id, userId)
        .then((info) => {
          if (!active) return;
          setSafetyInfo(info);
          setSafetyVerified(getSavedSafetyVerification(authUser._id, userId));
        })
        .catch(() => {
          if (active) setSafetyInfo({ hasV2: false, safetyNumber: null });
        });
    }
    return () => {
      active = false;
    };
  }, [userId, authUser?._id]);

  if (!userId) return null;

  const isOnline = (onlineUsers || []).includes(userId?.toString());
  const displayName = profile?.username || "Contact";

  const handleStartCall = (type) => {
    if (!profile) return;
    soundManager.initContext();
    startCall({
      targetUser: {
        _id: profile._id,
        id: profile._id,
        name: profile.username,
        username: profile.username,
        profilePic: profile.profilePic || "",
        authName: authUser?.username,
      },
      callType: type,
    });
    onClose();
  };

  const handleOpenGroup = (group) => {
    const room = (rooms || []).find((r) => (r._id || r.id)?.toString() === group._id?.toString());
    if (!room) return;
    setSelectedChat({
      id: room._id || room.id,
      _id: room._id || room.id,
      name: room.name,
      type: "room",
      description: room.description,
      members: room.members,
      createdBy: room.createdBy,
      admins: room.admins,
      avatar: room.avatar,
      profilePic: room.profilePic,
      isChannel: !!room.isChannel,
    });
    onClose();
  };

  const handleBlock = async () => {
    if (!profile?._id) return;
    if (!(await confirmAction(`Block ${displayName}? You will stop receiving their messages and they won't see you online.`, "Block"))) return;
    setActionLoading(true);
    setError("");
    const res = await blockUser(profile._id);
    setActionLoading(false);
    if (res?.success) onClose();
    else setError(res?.message || "Failed to block user");
  };

  const handleReport = async () => {
    if (!profile?._id) return;
    const reason = await requestReport(displayName);
    if (reason === null) return;
    setActionLoading(true);
    setError("");
    const res = await reportUser(profile._id, reason);
    setActionLoading(false);
    if (res?.success) onClose();
    else setError(res?.message || "Failed to submit report");
  };

  const modalContent = (
    <div
      onClick={dismiss}
      ref={panelRef} className="panel-overlay fixed inset-0 z-50 bg-[var(--modal-backdrop)] flex items-center justify-center p-4 motion-panel select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        data-panel="ContactInfo" role="dialog" aria-modal="true" aria-label="Contact Info" className="bg-[var(--glass-heavy-opaque)] border border-[var(--glass-border)] rounded-3xl w-full max-w-sm overflow-hidden shadow-glass text-theme-main flex flex-col max-h-[85vh]"
      >
        {/* Banner */}
        <div className="relative px-5 pt-6 pb-5 bg-[var(--glass-hover)] border-b border-[var(--glass-border)] flex flex-col items-center text-center">
          <button type="button" aria-label="Close"
            onClick={dismiss}
            className="absolute top-3.5 right-3.5 p-1.5 rounded-full text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-colors"
          >
            <X size={16} />
          </button>
          <div className="relative">
            {isLoading || !profile ? (
              <div className="w-20 h-20 rounded-full bg-[var(--glass-hover)] border border-[var(--glass-border)] flex items-center justify-center">
                <Loader size={22} className="animate-spin text-theme-muted" />
              </div>
            ) : (
              <span className="person-avatar w-20 h-20 text-2xl shrink-0"><ChatAvatar name={displayName} src={profile.profilePic} /></span>
            )}
            {!isLoading && profile && (
              <span
                className={`absolute bottom-1 right-1 w-4 h-4 rounded-full ring-2 ring-[var(--glass-heavy)] ${
                  isOnline ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.6)]" : "bg-zinc-400 dark:bg-zinc-600"
                }`}
              />
            )}
          </div>
          <h3 className="mt-2.5 text-base font-bold text-theme-main">
            {isLoading ? "Loading…" : displayName}
          </h3>
          {!isLoading && profile && (
            <p className={`text-[11px] font-medium ${isOnline ? "text-emerald-500" : "text-theme-muted"}`}>
              {isOnline ? "online" : "offline"}
            </p>
          )}
          {!isLoading && profile && (
            <div className="flex items-center gap-2 mt-3">
              <button
                type="button"
                onClick={() => handleStartCall("audio")}
                title="Voice call"
                className="w-10 h-10 rounded-full bg-accent-primary/15 text-accent-primary hover:bg-accent-primary/25 flex items-center justify-center transition-colors"
               aria-label="Voice call">
                <Phone size={16} />
              </button>
              <button
                type="button"
                onClick={() => handleStartCall("video")}
                title="Video call"
                className="w-10 h-10 rounded-full bg-accent-primary/15 text-accent-primary hover:bg-accent-primary/25 flex items-center justify-center transition-colors"
               aria-label="Video call">
                <Video size={16} />
              </button>
              <button
                type="button"
                onClick={dismiss}
                title="Message"
                className="w-10 h-10 rounded-full bg-[var(--mobile-action)] text-white hover:opacity-90 flex items-center justify-center transition-opacity shadow-md"
               aria-label="Message">
                <MessageCircle size={16} />
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2 min-h-0">
          {isLoading ? null : error ? (
            <p className="text-xs text-red-400 text-center py-6">{error}</p>
          ) : (
            profile && (
              <>
                {profile.status && (
                  <div className="flex items-center gap-3 p-3 rounded-2xl bg-[var(--glass-surface)] border border-[var(--glass-border)]">
                    <Info size={15} className="text-accent-primary shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-theme-muted">Status</p>
                      <p className="text-xs text-theme-main break-words">{profile.status}</p>
                    </div>
                  </div>
                )}
                {profile.bio && (
                  <div className="flex items-center gap-3 p-3 rounded-2xl bg-[var(--glass-surface)] border border-[var(--glass-border)]">
                    <MessageCircle size={15} className="text-accent-primary shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-theme-muted">About</p>
                      <p className="text-xs text-theme-main break-words">{normalizeLegacyBio(profile.bio)}</p>
                    </div>
                  </div>
                )}
                {profile.email && (
                  <div className="flex items-center gap-3 p-3 rounded-2xl bg-[var(--glass-surface)] border border-[var(--glass-border)]">
                    <Mail size={15} className="text-accent-primary shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-theme-muted">Email</p>
                      <p className="text-xs text-theme-main truncate font-mono">{profile.email}</p>
                    </div>
                  </div>
                )}

                {(profile.sharedGroups || []).length > 0 && (
                  <div className="p-3 rounded-2xl bg-[var(--glass-surface)] border border-[var(--glass-border)]">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-theme-muted mb-2 flex items-center gap-1.5">
                      <Users size={12} /> Groups in common ({profile.sharedGroups.length})
                    </p>
                    <div className="space-y-1">
                      {profile.sharedGroups.map((g) => (
                        <button
                          key={g._id}
                          type="button"
                          onClick={() => handleOpenGroup(g)}
                          className="w-full flex items-center gap-2.5 p-2 rounded-xl hover:bg-[var(--glass-hover)] transition-colors text-left"
                        >
                          <span className="w-8 h-8 rounded-xl bg-[var(--glass-hover)] border border-[var(--glass-border)] flex items-center justify-center text-theme-muted shrink-0">
                            <Users size={14} />
                          </span>
                          <span className="text-xs font-semibold text-theme-main truncate">
                            {(g.name || "Group").replace(/^#/, "")}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {!profile.isSelf && safetyInfo && (
                  <div
                    data-testid="e2ee-safety-section"
                    className="p-3 rounded-2xl bg-[var(--glass-surface)] border border-[var(--glass-border)] space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-theme-muted flex items-center gap-1.5">
                        <ShieldCheck size={13} className={safetyInfo.hasV2 ? "text-emerald-500" : "text-theme-muted"} />
                        Encryption & Safety Number
                      </p>
                      {safetyInfo.hasV2 && safetyVerified?.safetyNumber === safetyInfo.safetyNumber && (
                        <span className="text-[10px] font-bold text-emerald-500 flex items-center gap-1">
                          <Check size={11} /> Verified
                        </span>
                      )}
                    </div>
                    {safetyInfo.hasV2 && safetyInfo.safetyNumber ? (
                      <>
                        <p className="text-[11px] text-theme-muted leading-snug">
                          1:1 text messages are end-to-end encrypted. Compare these 60 digits with {displayName} to verify your connection.
                        </p>
                        {safetyVerified?.safetyNumber && safetyVerified.safetyNumber !== safetyInfo.safetyNumber && (
                          <p className="text-[11px] text-amber-400 font-medium">
                            Safety number changed — {displayName} linked or reinstalled a device.
                          </p>
                        )}
                        <div
                          data-testid="e2ee-safety-number"
                          className="font-mono text-[11px] tracking-wider leading-relaxed text-theme-main bg-black/15 dark:bg-white/5 rounded-xl px-3 py-2 text-center select-text"
                        >
                          {safetyInfo.safetyNumber}
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(safetyInfo.safetyNumber).catch(() => {});
                              setCopiedSafety(true);
                              setTimeout(() => setCopiedSafety(false), 1800);
                            }}
                            className="flex-1 py-1.5 rounded-xl text-[11px] font-semibold bg-[var(--glass-hover)] hover:opacity-90 text-theme-main flex items-center justify-center gap-1.5 transition-opacity"
                          >
                            {copiedSafety ? <Check size={12} /> : <Copy size={12} />}
                            {copiedSafety ? "Copied" : "Copy"}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const isSame = safetyVerified?.safetyNumber === safetyInfo.safetyNumber;
                              if (isSame) {
                                setSavedSafetyVerification(authUser?._id, userId, null);
                                setSafetyVerified(null);
                              } else {
                                setSavedSafetyVerification(authUser?._id, userId, safetyInfo.safetyNumber);
                                setSafetyVerified({ safetyNumber: safetyInfo.safetyNumber, verifiedAt: Date.now() });
                              }
                            }}
                            className={`flex-1 py-1.5 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                              safetyVerified?.safetyNumber === safetyInfo.safetyNumber
                                ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                                : "bg-accent-primary/15 text-accent-primary border border-accent-primary/30"
                            }`}
                          >
                            <ShieldCheck size={12} />
                            {safetyVerified?.safetyNumber === safetyInfo.safetyNumber ? "Unverify" : "Mark Verified"}
                          </button>
                        </div>
                      </>
                    ) : (
                      <p className="text-[11px] text-theme-muted leading-snug">
                        Waiting for {displayName} to open an updated PulseChat app to activate end-to-end encryption v2.
                      </p>
                    )}
                  </div>
                )}

                {!profile.isSelf && (
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleBlock}
                      disabled={actionLoading}
                      className="flex-1 py-2 rounded-xl text-xs font-semibold text-red-400 hover:bg-red-500/10 disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5 border border-red-500/20"
                    >
                      <Ban size={13} /> Block
                    </button>
                    <button
                      type="button"
                      onClick={handleReport}
                      disabled={actionLoading}
                      className="flex-1 py-2 rounded-xl text-xs font-semibold text-red-400 hover:bg-red-500/10 disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5 border border-red-500/20"
                    >
                      <Flag size={13} /> Report
                    </button>
                  </div>
                )}
              </>
            )
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};

export default ContactInfoModal;
