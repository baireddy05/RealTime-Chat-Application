import { memo, Fragment, useRef, useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { Loader, Ban, Clock, Star, Reply, Check, CheckCheck, Pin, Forward, Flame, Plus, MessageCircle, Edit3, Trash2, Copy, Languages, Volume2, VolumeX, X, EyeOff, MapPin, Navigation, SmilePlus, MoreHorizontal } from "lucide-react";
import FormattedMessageText from "./FormattedMessageText";
import LinkPreview from "./LinkPreview";
import AudioMessagePlayer from "./AudioMessagePlayer";
import ContactCard from "./ContactCard";
import SwipeableMessage from "./SwipeableMessage";
import MessageTicks from "./MessageTicks";
import MapTilePreview from "./MapTilePreview";
import LocationModal from "./LocationModal";
import { reverseGeocode, formatCoordinatesPair, getGoogleDirectionsUrl } from "../utils/location";
import { isOnlyEmojis } from "../lib/emoji";
import EmojiSpan from "./EmojiSpan";
import { isGifUrl, isStickerUrl, imageSnippet } from "../lib/attachments";
import { useChatStore } from "../store/useChatStore";
import { triggerHaptic } from "../lib/haptics";

const SUPPORTED_TRANSLATION_LANGUAGES = [
  { code: "en", name: "English", flag: "🇺🇸" },
  { code: "es", name: "Spanish", flag: "🇪🇸" },
  { code: "fr", name: "French", flag: "🇫🇷" },
  { code: "de", name: "German", flag: "🇩🇪" },
  { code: "hi", name: "Hindi", flag: "🇮🇳" },
  { code: "te", name: "Telugu", flag: "🇮🇳" },
  { code: "zh", name: "Chinese", flag: "🇨🇳" },
  { code: "ja", name: "Japanese", flag: "🇯🇵" },
  { code: "ar", name: "Arabic", flag: "🇸🇦" },
  { code: "pt", name: "Portuguese", flag: "🇧🇷" },
  { code: "ru", name: "Russian", flag: "🇷🇺" },
  { code: "it", name: "Italian", flag: "🇮🇹" },
  { code: "ko", name: "Korean", flag: "🇰🇷" },
];

const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

const SENDER_COLORS = [
  "text-[var(--sender-1)]", "text-[var(--sender-2)]", "text-[var(--sender-3)]",
  "text-[var(--sender-4)]", "text-[var(--sender-5)]", "text-[var(--sender-6)]",
];

const getSenderColor = (name = "") => {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return SENDER_COLORS[Math.abs(hash) % SENDER_COLORS.length];
};

const extractFirstUrl = (text) => {
  if (!text) return null;
  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const match = text.match(urlRegex);
  return match ? match[0] : null;
};

const formatFileSize = (bytes) => {
  if (!bytes) return "";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
};

const isDifferentDay = (d1, d2) => {
  if (!d1 || !d2) return true;
  const date1 = new Date(d1);
  const date2 = new Date(d2);
  return (
    date1.getFullYear() !== date2.getFullYear() ||
    date1.getMonth() !== date2.getMonth() ||
    date1.getDate() !== date2.getDate()
  );
};

const formatDateDivider = (dateStr) => {
  if (!dateStr) return "";
  const date = new Date(dateStr);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: date.getFullYear() !== today.getFullYear() ? "numeric" : undefined,
  });
};

// Live/static shared location card with real map tiles, reverse-geocoded place names,
// directions button, and interactive in-app modal.
const LiveLocationCard = memo(({ message, isMine }) => {
  const [now, setNow] = useState(() => Date.now());
  const [stopping, setStopping] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [geoData, setGeoData] = useState({
    name: message.location?.name || "",
    subtitle: message.location?.address || "",
  });

  const locLat = Number(message.location?.lat);
  const locLng = Number(message.location?.lng);
  const hasValidLoc = Number.isFinite(locLat) && Number.isFinite(locLng);

  useEffect(() => {
    if (!message.liveUntil) return;
    const remaining = new Date(message.liveUntil).getTime() - Date.now();
    if (!isFinite(remaining) || remaining <= 0) {
      return;
    }
    const t = setTimeout(() => setNow(Date.now()), Math.min(remaining + 500, 8 * 3600 * 1000));
    return () => clearTimeout(t);
  }, [message.liveUntil, message._id]);

  useEffect(() => {
    if (!hasValidLoc || message.location?.name) return;
    let active = true;
    reverseGeocode(locLat, locLng).then((res) => {
      if (active) {
        setGeoData({
          name: res.name,
          subtitle: res.subtitle,
        });
      }
    });
    return () => {
      active = false;
    };
  }, [locLat, locLng, hasValidLoc, message.location?.name]);

  const live = message.liveUntil && !isNaN(new Date(message.liveUntil).getTime()) && new Date(message.liveUntil).getTime() > now;

  const handleStop = async (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (stopping) return;
    setStopping(true);
    await useChatStore.getState().stopLiveLocation(message._id);
    setStopping(false);
  };

  const remainingMinutes = live
    ? Math.max(1, Math.round((new Date(message.liveUntil).getTime() - now) / (60 * 1000)))
    : 0;

  return (
    <>
      <div
        onClick={() => hasValidLoc && setShowModal(true)}
        className="mb-1 overflow-hidden rounded-2xl border border-[var(--glass-border)] bg-black/10 dark:bg-white/5 hover:bg-black/15 dark:hover:bg-white/10 transition-all cursor-pointer shadow-md w-[260px] sm:w-[300px] group/loc select-none"
      >
        {/* Map Preview Area */}
        <div className="relative w-full h-36 overflow-hidden">
          {hasValidLoc ? (
            <>
              <div className="w-full h-full group-hover/loc:scale-105 transition-transform duration-500 ease-out">
                <MapTilePreview lat={locLat} lng={locLng} zoom={15} isLive={live} />
              </div>

              {/* Status Pill Badge (Top Left) */}
              <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5 pointer-events-none">
                {live ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-red-600/95 backdrop-blur-md text-white text-[10px] font-bold tracking-wider flex items-center gap-1.5 shadow-md">
                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                    LIVE • {remainingMinutes}m left
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full bg-black/65 backdrop-blur-md text-white/90 border border-white/15 text-[10px] font-semibold flex items-center gap-1 shadow-md">
                    <MapPin size={11} className="text-accent-primary" /> Location
                  </span>
                )}
              </div>

              {/* Quick View Pill (Hover reveal on Top Right) */}
              <div className="absolute top-2.5 right-2.5 z-20 opacity-0 group-hover/loc:opacity-100 transition-opacity pointer-events-none">
                <span className="px-2 py-0.5 rounded-lg bg-black/70 backdrop-blur-md text-white text-[10px] font-medium border border-white/15 shadow-md">
                  View Map ↗
                </span>
              </div>
            </>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center text-theme-muted text-xs gap-1">
              <MapPin size={22} className="opacity-40" />
              <span>Location unavailable</span>
            </div>
          )}
        </div>

        {/* Address and Action Footer */}
        <div className="p-3 bg-[var(--bg-main)]/70 backdrop-blur-xs flex flex-col gap-1.5 border-t border-[var(--glass-border)]">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h4 className="text-xs sm:text-sm font-bold text-theme-main truncate leading-tight group-hover/loc:text-accent-primary transition-colors">
                {geoData.name || "Shared Location"}
              </h4>
              <p className="text-[11px] text-theme-muted truncate mt-0.5">
                {geoData.subtitle || (hasValidLoc ? formatCoordinatesPair(locLat, locLng) : "")}
              </p>
            </div>

            {hasValidLoc && (
              <a
                href={getGoogleDirectionsUrl(locLat, locLng)}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="shrink-0 p-1.5 rounded-xl bg-accent-primary/15 hover:bg-accent-primary/25 text-accent-primary transition-colors flex items-center justify-center"
                title="Get Directions"
              >
                <Navigation size={14} className="fill-current" />
              </a>
            )}
          </div>

          {/* Bottom Bar: Coordinates + Stop (if Live & sender) */}
          <div className="pt-1 flex items-center justify-between gap-2 text-[10px] text-theme-muted border-t border-[var(--glass-border)]/50">
            <span className="font-mono truncate opacity-80">
              {hasValidLoc ? `${locLat.toFixed(4)}°, ${locLng.toFixed(4)}°` : ""}
            </span>

            {live && isMine && (
              <button
                type="button"
                onClick={handleStop}
                disabled={stopping}
                className="shrink-0 px-2 py-0.5 rounded-full bg-red-500/15 text-red-500 text-[10px] font-bold hover:bg-red-500/25 disabled:opacity-50 transition-colors"
              >
                {stopping ? "Stopping..." : "Stop Sharing"}
              </button>
            )}
          </div>
        </div>
      </div>

      {showModal && hasValidLoc && (
        <LocationModal
          location={message.location}
          message={message}
          isMine={isMine}
          onClose={() => setShowModal(false)}
        />
      )}
    </>
  );
});

