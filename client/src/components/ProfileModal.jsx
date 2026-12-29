import { usePanelMotion } from "../hooks/usePanelMotion";
import ChatAvatar from "./ChatAvatar";
import EmojiSpan from "./EmojiSpan";
import ProfilePhotoViewer from "./ProfilePhotoViewer";
import { useState, useRef, useEffect } from "react";
import { X, Camera, Mail, Loader2, Check, User, Info, Sparkles, Eye, Pencil } from "lucide-react";
import { useAuthStore } from "../store/useAuthStore";
import { axiosInstance } from "../lib/axios";
import { useBackHandler } from "../lib/backNavigation";
import { DEFAULT_BIO, getBioOrDefault } from "../lib/bio";

// Clean, sleek monochromatic avatar presets
const AVATAR_PRESETS = [
  "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80",
  "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80",
  "https://images.unsplash.com/photo-1517841905240-472988babdf9?w=150&auto=format&fit=crop&q=80",
  "https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=150&auto=format&fit=crop&q=80",
];

const STATUS_PRESETS = [
  { emoji: "💻", title: "Coding", desc: "Building cool features" },
  { emoji: "🎧", title: "In the zone", desc: "Headphones on, focus" },
  { emoji: "☕", title: "Coffee break", desc: "Recharging & sipping" },
  { emoji: "🚀", title: "Shipping", desc: "Pushing to prod" },
  { emoji: "🌴", title: "AFK / Away", desc: "Stepped away briefly" },
  { emoji: "⚡", title: "Quick replies", desc: "Rapid response open" },
  { emoji: "🥪", title: "Lunch break", desc: "Grabbing some food" },
  { emoji: "😴", title: "Do Not Disturb", desc: "Notifications muted" },
];

const parseStatus = (raw) => {
  if (!raw) return { emoji: "💻", title: "Coding", detail: "Available" };
  if (raw.includes(":")) {
    const parts = raw.split(":");
    const prefix = parts[0].trim();
    const detail = parts.slice(1).join(":").trim();
    const emojiMatch = prefix.match(/\p{Extended_Pictographic}/u);
    if (emojiMatch) {
      return {
        emoji: emojiMatch[0],
        title: prefix.replace(emojiMatch[0], "").trim() || "Status",
        detail: detail || "Available",
      };
    }
    return { emoji: "⚡", title: prefix || "Status", detail: detail || "Available" };
  }
  const emojiMatch = raw.match(/\p{Extended_Pictographic}/u);
  if (emojiMatch) {
    return {
      emoji: emojiMatch[0],
      title: "Status",
      detail: raw.replace(emojiMatch[0], "").trim() || "Available",
    };
  }
  return { emoji: "⚡", title: "Status", detail: raw || "Available" };
};

