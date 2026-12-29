import { showNotice } from "../lib/prompts";
import { PulseBackground } from "../lib/backgroundSync";
import ChatAvatar from "./ChatAvatar";
import { memo, useRef, useState, useEffect, useCallback } from "react";
import MessageActions from "./MessageActions";
import MessageSheet from "./MessageSheet";
import ReactionsSheet from "./ReactionsSheet";
import { Loader, Ban, Clock, Reply, Check, Pin, Forward, Flame, MessageCircle, Copy, Languages, Volume2, VolumeX, X, SmilePlus, MoreHorizontal, Plus, Maximize2, PlayCircle } from "lucide-react";
import FormattedMessageText from "./FormattedMessageText";
import LinkPreview from "./LinkPreview";
import AudioMessagePlayer from "./AudioMessagePlayer";
import ContactCard from "./ContactCard";
import SwipeableMessage from "./SwipeableMessage";
import MessageTicks from "./MessageTicks";
import LocationCard from "./LocationModal";
import { isOnlyEmojis, QUICK_REACTIONS } from "../lib/emoji";
import EmojiSpan from "./EmojiSpan";
import { fileKind } from "../lib/mediaViewer";
import { isGifUrl, isStickerUrl, imageSnippet } from "../lib/attachments";
import { useChatStore } from "../store/useChatStore";
import { triggerHaptic } from "../lib/haptics";
import { useDecryptedMedia } from "../hooks/useDecryptedMedia";
import { getVisibleMessageText, formatMediaNotificationLabel } from "../lib/e2eeV2";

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


const SENDER_COLORS = [
  "text-[var(--sender-1)]", "text-[var(--sender-2)]", "text-[var(--sender-3)]",
  "text-[var(--sender-4)]", "text-[var(--sender-5)]", "text-[var(--sender-6)]",
];

const getSenderColor = (name = "") => {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return SENDER_COLORS[Math.abs(hash) % SENDER_COLORS.length];
};

const URL_MATCH_RE = /(https?:\/\/[^\s]+)/;
const extractFirstUrl = (text) => {
  if (!text || !text.includes("http")) return null;
  const match = text.match(URL_MATCH_RE);
  return match ? match[0] : null;
};

const formatFileSize = (bytes) => {
  if (!bytes) return "";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
};

const messageClock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
function formatClock(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : messageClock.format(date);
}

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