const MessageBubble = memo(({
  message: msgProp,
  index,
  currentList,
  authUser,
  selectedChat,
  searchQuery,
  isMenuOpen,
  setOpenMenuMessageId,
  setMenuAnchor,
  setFullReactionPickerMsgId,
  reactToMessage,
  setReplyingTo,
  toggleStarMessage,
  setEditingMessage,
  deleteMessage,
  forwardMessage,
  togglePinMessage,
  setRemindMessage,
  onCreateTask,
  openMessageInfo,
  setActiveImage,
  setDownloadingFileId,
  downloadingFileId,
  downloadFile,
  scrollToMessage,
  getMenuPositionStyle,
  isSelectionMode,
  isSelected,
  toggleSelection
}) => {
  const [isViewingWhisper, setIsViewingWhisper] = useState(false);
  const [whisperContent, setWhisperContent] = useState(null);
  const [translatedData, setTranslatedData] = useState(null);
  const [isTranslating, setIsTranslating] = useState(false);
  const [showTranslatePicker, setShowTranslatePicker] = useState(false);
  // Bounded per-message translation cache (LRU-100): long sessions with
  // many translated messages used to pin every result in memory forever.
  const cacheTranslation = (key, payload) => {
    try {
      const cache = (MessageBubble._translateCache ??= new Map());
      if (cache.size >= 100) cache.delete(cache.keys().next().value);
      cache.set(key, payload);
    } catch {}
  };

  const [openingViewOnce, setOpeningViewOnce] = useState(false);
  const [openedAudioUrl, setOpenedAudioUrl] = useState(null);
  const isSpeakingRef = useRef(false);

  useEffect(() => {
    return () => {
      try {
        if (isSpeakingRef.current && "speechSynthesis" in window) {
          window.speechSynthesis.cancel();
        }
      } catch {}
    };
  }, []);

  const handleTranslate = async (targetLang = "en") => {
    setIsTranslating(true);
    setOpenMenuMessageId(null);
    setMenuAnchor(null);
    setShowTranslatePicker(false);
    const textToTranslate = message.decryptedText || message.text;
    if (!textToTranslate || typeof textToTranslate !== "string" || !textToTranslate.trim()) {
      setIsTranslating(false);
      return;
    }
    const cleanTarget = String(targetLang || "en").toLowerCase();
    // In-memory cache: same message + target never translates twice.
    try {
      const cacheKey = `${message._id}:${cleanTarget}`;
      const cached = MessageBubble._translateCache?.get(cacheKey);
      if (cached) {
        setTranslatedData(cached);
        setIsTranslating(false);
        return;
      }
    } catch {}
    // 1) On-device first — free, unlimited, offline (Chrome/Edge built-in AI).
    try {
      const { translateOnDevice } = await import("../lib/onDeviceTranslate");
      const done = await translateOnDevice(textToTranslate, cleanTarget);
      const payload = {
        text: done.text,
        targetLang: done.targetLang,
        sourceLang: done.sourceLang,
        engine: "on-device",
      };
      cacheTranslation(`${message._id}:${cleanTarget}`, payload);
      setTranslatedData(payload);
      setIsTranslating(false);
      return;
    } catch (onDeviceErr) {
      // UNSUPPORTED/UNAVAILABLE on Firefox/Safari or missing language pack —
      // fall through to server (now quota-free gtx) instead of failing.
      if (onDeviceErr?.code && !["UNSUPPORTED", "UNAVAILABLE", "FAILED"].includes(onDeviceErr.code)) {
        console.warn("On-device translate error:", onDeviceErr);
      }
    }
    // 2) Server fallback (quota-free gtx endpoint + cache).
    try {
      const { axiosInstance } = await import("../lib/axios");
      const res = await axiosInstance.post(`/chat/message/${message._id}/translate`, {
        targetLanguage: cleanTarget,
        text: textToTranslate,
      });
      if (res.data?.translatedText) {
        const payload = {
          text: res.data.translatedText,
          targetLang: res.data.targetLanguage || cleanTarget,
          sourceLang: res.data.sourceLanguage || "auto",
          engine: res.data.engine || "server",
        };
        cacheTranslation(`${message._id}:${cleanTarget}`, payload);
        setTranslatedData(payload);
      }
    } catch (err) {
      console.error("Translation failed:", err);
      alert(err?.response?.data?.error || "Translation failed. Please try again.");
    } finally {
      setIsTranslating(false);
    }
  };

  const [isSpeaking, setIsSpeaking] = useState(false);

  const handleToggleSpeech = () => {
    setOpenMenuMessageId(null);
    setMenuAnchor(null);
    if (!('speechSynthesis' in window)) {
      alert('Text-to-speech is not supported in this browser.');
      return;
    }
    if (isSpeaking) {
      window.speechSynthesis.cancel();
      isSpeakingRef.current = false;
      setIsSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const textToRead = message.decryptedText || message.text || "";
    if (!textToRead.trim()) return;

    const utterance = new SpeechSynthesisUtterance(textToRead);
    utterance.onend = () => {
      isSpeakingRef.current = false;
      setIsSpeaking(false);
    };
    utterance.onerror = () => {
      isSpeakingRef.current = false;
      setIsSpeaking(false);
    };
    isSpeakingRef.current = true;
    setIsSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  // Shadow the message prop so we can view the local copy while holding
  const message = isViewingWhisper && whisperContent ? { ...msgProp, ...whisperContent } : msgProp;

  const myId = authUser?._id;
  const senderRaw = message.senderId?._id || message.senderId;
  const isMine = myId != null && senderRaw != null && String(senderRaw) === String(myId);
  const isFreshlySent = Boolean(message.isOptimistic);
  const sender = message.senderId || {};

  // @mention highlight names for group chats (render-time only, E2EE-safe)
  const mentionNames =
    selectedChat?.type === "room"
      ? (selectedChat.members || []).map((m) => m?.username).filter(Boolean)
      : [];

  // View-once media: recipients see a placeholder until they tap to open.
  // Opening fetches the one-time URL and immediately hides the payload locally
  // (the server tombstones it and notifies everyone else over sockets).
  const isViewOnce = !!message.viewOnce && !message.isDeleted;
  const viewOnceOpened = !!message.viewOnceOpened;
  const viewOnceUnopenedImage = isViewOnce && !isMine && !viewOnceOpened && !!message.image;
  const viewOnceUnopenedAudio =
    isViewOnce && !isMine && !viewOnceOpened && !!message.audio && !openedAudioUrl;
  const viewOnceConsumedVisible =
    isViewOnce && !isMine && viewOnceOpened && !message.image && !message.audio && !openedAudioUrl;

  const handleOpenViewOnce = async () => {
    if (openingViewOnce) return;
    setOpeningViewOnce(true);
    try {
      const res = await useChatStore.getState().viewOnceMedia(message._id);
      if (res.success && res.url) {
        useChatStore.setState((state) => ({
          messages: (state.messages || []).map((m) =>
            m._id === message._id ? { ...m, image: null, audio: null, viewOnceOpened: true } : m
          ),
        }));
        if (res.type === "image") {
          setActiveImage(res.url);
        } else {
          setOpenedAudioUrl(res.url);
        }
      }
    } finally {
      setOpeningViewOnce(false);
    }
  };

  // Quoting an unopened view-once item must not leak its payload
  const replySafeMessage =
    (viewOnceUnopenedImage || viewOnceUnopenedAudio) && !isMine
      ? { ...message, image: null, audio: null }
      : message;

  // Long press handling for touch devices (mobile) & context menu support
  const bubbleRef = useRef(null);
  const longPressTimerRef = useRef(null);
  const touchStartPosRef = useRef({ x: 0, y: 0 });
  const isLongPressTriggeredRef = useRef(false);
  const menuOpenedTimeRef = useRef(0);
  const wasInputFocusedRef = useRef(false);
  const activeInputRef = useRef(null);

  const closeMenu = useCallback(() => {
    setOpenMenuMessageId(null);
    setMenuAnchor(null);
  }, [setOpenMenuMessageId, setMenuAnchor]);

  // Double-click / double-tap to reply (laptop-friendly; mirrors swipe-to-reply).
  // Ignores deleted/optimistic messages (same as swipe), selection mode, and
  // double-clicks on interactive elements (links, buttons, media controls).
  const handleDoubleClick = (e) => {
    if (message.isDeleted || message.isOptimistic || isSelectionMode) return;
    if (isLongPressTriggeredRef.current) return;
    try {
      if (e.target?.closest?.("a, button, input, textarea, select, video, audio")) return;
    } catch {}
    setReplyingTo(replySafeMessage);
  };

  const handleBubblePointerDown = (e) => {
    const activeEl = typeof document !== "undefined" ? document.activeElement : null;
    const isInput = activeEl && (activeEl.tagName === "TEXTAREA" || activeEl.tagName === "INPUT");
    if (isInput) {
      wasInputFocusedRef.current = true;
      activeInputRef.current = activeEl;
      if (!e.target.closest("button, a, input, textarea, select, [role='button'], .quick-reaction-btn")) {
        if (e.pointerType !== "touch") {
          e.preventDefault();
        }
      }
    }
  };

  const handleOpenOptionsMenu = (element, openTime = 0) => {
    if (message.isDeleted) return;
    const targetEl = element || bubbleRef.current;
    if (!targetEl) return;
    const rect = targetEl.getBoundingClientRect();
    menuOpenedTimeRef.current = openTime;
    isLongPressTriggeredRef.current = true;
    setOpenMenuMessageId(message._id);
    setMenuAnchor({
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      isMine,
    });
  };

    const handleDownloadFile = async (e) => {
      e.stopPropagation();
      if (downloadingFileId === message._id) return;
      const fileUrl = typeof message.file === "object" ? message.file?.url : null;
      if (!fileUrl) {
        alert("File unavailable for download.");
        return;
      }
      try {
        setDownloadingFileId(message._id);
        await downloadFile(fileUrl, message.file?.name || "file");
      } catch (err) {
        alert(`Couldn't download "${message.file?.name || "file"}": ${err?.message || "unknown error"}`);
      } finally {
        setDownloadingFileId(null);
      }
    };
  
  const handleTouchStart = (e) => {
    if (message.isDeleted) return;
    if (e.target.closest("button, a, input, textarea, select, [role='button'], .quick-reaction-btn")) {
      return;
    }
    const activeEl = typeof document !== "undefined" ? document.activeElement : null;
    const isInput = activeEl && (activeEl.tagName === "TEXTAREA" || activeEl.tagName === "INPUT");
    wasInputFocusedRef.current = !!isInput;
    activeInputRef.current = isInput ? activeEl : null;

    const touch = e.touches[0];
    touchStartPosRef.current = { x: touch.clientX, y: touch.clientY };
    isLongPressTriggeredRef.current = false;

    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
    }

    longPressTimerRef.current = setTimeout(() => {
      isLongPressTriggeredRef.current = true;
      triggerHaptic("context", { webDuration: 20 });
      
      // Blur any active input so soft keyboard closes cleanly and menu gets full height
      try {
        const active = typeof document !== "undefined" ? document.activeElement : null;
        if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) {
          active.blur();
        }
      } catch {}

      handleOpenOptionsMenu(bubbleRef.current || e.currentTarget, e.timeStamp || 0);
    }, 400);
  };

  const handleTouchMove = (e) => {
    if (!longPressTimerRef.current) return;
    const touch = e.touches[0];
    const dx = Math.abs(touch.clientX - touchStartPosRef.current.x);
    const dy = Math.abs(touch.clientY - touchStartPosRef.current.y);
    if (dx > 16 || dy > 16) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleTouchEnd = (e) => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    if (isLongPressTriggeredRef.current) {
      if (e && e.cancelable) {
        try {
          e.preventDefault();
        } catch {}
      }
      setTimeout(() => {
        isLongPressTriggeredRef.current = false;
      }, 500);
    }
  };

  const handleContextMenu = (e) => {
    if (message.isDeleted) return;
    e.preventDefault();
    e.stopPropagation();
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    isLongPressTriggeredRef.current = true;
    handleOpenOptionsMenu(bubbleRef.current || e.currentTarget, e.timeStamp || 0);
    if (wasInputFocusedRef.current && activeInputRef.current) {
      try {
        activeInputRef.current.focus({ preventScroll: true });
      } catch {}
    }
    setTimeout(() => {
      isLongPressTriggeredRef.current = false;
    }, 400);
  };
  const prevMessage = index > 0 ? currentList[index - 1] : null;
  const showDateDivider = !prevMessage || isDifferentDay(prevMessage.createdAt, message.createdAt);
  const prevSenderId = prevMessage ? (prevMessage.senderId?._id || prevMessage.senderId) : null;
  const currentSenderId = message.senderId?._id || message.senderId;
  const isSameSenderAsPrev =
    !showDateDivider &&
    !prevMessage?.isSystemMessage &&
    prevSenderId != null &&
    currentSenderId != null &&
    String(prevSenderId) === String(currentSenderId);

  const nextMessage = index < currentList.length - 1 ? currentList[index + 1] : null;
  const nextIsDifferentDay = !nextMessage || isDifferentDay(message.createdAt, nextMessage.createdAt);
  const nextSenderId = nextMessage ? (nextMessage.senderId?._id || nextMessage.senderId) : null;
  const isSameSenderAsNext =
    !nextIsDifferentDay &&
    !nextMessage?.isSystemMessage &&
    nextSenderId != null &&
    currentSenderId != null &&
    String(nextSenderId) === String(currentSenderId);

  // Refined iMessage / Telegram Modern cluster curvature with subtle 5px tail corner
  const bubbleRadius = isMine
    ? `${isSameSenderAsPrev ? "rounded-tr-[6px]" : "rounded-tr-[20px]"} ${
        isSameSenderAsNext ? "rounded-br-[6px]" : "rounded-br-[5px]"
      } rounded-tl-[20px] rounded-bl-[20px]`
    : `${isSameSenderAsPrev ? "rounded-tl-[6px]" : "rounded-tl-[20px]"} ${
        isSameSenderAsNext ? "rounded-bl-[6px]" : "rounded-bl-[5px]"
      } rounded-tr-[20px] rounded-br-[20px]`;

  const reactionGroups = (message.reactions || []).reduce((acc, r) => {
    acc[r.emoji] = acc[r.emoji] || { emoji: r.emoji, count: 0, users: [], hasReacted: false };
    acc[r.emoji].count += 1;
    acc[r.emoji].users.push(r.username || "User");
    if (myId != null && (String(r.userId) === String(myId) || String(r.userId?._id) === String(myId))) acc[r.emoji].hasReacted = true;
    return acc;
  }, {});

  const chatTargetIdStr = selectedChat?.id != null ? String(selectedChat.id) : null;
  const readObj = (message.reads || []).find((r) => chatTargetIdStr && String(r?.userId?._id || r?.userId) === chatTargetIdStr);
  const isReadByRecipient =
    selectedChat?.type === "user" &&
    authUser?.readReceipts !== false &&
    Boolean(readObj || (chatTargetIdStr && (message.readBy || []).some((id) => String(id?._id || id) === chatTargetIdStr)));
  const deliveryObj = (message.deliveries || []).find((d) => chatTargetIdStr && String(d?.userId?._id || d?.userId) === chatTargetIdStr);
  const isDeliveredToRecipient = selectedChat?.type === "user" && !!deliveryObj;
  
  let statusTitle = `Sent: ${new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  if (isDeliveredToRecipient && deliveryObj?.at) {
    statusTitle += `\nDelivered: ${new Date(deliveryObj.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }
  if (isReadByRecipient && readObj?.at) {
    statusTitle += `\nSeen: ${new Date(readObj.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }
  const isStarred = (message.starredBy || []).some((id) => myId != null && String(id?._id || id) === String(myId));
  const isJustEmoji = !message.isDeleted && !message.image && !message.file && !message.audio && !message.videoNote && !message.location && !message.contact && !message.replyTo && !message.isForwarded && !message.isPinned && isOnlyEmojis(message.decryptedText || message.text);
  const isSticker = message.isSticker || isStickerUrl(message.image);
  const isStickerOnly = !message.isDeleted && isSticker && (!message.text || !message.text.trim()) && !message.file && !message.audio && !message.videoNote && !message.location && !message.contact && !message.replyTo && !message.isForwarded && !message.isPinned;
  const isTransparentBubble = isJustEmoji || isStickerOnly;
  const isVisuallyDeleted = message.isDeleted && !isViewingWhisper;
  const isCleanPhotoCard =
    !isVisuallyDeleted &&
    !isStickerOnly &&
    Boolean(message.image) &&
    !viewOnceUnopenedImage &&
    !message.text &&
    !message.file &&
    !message.audio &&
    !message.videoNote &&
    !message.location &&
    !message.contact &&
    !(message.poll?.options?.length > 0) &&
    !message.expiresAt;

  // System notices (missed calls, etc.) render as centered pills, not bubbles
  if (message.isSystemMessage) {
    return (
      <Fragment key={message._id}>
        {showDateDivider && (
          <div className="my-3.5 flex items-center justify-center select-none w-full">
            <span className="px-3.5 py-1 rounded-full chat-date-pill backdrop-blur-xl text-[11px] font-semibold tracking-wide">
              {formatDateDivider(message.createdAt)}
            </span>
          </div>
        )}
        <div
          id={`msg-${message._id}`}
          className="my-1.5 flex items-center justify-center select-none w-full px-4 sm:px-6"
        >
          <span className="px-3 py-1 rounded-full chat-date-pill backdrop-blur-md text-[11px] font-medium flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[13px] text-red-400">call_missed</span>
            <span>{message.decryptedText || message.text || "Missed call"}</span>
            <span className="opacity-60 font-mono text-[10px]">
              {new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </span>
          </span>
        </div>
      </Fragment>
    );
  }

  return (
    <Fragment key={message._id}>
      {/* Dynamic Date Divider */}
      {showDateDivider && (
        <div className="my-3.5 flex items-center justify-center select-none w-full">
          <span className="px-3.5 py-1 rounded-full chat-date-pill backdrop-blur-xl text-[11px] font-semibold tracking-wide">
            {formatDateDivider(message.createdAt)}
          </span>
        </div>
      )}
      <SwipeableMessage
        onReply={() => setReplyingTo(replySafeMessage)}
        disabled={message.isDeleted || message.isOptimistic}
      >
        <div
          id={`msg-${message._id}`}
          className={`msg-row group/row flex max-w-full relative transition-all px-2.5 sm:px-5 md:px-7 ${
            isSameSenderAsPrev ? "mt-[2px]" : "mt-3"
          } mb-0.5 ${isMine ? "justify-end" : "justify-start"}`}
        >
          {!isMine && selectedChat?.type === "room" && !isSelectionMode && (
            <div className="w-7 h-7 flex-shrink-0 self-end mb-0.5 mr-2">
              {!isSameSenderAsNext ? (
                <img
                  src={sender?.profilePic || `https://ui-avatars.com/api/?name=${encodeURIComponent(sender?.username || "User")}&background=2563eb&color=ffffff&size=64`}
                  alt={sender?.username}
                  className="w-7 h-7 rounded-full object-cover border border-[var(--glass-border)] shadow-sm"
                />
              ) : (
                <div className="w-7 h-7" />
              )}
            </div>
          )}

          {isSelectionMode && (
            <div 
              className="flex items-center justify-center mr-3 self-center cursor-pointer"
              onClick={() => toggleSelection(message._id)}
            >
              <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-all duration-200 ${
                isSelected ? "bg-accent-primary border-accent-primary" : "border-outline hover:border-accent-primary/50"
              }`}>
                {isSelected && <Check size={14} className="text-white" strokeWidth={3} />}
              </div>
            </div>
          )}

          <div className={`flex flex-col ${isMine && !isSelectionMode ? "items-end" : "items-start"} max-w-[85%] sm:max-w-[74%] md:max-w-[66%] lg:max-w-[60%] min-w-0 flex-1`}>
            <div className={`flex items-center gap-2 group ${isMine && !isSelectionMode ? "flex-row-reverse" : "flex-row"} max-w-full min-w-0`}>
              {/* Speech Bubble */}
              <div 
                ref={bubbleRef}
                onTouchStart={handleTouchStart}
                onTouchMove={handleTouchMove}
                onTouchEnd={handleTouchEnd}
                onTouchCancel={handleTouchEnd}
                onPointerDown={handleBubblePointerDown}
                onMouseDown={handleBubblePointerDown}
                onContextMenu={handleContextMenu}
                onDoubleClick={handleDoubleClick}
                title="Double-click to reply"
                onClickCapture={(e) => {
                  if (isLongPressTriggeredRef.current || (e.timeStamp && menuOpenedTimeRef.current && e.timeStamp - menuOpenedTimeRef.current < 500)) {
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                  }
                  if (isSelectionMode) {
                    e.preventDefault();
                    e.stopPropagation();
                    toggleSelection(msgProp._id);
                    return;
                  }
                }}
                style={
                  !isVisuallyDeleted
                    ? isTransparentBubble
                      ? { background: 'transparent', color: isMine ? 'var(--bubble-outgoing-text)' : 'var(--bubble-incoming-text)', boxShadow: 'none', border: 'none' }
                      : isMine
                        ? {
                            background: 'var(--bubble-outgoing-gradient)',
                            color: 'var(--bubble-outgoing-text)',
                            boxShadow: '0 4px 16px -4px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.32)',
                          }
                        : {
                            background: 'var(--bubble-incoming-surface)',
                            color: 'var(--bubble-incoming-text)',
                            border: '1px solid var(--bubble-incoming-border)',
                            backdropFilter: 'blur(12px)',
                            boxShadow: '0 2px 10px -4px rgba(0, 0, 0, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.14)',
                          }
                    : {}
                }
                className={`message-bubble-touch ${
                  isTransparentBubble
                    ? "py-0 px-0"
                    : isCleanPhotoCard
                    ? "p-1.5"
                    : "py-2 px-3.5"
                } ${bubbleRadius} relative group/bubble transition-[box-shadow,border-color,opacity,transform] duration-150 w-fit max-w-full min-w-0 ${
                  message.isDeleted
                    ? "bg-black/[0.04] dark:bg-white/[0.04] border border-[var(--glass-border)] text-theme-muted italic"
                    : isMine && !isTransparentBubble
                    ? "border border-black/10 dark:border-white/25"
                    : ""
                } ${
                  isFreshlySent
                    ? "animate-outgoing-glide"
                    : ""
                }`}
              >
                {/* Embedded Thread Context if parent message is supplied */}
                {message.parentMessageId && typeof message.parentMessageId === 'object' && (
                  <div 
                    onClick={(e) => {
                      e.stopPropagation();
                      scrollToMessage(message.parentMessageId._id);
                    }}
                    className="mb-1.5 p-2 rounded-xl cursor-pointer transition-colors text-[11px] select-none bg-black/[0.08] dark:bg-white/[0.08] border-l-[3px] border-current/55 opacity-85 hover:opacity-100 flex items-center gap-1.5"
                  >
                    <MessageCircle size={11} className="shrink-0" />
                    <span className="truncate font-medium">Thread: {message.parentMessageId.decryptedText || message.parentMessageId.text || "Message"}</span>
                  </div>
                )}
                
                {/* Bubble Content Area */}
                <div className="relative z-10 flex flex-col w-full min-w-0 max-w-full">
                  {!isMine && selectedChat?.type === "room" && !message.isDeleted && !isSameSenderAsPrev && (
                    <p className={`text-[11.5px] font-bold mb-1 tracking-tight ${getSenderColor(sender?.username)}`}>{sender?.username || "User"}</p>
                  )}
                  {message.isPinned && !message.isDeleted && (
                    <div className="flex items-center gap-1 text-[9.5px] font-semibold mb-1 pb-1 border-b border-current/15 opacity-75">
                      <Pin size={9} /> Pinned
                    </div>
                  )}
                  {message.isAnnouncement && !message.isDeleted && (
                    <div className="flex items-center gap-1 text-[9.5px] font-bold mb-1 pb-1 border-b border-current/15 text-amber-500">
                      <span className="material-symbols-outlined text-[11px]">campaign</span> Announcement
                    </div>
                  )}
                  {message.isForwarded && !message.isDeleted && (
                    <div className="flex items-center gap-1 text-[9.5px] italic mb-1 opacity-75">
                      <Forward size={10} /> Forwarded
                    </div>
                  )}
                  {message.isBroadcast && !message.isDeleted && (
                    <div className="flex items-center gap-1 text-[9.5px] italic mb-1 opacity-75">
                      <span className="material-symbols-outlined text-[11px]">campaign</span> Broadcast
                    </div>
                  )}
                  {message.replyTo && !message.isDeleted && (
                    <div onClick={() => message.replyTo.messageId && scrollToMessage(message.replyTo.messageId)}
                      className="mb-1.5 px-2.5 py-1.5 rounded-xl cursor-pointer transition-colors text-[11px] select-none bg-black/[0.08] dark:bg-white/[0.08] border-l-[3px] border-current/60 flex items-center gap-2 hover:bg-black/[0.12] dark:hover:bg-white/[0.12]">
                      {message.replyTo.image && (
                        <img src={message.replyTo.image} alt="Reply preview" className="w-8 h-8 rounded object-cover flex-shrink-0 bg-black/10 dark:bg-white/10" />
                      )}
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold block text-[10px] opacity-90">{message.replyTo.senderName || "User"}</span>
                        <p className="truncate opacity-75">{message.replyTo.decryptedText || message.replyTo.text || (message.replyTo.image ? imageSnippet(message.replyTo) : message.replyTo.file ? `📎️ ${message.replyTo.file.name}` : message.replyTo.contact ? `👤 Contact: ${message.replyTo.contact.fullName || message.replyTo.contact.username || "Contact"}` : "Attachment")}</p>
                      </div>
                    </div>
                  )}
                  {isVisuallyDeleted ? (
                    <div className="flex items-center gap-2 text-[12px] py-0.5">
                      <Ban size={12} /> {message.text === "This whisper has vanished." ? "This whisper has vanished." : "This message was deleted"}
                    </div>
                  ) : message.isWhisper && !isMine && !isViewingWhisper ? (
                    <div 
                      className="flex flex-col items-center justify-center p-6 gap-3 min-w-[200px] cursor-pointer active:scale-95 transition-transform select-none"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        // Save content so it doesn't vanish instantly from UI when the server deletes it
                        setWhisperContent({
                          text: msgProp.decryptedText || msgProp.text,
                          image: msgProp.image,
                          audio: msgProp.audio,
                          file: msgProp.file
                        });
                        setIsViewingWhisper(true);
                        useChatStore.getState().viewWhisper(msgProp._id);
                      }}
                      onPointerUp={(e) => {
                        e.stopPropagation();
                        setIsViewingWhisper(false);
                        setWhisperContent(null);
                      }}
                      onPointerLeave={(e) => {
                        e.stopPropagation();
                        setIsViewingWhisper(false);
                        setWhisperContent(null);
                      }}
                      onPointerCancel={(e) => {
                        e.stopPropagation();
                        setIsViewingWhisper(false);
                        setWhisperContent(null);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                      }}
                    >
                      <div className="w-14 h-14 rounded-full bg-accent-primary/20 text-accent-primary flex items-center justify-center animate-pulse">
                        <span className="material-symbols-outlined text-[32px]">visibility_off</span>
                      </div>
                      <span className="text-xs font-semibold text-center opacity-80">
                        Press and hold to<br/>reveal whisper
                      </span>
                    </div>
                  ) : (
                    <>
                      {message.isWhisper && isMine && (
                        <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider font-bold opacity-60 mb-1">
                          <span className="material-symbols-outlined text-[12px]">visibility_off</span> Whisper
                        </div>
                      )}
                      {isViewOnce && isMine && (
                        <div className="mb-1 inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-accent-primary/20 text-accent-primary border border-accent-primary/30">
                          <span className="material-symbols-outlined text-[11px]">counter_1</span>
                          View once
                        </div>
                      )}
                      {viewOnceUnopenedImage && (
                        <button
                          type="button"
                          onClick={handleOpenViewOnce}
                          disabled={openingViewOnce}
                          className="mb-1.5 w-44 sm:w-52 h-40 sm:h-48 rounded-2xl border border-[var(--glass-border)] bg-black/10 dark:bg-white/5 flex flex-col items-center justify-center gap-2 cursor-pointer hover:bg-black/15 dark:hover:bg-white/10 active:scale-[0.99] transition-all disabled:opacity-60"
                        >
                          <span className="w-11 h-11 rounded-full bg-accent-primary/20 text-accent-primary flex items-center justify-center">
                            <span className={`material-symbols-outlined text-[22px] ${openingViewOnce ? "animate-spin" : ""}`}>
                            {openingViewOnce ? "progress_activity" : "visibility"}
                          </span>
                          </span>
                          <span className="text-[11px] font-semibold text-theme-main">
                            {openingViewOnce ? "Opening…" : "View once"}
                          </span>
                          <span className="text-[10px] text-theme-muted">Tap to view — opens a single time</span>
                        </button>
                      )}
                      {viewOnceConsumedVisible && (
                        <div className="flex items-center gap-1.5 text-[11px] opacity-60 italic py-0.5 select-none">
                          <span className="material-symbols-outlined text-[13px]">visibility_off</span>
                          View-once media opened
                        </div>
                      )}
                      {message.image && !viewOnceUnopenedImage && (
                        isStickerOnly ? (
                          <div className="relative group/sticker my-0.5 flex flex-col items-end">
                            <img
                              src={message.image}
                              alt="Sticker"
                              loading="lazy"
                              onClick={() => setActiveImage(message.image)}
                              className="w-32 h-32 xs:w-36 xs:h-36 sm:w-44 sm:h-44 object-contain bg-transparent select-none cursor-pointer hover:scale-105 transition-transform duration-200 drop-shadow-md"
                            />
                            <div className="flex items-center gap-1 text-[9.5px] px-2 py-0.5 rounded-full bg-black/40 backdrop-blur-md text-white/90 shadow-sm mt-1 select-none">
                              <span>
                                {new Date(message.createdAt).toLocaleTimeString([], {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </span>
                              {isMine && !message.isDeleted && (
                                message.isOptimistic ? (
                                  <Clock size={11} className="opacity-70 animate-pulse text-white" title="Sending..." />
                                ) : (
                                  <MessageTicks
                                    messageId={message._id}
                                    status={isReadByRecipient ? "read" : isDeliveredToRecipient ? "delivered" : "sent"}
                                    title={statusTitle}
                                    size={13}
                                    className="text-white/90"
                                  />
                                )
                              )}
                            </div>
                          </div>
                        ) : (
                          (() => {
                            const isGif = isGifUrl(message.image);
                            return (
                              <div className={`relative overflow-hidden ${isCleanPhotoCard ? "rounded-[15px] mb-0" : "rounded-2xl mb-1.5"} max-w-full ${isGif ? 'sm:max-w-[260px] md:max-w-[280px]' : 'sm:max-w-[360px] md:max-w-[420px]'}`}>
                                <img
                                  src={message.image}
                                  alt={isGif ? "GIF" : "Attachment"}
                                  loading="lazy"
                                  onClick={() => setActiveImage(message.image)}
                                  className={`w-auto h-auto max-w-full ${isGif ? 'max-h-[240px] sm:max-h-[280px]' : 'max-h-[380px] sm:max-h-[460px]'} object-contain ${isCleanPhotoCard ? "rounded-[15px]" : "rounded-2xl"} cursor-pointer hover:opacity-95 transition-all active:scale-[0.99] shadow-sm block bg-black/5 dark:bg-white/5`}
                                />
                                {isGif && (
                                  <span className="absolute bottom-1.5 left-1.5 px-1.5 py-px rounded-md bg-black/60 text-white text-[9px] font-bold tracking-wide pointer-events-none select-none">
                                    GIF
                                  </span>
                                )}
                                {isCleanPhotoCard && (
                                  <div className="absolute bottom-2 right-2 flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-black/55 backdrop-blur-md text-white/95 shadow-sm select-none tabular-nums">
                                    {message.isEdited && <span className="italic text-[9px] opacity-80">(edited)</span>}
                                    <span>{new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                                    {isMine && !message.isDeleted && (
                                      message.isOptimistic ? (
                                        <Clock size={10} className="opacity-80 animate-pulse text-white" title="Sending..." />
                                      ) : (
                                        <MessageTicks
                                          messageId={message._id}
                                          status={isReadByRecipient ? "read" : isDeliveredToRecipient ? "delivered" : "sent"}
                                          title={statusTitle}
                                          size={13}
                                          className="text-white/95"
                                        />
                                      )
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })()
                        )
                      )}
                      {message.file && (
                        <div
                          onClick={handleDownloadFile}
                          className="flex items-center justify-between p-2.5 rounded-xl transition-all border my-1 max-w-sm bg-current/5 border-current/10 hover:bg-current/10 cursor-pointer active:scale-[0.99] group/doc"
                          title="Click to download / view document"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-red-500/20 text-red-500 dark:text-red-400 shrink-0 group-hover/doc:scale-105 transition-transform">
                              <span className="material-symbols-outlined text-xl">picture_as_pdf</span>
                            </div>
                            <div className="flex flex-col min-w-0">
                              <span className="text-xs font-semibold truncate opacity-95 group-hover/doc:text-accent-primary transition-colors">
                                {message.file.name}
                              </span>
                              <span className="text-[11px] font-mono opacity-70">
                                {formatFileSize(message.file.size)} • Document
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={handleDownloadFile}
                            disabled={downloadingFileId === message._id}
                            className="p-2 rounded-lg transition-all ml-2 shrink-0 bg-current/10 hover:bg-current/20 text-current cursor-pointer active:scale-95 disabled:opacity-50 flex items-center justify-center"
                            title="Download Document"
                          >
                            {downloadingFileId === message._id ? (
                              <Loader size={16} className="animate-spin" />
                            ) : (
                              <span className="material-symbols-outlined text-base">download</span>
                            )}
                          </button>
                        </div>
                      )}
                      {message.contact && (
                        <ContactCard contact={message.contact} isMine={isMine} />
                      )}
                      {viewOnceUnopenedAudio && (
                        <button
                          type="button"
                          onClick={handleOpenViewOnce}
                          disabled={openingViewOnce}
                          className="mb-1.5 min-w-[220px] max-w-[300px] p-3 rounded-2xl border flex items-center gap-2.5 cursor-pointer transition-all active:scale-[0.99] disabled:opacity-60 text-current"
                          style={{
                            backgroundColor: "color-mix(in srgb, currentColor 7%, transparent)",
                            borderColor: "color-mix(in srgb, currentColor 16%, transparent)",
                          }}
                        >
                          <span
                            className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 text-current"
                            style={{ backgroundColor: "color-mix(in srgb, currentColor 15%, transparent)" }}
                          >
                            <span className="material-symbols-outlined text-[18px]">mic</span>
                          </span>
                          <span className="text-left">
                            <span className="block text-[11px] font-semibold text-current">
                              {openingViewOnce ? "Opening…" : "View-once voice note"}
                            </span>
                            <span className="block text-[10px] text-current opacity-75">Tap to listen once</span>
                          </span>
                        </button>
                      )}
                      {(message.audio || openedAudioUrl) && !viewOnceUnopenedAudio && (
                        <div className="mb-0.5">
                          <AudioMessagePlayer audioUrl={openedAudioUrl || message.audio} isMine={isMine} />
                        </div>
                      )}
                      {message.videoNote && (
                        <div className="mb-1 overflow-hidden rounded-full w-48 h-48 sm:w-60 sm:h-60 flex items-center justify-center bg-black/10 dark:bg-black/40 border-[3px] border-accent-primary/20 shadow-md">
                          <video src={message.videoNote} controls playsInline loop className="w-full h-full object-cover rounded-full" />
                        </div>
                      )}
                      {message.location && (
                        <LiveLocationCard message={message} isMine={isMine} />
                      )}
                      {message.poll?.options?.length > 0 && (
                        <div
                          className="mt-1 mb-2 p-3 rounded-2xl border text-current"
                          style={{
                            backgroundColor: "color-mix(in srgb, currentColor 7%, transparent)",
                            borderColor: "color-mix(in srgb, currentColor 16%, transparent)",
                          }}
                        >
                          <div className="flex items-start gap-2 mb-3">
                            <span className="material-symbols-outlined text-lg mt-0.5">poll</span>
                            <div className="flex flex-col">
                              <span className="text-sm font-bold leading-tight">{message.poll.question}</span>
                              <span className="text-[10px] opacity-75 mt-0.5 select-none">{message.poll.multipleAnswers ? "Select one or more" : "Select one"}</span>
                            </div>
                          </div>
                          <div className="flex flex-col gap-2">
                            {message.poll.options.map((opt, i) => {
                              const votes = Array.isArray(opt?.votes) ? opt.votes : [];
                              const totalVotes = message.poll.options.reduce((acc, o) => acc + (Array.isArray(o?.votes) ? o.votes.length : 0), 0);
                              const percentage = totalVotes === 0 ? 0 : Math.round((votes.length / totalVotes) * 100);
                              const hasVoted = myId != null && votes.map(String).includes(String(myId));
                              return (
                                <div
                                  key={i}
                                  className="relative overflow-hidden rounded-xl border transition-colors cursor-pointer"
                                  style={{
                                    backgroundColor: "color-mix(in srgb, currentColor 9%, transparent)",
                                    borderColor: "color-mix(in srgb, currentColor 14%, transparent)",
                                  }}
                                  onClick={() => {
                                    useChatStore.getState().votePoll(message._id, i);
                                  }}
                                >
                                  <div
                                    className="absolute top-0 left-0 bottom-0 transition-all duration-500 ease-out"
                                    style={{
                                      width: `${percentage}%`,
                                      backgroundColor: "color-mix(in srgb, currentColor 20%, transparent)",
                                    }}
                                  />
                                  <div className="relative z-10 flex items-center justify-between p-2.5">
                                    <div className="flex items-center gap-2">
                                      <div
                                        className="w-4 h-4 rounded-full border-[1.5px] flex items-center justify-center transition-colors border-current text-current"
                                        style={{
                                          backgroundColor: hasVoted ? "color-mix(in srgb, currentColor 22%, transparent)" : "transparent",
                                          opacity: hasVoted ? 1 : 0.6,
                                        }}
                                      >
                                        {hasVoted && <span className="material-symbols-outlined text-[10px] font-bold">check</span>}
                                      </div>
                                      <span className="text-xs font-semibold">{opt.text}</span>
                                    </div>
                                    {totalVotes > 0 && (
                                      <div className="flex items-center gap-1.5 opacity-85">
                                        <span
                                          className="text-[10px] px-1.5 py-0.5 rounded-full"
                                          style={{ backgroundColor: "color-mix(in srgb, currentColor 16%, transparent)" }}
                                        >
                                          {opt.votes.length}
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                      {message.expiresAt && (
                        <div className="mb-1.5 inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/30 shadow-sm animate-pulse">
                          <Flame size={10} />
                          <span>Disappearing Message</span>
                        </div>
                      )}
                      {message.text && (
                        <div className="flex flex-col max-w-full min-w-0">
                          <div className="flex flex-wrap items-end gap-x-2.5 gap-y-1 max-w-full min-w-0">
                            <div className={`${isJustEmoji ? "text-[42px] leading-tight emoji-text drop-shadow-md" : "text-[15.5px] leading-relaxed break-words [overflow-wrap:anywhere] [word-break:break-word] whitespace-pre-wrap font-normal min-w-0 max-w-full"}`}>
                              <FormattedMessageText text={message.decryptedText || message.text} isMine={isMine} searchQuery={searchQuery} highlightNames={mentionNames} />
                            </div>
                            <div
                              className="inline-flex items-center gap-1 text-[10px] select-none ml-auto self-end flex-shrink-0 -mb-0.5 pb-0.5"
                              style={
                                !isJustEmoji
                                  ? { color: isMine ? "var(--bubble-outgoing-subtext)" : "var(--bubble-incoming-subtext)" }
                                  : undefined
                              }
                            >
                              {message.isEdited && <span className="italic text-[9px] opacity-85">(edited)</span>}
                              <span className={isJustEmoji ? "text-theme-muted drop-shadow-sm font-semibold" : ""}>{new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                              {isMine && !message.isDeleted && (
                                message.isOptimistic ? (
                                  <Clock
                                    size={11}
                                    className={`opacity-70 animate-pulse ${isJustEmoji ? "text-theme-muted drop-shadow-sm" : ""}`}
                                    style={!isJustEmoji ? { color: "var(--bubble-outgoing-ticks)" } : undefined}
                                    title="Sending..."
                                  />
                                ) : (
                                  <MessageTicks
                                    messageId={message._id}
                                    status={isReadByRecipient ? "read" : isDeliveredToRecipient ? "delivered" : "sent"}
                                    title={statusTitle}
                                    size={14}
                                    bubbleSide={!isJustEmoji ? "outgoing" : undefined}
                                    className={isJustEmoji ? "text-theme-muted drop-shadow-sm" : ""}
                                  />
                                )
                              )}
                            </div>
                          </div>
                          {isSpeaking && (
                            <div className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-accent-primary/20 text-accent-primary border border-accent-primary/30 text-[11px] font-semibold animate-pulse">
                              <Volume2 size={12} className="animate-bounce" />
                              <span>Reading aloud...</span>
                              <button
                                type="button"
                                onClick={handleToggleSpeech}
                                className="ml-1 p-0.5 rounded-full hover:bg-current/15 text-current"
                                title="Stop Read Aloud"
                              >
                                <VolumeX size={11} />
                              </button>
                            </div>
                          )}
                          {isTranslating && (
                            <div className="mt-2 pt-2 border-t border-current/15 flex items-center gap-2 text-xs opacity-80 animate-pulse select-none">
                              <Loader size={12} className="animate-spin text-accent-primary" />
                              <span>Translating message...</span>
                            </div>
                          )}
                          {translatedData && (
                            <div className="mt-2.5 pt-2 border-t border-current/20 text-left animate-fadeIn select-text">
                              <div className="flex items-center justify-between gap-1 text-[11px] opacity-90 mb-1 select-none font-medium">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <Languages size={13} className="text-accent-primary shrink-0" />
                                  <span className="font-semibold text-accent-primary truncate">
                                    Translated ({SUPPORTED_TRANSLATION_LANGUAGES.find((l) => l.code === translatedData.targetLang)?.name || translatedData.targetLang.toUpperCase()})
                                  </span>
                                  {translatedData.sourceLang && translatedData.sourceLang !== "auto" && (
                                    <span className="opacity-60 text-[9.5px]">from {translatedData.sourceLang.toUpperCase()}</span>
                                  )}
                                  <span
                                    className={`text-[9px] font-bold px-1.5 py-px rounded-full border ${translatedData.engine === "on-device" ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/20" : "bg-black/10 dark:bg-white/10 text-current border-current/20"}`}
                                    title={translatedData.engine === "on-device" ? "Translated on this device — free and unlimited" : "Translated via server"}
                                  >
                                    {translatedData.engine === "on-device" ? "on-device" : "server"}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => setShowTranslatePicker(true)}
                                    className="px-1.5 py-0.5 rounded-md hover:bg-current/10 text-[10px] font-semibold text-accent-primary transition-colors cursor-pointer"
                                    title="Change language"
                                  >
                                    Change
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (navigator.clipboard?.writeText) {
                                        navigator.clipboard.writeText(translatedData.text);
                                      }
                                    }}
                                    className="p-1 rounded-md hover:bg-current/10 transition-colors cursor-pointer"
                                    title="Copy translation"
                                  >
                                    <Copy size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if ('speechSynthesis' in window) {
                                        window.speechSynthesis.cancel();
                                        const u = new SpeechSynthesisUtterance(translatedData.text);
                                        u.lang = translatedData.targetLang;
                                        window.speechSynthesis.speak(u);
                                      }
                                    }}
                                    className="p-1 rounded-md hover:bg-current/10 transition-colors cursor-pointer"
                                    title="Listen to translation"
                                  >
                                    <Volume2 size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setTranslatedData(null)}
                                    className="p-1 rounded-md hover:bg-current/10 transition-colors cursor-pointer opacity-70 hover:opacity-100"
                                    title="Hide translation"
                                  >
                                    <X size={12} />
                                  </button>
                                </div>
                              </div>
                              <div className="text-[14px] leading-relaxed break-words [overflow-wrap:anywhere] [word-break:break-word] whitespace-pre-wrap font-normal">
                                <FormattedMessageText text={translatedData.text} isMine={isMine} />
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                      
                      {(() => {
                        const url = extractFirstUrl(message.decryptedText || message.text);
                        return url ? <LinkPreview url={url} /> : null;
                      })()}

                      {!message.text && !isStickerOnly && !isJustEmoji && !isCleanPhotoCard && (
                        <div
                          className="flex items-center justify-end gap-1 mt-1 select-none tabular-nums"
                          style={{ color: isMine ? "var(--bubble-outgoing-subtext)" : "var(--bubble-incoming-subtext)" }}
                        >
                          {message.isEdited && <span className="text-[9px] italic opacity-85">(edited)</span>}
                          <span className="text-[10px] font-medium">
                            {new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          </span>
                          {isMine && !message.isDeleted && (
                            message.isOptimistic ? (
                              <Clock
                                size={11}
                                className="opacity-70 animate-pulse"
                                style={{ color: "var(--bubble-outgoing-ticks)" }}
                                title="Sending..."
                              />
                            ) : (
                              <MessageTicks
                                messageId={message._id}
                                status={isReadByRecipient ? "read" : isDeliveredToRecipient ? "delivered" : "sent"}
                                title={statusTitle}
                                size={14}
                                bubbleSide="outgoing"
                              />
                            )
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Dropdown popover */}
                {!message.isDeleted && isMenuOpen && typeof document !== "undefined" && createPortal(
                  <>
                        <div
                          className="fixed inset-0 z-[9998] bg-black/25 dark:bg-black/45 animate-backdropIn"
                          onTouchStart={(e) => {
                            if (e.timeStamp && menuOpenedTimeRef.current && e.timeStamp - menuOpenedTimeRef.current < 200) {
                              if (e.cancelable) e.preventDefault();
                              return;
                            }
                            e.preventDefault();
                            e.stopPropagation();
                            closeMenu();
                          }}
                          onTouchEnd={(e) => {
                            if (e.timeStamp && menuOpenedTimeRef.current && e.timeStamp - menuOpenedTimeRef.current < 200) {
                              return;
                            }
                            e.preventDefault();
                            e.stopPropagation();
                            closeMenu();
                          }}
                          onPointerDown={(e) => {
                            if (e.timeStamp && menuOpenedTimeRef.current && e.timeStamp - menuOpenedTimeRef.current < 200) {
                              if (e.cancelable) e.preventDefault();
                              return;
                            }
                            e.preventDefault();
                            e.stopPropagation();
                            closeMenu();
                          }}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (e.timeStamp && menuOpenedTimeRef.current && e.timeStamp - menuOpenedTimeRef.current < 200) {
                              return;
                            }
                            closeMenu();
                          }}
                        />
                        <div
                          onTouchStart={(e) => e.stopPropagation()}
                          onPointerDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          onClick={(e) => e.stopPropagation()}
                          style={{ ...getMenuPositionStyle(), backgroundColor: "var(--glass-heavy-opaque, #0c1613)" }}
                          className="w-[230px] p-1.5 rounded-2xl bg-white dark:bg-[#0c1613] border border-black/10 dark:border-white/15 shadow-2xl animate-scaleIn select-none max-w-[calc(100vw-20px)] custom-scrollbar"
                        >
                          {/* Quick Reactions row */}
                          <div className="flex items-center justify-between gap-1 px-1.5 py-1 mb-1 bg-[var(--glass-hover)] rounded-xl border border-[var(--glass-border)]">
                            {QUICK_REACTIONS.map((emoji) => (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => {
                                  reactToMessage(message._id, emoji);
                                  closeMenu();
                                }}
                                className="hover:scale-125 active:scale-90 transition-transform duration-300 ease-bounce-soft p-1 rounded-lg hover:bg-white/10 quick-reaction-btn flex items-center justify-center text-sm"
                                title={`React ${emoji}`}
                              >
                                <EmojiSpan text={emoji} />
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => {
                                setFullReactionPickerMsgId(message._id);
                                setOpenMenuMessageId(null);
                                setMenuAnchor(null);
                              }}
                              className="p-1 rounded-lg text-theme-muted hover:text-theme-main hover:bg-white/10 transition-all flex items-center justify-center"
                              title="More reactions"
                            >
                              <Plus size={13} />
                            </button>
                          </div>

                          <div className="h-px bg-[var(--glass-border)] my-1" />

                          {/* Menu Options */}
                          <div className="flex flex-col gap-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                setReplyingTo(replySafeMessage);
                                setOpenMenuMessageId(null);
                                setMenuAnchor(null);
                              }}
                              className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
                            >
                              <Reply size={14} className="text-theme-muted" />
                              <span>Reply</span>
                            </button>

                            {(message.decryptedText || message.text) && (
                              <button
                                type="button"
                                onClick={() => {
                                  const textToCopy = message.decryptedText || message.text;
                                  if (navigator.clipboard?.writeText) {
                                    navigator.clipboard.writeText(textToCopy);
                                  }
                                  closeMenu();
                                }}
                                className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
                              >
                                <Copy size={14} className="text-theme-muted" />
                                <span>Copy Text</span>
                              </button>
                            )}

                            {(message.decryptedText || message.text) && (
                              <button
                                type="button"
                                onClick={handleToggleSpeech}
                                className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
                              >
                                {isSpeaking ? (
                                  <>
                                    <VolumeX size={14} className="text-red-400" />
                                    <span className="text-red-400 font-semibold">Stop Read Aloud</span>
                                  </>
                                ) : (
                                  <>
                                    <Volume2 size={14} className="text-accent-primary" />
                                    <span>Read Aloud (TTS)</span>
                                  </>
                                )}
                              </button>
                            )}

                            {(message.decryptedText || message.text) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuMessageId(null);
                                  setMenuAnchor(null);
                                  setShowTranslatePicker(true);
                                }}
                                className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left cursor-pointer"
                              >
                                <Languages size={14} className="text-theme-muted" />
                                <span>Translate Message</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                toggleStarMessage(message._id);
                                closeMenu();
                              }}
                              className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
                            >
                              <Star size={14} className={isStarred ? "text-amber-400 fill-amber-400" : "text-theme-muted"} />
                              <span>{isStarred ? "Unstar Message" : "Star Message"}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                openMessageInfo(message);
                                setOpenMenuMessageId(null);
                                setMenuAnchor(null);
                              }}
                              className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
                            >
                              <CheckCheck size={14} className="text-theme-muted" />
                              <span>Message Info</span>
                            </button>

                            {typeof setRemindMessage === 'function' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRemindMessage(message);
                                  setOpenMenuMessageId(null);
                                  setMenuAnchor(null);
                                }}
                                className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
                              >
                                <Clock size={14} className="text-theme-muted" />
                                <span>Remind Me Later</span>
                              </button>
                            )}

                            {isMine && !message.image && !message.audio && !message.file && !message.contact && !message.videoNote && !message.poll && !message.location && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMessage(message);
                                  setOpenMenuMessageId(null);
                                  setMenuAnchor(null);
                                }}
                                className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
                              >
                                <Edit3 size={14} className="text-theme-muted" />
                                <span>Edit Message</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                togglePinMessage(message._id);
                                closeMenu();
                              }}
                              className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
                            >
                              <Pin size={14} className="text-theme-muted" />
                              <span>{message.isPinned ? "Unpin Message" : "Pin Message"}</span>
                            </button>
                            
                            <button
                              type="button"
                              onClick={() => {
                                forwardMessage(message);
                                setOpenMenuMessageId(null);
                                setMenuAnchor(null);
                              }}
                              className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
                            >
                              <Forward size={14} className="text-theme-muted" />
                              <span>Forward</span>
                            </button>

                            {typeof onCreateTask === 'function' && (
                              <button
                                type="button"
                                onClick={() => {
                                  onCreateTask(message);
                                  setOpenMenuMessageId(null);
                                  setMenuAnchor(null);
                                }}
                                className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
                              >
                                <span className="material-symbols-outlined text-[15px] text-theme-muted">task_alt</span>
                                <span>Create Task</span>
                              </button>
                            )}

                            {typeof toggleSelection === 'function' && (
                              <button
                                type="button"
                                onClick={() => {
                                  toggleSelection(msgProp._id);
                                  setOpenMenuMessageId(null);
                                  setMenuAnchor(null);
                                }}
                                className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
                              >
                                <Check size={14} className="text-theme-muted" />
                                <span>Select Message</span>
                              </button>
                            )}

                            {isMine && (
                              <button
                                type="button"
                                onClick={() => {
                                  deleteMessage(message._id);
                                  setOpenMenuMessageId(null);
                                  setMenuAnchor(null);
                                }}
                                className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-xs font-medium text-red-500 hover:bg-red-500/10 rounded-xl transition-colors text-left"
                              >
                                <Trash2 size={14} />
                                <span>Delete Message</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                useChatStore.getState().hideMessage(message._id);
                                setOpenMenuMessageId(null);
                                setMenuAnchor(null);
                              }}
                              className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-xs font-medium text-red-500 hover:bg-red-500/10 rounded-xl transition-colors text-left"
                            >
                              <EyeOff size={14} />
                              <span>Delete for me</span>
                            </button>
                          </div>
                        </div>
                      </>,
                  document.body
                )}

                {/* Language Selection Modal for Translation */}
                {showTranslatePicker && typeof document !== "undefined" && createPortal(
                  <div
                    onClick={() => setShowTranslatePicker(false)}
                    className="fixed inset-0 z-50 bg-[var(--modal-backdrop)] flex items-center justify-center p-4 animate-backdropIn"
                  >
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="bg-slate-900 border border-[var(--glass-border)] rounded-3xl w-full max-w-sm shadow-2xl p-4 flex flex-col gap-3 animate-scaleIn text-theme-main"
                    >
                      <div className="flex items-center justify-between pb-2 border-b border-white/10">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-lg bg-accent-primary/20 text-accent-primary flex items-center justify-center">
                            <Languages size={15} />
                          </div>
                          <h3 className="font-semibold text-sm text-white">Translate Message</h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowTranslatePicker(false)}
                          className="p-1 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                        >
                          <X size={16} />
                        </button>
                      </div>

                      <p className="text-xs text-zinc-400">Select target language:</p>

                      <div className="grid grid-cols-2 gap-1.5 max-h-[300px] overflow-y-auto custom-scrollbar pr-1">
                        {SUPPORTED_TRANSLATION_LANGUAGES.map((lang) => (
                          <button
                            key={lang.code}
                            type="button"
                            onClick={() => handleTranslate(lang.code)}
                            className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/5 hover:bg-accent-primary/20 hover:text-white text-zinc-200 text-xs font-medium transition-all text-left border border-white/5 hover:border-accent-primary/30 cursor-pointer active:scale-95"
                          >
                            <span className="text-base select-none">{lang.flag}</span>
                            <span className="truncate">{lang.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>,
                  document.body
                )}
              </div>

              {/* Laptop Hover Quick-Action Pill beside bubble */}
              {!message.isDeleted && !isSelectionMode && (
                <div
                  className={`hidden md:flex items-center gap-0.5 px-1 py-0.5 rounded-full bg-[var(--glass-heavy-opaque)] border border-[var(--glass-border)] shadow-sm transition-all duration-150 shrink-0 ${
                    isMenuOpen
                      ? "opacity-100 scale-100 pointer-events-auto"
                      : "opacity-0 scale-95 pointer-events-none group-hover/row:opacity-100 group-hover/row:scale-100 group-hover/row:pointer-events-auto"
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setReplyingTo(replySafeMessage);
                    }}
                    className="w-6 h-6 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-colors cursor-pointer"
                    title="Reply"
                  >
                    <Reply size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setFullReactionPickerMsgId(message._id);
                    }}
                    className="w-6 h-6 rounded-full flex items-center justify-center text-theme-muted hover:text-accent-primary hover:bg-[var(--glass-hover)] transition-colors cursor-pointer"
                    title="React"
                  >
                    <SmilePlus size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (isMenuOpen) {
                        setOpenMenuMessageId(null);
                        setMenuAnchor(null);
                      } else {
                        const rect = (bubbleRef.current || e.currentTarget).getBoundingClientRect();
                        setOpenMenuMessageId(message._id);
                        setMenuAnchor({
                          top: rect.top,
                          bottom: rect.bottom,
                          left: rect.left,
                          right: rect.right,
                          isMine,
                        });
                      }
                    }}
                    className="w-6 h-6 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-colors cursor-pointer"
                    title="More options"
                  >
                    <MoreHorizontal size={13} />
                  </button>
                </div>
              )}
            </div>

            {/* Reactions Display below the bubble */}
            {Object.keys(reactionGroups).length > 0 && !message.isDeleted && (
              <div className={`flex flex-wrap gap-1 max-w-[280px] sm:max-w-md ${isMine ? "justify-end mr-2 mt-1" : "justify-start ml-2 mt-1"}`}>
                {Object.values(reactionGroups).map((group) => (
                  <button
                    key={group.emoji}
                    type="button"
                    onClick={() => reactToMessage(message._id, group.emoji)}
                    className={`reaction-pill bouncy-pill animate-scaleIn flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold shadow-sm border cursor-pointer
                      ${group.hasReacted 
                        ? "bg-accent-primary/20 text-accent-primary border-accent-primary/40" 
                        : "chat-date-pill hover:border-accent-primary/35"
                      }
                    `}
                    title={group.users.join(", ")}
                  >
                    <EmojiSpan text={group.emoji} />
                    <span className="tabular-nums">{group.count}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </SwipeableMessage>
    </Fragment>
  );
}, (prevProps, nextProps) => {
  return (
    prevProps.message === nextProps.message &&
    prevProps.index === nextProps.index &&
    prevProps.currentList?.[prevProps.index - 1] === nextProps.currentList?.[nextProps.index - 1] &&
    prevProps.currentList?.[prevProps.index + 1] === nextProps.currentList?.[nextProps.index + 1] &&
    prevProps.isMenuOpen === nextProps.isMenuOpen &&
    prevProps.searchQuery === nextProps.searchQuery &&
    prevProps.downloadingFileId === nextProps.downloadingFileId &&
    prevProps.isSelectionMode === nextProps.isSelectionMode &&
    prevProps.isSelected === nextProps.isSelected
  );
});

export default MessageBubble;