const ProfileModal = ({ onClose }) => {
  const { panelRef, dismiss } = usePanelMotion(onClose);
  useBackHandler(true, dismiss, "profile-modal");
  const authUser = useAuthStore((s) => s.authUser);
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const [username, setUsername] = useState(authUser?.username || "");
  const [bio, setBio] = useState(getBioOrDefault(authUser?.bio));
  
  const initialStatus = parseStatus(authUser?.status);
  const [statusEmoji, setStatusEmoji] = useState(initialStatus.emoji);
  const [statusTitle, setStatusTitle] = useState(initialStatus.title);
  const [statusDetail, setStatusDetail] = useState(initialStatus.detail);
  
  const [avatarPreview, setAvatarPreview] = useState(authUser?.profilePic || "");
  const [selectedFile, setSelectedFile] = useState(null);
  const [mode, setMode] = useState("edit"); // "edit" | "view"
  const [showPhotoViewer, setShowPhotoViewer] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const fileInputRef = useRef(null);
  const saveCloseTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (saveCloseTimerRef.current) clearTimeout(saveCloseTimerRef.current);
    };
  }, []);

  const handleAvatarChange = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setErrorMessage("Please select an image file");
      return;
    }
    setErrorMessage("");

    setSelectedFile(file);
    const reader = new FileReader();
    reader.onloadend = () => {
      setAvatarPreview(reader.result);
      setMode("edit");
    };
    reader.readAsDataURL(file);
  };

  const selectPresetAvatar = (url) => {
    setSelectedFile(null);
    setAvatarPreview(url);
  };

  const uploadToCloudinary = async (file) => {
    try {
      const { data } = await axiosInstance.get("/upload/signature");
      const formData = new FormData();
      formData.append("file", file);
      formData.append("api_key", data.apiKey);
      formData.append("timestamp", data.timestamp);
      formData.append("signature", data.signature);

      const res = await fetch(`https://api.cloudinary.com/v1_1/${data.cloudName}/image/upload`, {
        method: "POST",
        body: formData,
      });
      const uploadData = await res.json();
      return uploadData.secure_url;
    } catch (error) {
      console.error("Upload avatar failed", error);
      return null;
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setErrorMessage("");
    if (!username.trim()) {
      setErrorMessage("Display name is required");
      return;
    }
    setIsSaving(true);

    try {
      let finalPicUrl = avatarPreview;

      if (selectedFile) {
        const uploadedUrl = await uploadToCloudinary(selectedFile);
        if (!uploadedUrl) {
          setErrorMessage("Image upload failed. Please try another photo or choose a preset avatar.");
          setIsSaving(false);
          return;
        }
        finalPicUrl = uploadedUrl;
      }

      const fullStatus = `${statusEmoji} ${statusTitle}: ${statusDetail.trim() || "Available"}`;

      const res = await updateProfile({
        username: username.trim(),
        bio: bio.trim(),
        status: fullStatus,
        profilePic: finalPicUrl,
      });

      if (res?.success) {
        setSavedSuccess(true);
        if (saveCloseTimerRef.current) clearTimeout(saveCloseTimerRef.current);
        saveCloseTimerRef.current = setTimeout(() => {
          setSavedSuccess(false);
          onClose();
        }, 800);
      } else {
        setErrorMessage(res?.message || "Failed to update profile");
      }
    } catch {
      setErrorMessage("An unexpected error occurred");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div 
      onClick={dismiss}
      ref={panelRef} className="panel-overlay fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[var(--modal-backdrop)] sm:p-4 motion-panel select-none"
    >
      <div 
        onClick={(e) => e.stopPropagation()}
        data-panel="Profile" role="dialog" aria-modal="true" aria-label="Profile" className="bg-[var(--glass-heavy-opaque)] rounded-t-3xl sm:rounded-3xl rounded-b-none sm:rounded-b-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[90vh] border border-[var(--glass-border)] text-theme-main"
      >
        {/* Profile Header */}
        <div className="border-b border-[var(--glass-divider)] px-4 sm:px-6 py-3 sm:py-4 flex items-center justify-between bg-[var(--glass-header)] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-accent-primary/15 text-accent-primary flex items-center justify-center font-bold shadow-sm shrink-0">
              <User size={16} />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-sm text-theme-main tracking-tight leading-tight">My profile</h3>
              <p className="text-[11px] text-theme-muted truncate">
                {mode === "view" ? "How others see your profile" : "Photo, name and status"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setMode((prev) => (prev === "view" ? "edit" : "view"))}
              aria-pressed={mode === "view"}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-[var(--glass-hover)] hover:bg-[var(--glass-active)] text-theme-main border border-[var(--glass-border)] transition-colors cursor-pointer"
              title={mode === "view" ? "Edit profile" : "View profile"}
             aria-label={mode === "view" ? "Edit profile" : "View profile"}>
              {mode === "view" ? (
                <>
                  <Pencil size={13} />
                  <span>Edit</span>
                </>
              ) : (
                <>
                  <Eye size={13} />
                  <span>View</span>
                </>
              )}
            </button>
            <button type="button"
              onClick={dismiss}
              className="text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] p-2 rounded-xl transition-colors shrink-0"
              title="Close"
             aria-label="Close">
              <X size={16} />
            </button>
          </div>
        </div>

        {mode === "view" ? (
          <div className="p-4 sm:p-6 space-y-5 overflow-y-auto custom-scrollbar flex-1">
            <div className="flex flex-col items-center text-center pt-1">
              <button
                type="button"
                onClick={() => {
                  if (avatarPreview) setShowPhotoViewer(true);
                }}
                disabled={!avatarPreview}
                aria-label={avatarPreview ? "View profile photo" : "No profile photo uploaded"}
                className={`relative rounded-full p-1 bg-gradient-to-tr from-accent-primary to-accent-secondary shadow-xl ${
                  avatarPreview ? "cursor-pointer group" : "cursor-default"
                }`}
              >
                <span className="person-avatar w-28 h-28 text-3xl block">
                  <ChatAvatar name={username || authUser?.username} src={avatarPreview} />
                </span>
                {avatarPreview && (
                  <span className="absolute inset-0 rounded-full bg-black/45 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                    <Eye size={22} />
                  </span>
                )}
              </button>
              <h4 className="mt-3 text-lg font-bold tracking-tight text-theme-main break-words max-w-full">
                {username || authUser?.username || "User"}
              </h4>
              <div className="mt-1.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--glass-input)] border border-[var(--glass-border)] text-xs text-theme-main max-w-full">
                <span className="shrink-0"><EmojiSpan text={statusEmoji} /></span>
                <span className="truncate font-medium">
                  {statusTitle}: <span className="text-theme-muted font-normal">{statusDetail || "Available"}</span>
                </span>
              </div>
              {avatarPreview && (
                <button
                  type="button"
                  onClick={() => setShowPhotoViewer(true)}
                  className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-[var(--glass-hover)] hover:bg-[var(--glass-active)] text-theme-main border border-[var(--glass-border)] transition-colors cursor-pointer"
                >
                  <Eye size={13} />
                  <span>View photo</span>
                </button>
              )}
            </div>

            <div className="space-y-3">
              <div className="p-3.5 rounded-2xl bg-[var(--glass-input)] border border-[var(--glass-border)] space-y-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-theme-muted block">About</span>
                <p className="text-xs text-theme-main leading-relaxed break-words select-text">
                  <EmojiSpan text={bio.trim() || DEFAULT_BIO} />
                </p>
              </div>
              <div className="p-3.5 rounded-2xl bg-[var(--glass-input)] border border-[var(--glass-border)] space-y-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-theme-muted block">Registered email</span>
                <div className="flex items-center gap-2 text-xs text-theme-muted">
                  <Mail size={14} className="shrink-0" />
                  <span className="truncate font-mono text-[11px] select-text">{authUser?.email || "user@example.com"}</span>
                </div>
              </div>
            </div>
          </div>
        ) : (
        /* Profile Content */
        <form id="profile-form" onSubmit={handleSave} className="p-4 sm:p-6 space-y-4 overflow-y-auto custom-scrollbar flex-1">
          {errorMessage && (
            <div className="p-3 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-500 dark:text-red-400 text-xs font-medium animate-fadeIn">
              {errorMessage}
            </div>
          )}

          {/* Avatar Upload with View & Change Controls */}
          <div className="flex flex-col items-center justify-center pt-1 pb-2">
            <div className="profile-photo relative group">
              <div
                role="button"
                tabIndex={0}
                aria-label={avatarPreview ? "View profile photo" : "Change profile photo"}
                title={avatarPreview ? "Click to view photo" : "Click to upload profile photo"}
                onClick={() => (avatarPreview ? setShowPhotoViewer(true) : fileInputRef.current?.click())}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    if (avatarPreview) setShowPhotoViewer(true);
                    else fileInputRef.current?.click();
                  }
                }}
                className="w-24 h-24 rounded-full p-1 bg-gradient-to-tr from-accent-primary to-accent-secondary shadow-xl cursor-pointer relative"
              >
                <ChatAvatar name={username} src={avatarPreview} />
                <div className="absolute inset-0 rounded-full bg-black/55 flex flex-col items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                  {avatarPreview ? <Eye size={22} /> : <Camera size={22} />}
                  <span className="text-[10px] uppercase font-bold tracking-wider mt-1 text-white">
                    {avatarPreview ? "View" : "Change"}
                  </span>
                </div>
              </div>

              {/* Floating Camera Badge */}
              <button
                type="button"
                aria-label="Change profile photo"
                title="Change profile photo"
                onClick={() => fileInputRef.current?.click()}
                className="photo-badge absolute bottom-0 right-0 w-7 h-7 rounded-full bg-[var(--pill-active-bg)] text-[var(--pill-active-text)] flex items-center justify-center shadow-lg border-2 border-[rgb(var(--bg-app-rgb))] hover:scale-110 transition-transform cursor-pointer"
              >
                <Camera size={13} strokeWidth={2.5} />
              </button>
            </div>
            <strong className="profile-name md:hidden truncate max-w-full">{username}</strong>

            <div className="flex items-center gap-2 mt-2.5">
              {avatarPreview && (
                <button
                  type="button"
                  onClick={() => setShowPhotoViewer(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--glass-hover)] hover:bg-[var(--glass-active)] text-theme-main border border-[var(--glass-border)] text-[11px] font-semibold transition-colors cursor-pointer"
                >
                  <Eye size={12} />
                  <span>View photo</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--glass-hover)] hover:bg-[var(--glass-active)] text-theme-main border border-[var(--glass-border)] text-[11px] font-semibold transition-colors cursor-pointer"
              >
                <Camera size={12} />
                <span>{avatarPreview ? "Change photo" : "Add photo"}</span>
              </button>
            </div>

            {/* Quick Avatar Presets */}
            <div className="avatar-choices flex items-center gap-2 mt-3.5">
              <span className="text-[10px] text-theme-muted font-medium">Presets:</span>
              {AVATAR_PRESETS.map((url, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => selectPresetAvatar(url)}
                  className={`w-6 h-6 rounded-full overflow-hidden border transition-[background-color,border-color,color,opacity,transform] ${
                    avatarPreview === url
                      ? "ring-2 ring-accent-primary border-transparent scale-110"
                      : "border-[var(--glass-border)] opacity-70 hover:opacity-100 hover:scale-105"
                  }`}
                  aria-pressed={avatarPreview === url}
                  title={`Preset ${idx + 1}`}
                 aria-label={`Preset ${idx + 1}`}>
                  <img
                    src={url}
                    onError={e => { e.currentTarget.parentElement.hidden = true; }}
                    alt={`Preset ${idx + 1}`}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                </button>
              ))}
              <button
                type="button"
                onClick={() => selectPresetAvatar("")}
                className="px-2 py-0.5 rounded-full bg-[var(--glass-hover)] hover:bg-[var(--glass-active)] text-[10px] text-theme-muted hover:text-theme-main font-mono transition-colors"
                aria-pressed={!avatarPreview} title="Use Initials"
               aria-label="Use Initials">
                Initials
              </button>
            </div>
          </div>

          {/* Display name Field */}
          <div className="space-y-1">
            <label htmlFor="profile-username" className="text-[11px] font-semibold text-theme-muted uppercase tracking-wider block">
              Display name
            </label>
            <div className="relative flex items-center bg-[var(--glass-input)] border border-[var(--glass-border)] hover:border-accent-primary/40 focus-within:border-accent-primary rounded-2xl transition-[background-color,border-color,color,opacity,transform] shadow-inner">
              <span className="pl-3.5 text-theme-muted">
                <User size={15} />
              </span>
              <input
                type="text"
                id="profile-username" value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                maxLength={30}
                className="w-full bg-transparent px-3 py-2.5 text-xs text-theme-main placeholder:text-theme-muted focus:outline-none font-medium"
                placeholder="Your name"
              />
            </div>
            <p className="text-[10px] text-theme-muted pl-1">
              This name will be visible to your contacts.
            </p>
          </div>

          {/* About Field */}
          <div className="space-y-1">
            <label htmlFor="profile-bio" className="text-[11px] font-semibold text-theme-muted uppercase tracking-wider block">
              About
            </label>
            <div className="relative flex items-center bg-[var(--glass-input)] border border-[var(--glass-border)] hover:border-accent-primary/40 focus-within:border-accent-primary rounded-2xl transition-[background-color,border-color,color,opacity,transform] shadow-inner">
              <span className="pl-3.5 text-theme-muted">
                <Info size={15} />
              </span>
              <input
                type="text"
                id="profile-bio" value={bio}
                onChange={(e) => setBio(e.target.value)}
                maxLength={300}
                className="w-full bg-transparent px-3 py-2.5 text-xs text-theme-main placeholder:text-theme-muted focus:outline-none"
                placeholder={DEFAULT_BIO}
              />
            </div>
          </div>

          {/* Presence Status Section (Migrated from Sidebar header into Profile section) */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-semibold text-theme-muted uppercase tracking-wider block">
                Status
              </label>
              <span className="text-[10px] text-theme-muted">Visible to contacts</span>
            </div>

            <label htmlFor="profile-status" className="status-preview flex items-center justify-between px-3 py-2 rounded-2xl bg-[var(--glass-input)] border border-[var(--glass-border)] cursor-text">
              <span className="flex items-center gap-2 truncate">
                <span className="text-base shrink-0"><EmojiSpan text={statusEmoji} /></span>
                <span className="truncate">
                  <span className="text-xs font-semibold text-theme-main mr-1.5">{statusTitle}:</span>
                  <span className="text-xs text-theme-muted">{statusDetail}</span>
                </span>
              </span>
              <span className="material-symbols-outlined text-xs text-theme-muted shrink-0 ml-2">
                edit
              </span>
            </label>

            {/* Quick Mood Presets */}
            <div className="space-y-1.5 pt-0.5">
              <span className="text-[10px] text-theme-muted font-medium">Choose a mood</span>
              <div className="flex flex-wrap gap-1.5">
                {STATUS_PRESETS.map((preset, idx) => {
                  const isActive = statusEmoji === preset.emoji && statusTitle === preset.title;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setStatusEmoji(preset.emoji);
                        setStatusTitle(preset.title);
                        setStatusDetail(preset.desc);
                      }}
                      aria-pressed={isActive} title={preset.desc}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs transition-[background-color,border-color,color,opacity,transform] active:scale-95 ${
                        isActive
                          ? "bg-[var(--pill-active-bg)] text-[var(--pill-active-text)] border border-[var(--pill-active-border)] font-semibold shadow-sm scale-[1.02]"
                          : "bg-[var(--glass-hover)] hover:bg-[var(--glass-active)] text-theme-muted hover:text-theme-main border border-[var(--glass-border)]"
                      }`}
                     aria-label={preset.desc}>
                      <span><EmojiSpan text={preset.emoji} /></span>
                      <span>{preset.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Status Inputs */}
            <div className="mood-fields flex items-center gap-2 pt-1">
              <div className="w-12 relative flex items-center justify-center bg-[var(--glass-input)] border border-[var(--glass-border)] focus-within:border-accent-primary rounded-2xl py-2 shrink-0 transition-colors" title="Emoji">
                <input
                  type="text"
                  value={statusEmoji}
                  onChange={(e) => setStatusEmoji(e.target.value)}
                  className="w-full text-center bg-transparent text-sm text-theme-main focus:outline-none"
                  maxLength={4}
                  aria-label="Status emoji" title="Emoji"
                />
              </div>
              <div className="w-28 relative flex items-center bg-[var(--glass-input)] border border-[var(--glass-border)] focus-within:border-accent-primary rounded-2xl shrink-0 transition-colors">
                <input
                  type="text"
                  value={statusTitle}
                  onChange={(e) => setStatusTitle(e.target.value)}
                  aria-label="Status title" placeholder="Status title"
                  maxLength={30}
                  className="w-full bg-transparent px-3 py-2 text-xs text-theme-main placeholder:text-theme-muted focus:outline-none font-semibold"
                />
              </div>
              <div className="flex-1 relative flex items-center bg-[var(--glass-input)] border border-[var(--glass-border)] focus-within:border-accent-primary rounded-2xl transition-colors">
                <input
                  type="text"
                  value={statusDetail}
                  onChange={(e) => setStatusDetail(e.target.value)}
                  id="profile-status" aria-label="Status message" placeholder="Status message"
                  maxLength={140}
                  className="w-full bg-transparent px-3 py-2 text-xs text-theme-main placeholder:text-theme-muted focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Email (Read only) */}
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-theme-muted uppercase tracking-wider block">
              Registered email
            </label>
            <div className="flex items-center bg-[var(--glass-panel)] border border-[var(--glass-border)] rounded-2xl px-3.5 py-2.5 text-xs text-theme-muted">
              <Mail size={14} className="mr-2 text-theme-muted shrink-0" />
              <span className="truncate font-mono text-[11px]">{authUser?.email || "user@example.com"}</span>
            </div>
          </div>
        </form>
        )}

        {/* Footer Action Buttons (fixed card footer — never overlaps content) */}
        <div className="panel-actions px-4 sm:px-6 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-[var(--glass-divider)] flex justify-end items-center gap-2.5 bg-[var(--glass-header)] shrink-0">
          {mode === "view" ? (
            <>
              <button
                type="button"
                onClick={dismiss}
                className="px-5 py-2.5 rounded-full text-xs font-semibold text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] border border-[var(--glass-border)] transition-[background-color,border-color,color,opacity,transform] active:scale-95"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => setMode("edit")}
                className="px-6 py-2.5 rounded-full text-xs font-bold bg-[var(--pill-active-bg)] text-[var(--pill-active-text)] hover:opacity-90 active:scale-95 shadow-md flex items-center gap-2 transition-[background-color,border-color,color,opacity,transform] cursor-pointer"
              >
                <Pencil size={13} />
                <span>Edit Profile</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={dismiss}
                className="px-5 py-2.5 rounded-full text-xs font-semibold text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] border border-[var(--glass-border)] transition-[background-color,border-color,color,opacity,transform] active:scale-95"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="profile-form"
                disabled={isSaving || savedSuccess}
                className="px-6 py-2.5 rounded-full text-xs font-bold bg-[var(--pill-active-bg)] text-[var(--pill-active-text)] hover:opacity-90 active:scale-95 shadow-md flex items-center gap-2 transition-[background-color,border-color,color,opacity,transform] disabled:opacity-50 cursor-pointer"
              >
                {isSaving ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : savedSuccess ? (
                  <>
                    <Check size={14} />
                    <span>Saved</span>
                  </>
                ) : (
                  <>
                    <Sparkles size={13} />
                    <span>Save Changes</span>
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>
      <input
        type="file"
        accept="image/*"
        ref={fileInputRef}
        onChange={handleAvatarChange}
        className="hidden"
      />
      {showPhotoViewer && avatarPreview && (
        <ProfilePhotoViewer
          src={avatarPreview}
          name={username || authUser?.username}
          onClose={() => setShowPhotoViewer(false)}
          onChangePhoto={() => fileInputRef.current?.click()}
        />
      )}
    </div>
  );
};

export default ProfileModal;