const UploadProgressOverlay = ({ progress = 0, phase = "uploading", rounded = false, compact = false }) => {
  const pct = Math.min(100, Math.max(0, Math.round(Number(progress) || 0)));
  const isDeterminate = pct > 0 && pct < 100 && phase === "uploading";
  const r = 18;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - pct / 100);
  const label = phase === "preparing" ? "Preparing…" : isDeterminate ? `${pct}%` : "Sending…";

  if (compact) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/60 backdrop-blur-sm text-white text-[10.5px] font-semibold shadow-md select-none tabular-nums"
      >
        <Loader size={12} className="animate-spin shrink-0" />
        <span>{isDeterminate ? `Uploading ${pct}%` : label}</span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 bg-black/40 backdrop-blur-[2px] text-white pointer-events-none select-none ${
        rounded ? "rounded-full" : ""
      }`}
    >
      <div className="relative w-12 h-12 rounded-full bg-black/60 shadow-lg flex items-center justify-center">
        {isDeterminate ? (
          <svg width="44" height="44" viewBox="0 0 44 44" className="-rotate-90">
            <circle cx="22" cy="22" r={r} fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="3" />
            <circle
              cx="22"
              cy="22"
              r={r}
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={c}
              strokeDashoffset={offset}
              className="transition-[stroke-dashoffset] duration-150 ease-out"
            />
          </svg>
        ) : (
          <Loader size={20} className="animate-spin" />
        )}
        {isDeterminate && (
          <span className="absolute text-[10px] font-bold tabular-nums">{pct}%</span>
        )}
      </div>
      {!isDeterminate && (
        <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-black/55 shadow-sm">
          {label}
        </span>
      )}
    </div>
  );
};

const MessageBubble = memo(({
  compact,
  mentionNames,
  message: msgProp,
  prevMessage,
  nextMessage,
  authUser,
  selectedChat,
  searchQuery,
  isMenuOpen,
  setOpenMenuMessageId,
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
  setActiveMedia,
  setDownloadingFileId,
  downloadingFileId,
  downloadFile,
  scrollToMessage,
  isSelectionMode,
  isSelected,
  toggleSelection
}) => {
  const [isViewingWhisper, setIsViewingWhisper] = useState(false);
  const [whisperContent, setWhisperContent] = useState(null);
  const [translatedData, setTranslatedData] = useState(null);
  const [isTranslating, setIsTranslating] = useState(false);
  const [showTranslatePicker, setShowTranslatePicker] = useState(false);
  const [reactionsSheetTab, setReactionsSheetTab] = useState(null);
  const [showHoverReactions, setShowHoverReactions] = useState(false);
  const [reactionPop, setReactionPop] = useState(false);
  const reactionSigRef = useRef(null);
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
  const speechRef = useRef(null);
  const [speechError, setSpeechError] = useState("");
  useEffect(() => () => {
    if (!speechRef.current) return;
    speechRef.current = null;
    if (PulseBackground) PulseBackground.stopSpeech().catch(() => {});
    else window.speechSynthesis?.cancel();
  }, []);

  const handleTranslate = async (targetLang = "en") => {
    setIsTranslating(true);
    setOpenMenuMessageId(null);
    setShowTranslatePicker(false);
    const textToTranslate = getVisibleMessageText(message);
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
      showNotice(err?.response?.data?.error || "Translation failed. Please try again.");
    } finally {
      setIsTranslating(false);
    }
  };

  const [isSpeaking, setIsSpeaking] = useState(false);

  const handleToggleSpeech = async (text = getVisibleMessageText(message), lang = "") => {
    setOpenMenuMessageId(null);
    setSpeechError("");
    if (speechRef.current) {
      speechRef.current = null;
      setIsSpeaking(false);
      if (PulseBackground) await PulseBackground.stopSpeech().catch(() => {});
      else window.speechSynthesis?.cancel();
      return;
    }
    if (!text?.trim()) return;
    const request = {};
    speechRef.current = request;
    setIsSpeaking(true);
    const finish = (error = "") => {
      if (speechRef.current !== request) return;
      speechRef.current = null;
      setIsSpeaking(false);
      setSpeechError(error);
    };
    try {
      if (PulseBackground) {
        await PulseBackground.speakMessage({text, lang});
        finish();
      } else if (window.speechSynthesis && window.SpeechSynthesisUtterance) {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        if (lang) utterance.lang = lang;
        utterance.onend = () => finish();
        utterance.onerror = e => finish(["canceled", "interrupted"].includes(e.error) ? "" : "Could not read this message.");
        window.speechSynthesis.speak(utterance);
      } else finish("Read aloud is unavailable in this browser.");
    } catch (error) {
      finish(error.message || "Could not read this message.");
    }
  };

  // Shadow the message prop so we can view the local copy while holding
  const resolvedBase = isViewingWhisper && whisperContent ? { ...msgProp, ...whisperContent } : msgProp;
  const message = useDecryptedMedia(resolvedBase);

  const myId = authUser?._id;
  const senderRaw = message.senderId?._id || message.senderId;
  const isMine = myId != null && senderRaw != null && String(senderRaw) === String(myId);
  const [isFreshlySent] = useState(() => Boolean(msgProp.isOptimistic));
  const sender = message.senderId || {};


  // View-once media: recipients see a placeholder until they tap to open.
  // Opening fetches the one-time URL and immediately hides the payload locally
  // (the server tombstones it and notifies everyone else over sockets).
  const isViewOnce = !!message.viewOnce && !message.isDeleted;
  const viewOnceOpened = !!message.viewOnceOpened;
  // Socket previews carry only the media type. Older servers sent the URL.
  const needsOpen = isViewOnce && !viewOnceOpened && (!isMine || !(message.image || message.audio));
  const viewOnceUnopenedImage = needsOpen && (message.viewOnceType === "image" || !!message.image);
  const viewOnceUnopenedAudio = needsOpen && !openedAudioUrl &&
    (message.viewOnceType === "audio" || !!message.audio);
  const viewOnceConsumedVisible = isViewOnce && viewOnceOpened && !openedAudioUrl;

  const handleOpenViewOnce = async () => {
    if (openingViewOnce) return;
    setOpeningViewOnce(true);
    try {
      const res = await useChatStore.getState().viewOnceMedia(message._id);
      if (res.success && res.url) {
        if (!isMine) useChatStore.setState((state) => ({
          messages: (state.messages || []).map((m) =>
            m._id === message._id ? { ...m, image: null, audio: null, viewOnceOpened: true } : m
          ),
        }));
        if (res.type === "image") {
          setActiveMedia({ ...message, image: res.url, viewOnce: true });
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
    isViewOnce
      ? { ...message, image: null, audio: null }
      : message;

  // Long press handling for touch devices (mobile) & context menu support
  const bubbleRef = useRef(null);
  const longPressTimerRef = useRef(null);
  const touchStartPosRef = useRef({ x: 0, y: 0 });
  const isLongPressTriggeredRef = useRef(false);
  const menuOpenedTimeRef = useRef(0);

  const closeMenu = useCallback(() => {
    setOpenMenuMessageId(null);
  }, [setOpenMenuMessageId]);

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
    // Android may deliver contextmenu before or after the long-press timer.
    // Only an explicit action such as Reply should bring the keyboard back.
    const active = document.activeElement;
    if (active?.matches("textarea, input")) active.blur();
    menuOpenedTimeRef.current = openTime;
    setOpenMenuMessageId(message._id);
  };

    const handleDownloadFile = async (e) => {
      e.stopPropagation();
      if (message.isUploading || downloadingFileId === message._id) return;
      const fileUrl = typeof message.file === "object" ? message.file?.url : null;
      if (!fileUrl) {
        showNotice("File unavailable for download.");
        return;
      }
      try {
        setDownloadingFileId(message._id);
        await downloadFile(fileUrl, message.file?.name || "file");
      } catch (err) {
        showNotice(`Couldn't download "${message.file?.name || "file"}": ${err?.message || "unknown error"}`);
      } finally {
        setDownloadingFileId(null);
      }
    };
  
  const handleTouchStart = (e) => {
    if (message.isDeleted) return;
    if (e.target.closest("button, a, input, textarea, select, [role='button'], .quick-reaction-btn")) {
      return;
    }
    const touch = e.touches[0];
    touchStartPosRef.current = { x: touch.clientX, y: touch.clientY };
    isLongPressTriggeredRef.current = false;

    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
    }

    longPressTimerRef.current = setTimeout(() => {
      isLongPressTriggeredRef.current = true;
      triggerHaptic("context", { webDuration: 20 });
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
    setTimeout(() => {
      isLongPressTriggeredRef.current = false;
    }, 400);
  };
  const showDateDivider = !prevMessage || isDifferentDay(prevMessage.createdAt, message.createdAt);
  const prevSenderId = prevMessage ? (prevMessage.senderId?._id || prevMessage.senderId) : null;
  const currentSenderId = message.senderId?._id || message.senderId;
  const isSameSenderAsPrev =
    !showDateDivider &&
    !prevMessage?.isSystemMessage &&
    prevSenderId != null &&
    currentSenderId != null &&
    String(prevSenderId) === String(currentSenderId);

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
  const reactionGroupList = Object.values(reactionGroups);
  const reactionSig = reactionGroupList.map((g) => `${g.emoji}:${g.count}`).join("|");

  useEffect(() => {
    if (reactionSigRef.current === null) {
      reactionSigRef.current = reactionSig;
      return;
    }
    if (reactionSigRef.current === reactionSig) return;
    reactionSigRef.current = reactionSig;
    if (!reactionSig) return;
    const startId = requestAnimationFrame(() => setReactionPop(true));
    const endId = setTimeout(() => setReactionPop(false), 300);
    return () => {
      cancelAnimationFrame(startId);
      clearTimeout(endId);
    };
  }, [reactionSig]);

  const chatTargetIdStr = selectedChat?.id != null ? String(selectedChat.id) : null;
  const readObj = (message.reads || []).find((r) => chatTargetIdStr && String(r?.userId?._id || r?.userId) === chatTargetIdStr);
  const isReadByRecipient =
    selectedChat?.type === "user" &&
    authUser?.readReceipts !== false &&
    Boolean(readObj || (chatTargetIdStr && (message.readBy || []).some((id) => String(id?._id || id) === chatTargetIdStr)));
  const deliveryObj = (message.deliveries || []).find((d) => chatTargetIdStr && String(d?.userId?._id || d?.userId) === chatTargetIdStr);
  const isDeliveredToRecipient = selectedChat?.type === "user" && !!deliveryObj;
  
  const sentTime = formatClock(message.createdAt);
  let statusTitle = `Sent: ${sentTime}`;
  if (isDeliveredToRecipient && deliveryObj?.at) {
    statusTitle += `\nDelivered: ${formatClock(deliveryObj.at)}`;
  }
  if (isReadByRecipient && readObj?.at) {
    statusTitle += `\nSeen: ${formatClock(readObj.at)}`;
  }
  const isStarred = (message.starredBy || []).some((id) => myId != null && String(id?._id || id) === String(myId));
  const visibleText = getVisibleMessageText(message);
  const isJustEmoji = !message.isDeleted && !message.image && !message.file && !message.audio && !message.videoNote && !message.encryptedMedia?.fileId && !message.location && !message.contact && !message.replyTo && !message.isForwarded && !message.isPinned && isOnlyEmojis(visibleText);
  const fileMedia = fileKind(message.file);
  const openMedia = () => {
    if (!isSelectionMode && !message.isUploading) setActiveMedia(message);
  };
  const mediaKeys = event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.currentTarget.click();
    }
  };
  const isSticker = message.isSticker || isStickerUrl(message.image);
  const isStickerOnly = !message.isDeleted && isSticker && (!visibleText || !visibleText.trim()) && !message.file && !message.audio && !message.videoNote && !message.location && !message.contact && !message.replyTo && !message.isForwarded && !message.isPinned;
  const isTransparentBubble = isJustEmoji || isStickerOnly;
  const isVisuallyDeleted = message.isDeleted && !isViewingWhisper;
  const isCleanPhotoCard =
    !isVisuallyDeleted &&
    !isStickerOnly &&
    Boolean(message.image) &&
    !viewOnceUnopenedImage &&
    !visibleText &&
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
      <>
        {showDateDivider && (
          <div className="my-3.5 flex items-center justify-center select-none w-full">
            <span className="px-3.5 py-1 rounded-full chat-date-pill text-[11px] font-semibold tracking-wide">
              {formatDateDivider(message.createdAt)}
            </span>
          </div>
        )}
        <div
          id={`msg-${message._id}`}
          className="my-1.5 flex items-center justify-center select-none w-full px-4 sm:px-6"
        >
          <span className="px-3 py-1 rounded-full chat-date-pill text-[11px] font-medium flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[13px] text-red-400">call_missed</span>
            <span>{message.decryptedText || message.text || "Missed call"}</span>
            <span className="opacity-60 font-mono text-[10px]">
              {sentTime}
            </span>
          </span>
        </div>
      </>
    );
  }

  return (
    <>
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
          className={`msg-row group/row flex max-w-full relative px-2.5 sm:px-5 md:px-7 ${
            isSameSenderAsPrev ? "mt-[2px]" : "mt-3"
          } mb-0.5 ${isMine ? "justify-end" : "justify-start"}`}
        >
          {!isMine && selectedChat?.type === "room" && !isSelectionMode && (
            <div className="w-7 h-7 flex-shrink-0 self-end mb-0.5 mr-2">
              {!isSameSenderAsNext ? (
                <ChatAvatar name={sender?.username} src={sender?.profilePic} />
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
              <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-[background-color,border-color] duration-200 ${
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
                  // Menu buttons live in a React portal and are separate from the held bubble.
                  if (!e.currentTarget.contains(e.target)) return;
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
                      ? { background: "transparent", color: isMine ? "var(--bubble-outgoing-text)" : "var(--bubble-incoming-text)", boxShadow: "none", border: "none" }
                      : { color: isMine ? "var(--bubble-outgoing-text)" : "var(--bubble-incoming-text)" }
                    : undefined
                }
                data-bubble={isTransparentBubble || isVisuallyDeleted ? undefined : isMine ? "out" : "in"}
                className={`message-bubble-touch ${
                  isTransparentBubble
                    ? "py-0 px-0"
                    : isCleanPhotoCard
                    ? "p-1.5"
                    : "py-2 px-3.5"
                } ${bubbleRadius} relative group/bubble transition-[border-color,opacity,transform] duration-150 w-fit max-w-full min-w-0 ${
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
                    <span className="truncate font-medium">Thread: {getVisibleMessageText(message.parentMessageId) || "Message"}</span>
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
                        <img src={message.replyTo.image} alt="Reply preview" loading="lazy" decoding="async" className="w-8 h-8 rounded object-cover flex-shrink-0 bg-black/10 dark:bg-white/10" />
                      )}
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold block text-[10px] opacity-90">{message.replyTo.senderName || "User"}</span>
                        <p className="truncate opacity-75"><EmojiSpan text={getVisibleMessageText(message.replyTo) || (message.replyTo.image ? imageSnippet(message.replyTo) : message.replyTo.file ? `📎️ ${message.replyTo.file.name}` : message.replyTo.contact ? `👤 Contact: ${message.replyTo.contact.fullName || message.replyTo.contact.username || "Contact"}` : "Encrypted message")} /></p>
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
                          text: getVisibleMessageText(msgProp),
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
                          className="mb-1.5 w-44 sm:w-52 h-40 sm:h-48 rounded-2xl border border-[var(--glass-border)] bg-black/10 dark:bg-white/5 flex flex-col items-center justify-center gap-2 cursor-pointer hover:bg-black/15 dark:hover:bg-white/10 active:scale-[0.99] transition-[background-color,opacity,transform] disabled:opacity-60"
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
                              decoding="async"
                              role="button" tabIndex={0} aria-label="Expand sticker" onKeyDown={mediaKeys} onClick={openMedia}
                              className="w-32 h-32 xs:w-36 xs:h-36 sm:w-44 sm:h-44 object-contain bg-transparent select-none cursor-pointer hover:scale-105 transition-transform duration-200 drop-shadow-md"
                            />
                            <div className="flex items-center gap-1 text-[9.5px] px-2 py-0.5 rounded-full bg-black/55 text-white/90 shadow-sm mt-1 select-none">
                              <span>
                                {sentTime}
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
                                  decoding="async"
                                  role="button" tabIndex={0} aria-label={isSticker ? "Expand sticker" : isGif ? "Expand GIF" : "Expand photo"} onKeyDown={mediaKeys} onClick={openMedia}
                                  className={`w-auto h-auto max-w-full ${isGif ? 'max-h-[240px] sm:max-h-[280px]' : 'max-h-[380px] sm:max-h-[460px]'} object-contain ${isCleanPhotoCard ? "rounded-[15px]" : "rounded-2xl"} ${message.isUploading ? "cursor-default" : "cursor-pointer hover:opacity-95"} transition-[opacity,transform] active:scale-[0.99] shadow-sm block bg-black/5 dark:bg-white/5`}
                                />
                                {message.isUploading && (
                                  <UploadProgressOverlay progress={message.uploadProgress} phase={message.uploadPhase} />
                                )}
                                {isGif && (
                                  <span className="absolute bottom-1.5 left-1.5 px-1.5 py-px rounded-md bg-black/60 text-white text-[9px] font-bold tracking-wide pointer-events-none select-none">
                                    GIF
                                  </span>
                                )}
                                {isCleanPhotoCard && (
                                  <div className="absolute bottom-2 right-2 flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-black/55 text-white/95 shadow-sm select-none tabular-nums">
                                    {message.isEdited && <span className="italic text-[9px] opacity-80">(edited)</span>}
                                    <span>{sentTime}</span>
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
                          onClick={message.isUploading ? undefined : (fileMedia ? openMedia : handleDownloadFile)}
                          className={`relative overflow-hidden flex items-center justify-between p-2.5 rounded-xl transition-[background-color,border-color,transform] border my-1 max-w-sm bg-current/5 border-current/10 ${message.isUploading ? "cursor-default" : "hover:bg-current/10 cursor-pointer active:scale-[0.99]"} group/doc`}
                          title={message.isUploading ? "Uploading…" : fileMedia ? "Expand " + fileMedia : "Click to download / view document"}
                        >
                          <div className="flex items-center gap-2.5 min-w-0"
                            role={fileMedia && !message.isUploading ? "button" : undefined} tabIndex={fileMedia && !message.isUploading ? 0 : undefined}
                            aria-label={fileMedia && !message.isUploading ? "Expand " + fileMedia : undefined} onKeyDown={fileMedia && !message.isUploading ? mediaKeys : undefined}>
                            <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-current/10 shrink-0 group-hover/doc:scale-105 transition-transform">
                              {fileMedia === "video"
                                ? <PlayCircle size={20} aria-hidden="true" />
                                : <span className="material-symbols-outlined text-xl">{fileMedia ? "image" : "description"}</span>}
                            </div>
                            <div className="flex flex-col min-w-0">
                              <span className="text-xs font-semibold truncate opacity-95 group-hover/doc:text-accent-primary transition-colors">
                                {message.file.name}
                              </span>
                              <span className="text-[11px] font-mono opacity-70 tabular-nums">
                                {formatFileSize(message.file.size)} • {message.isUploading ? (message.uploadProgress > 0 && message.uploadProgress < 100 ? `Uploading ${Math.round(message.uploadProgress)}%` : "Uploading…") : (fileMedia || "Document")}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={handleDownloadFile}
                            disabled={message.isUploading || downloadingFileId === message._id}
                            className="p-2 rounded-lg transition-[background-color,opacity,transform] ml-2 shrink-0 bg-current/10 hover:bg-current/20 text-current cursor-pointer active:scale-95 disabled:opacity-50 flex items-center justify-center"
                            title={message.isUploading ? "Uploading…" : fileMedia ? "Download " + fileMedia : "Download Document"}
                           aria-label={message.isUploading ? "Uploading…" : fileMedia ? "Download " + fileMedia : "Download Document"}>
                            {message.isUploading || downloadingFileId === message._id ? (
                              <Loader size={16} className="animate-spin" />
                            ) : (
                              <span className="material-symbols-outlined text-base">download</span>
                            )}
                          </button>
                          {message.isUploading && (
                            <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-current/15">
                              <div
                                className="h-full bg-accent-primary origin-left transition-transform duration-150 ease-out"
                                style={{ transform: `scaleX(${Math.max(0.05, Math.min(1, (message.uploadProgress || 0) / 100))})` }}
                              />
                            </div>
                          )}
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
                          className="mb-1.5 min-w-[220px] max-w-[300px] p-3 rounded-2xl border flex items-center gap-2.5 cursor-pointer transition-[background-color,opacity,transform] active:scale-[0.99] disabled:opacity-60 text-current"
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
                        <div className="relative mb-0.5 flex flex-col gap-1">
                          <div className={message.isUploading ? "opacity-60 pointer-events-none" : ""}>
                            <AudioMessagePlayer audioUrl={openedAudioUrl || message.audio} isMine={isMine} />
                          </div>
                          {message.isUploading && (
                            <UploadProgressOverlay progress={message.uploadProgress} phase={message.uploadPhase} compact />
                          )}
                        </div>
                      )}
                      {message.videoNote && (
                        <div className="relative mb-1 w-48 h-48 sm:w-60 sm:h-60">
                          <video src={message.videoNote} controls={!message.isUploading} playsInline loop preload="metadata" className="w-full h-full object-cover rounded-full bg-black/20 border-[3px] border-accent-primary/20 shadow-md" />
                          {message.isUploading ? (
                            <UploadProgressOverlay progress={message.uploadProgress} phase={message.uploadPhase} rounded />
                          ) : (
                            <button type="button" aria-label="Expand video note" title="Expand video note"
                              className="absolute top-0 right-0 w-11 h-11 grid place-items-center bg-black/65 text-white border border-white/20 rounded-full"
                              onClick={event => {
                                const video = event.currentTarget.previousElementSibling;
                                video.pause();
                                setActiveMedia({ ...message, startTime: video.currentTime });
                              }}>
                              <Maximize2 size={18} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      )}
                      {message.location && (
                        <LocationCard message={message} isMine={isMine} />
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
                                    className="absolute inset-0 origin-left transition-transform duration-300 ease-out"
                                    style={{
                                      transform: `scaleX(${percentage / 100})`,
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
                      {message.encryptedMedia?.fileId && !message.image && !message.file && !message.audio && !message.videoNote && !message.isUploading && (
                        <div className="mb-1 flex items-center gap-2 px-3 py-2 rounded-xl bg-black/10 dark:bg-white/10 text-[12px] opacity-80">
                          {message.mediaDecryptFailed ? (
                            <span>Unable to decrypt {formatMediaNotificationLabel(message.encryptedMedia)}</span>
                          ) : (
                            <>
                              <Loader size={13} className="animate-spin shrink-0" />
                              <span>Decrypting {formatMediaNotificationLabel(message.encryptedMedia)}…</span>
                            </>
                          )}
                        </div>
                      )}
                      {visibleText && (
                        <div className="flex flex-col max-w-full min-w-0">
                          <div
                            className={`bubble-text-row flex max-w-full min-w-0 ${
                              isJustEmoji
                                ? `flex-col gap-y-0.5 ${isMine && !isSelectionMode ? "items-end" : "items-start"}`
                                : "flex-wrap items-end gap-x-2.5 gap-y-1"
                            }`}
                          >
                            <div
                              className={`${
                                isJustEmoji
                                  ? `text-[44px] leading-tight emoji-only-text drop-shadow-md ${isMine && !isSelectionMode ? "text-right is-mine-emoji" : "text-left"}`
                                  : "text-[15.5px] leading-relaxed break-words [overflow-wrap:anywhere] [word-break:break-word] whitespace-pre-wrap font-normal min-w-0 max-w-full"
                              }`}
                            >
                              <FormattedMessageText text={visibleText} isMine={isMine} searchQuery={searchQuery} highlightNames={mentionNames} />
                            </div>
                            <div
                              className={`bubble-time inline-flex items-center gap-1 text-[10px] select-none flex-shrink-0 -mb-0.5 pb-0.5 ${
                                isJustEmoji ? "self-end" : "ml-auto self-end"
                              }`}
                              style={
                                !isJustEmoji
                                  ? { color: isMine ? "var(--bubble-outgoing-subtext)" : "var(--bubble-incoming-subtext)" }
                                  : undefined
                              }
                            >
                              {message.isEdited && <span className="italic text-[9px] opacity-85">(edited)</span>}
                              <span className={isJustEmoji ? "text-theme-muted drop-shadow-sm font-semibold" : ""}>{sentTime}</span>
                              {isMine && !message.isDeleted && (
                                message.isOptimistic ? (
                                  <Clock
                                    size={11}
                                    className={`w-[14px] opacity-70 animate-pulse ${isJustEmoji ? "text-theme-muted drop-shadow-sm" : ""}`}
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
                          {speechError && <p role="status" className="mt-2 text-xs">{speechError}</p>}
                          {isSpeaking && (
                            <div className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-accent-primary/20 text-accent-primary border border-accent-primary/30 text-[11px] font-semibold animate-pulse">
                              <Volume2 size={12} className="animate-bounce" />
                              <span>Reading aloud...</span>
                              <button
                                type="button"
                                onClick={() => handleToggleSpeech()}
                                className="ml-1 p-0.5 rounded-full hover:bg-current/15 text-current"
                                title="Stop Read Aloud"
                               aria-label="Stop Read Aloud">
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
                                   aria-label="Change language">
                                    Change
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      navigator.clipboard?.writeText(translatedData.text)?.catch(() => {});
                                    }}
                                    className="p-1 rounded-md hover:bg-current/10 transition-colors cursor-pointer"
                                    title="Copy translation"
                                   aria-label="Copy translation">
                                    <Copy size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleSpeech(translatedData.text, translatedData.targetLang)}
                                    className="p-1 rounded-md hover:bg-current/10 transition-colors cursor-pointer"
                                    title="Listen to translation"
                                   aria-label="Listen to translation">
                                    <Volume2 size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setTranslatedData(null)}
                                    className="p-1 rounded-md hover:bg-current/10 transition-colors cursor-pointer opacity-70 hover:opacity-100"
                                    title="Hide translation"
                                   aria-label="Hide translation">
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
                        const url = extractFirstUrl(visibleText);
                        return url ? <LinkPreview url={url} /> : null;
                      })()}

                      {!visibleText && !isStickerOnly && !isJustEmoji && !isCleanPhotoCard && (
                        <div
                          className="flex items-center justify-end gap-1 mt-1 select-none tabular-nums"
                          style={{ color: isMine ? "var(--bubble-outgoing-subtext)" : "var(--bubble-incoming-subtext)" }}
                        >
                          {message.isEdited && <span className="text-[9px] italic opacity-85">(edited)</span>}
                          <span className="text-[10px] font-medium">
                            {sentTime}
                          </span>
                          {isMine && !message.isDeleted && (
                            message.isOptimistic ? (
                              <Clock
                                size={11}
                                className="w-[14px] opacity-70 animate-pulse"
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

                {!message.isDeleted && isMenuOpen && (
                  <MessageActions message={message} mine={isMine} groups={reactionGroups} close={closeMenu}
                    name={(isMine ? authUser?.username : sender.username || selectedChat?.name) || "Message"}
                    photo={isMine ? authUser?.profilePic : sender.profilePic}
                    starred={isStarred} speaking={isSpeaking}
                    reply={() => setReplyingTo(replySafeMessage)}
                    forward={() => forwardMessage(message)}
                    star={() => toggleStarMessage(message._id)}
                    pin={() => togglePinMessage(message._id)}
                    react={emoji => reactToMessage(message._id, emoji)}
                    moreReactions={() => setFullReactionPickerMsgId(message._id)}
                    info={() => openMessageInfo(message)}
                    edit={() => setEditingMessage(message)}
                    select={toggleSelection && (() => toggleSelection(msgProp._id))}
                    task={onCreateTask && (() => onCreateTask(message))}
                    remind={setRemindMessage && (() => setRemindMessage(message))}
                    translate={() => setShowTranslatePicker(true)}
                    speak={handleToggleSpeech}
                    remove={() => deleteMessage({ id: message._id, mine: isMine })} />
                )}
                {showTranslatePicker && (
                  <MessageSheet title="Translate to" onClose={() => setShowTranslatePicker(false)}>
                    <div className="message-tools">
                      {SUPPORTED_TRANSLATION_LANGUAGES.map(lang => (
                        <button type="button" key={lang.code} onClick={() => handleTranslate(lang.code)}>
                          <span lang={lang.code}>{lang.name}</span>
                        </button>
                      ))}
                    </div>
                  </MessageSheet>
                )}
              </div>

              {/* Laptop Hover Quick-Action Pill beside bubble */}
              {!compact && !message.isDeleted && !isSelectionMode && (
                <div
                  data-quick-actions=""
                  onMouseLeave={() => setShowHoverReactions(false)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setShowHoverReactions(false);
                  }}
                  className={`relative hidden md:flex items-center gap-0.5 px-1 py-0.5 rounded-full bg-[var(--glass-heavy-opaque)] border border-[var(--glass-border)] shadow-sm transition-[opacity,transform] duration-150 shrink-0 ${
                    isMenuOpen || showHoverReactions
                      ? "opacity-100 scale-100 pointer-events-auto"
                      : "opacity-0 scale-95 pointer-events-none group-hover/row:opacity-100 group-hover/row:scale-100 group-hover/row:pointer-events-auto"
                  }`}
                >
                  {showHoverReactions && (
                    <div
                      role="group"
                      aria-label="Quick reactions"
                      className={`hover-react-tray animate-scaleIn ${isMine ? "left-0" : "right-0"}`}
                    >
                      {QUICK_REACTIONS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          aria-label={`React ${emoji}`}
                          aria-pressed={Boolean(reactionGroups[emoji]?.hasReacted)}
                          onClick={(e) => {
                            e.stopPropagation();
                            reactToMessage(message._id, emoji);
                            setShowHoverReactions(false);
                          }}
                          className="hover-react-btn bouncy-pill"
                        >
                          <EmojiSpan text={emoji} />
                        </button>
                      ))}
                      <button
                        type="button"
                        aria-label="More reactions"
                        title="More reactions"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowHoverReactions(false);
                          setFullReactionPickerMsgId(message._id);
                        }}
                        className="hover-react-btn hover-react-more bouncy-pill"
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setReplyingTo(replySafeMessage);
                    }}
                    className="w-6 h-6 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-colors cursor-pointer"
                    title="Reply"
                   aria-label="Reply">
                    <Reply size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowHoverReactions((prev) => !prev);
                    }}
                    aria-expanded={showHoverReactions}
                    className="w-6 h-6 rounded-full flex items-center justify-center text-theme-muted hover:text-accent-primary hover:bg-[var(--glass-hover)] transition-colors cursor-pointer"
                    title="React"
                   aria-label="React">
                    <SmilePlus size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setShowHoverReactions(false);
                      if (isMenuOpen) closeMenu();
                      else handleOpenOptionsMenu(bubbleRef.current, e.timeStamp);
                    }}
                    className="w-6 h-6 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-colors cursor-pointer"
                    title="More options"
                   aria-label="More options">
                    <MoreHorizontal size={13} />
                  </button>
                </div>
              )}
            </div>

            {/* WhatsApp-style Reaction Badge tucked onto the bubble corner */}
            {reactionGroupList.length > 0 && !message.isDeleted && (() => {
              const isSingle = reactionGroupList.length === 1 && reactionGroupList[0].count === 1;
              const isMultiGroup = reactionGroupList.length > 1;
              return (
                <div
                  className={`relative z-10 -mt-[11px] mb-1.5 flex max-w-full ${
                    isMine && !isSelectionMode ? "justify-end mr-1.5" : "justify-start ml-1.5"
                  }`}
                >
                  <div
                    role="group"
                    aria-label="Message reactions"
                    className={`reaction-cluster animate-scaleIn${isSingle ? " is-single" : ""}${isMultiGroup ? " is-multi" : ""}${reactionPop ? " is-popping" : ""}`}
                  >
                    {reactionGroupList.map((group) => (
                      <button
                        key={group.emoji}
                        type="button"
                        data-reacted={group.hasReacted ? "true" : undefined}
                        aria-label={`${group.emoji} ${group.count} ${group.count === 1 ? "reaction" : "reactions"}. View details`}
                        onClick={() => setReactionsSheetTab(isMultiGroup ? group.emoji : "all")}
                        className="reaction-pill bouncy-pill cursor-pointer"
                        title={group.users.join(", ")}
                      >
                        <EmojiSpan text={group.emoji} />
                        {group.count > 1 && (
                          <span className="reaction-count tabular-nums">{group.count}</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}
            {reactionsSheetTab !== null && !message.isDeleted && (
              <ReactionsSheet
                reactions={message.reactions || []}
                groups={reactionGroupList}
                initialEmoji={reactionsSheetTab}
                authUser={authUser}
                selectedChat={selectedChat}
                onToggleReaction={(emoji) => reactToMessage(message._id, emoji)}
                onClose={() => setReactionsSheetTab(null)}
              />
            )}
          </div>
        </div>
      </SwipeableMessage>
    </>
  );
}, (prevProps, nextProps) => {
  return (
    prevProps.compact === nextProps.compact &&
    prevProps.mentionNames === nextProps.mentionNames &&
    prevProps.message === nextProps.message &&
    prevProps.prevMessage === nextProps.prevMessage &&
    prevProps.nextMessage === nextProps.nextMessage &&
    prevProps.authUser === nextProps.authUser &&
    prevProps.selectedChat === nextProps.selectedChat &&
    prevProps.isMenuOpen === nextProps.isMenuOpen &&
    prevProps.searchQuery === nextProps.searchQuery &&
    prevProps.downloadingFileId === nextProps.downloadingFileId &&
    prevProps.isSelectionMode === nextProps.isSelectionMode &&
    prevProps.isSelected === nextProps.isSelected
  );
});

export default MessageBubble;

