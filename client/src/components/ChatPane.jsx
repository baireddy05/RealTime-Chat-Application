import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo, memo, Suspense } from "react";
import { createPortal } from "react-dom";
import { useChatStore } from "../store/useChatStore";
import { useAuthStore } from "../store/useAuthStore";
import { useThemeStore } from "../store/useThemeStore";
import { useCallStore } from "../store/useCallStore";
import { useGroupCallStore } from "../store/useGroupCallStore";
import MessageInput from "./MessageInput";
import { lazyWithRetry, preloadLazyComponents } from "../lib/lazyWithRetry";
// Modals and secondary drawers are code-split to keep ChatPane initial mount fast and lean
const ImageModal = lazyWithRetry(() => import("./ImageModal"));
const ForwardModal = lazyWithRetry(() => import("./ForwardModal"));
const StarredDrawer = lazyWithRetry(() => import("./StarredDrawer"));
const TasksDrawer = lazyWithRetry(() => import("./TasksDrawer"));
const GroupInfoModal = lazyWithRetry(() => import("./GroupInfoModal"));
const ContactInfoModal = lazyWithRetry(() => import("./ContactInfoModal"));
const EmojiPicker = lazyWithRetry(() => import("emoji-picker-react"));
const QuickNotesDrawer = lazyWithRetry(() => import("./QuickNotesDrawer"));
const ScheduledMessagesModal = lazyWithRetry(() => import("./ScheduledMessagesModal"));
const ChatThemeModal = lazyWithRetry(() => import("./ChatThemeModal"));
const ThreadDrawer = lazyWithRetry(() => import("./ThreadDrawer"));
const MessageInfoModal = lazyWithRetry(() => import("./MessageInfoModal"));
const RemindModal = lazyWithRetry(() => import("./RemindModal"));

const CHAT_LAZY_MODALS = [
  ImageModal,
  ForwardModal,
  StarredDrawer,
  TasksDrawer,
  GroupInfoModal,
  ContactInfoModal,
  QuickNotesDrawer,
  ScheduledMessagesModal,
  ChatThemeModal,
  ThreadDrawer,
  MessageInfoModal,
  RemindModal,
];

const CHAT_MODAL_FALLBACK = (
  <div className="fixed inset-0 z-50 bg-[var(--modal-backdrop)] animate-backdropIn" />
);

import { soundManager } from "../lib/sound";
import { notificationManager } from "../lib/notification";
import { 
  Loader, Search, X, Pin, Trash2,
  MessageCircle, Volume2, VolumeX,
  Forward, Star, Info, Copy,
  UploadCloud, Sparkles, ChevronUp, ChevronDown, DownloadCloud, Bell, BellOff,
  Clock, Palette,
  StickyNote, FileCode, FileText
} from "lucide-react";
import { resolveThemeStyles, CHAT_DOODLE_SVG } from "../lib/chatThemes";
import MessageBubble from "./MessageBubble";
import ChatLockGate from "./ChatLockGate";
import { isChatLockedAnywhere } from "../lib/chatLock";
import { useBackHandler } from "../lib/backNavigation";
import { downloadFile, triggerBlobDownload } from "../lib/download";
import { imageSnippet } from "../lib/attachments";
import { isEncryptedMessage, getConversationKey, decryptMessage } from "../lib/crypto";
import { useMobileKeyboard } from "../hooks/useMobileKeyboard";

const getPinnedPreview = (msg, fallbackDecryptedText) => {
  if (!msg) return "";
  if (msg.isDeleted || msg.text === "This message was deleted" || msg.decryptedText === "This message was deleted") {
    return "🚫 This message was deleted";
  }
  if (msg.poll?.options?.length > 0) return `📊 Poll: ${msg.poll.question || "Poll"}`;
  if (msg.audio) return "🎤 Voice Note";
  const isSticker = msg.isSticker || Boolean(msg.image && (msg.image.includes("/stickers/") || msg.image.includes("giphy-preview.gif") || msg.image.includes("sticker")));
  if (isSticker && (!msg.text || !msg.text.trim())) return "Sticker";
  if (msg.image) return msg.decryptedText || fallbackDecryptedText || (!isEncryptedMessage(msg.text) && msg.text ? msg.text : imageSnippet(msg));
  if (msg.file) return `📎️ ${msg.file.name || "Attachment"}`;
  if (msg.contact) return `👤 Contact: ${msg.contact.fullName || msg.contact.username || "Contact"}`;
  
  const text = msg.decryptedText || fallbackDecryptedText || (isEncryptedMessage(msg.text) ? "🔒 Encrypted Message" : msg.text) || "";
  return text;
};



const formatFileSize = (bytes) => {
  if (!bytes) return "";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
};


// Message list page size for windowing (see visibleMessages below).
const MESSAGE_PAGE_SIZE = 60;




const ChatHeader = memo(() => (
  <div className="pt-3.5 pb-1.5 px-4 flex flex-col items-center gap-2 select-none w-full">
    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full chat-date-pill backdrop-blur-md text-[11px] font-medium max-w-md text-center">
      <span className="material-symbols-outlined text-[13px] text-accent-primary">lock</span>
      <span>Messages and calls are end-to-end encrypted</span>
    </div>
  </div>
));

const ChatPane = ({ onBack }) => {
  const theme = useThemeStore((s) => s.theme);
  const activeUiThemeId = useThemeStore((s) => s.uiThemeId);
  const { isOpen: isKeyboardOpen } = useMobileKeyboard();

  useEffect(() => {
    let cancelled = false;
    const runPreload = () => {
      if (!cancelled) preloadLazyComponents(CHAT_LAZY_MODALS);
    };
    if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
      const idleId = window.requestIdleCallback(runPreload, { timeout: 1800 });
      return () => {
        cancelled = true;
        window.cancelIdleCallback?.(idleId);
      };
    }
    const timer = setTimeout(runPreload, 800);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);
  // Selective subscriptions: each selector re-renders only when its own slice
  // changes. The previous whole-store subscription re-rendered this entire
  // pane (header, list, input) on every unrelated store write (tasks, events,
  // statuses, ...).
  const messages = useChatStore((s) => s.messages);
  const sendMessage = useChatStore((s) => s.sendMessage);
  const getMessages = useChatStore((s) => s.getMessages);
  const isMessagesLoading = useChatStore((s) => s.isMessagesLoading);
  const selectedChat = useChatStore((s) => s.selectedChat);
  const setSelectedChat = useChatStore((s) => s.setSelectedChat);
  const reactToMessage = useChatStore((s) => s.reactToMessage);
  const deleteMessage = useChatStore((s) => s.deleteMessage);
  const togglePinMessage = useChatStore((s) => s.togglePinMessage);
  const toggleStarMessage = useChatStore((s) => s.toggleStarMessage);
  const setReplyingTo = useChatStore((s) => s.setReplyingTo);
  const setEditingMessage = useChatStore((s) => s.setEditingMessage);
  const forwardingMessage = useChatStore((s) => s.forwardingMessage);
  const setForwardingMessage = useChatStore((s) => s.setForwardingMessage);
  const isStarredOpen = useChatStore((s) => s.isStarredOpen);
  const setIsStarredOpen = useChatStore((s) => s.setIsStarredOpen);
  const isGroupInfoOpen = useChatStore((s) => s.isGroupInfoOpen);
  const setIsGroupInfoOpen = useChatStore((s) => s.setIsGroupInfoOpen);
  const typingUsers = useChatStore((s) => s.typingUsers);
  const soundMuted = useChatStore((s) => s.soundMuted);
  const toggleSound = useChatStore((s) => s.toggleSound);
  const isChatThemeOpen = useChatStore((s) => s.isChatThemeOpen);
  const setIsChatThemeOpen = useChatStore((s) => s.setIsChatThemeOpen);
  const getEffectiveChatTheme = useChatStore((s) => s.getEffectiveChatTheme);
  const isScheduledOpen = useChatStore((s) => s.isScheduledOpen);
  const setIsScheduledOpen = useChatStore((s) => s.setIsScheduledOpen);
  const scheduledMessages = useChatStore((s) => s.scheduledMessages);
  const getScheduledMessages = useChatStore((s) => s.getScheduledMessages);
  const archivedChats = useChatStore((s) => s.archivedChats);
  const toggleArchiveChat = useChatStore((s) => s.toggleArchiveChat);
  const unlockedChats = useChatStore((s) => s.unlockedChats);
  const unlockChat = useChatStore((s) => s.unlockChat);
  const isThreadOpen = useChatStore((s) => s.isThreadOpen);
  const closeThread = useChatStore((s) => s.closeThread);
  const isTasksOpen = useChatStore((s) => s.isTasksOpen);
  const setIsTasksOpen = useChatStore((s) => s.setIsTasksOpen);
  const announcements = useChatStore((s) => s.announcements);
  const getAnnouncements = useChatStore((s) => s.getAnnouncements);
  const showAnnouncementsOnly = useChatStore((s) => s.showAnnouncementsOnly);
  const setShowAnnouncementsOnly = useChatStore((s) => s.setShowAnnouncementsOnly);
  const authUser = useAuthStore((s) => s.authUser);
  const onlineUsers = useAuthStore((s) => s.onlineUsers);
  const startCall = useCallStore((s) => s.startCall);
  const activeGroupCalls = useGroupCallStore((s) => s.activeGroupCalls);
  const groupCallState = useGroupCallStore((s) => s.groupCallState);
  const groupCallRoomId = useGroupCallStore((s) => s.roomId);
  const [activeImage, setActiveImage] = useState(null);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMatchIndex, setSearchMatchIndex] = useState(0);
  const [visibleCount, setVisibleCount] = useState(MESSAGE_PAGE_SIZE);
  const [fullReactionPickerMsgId, setFullReactionPickerMsgId] = useState(null);
  const [openMenuMessageId, setOpenMenuMessageId] = useState(null);
  const [menuAnchor, setMenuAnchor] = useState(null);
  const menuOpenedAtRef = useRef(0);
  const openMenuMessageIdRef = useRef(openMenuMessageId);

  const scrollerElementRef = useRef(null);
  const messagesEndRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const chatOptionsRef = useRef(null);
  const chatOptionsMenuRef = useRef(null);
  const isAtBottomRef = useRef(true);
  const [showScrollBottomBtn, setShowScrollBottomBtn] = useState(false);
  const [unreadBelowCount, setUnreadBelowCount] = useState(0);
  const [isQuickNotesOpen, setIsQuickNotesOpen] = useState(false);
  const loadedChatIdRef = useRef(null);
  const prevSelectedChatIdRef = useRef(selectedChat?.id);
  const messagesRef = useRef(messages);
  const dragCounterRef = useRef(0);

  useEffect(() => {
    openMenuMessageIdRef.current = openMenuMessageId;
    if (openMenuMessageId) {
      menuOpenedAtRef.current = Date.now();
    }
  }, [openMenuMessageId]);
  const [downloadingFileId, setDownloadingFileId] = useState(null);
  const [pinnedIndex, setPinnedIndex] = useState(0);
  const [messageToDelete, setMessageToDelete] = useState(null);
  const [infoModalMessage, setInfoModalMessage] = useState(null);
  const [contactInfoUserId, setContactInfoUserId] = useState(null);
  const [remindMessage, setRemindMessage] = useState(null);
  const [taskPrefill, setTaskPrefill] = useState(null);
  const [showChatOptions, setShowChatOptions] = useState(false);
  const [hasNotificationPermission, setHasNotificationPermission] = useState(
    notificationManager.hasPermission()
  );
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [droppedFile, setDroppedFile] = useState(null);
  const [selectedMessageIds, setSelectedMessageIds] = useState([]);
  const isSelectionMode = selectedMessageIds.length > 0;
  const [bulkForwardMessages, setBulkForwardMessages] = useState(null);
  const selectedMessages = useMemo(() => {
    const byId = new Set(selectedMessageIds);
    return messages
      .filter((m) => byId.has(m._id))
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  }, [messages, selectedMessageIds]);

  const handleCopySelected = async () => {
    const msg = selectedMessages[0];
    const text = msg?.decryptedText || msg?.text;
    if (selectedMessages.length === 1 && text && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
      } catch {}
    }
  };

  const handleStarSelected = async () => {
    const targets = [...selectedMessages];
    setSelectedMessageIds([]);
    for (const m of targets) {
      try {
        await toggleStarMessage(m._id);
      } catch {}
    }
  };

  // Mobile Back Navigation handlers for ChatPane overlays
  useBackHandler(!!activeImage, () => setActiveImage(null), "chat-modal-image");
  useBackHandler(!!messageToDelete, () => setMessageToDelete(null), "chat-modal-delete");
  useBackHandler(!!forwardingMessage, () => setForwardingMessage(null), "chat-modal-forward");
  useBackHandler(!!bulkForwardMessages, () => setBulkForwardMessages(null), "chat-modal-bulk-forward");
  useBackHandler(isGroupInfoOpen, () => setIsGroupInfoOpen(false), "chat-modal-group-info");
  useBackHandler(!!contactInfoUserId, () => setContactInfoUserId(null), "chat-modal-contact-info");
  useBackHandler(isScheduledOpen, () => setIsScheduledOpen(false), "chat-modal-scheduled");
  useBackHandler(isThreadOpen, () => closeThread(), "chat-drawer-thread");
  useBackHandler(!!infoModalMessage, () => setInfoModalMessage(null), "chat-modal-message-info");
  useBackHandler(!!remindMessage, () => setRemindMessage(null), "chat-modal-remind");
  useBackHandler(isTasksOpen, () => setIsTasksOpen(false), "chat-drawer-tasks");
  useBackHandler(isStarredOpen, () => setIsStarredOpen(false), "chat-drawer-starred");
  useBackHandler(isChatThemeOpen, () => setIsChatThemeOpen(false), "chat-modal-theme");
  useBackHandler(isSearchOpen, () => setIsSearchOpen(false), "chat-search-bar");
  useBackHandler(showChatOptions, () => setShowChatOptions(false), "chat-dropdown-options");
  useBackHandler(!!openMenuMessageId, () => { setOpenMenuMessageId(null); setMenuAnchor(null); }, "chat-message-options");
  useBackHandler(!!fullReactionPickerMsgId, () => setFullReactionPickerMsgId(null), "chat-reaction-picker");

  useBackHandler(isSelectionMode, () => setSelectedMessageIds([]), "chat-selection-mode");

  // Close the header options dropdown on outside click / tap, anywhere on
  // screen. Document-level capture listener (not an overlay div): overlay
  // divs get clipped to their own pane by ancestor backdrop-filters, so taps
  // in the sidebar would never dismiss this menu.
  useEffect(() => {
    if (!showChatOptions) return;
    const handlePointerDown = (e) => {
      if (
        chatOptionsRef.current &&
        !chatOptionsRef.current.contains(e.target) &&
        chatOptionsMenuRef.current &&
        !chatOptionsMenuRef.current.contains(e.target)
      ) {
        setShowChatOptions(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [showChatOptions]);

  useBackHandler(isQuickNotesOpen, () => setIsQuickNotesOpen(false), "chat-quick-notes");

  const handleSendNoteToChat = (noteText) => {
    if (!noteText?.trim()) return;
    window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
    sendMessage({ text: noteText });
    window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
    setIsQuickNotesOpen(false);
  };

  const onlineUsersSet = useMemo(() => new Set(onlineUsers || []), [onlineUsers]);
  const selectedUserId = (selectedChat?.id || selectedChat?._id)?.toString();
  const isUserOnline = selectedChat?.type === "user" && onlineUsersSet.has(selectedUserId);
  const activeTypers = (() => {
    if (!selectedChat?.id) return [];
    const list = typingUsers[selectedChat.id] || [];
    return list.filter((u) => u && u !== authUser?.username);
  })();

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return messages.filter((m) => {
      if (m.isDeleted) return false;
      const messageText = m.decryptedText || m.text || "";
      return messageText.toLowerCase().includes(q);
    });
  }, [messages, searchQuery]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const prevMessagesCountRef = useRef(messages.length);
  // Deadline (ms epoch) until which the feed is pinned to the latest messages.
  // Replaces the old one-shot boolean: late-loading images used to expand older
  // bubbles AFTER the single initial scroll, pushing recent messages below the
  // fold so chats sometimes opened on older history.
  const initialPinUntilRef = useRef(0);
  const didInitialLockRef = useRef(false);

  const [chatOptionsStyle, setChatOptionsStyle] = useState({
    position: "fixed",
    top: "50px",
    right: "12px",
    width: "230px",
    zIndex: 99999,
  });

  const openChatOptions = (e) => {
    e.stopPropagation();
    if (showChatOptions) {
      setShowChatOptions(false);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 230;
    const padding = 12;
    const winWidth = typeof window !== "undefined" ? window.innerWidth : 400;
    const right = rect ? Math.max(padding, winWidth - rect.right) : padding;
    const top = rect ? rect.bottom + 6 : 50;
    setChatOptionsStyle({
      position: "fixed",
      top: `${top}px`,
      right: `${right}px`,
      width: `${menuWidth}px`,
      zIndex: 99999,
    });
    setShowChatOptions(true);
  };

  const scrollToBottom = useCallback((behavior = "auto") => {
    const el = scrollerElementRef.current;
    if (el) {
      if (behavior === "instant" || behavior === "auto") {
        el.style.scrollBehavior = "auto";
        el.scrollTop = el.scrollHeight;
      } else {
        el.style.scrollBehavior = "smooth";
        el.scrollTo({
          top: el.scrollHeight,
          behavior: "smooth",
        });
      }
    }
    if (messagesEndRef.current && (behavior === "instant" || behavior === "auto")) {
      try {
        messagesEndRef.current.scrollIntoView({ block: "end", inline: "nearest" });
      } catch {}
    }
    // Maintain window at top on mobile
    if (typeof window !== "undefined" && window.scrollY !== 0) {
      window.scrollTo(0, 0);
    }
    isAtBottomRef.current = true;
    setShowScrollBottomBtn(false);
    setUnreadBelowCount(0);
  }, []);

  // Multi-frame scroll locking on initial load / chat switch
  const performInitialScrollToBottom = useCallback(() => {
    scrollToBottom("instant");
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      scrollToBottom("instant");
      raf2 = requestAnimationFrame(() => {
        scrollToBottom("instant");
      });
    });
    const t1 = setTimeout(() => scrollToBottom("instant"), 50);
    const t2 = setTimeout(() => scrollToBottom("instant"), 150);
    const t3 = setTimeout(() => scrollToBottom("instant"), 350);
    const t4 = setTimeout(() => scrollToBottom("instant"), 600);

    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      clearTimeout(t4);
    };
  }, [scrollToBottom]);

  const wasAtBottomOnFocusRef = useRef(true);
  const isUserTouchScrollingRef = useRef(false);
  const touchStartXRef = useRef(0);
  const touchStartYRef = useRef(0);

  useEffect(() => {
    let focusRaf = null;
    let settleT1 = null;
    let settleT2 = null;

    const pinIfBottom = () => {
      const el = scrollerElementRef.current;
      if (!el) return;
      if (isAtBottomRef.current || wasAtBottomOnFocusRef.current) {
        el.scrollTop = el.scrollHeight;
      }
    };

    const resetAncestorFocusScroll = (target) => {
      try {
        if (window.scrollY !== 0 || window.scrollX !== 0) {
          window.scrollTo(0, 0);
        }
        let node = target?.parentElement;
        while (node && node !== document.body) {
          if (node !== scrollerElementRef.current && (node.scrollTop !== 0 || node.scrollLeft !== 0)) {
            node.scrollTop = 0;
            node.scrollLeft = 0;
          }
          node = node.parentElement;
        }
      } catch {}
    };

    const onFocusIn = (e) => {
      if (e.target?.tagName === "TEXTAREA" || e.target?.tagName === "INPUT") {
        resetAncestorFocusScroll(e.target);
        const scroller = scrollerElementRef.current;
        const strictlyAtBottom = scroller
          ? scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 24
          : isAtBottomRef.current;
        wasAtBottomOnFocusRef.current = strictlyAtBottom;
        focusRaf = requestAnimationFrame(() => {
          resetAncestorFocusScroll(e.target);
          if (strictlyAtBottom) pinIfBottom();
        });
        if (strictlyAtBottom) {
          settleT1 = setTimeout(pinIfBottom, 110);
          settleT2 = setTimeout(pinIfBottom, 260);
        }
      }
    };
    const onFocusOut = (e) => {
      if (e.target?.tagName === "TEXTAREA" || e.target?.tagName === "INPUT") {
        setTimeout(() => {
          wasAtBottomOnFocusRef.current = false;
        }, 320);
      }
    };
    window.addEventListener("focusin", onFocusIn);
    window.addEventListener("focusout", onFocusOut);
    return () => {
      if (focusRaf) cancelAnimationFrame(focusRaf);
      clearTimeout(settleT1);
      clearTimeout(settleT2);
      window.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollerElementRef.current;
    if (!el) return;
    const threshold = 140;
    const isBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= threshold;
    isAtBottomRef.current = isBottom;
    if (isBottom) {
      wasAtBottomOnFocusRef.current = true;
      setUnreadBelowCount(0);
    }
    setShowScrollBottomBtn(!isBottom);
  }, []);

  // Keep scroll pinned to bottom while content is still settling after a chat
  // switch (images/fonts trickling in), and whenever the user sits at bottom.
  // Readers scrolled up are never yanked — except inside the initial pin window.
  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      if (openMenuMessageIdRef.current) return;
      if (isAtBottomRef.current || Date.now() < initialPinUntilRef.current) {
        const el = scrollerElementRef.current;
        if (el) {
          el.scrollTop = el.scrollHeight;
        }
      }
    });

    observer.observe(container);
    return () => observer.disconnect();
  }, [selectedChat?.id]);

  // Snap instantly on chat load / switch (pinned until content settles),
  // smooth scroll on new messages afterwards.
  useLayoutEffect(() => {
    if (isMessagesLoading || !selectedChat?.id) return;

    if (Date.now() < initialPinUntilRef.current) {
      if (messages.length === 0) return;
      if (!didInitialLockRef.current) {
        // First paint: multi-frame locking across image/font layout passes.
        didInitialLockRef.current = true;
        const cleanup = performInitialScrollToBottom();
        prevMessagesCountRef.current = messages.length;
        return cleanup;
      }
      // Still settling (late images/decryption): re-pin on fresh arrivals only
      // so we don't fight the user; ResizeObserver covers pure layout shifts.
      if (messages.length !== prevMessagesCountRef.current) {
        scrollToBottom("instant");
        prevMessagesCountRef.current = messages.length;
      }
      return;
    }

    if (messages.length > prevMessagesCountRef.current) {
      const latestMsg = messages[messages.length - 1];
      const isMine = latestMsg?.senderId?._id === authUser?._id || latestMsg?.senderId === authUser?._id;

      if (isMine || isAtBottomRef.current) {
        requestAnimationFrame(() => scrollToBottom("smooth"));
      } else {
        setUnreadBelowCount((c) => c + 1);
      }
    }
    prevMessagesCountRef.current = messages.length;
  }, [messages, isMessagesLoading, selectedChat?.id, authUser?._id, scrollToBottom, performInitialScrollToBottom]);

  // Auto scroll when incoming typing bubble appears
  useEffect(() => {
    if (activeTypers.length > 0 && isAtBottomRef.current) {
      scrollToBottom("smooth");
    }
  }, [activeTypers.length, scrollToBottom]);

  // Global event listener for instant scroll on manual send / receive
  useEffect(() => {
    const handleScrollReq = () => {
      scrollToBottom("smooth");
    };
    window.addEventListener("pulse:scroll-to-bottom", handleScrollReq);
    return () => window.removeEventListener("pulse:scroll-to-bottom", handleScrollReq);
  }, [scrollToBottom]);

  // Synchronous visualViewport & window resize tracking for smooth mobile keyboard transitions.
  // Re-anchors message options menu if open, and pins scroll to bottom if at bottom without layout thrashing.
  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    let resizeRafId = null;

    let settleTimer = null;

    const syncScrollOrMenu = () => {
      if (resizeRafId) return;
      resizeRafId = requestAnimationFrame(() => {
        resizeRafId = null;

        if (openMenuMessageIdRef.current) {
          const msgEl = document.getElementById(`msg-${openMenuMessageIdRef.current}`);
          if (msgEl) {
            const bubble = msgEl.querySelector(".message-bubble-touch") || msgEl;
            const rect = bubble.getBoundingClientRect();
            setMenuAnchor((prev) => {
              if (!prev) return null;
              return {
                ...prev,
                top: rect.top,
                bottom: rect.bottom,
                left: rect.left,
                right: rect.right,
              };
            });
          }
          return;
        }

        const el = scrollerElementRef.current;
        if (!el) return;
        if (isAtBottomRef.current || wasAtBottomOnFocusRef.current) {
          el.scrollTop = el.scrollHeight;
        }
      });
    };

    const handleResize = () => {
      syncScrollOrMenu();
    };

    const handleNativeIme = () => {
      syncScrollOrMenu();
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(syncScrollOrMenu, 220);
    };

    window.addEventListener("pulse:ime", handleNativeIme);
    if (vv) {
      vv.addEventListener("resize", handleResize, { passive: true });
    } else {
      window.addEventListener("resize", handleResize, { passive: true });
    }

    return () => {
      if (resizeRafId) cancelAnimationFrame(resizeRafId);
      clearTimeout(settleTimer);
      window.removeEventListener("pulse:ime", handleNativeIme);
      if (vv) {
        vv.removeEventListener("resize", handleResize);
      } else {
        window.removeEventListener("resize", handleResize);
      }
    };
  }, []);

  const isSelectedChatLocked = isChatLockedAnywhere(
    selectedChat?.id,
    authUser?.chatPreferences,
    unlockedChats
  );

  useEffect(() => {
    if (!selectedChat || isSelectedChatLocked) return;
    if (loadedChatIdRef.current !== selectedChat.id) {
      loadedChatIdRef.current = selectedChat.id;
      initialPinUntilRef.current = Date.now() + 3000;
      didInitialLockRef.current = false;
      prevMessagesCountRef.current = 0;
      getMessages(selectedChat.id, selectedChat.type);
      getScheduledMessages(selectedChat.id, selectedChat.type);
      if (selectedChat.type === "room") {
        getAnnouncements(selectedChat.id);
      }
      setShowAnnouncementsOnly(false);
    }
  }, [selectedChat, isSelectedChatLocked, getMessages, getScheduledMessages, getAnnouncements, setShowAnnouncementsOnly]);

  useEffect(() => {
    if (prevSelectedChatIdRef.current !== selectedChat?.id) {
      prevSelectedChatIdRef.current = selectedChat?.id;
      initialPinUntilRef.current = Date.now() + 3000;
      didInitialLockRef.current = false;
      prevMessagesCountRef.current = 0;
      setVisibleCount(MESSAGE_PAGE_SIZE);
      setIsSearchOpen(false);
      setSearchQuery("");
      setSearchMatchIndex(0);
      setShowChatOptions(false);
      setContactInfoUserId(null);
      setOpenMenuMessageId(null);
      setMenuAnchor(null);
      setFullReactionPickerMsgId(null);
      setIsDraggingOver(false);
      setSelectedMessageIds([]);
      dragCounterRef.current = 0;
    }
  }, [selectedChat?.id]);

  const getMenuPositionStyle = useCallback(() => {
    if (!menuAnchor) return {};
    const menuWidth = 230;
    const targetMenuHeight = 380;
    const padding = 10;
    const headerHeight = 65; // Chat header height

    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    const winWidth = vv?.width || (typeof window !== "undefined" ? window.innerWidth : 400);
    const winHeight = vv?.height || (typeof window !== "undefined" ? window.innerHeight : 700);

    // Horizontal alignment
    let left = menuAnchor.isMine ? (menuAnchor.right - menuWidth) : menuAnchor.left;
    left = Math.max(padding, Math.min(left, winWidth - menuWidth - padding));

    const minTop = headerHeight + 8;
    const maxBottom = winHeight - 10;
    const availableHeight = Math.max(260, maxBottom - minTop);

    // Dynamic maxHeight that NEVER squashes to 140px
    const maxHeight = Math.min(targetMenuHeight, availableHeight);

    // Check space below vs space above
    const spaceBelow = maxBottom - menuAnchor.bottom;
    const spaceAbove = menuAnchor.top - minTop;

    let idealTop;
    if (spaceBelow >= maxHeight + 6) {
      // Ample space below the message bubble
      idealTop = menuAnchor.bottom + 6;
    } else if (spaceAbove >= maxHeight + 6) {
      // Ample space above the message bubble
      idealTop = menuAnchor.top - maxHeight - 6;
    } else {
      // Message bubble is tall or viewport is tight (e.g. keyboard open):
      // Overlap the bubble gracefully without overflowing top header or bottom boundary
      const midPoint = (minTop + maxBottom) / 2;
      const anchorMid = (menuAnchor.top + menuAnchor.bottom) / 2;
      if (anchorMid > midPoint) {
        // Bubble sits in the lower portion of screen: position menu toward the top
        idealTop = Math.max(minTop, menuAnchor.top - 20);
      } else {
        // Bubble sits in the upper portion: position menu toward bottom of bubble
        idealTop = Math.max(minTop, menuAnchor.bottom - maxHeight + 20);
      }
    }

    // Strict clamping: guarantee top >= minTop and top + maxHeight <= maxBottom
    const top = Math.max(minTop, Math.min(idealTop, maxBottom - maxHeight));

    return {
      position: "fixed",
      left: `${left}px`,
      top: `${top}px`,
      width: `${menuWidth}px`,
      zIndex: 99999,
      maxHeight: `${maxHeight}px`,
      overflowY: "auto",
      overscrollBehavior: "contain",
      WebkitOverflowScrolling: "touch",
    };
  }, [menuAnchor]);

  const handleStartCall = (type) => {
    if (!selectedChat) return;
    if (selectedChat.type === "room") {
      useGroupCallStore.getState().joinGroupCall(selectedChat.id || selectedChat._id, {
        roomName: selectedChat.name,
        callType: type,
      });
      return;
    }
    const peerId = selectedChat.id || selectedChat._id;
    const myId = (authUser?._id || authUser?.id)?.toString();
    if (!peerId || (myId && peerId.toString() === myId)) {
      return;
    }
    soundManager.initContext();
    startCall({
      targetUser: {
        _id: peerId,
        id: peerId,
        name: selectedChat.name || selectedChat.username,
        username: selectedChat.username || selectedChat.name,
        profilePic: selectedChat.avatar || selectedChat.profilePic || "",
        authName: authUser?.username,
      },
      callType: type,
    });
  };

  const displayedMessages = useMemo(() => {
    // Stable chronological sort with O(N) pre-computed timestamps.
    // Pre-calculating timestamp once per item prevents O(N log N) new Date() object allocations
    // inside the comparator, saving thousands of allocations and GC pauses on mobile devices.
    const withIdx = messages.map((m, i) => {
      const raw = m?.createdAt ? new Date(m.createdAt).getTime() : NaN;
      return { m, i, t: isNaN(raw) ? -1 : raw };
    });
    withIdx.sort((a, b) => {
      if (a.t === -1 && b.t === -1) return a.i - b.i;
      if (a.t === -1) return 1;
      if (b.t === -1) return -1;
      return a.t - b.t || a.i - b.i;
    });
    const sorted = withIdx.map((x) => x.m);
    if (showAnnouncementsOnly) return sorted.filter((m) => m.isAnnouncement && !m.isDeleted);
    return sorted;
  }, [messages, showAnnouncementsOnly]);

  // Message windowing: only the most recent page of bubbles is mounted.
  // Rendering thousands of markdown bubbles at once used to lock the main
  // thread on chat open; earlier history mounts on demand instead.
  const visibleMessages = useMemo(() => {
    if (searchQuery.trim()) return searchMatches;
    if (displayedMessages.length <= visibleCount) return displayedMessages;
    return displayedMessages.slice(-visibleCount);
  }, [searchQuery, searchMatches, displayedMessages, visibleCount]);
  const hiddenEarlierCount = searchQuery.trim()
    ? 0
    : Math.max(0, displayedMessages.length - visibleCount);

  const pinnedMessages = useMemo(() => messages.filter((m) => m.isPinned && !m.isDeleted), [messages]);
  const currentPinned = pinnedMessages.length > 0 ? pinnedMessages[pinnedIndex % pinnedMessages.length] : null;
  const [pinnedDecryptedText, setPinnedDecryptedText] = useState(null);

  useEffect(() => {
    let active = true;
    if (!currentPinned) {
      queueMicrotask(() => {
        if (active) setPinnedDecryptedText(null);
      });
      return () => { active = false; };
    }
    if (currentPinned.decryptedText) {
      queueMicrotask(() => {
        if (active) setPinnedDecryptedText(currentPinned.decryptedText);
      });
      return () => { active = false; };
    }
    if (currentPinned.text && isEncryptedMessage(currentPinned.text)) {
      const key = selectedChat ? getConversationKey(selectedChat, authUser?._id) : null;
      if (!key) {
        queueMicrotask(() => {
          if (active) setPinnedDecryptedText("🔒 Encrypted Message");
        });
        return () => { active = false; };
      }
      decryptMessage(currentPinned.text, key)
        .then((dec) => {
          if (active) setPinnedDecryptedText(dec);
        })
        .catch(() => {
          if (active) setPinnedDecryptedText("🔒 Encrypted Message");
        });
    } else {
      queueMicrotask(() => {
        if (active) setPinnedDecryptedText(currentPinned.text || "");
      });
    }
    return () => {
      active = false;
    };
  }, [currentPinned, selectedChat, authUser?._id]);

  if (!selectedChat) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center select-none relative bg-transparent overflow-hidden">
        <div className="absolute w-80 h-80 bg-accent-primary/[0.08] rounded-full blur-[100px] pointer-events-none -top-16 -right-16" />
        <div className="absolute w-64 h-64 bg-accent-secondary/[0.08] rounded-full blur-[100px] pointer-events-none -bottom-16 -left-16" />
        <div className="max-w-sm flex flex-col items-center relative z-10">
          <div className="w-20 h-20 rounded-3xl bg-[var(--glass-surface)] backdrop-blur-2xl border border-[var(--glass-border)] flex items-center justify-center mb-6 text-accent-primary shadow-glass">
            <MessageCircle size={40} />
          </div>
          <h2 className="text-2xl font-semibold text-theme-main mb-2 tracking-tight">Pulse Messenger</h2>
          <p className="text-[13px] text-theme-muted leading-relaxed mb-4">
            Select a conversation to start messaging.
          </p>
        </div>
      </div>
    );
  }

  // Device-locked chats render a PIN gate instead of any content.
  // The lock flag syncs across devices via chatPreferences; the PIN itself
  // stays on each device, and unlocks last only for the current session.
  if (isChatLockedAnywhere(selectedChat?.id, authUser?.chatPreferences, unlockedChats)) {
    return (
      <div className="h-full w-full flex flex-col overflow-hidden relative text-on-surface bg-transparent">
        <div
          className="flex items-center gap-2.5 px-3 sm:px-4 py-2.5 bg-[var(--glass-header)] backdrop-blur-2xl border-b border-[var(--glass-border)] z-30 flex-shrink-0"
          style={{ paddingTop: "max(env(safe-area-inset-top, 0px), 10px)" }}
        >
          {onBack && (
            <button
              onClick={onBack}
              className="md:hidden p-1.5 text-zinc-500 hover:text-zinc-900 rounded-xl hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/10 flex-shrink-0 transition-colors"
              title="Back to conversations"
            >
              <span className="material-symbols-outlined text-lg">arrow_back</span>
            </button>
          )}
          <div className="w-9 h-9 rounded-full bg-[var(--glass-hover)] border border-[var(--glass-border)] flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-lg text-theme-muted">lock</span>
          </div>
          <div className="flex flex-col min-w-0">
            <h2 className="text-zinc-900 dark:text-white font-semibold truncate text-sm sm:text-base tracking-tight">
              {(selectedChat.name || "Chat").replace(/^#/, "")}
            </h2>
            <span className="text-zinc-500 dark:text-zinc-400 text-[11px]">Locked chat</span>
          </div>
        </div>
        <ChatLockGate
          chatName={(selectedChat.name || "").replace(/^#/, "")}
          onUnlock={() => unlockChat(selectedChat.id)}
        />
      </div>
    );
  }

  const handleNextMatch = () => {
    if (searchMatches.length === 0) return;
    const next = (searchMatchIndex + 1) % searchMatches.length;
    setSearchMatchIndex(next);
    scrollToMessage(searchMatches[next]._id);
  };

  const handlePrevMatch = () => {
    if (searchMatches.length === 0) return;
    const prev = (searchMatchIndex - 1 + searchMatches.length) % searchMatches.length;
    setSearchMatchIndex(prev);
    scrollToMessage(searchMatches[prev]._id);
  };

  const handleSearchKeyDown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) {
        handlePrevMatch();
      } else {
        handleNextMatch();
      }
    } else if (e.key === "Escape") {
      setIsSearchOpen(false);
      setSearchQuery("");
      setSearchMatchIndex(0);
    }
  };

  // Drag and drop handlers
  const handleDragEnter = (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDraggingOver(true);
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      setIsDraggingOver(false);
      dragCounterRef.current = 0;
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    dragCounterRef.current = 0;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      setDroppedFile(file);
      soundManager.playAlertSound();
    }
  };

  const handleToggleNotifications = async () => {
    if (notificationManager.hasPermission()) {
      setHasNotificationPermission(true);
      notificationManager.sendNotification({
        title: "Pulse Notifications Active",
        body: "You will receive real-time desktop alerts when backgrounded.",
      });
    } else {
      const res = await notificationManager.requestPermission();
      const granted = res === "granted";
      setHasNotificationPermission(granted);
      if (granted) {
        soundManager.playAlertSound();
        notificationManager.sendNotification({
          title: "Pulse Notifications Enabled! 🎉",
          body: "You will now receive desktop notifications for new messages.",
        });
      }
    }
  };

  const handleExportChat = (format = "txt") => {
    if (!selectedChat || messages.length === 0) return;
    soundManager.playSendSound();
    const safeName = selectedChat.name || selectedChat.username || "Chat";
    const cleanName = String(safeName).replace(/[^a-zA-Z0-9_-]/g, "_");
    const dateStr = new Date().toISOString().slice(0, 10);

    if (format === "json") {
      const exportData = {
        chatName: safeName,
        chatType: selectedChat.type,
        exportedAt: new Date().toISOString(),
        totalMessages: messages.length,
        messages: messages.map((m) => ({
          id: m._id,
          sender: m.senderId?.username || (authUser?._id && m.senderId === authUser._id ? authUser.username : "User"),
          text: m.decryptedText || m.text,
          createdAt: m.createdAt,
          isEdited: m.isEdited,
          image: m.image,
          file: m.file,
          audio: m.audio,
          poll: m.poll,
          reactions: m.reactions,
        })),
      };
      const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
      triggerBlobDownload(blob, `pulse-chat-${cleanName}-${dateStr}.json`);
      return;
    }

    if (format === "html") {
      const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      const bubblesHtml = messages
        .filter((m) => !m.isDeleted)
        .map((m) => {
          const isMe = authUser?._id != null && String(m.senderId?._id || m.senderId) === String(authUser._id);
          const senderName = m.senderId?.username || (isMe ? authUser?.username || "You" : "User");
          const d = new Date(m.createdAt);
          const time = isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
          const text = m.decryptedText || (isEncryptedMessage(m.text) ? "[Encrypted message]" : m.text) || "";
          let mediaHtml = "";
          if (m.image) mediaHtml += `<div style="margin-top:6px;"><img src="${esc(m.image)}" style="max-width:280px;border-radius:12px;display:block;" /></div>`;
          if (m.file) mediaHtml += `<div style="margin-top:6px;font-size:12px;opacity:0.8;">📎️ ${esc(m.file.name || "Attachment")}</div>`;
          if (m.audio) mediaHtml += `<div style="margin-top:6px;font-size:12px;opacity:0.8;">🎤 Audio Message</div>`;
          return `
            <div class="msg ${isMe ? "mine" : "theirs"}">
              <div class="sender">${esc(senderName)}</div>
              <div class="text">${esc(text)}</div>
              ${mediaHtml}
              <div class="time">${time}</div>
            </div>
          `;
        })
        .join("\n");

      const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Pulse Messenger - ${esc(safeName)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0b0f19; color: #f1f5f9; margin: 0; padding: 24px; }
    .container { max-width: 680px; margin: 0 auto; }
    .header { background: #1e293b; padding: 18px 24px; border-radius: 20px; margin-bottom: 24px; border: 1px solid #334155; }
    .header h1 { margin: 0 0 6px 0; font-size: 20px; color: #38bdf8; }
    .header p { margin: 0; font-size: 12px; color: #94a3b8; }
    .messages { display: flex; flex-direction: column; gap: 10px; }
    .msg { max-width: 75%; padding: 10px 14px; border-radius: 18px; font-size: 14px; line-height: 1.4; word-break: break-word; }
    .mine { align-self: flex-end; background: #2563eb; color: #fff; border-bottom-right-radius: 4px; }
    .theirs { align-self: flex-start; background: #1e293b; color: #e2e8f0; border: 1px solid #334155; border-bottom-left-radius: 4px; }
    .sender { font-size: 11px; font-weight: 700; margin-bottom: 4px; opacity: 0.85; }
    .time { font-size: 10px; opacity: 0.6; margin-top: 4px; text-align: right; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>${esc(safeName)}</h1>
      <p>Exported from Pulse Messenger on ${new Date().toLocaleString()} • ${messages.length} messages</p>
    </div>
    <div class="messages">
      ${bubblesHtml}
    </div>
  </div>
</body>
</html>`;
      const blob = new Blob([htmlContent], { type: "text/html;charset=utf-8" });
      triggerBlobDownload(blob, `pulse-chat-${cleanName}-${dateStr}.html`);
      return;
    }

    // Default: TXT
    const divider = "=".repeat(65);
    const subDivider = "-".repeat(65);
    const lines = [
      divider,
      "PULSE MESSENGER - CONVERSATION TRANSCRIPT",
      `Chat: ${String(safeName).replace(/^#/, "")} (${selectedChat.type === "room" ? "Group" : "Direct Message"})`,
      `Exported: ${new Date().toLocaleString()}`,
      `Total Messages: ${messages.length}`,
      divider,
      "",
    ];

    messages.forEach((msg) => {
      if (msg.isDeleted) return;
      const senderName = msg.senderId?.username || (authUser?._id && String(msg.senderId) === String(authUser._id) ? authUser?.username || "You" : "User");
      const d = new Date(msg.createdAt);
      const time = isNaN(d.getTime()) ? "unknown time" : d.toLocaleString();
      const editedTag = msg.isEdited ? " (edited)" : "";

      lines.push(`[${time}] ${senderName}${editedTag}:`);
      if (msg.decryptedText || msg.text) {
        const textContent = msg.decryptedText || (isEncryptedMessage(msg.text) ? "[Encrypted message]" : msg.text);
        lines.push(`  ${textContent}`);
      }
      if (msg.image) {
        lines.push(`  [Attachment: Image (${msg.image})]`);
      }
      if (msg.file) {
        lines.push(`  [Attachment: ${msg.file.name || "File"} (${formatFileSize(msg.file.size)})]`);
      }
      if (msg.audio) {
        lines.push(`  [Attachment: Voice Note (${msg.audioDuration ? Math.round(msg.audioDuration) + "s" : "Audio"})]`);
      }
      if (msg.reactions && msg.reactions.length > 0) {
        const reactionsSummary = msg.reactions.map((r) => `${r.emoji} (${r.username || "user"})`).join(", ");
        lines.push(`  Reactions: ${reactionsSummary}`);
      }
      lines.push("");
    });

    lines.push(subDivider);
    lines.push("End of conversation transcript - Pulse Messenger");
    lines.push(subDivider);

    const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
    triggerBlobDownload(blob, `pulse-chat-${cleanName}-${dateStr}.txt`);
  };

  const scrollToMessage = (msgId) => {
    const el = document.getElementById(`msg-${msgId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("ring-2", "ring-accent-primary", "rounded-2xl", "shadow-glow");
      setTimeout(() => { el.classList.remove("ring-2", "ring-accent-primary", "shadow-glow"); }, 2000);
    }
  };

  const handleDelete = (messageId) => setMessageToDelete(messageId);



  const effectiveTheme = getEffectiveChatTheme(selectedChat?.id);
  const isDarkTheme = theme !== "light";
  // activeUiThemeId keeps this component subscribed so same-scheme UI theme
  // switches (e.g. midnight -> abyss) repaint bubbles; the "default" chat
  // theme inherits live UI-theme bubble styles on every render.
  const themeStyles = resolveThemeStyles(effectiveTheme, isDarkTheme, activeUiThemeId);

  return (
    <div 
      data-keyboard-open={isKeyboardOpen ? "true" : "false"}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      style={{
        "--bubble-outgoing-gradient": themeStyles.bubbleOutgoingGradient,
        "--bubble-outgoing-text": themeStyles.bubbleOutgoingText,
        "--bubble-outgoing-subtext": themeStyles.bubbleOutgoingSubtext,
        "--bubble-outgoing-ticks": themeStyles.bubbleOutgoingTicks,
        "--bubble-incoming-surface": themeStyles.bubbleIncomingSurface,
        "--bubble-incoming-text": themeStyles.bubbleIncomingText,
        "--bubble-incoming-subtext": themeStyles.bubbleIncomingSubtext,
        "--bubble-incoming-ticks": themeStyles.bubbleIncomingTicks,
        "--chat-accent": themeStyles.accentColor || "rgb(var(--accent-primary-rgb))",
      }}
      className="h-full w-full flex flex-col overflow-hidden no-focus-scroll relative text-on-surface bg-transparent"
    >
      {/* 1. Dynamic Wallpaper Backdrop Layer (Custom Image or Gradient) */}
      {themeStyles.customWallpaperUrl ? (
        <div
          className="absolute inset-0 z-0 bg-cover bg-center pointer-events-none transition-opacity duration-300"
          style={{
            backgroundImage: `url(${themeStyles.customWallpaperUrl})`,
            opacity: themeStyles.wallpaperOpacity ?? 0.3,
          }}
        />
      ) : themeStyles.wallpaperGradient && themeStyles.wallpaperGradient !== "transparent" ? (
        <div
          className="absolute inset-0 z-0 pointer-events-none transition-opacity duration-300"
          style={{
            background: themeStyles.wallpaperGradient,
            opacity: 0.85,
          }}
        />
      ) : null}

      {/* 2. WhatsApp-style doodle wallpaper overlay */}
      {themeStyles.hasDoodles && (
        <div
          className="absolute inset-0 z-0 pointer-events-none opacity-[0.055] dark:opacity-[0.045] transition-opacity"
          style={{
            backgroundImage: `url("${themeStyles.doodleSvg || CHAT_DOODLE_SVG}")`,
            backgroundSize: "180px 180px",
          }}
        />
      )}
      {/* Liquid Glass Drag & Drop Overlay */}
      {isDraggingOver && (
        <div className="absolute inset-0 z-50 bg-accent-primary/10 backdrop-blur-xl border-2 border-dashed border-accent-primary rounded-3xl m-3 flex flex-col items-center justify-center animate-fadeIn pointer-events-none select-none">
          <div className="p-8 rounded-3xl bg-[var(--glass-heavy)] border border-[var(--glass-border)] shadow-glass flex flex-col items-center gap-4 animate-scaleIn text-center max-w-sm">
            <div className="w-16 h-16 rounded-2xl bg-accent-primary/20 text-accent-primary flex items-center justify-center shadow-inner">
              <UploadCloud size={34} className="animate-bounce" />
            </div>
            <div>
              <p className="font-semibold text-lg text-theme-main flex items-center justify-center gap-2">
                <span>Drop files to send</span>
                <Sparkles size={16} className="text-accent-primary animate-pulse" />
              </p>
              <p className="text-[13px] text-theme-muted mt-1">
                Images, PDFs, documents & voice notes
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-accent-primary bg-accent-primary/10 px-3 py-1 rounded-full font-medium">
              <span>Supports files up to 50MB</span>
            </div>
          </div>
        </div>
      )}
      {/* Redesigned Frosted Glass Chat Header */}
      <header
        className="flex items-center justify-between gap-2 px-2.5 sm:px-4 xl:px-5 pb-2.5 bg-[var(--glass-header)] backdrop-blur-2xl border-b border-[var(--glass-border)] shadow-[0_4px_20px_-8px_rgba(0,0,0,0.22)] z-30 flex-shrink-0 relative"
        style={{ paddingTop: "max(env(safe-area-inset-top, 0px), 10px)" }}
      >
        {isSearchOpen ? (
          <div className="flex items-center gap-2 w-full animate-fadeIn">
            <button
              type="button"
              onClick={() => {
                setIsSearchOpen(false);
                setSearchQuery("");
                setSearchMatchIndex(0);
              }}
              className="w-9 h-9 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] active:scale-95 transition-all shrink-0 cursor-pointer"
              title="Close search"
            >
              <span className="material-symbols-outlined text-[20px]">arrow_back</span>
            </button>
            <div className="flex-1 flex items-center bg-black/[0.04] dark:bg-white/[0.06] border border-[var(--glass-border)] focus-within:border-accent-primary/50 rounded-full px-3.5 py-1.5 gap-2 min-w-0 transition-colors">
              <Search size={14} className="text-theme-muted shrink-0" />
              <input
                type="text"
                placeholder="Search in conversation..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchMatchIndex(0);
                }}
                onKeyDown={handleSearchKeyDown}
                autoFocus
                className="bg-transparent text-[13px] text-theme-main placeholder:text-theme-muted/70 focus:outline-none flex-1 min-w-0"
              />
              {searchQuery && (
                <div className="flex items-center gap-1 shrink-0">
                  <span className="text-[10.5px] font-mono tabular-nums px-1.5 py-0.5 rounded-full bg-[var(--glass-hover)] text-theme-muted select-none">
                    {searchMatches.length > 0 ? `${searchMatchIndex + 1}/${searchMatches.length}` : "0"}
                  </span>
                  {searchMatches.length > 0 && (
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={handlePrevMatch}
                        className="p-1 rounded-full text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-colors cursor-pointer"
                        title="Previous match (Shift+Enter)"
                      >
                        <ChevronUp size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={handleNextMatch}
                        className="p-1 rounded-full text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-colors cursor-pointer"
                        title="Next match (Enter)"
                      >
                        <ChevronDown size={14} />
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setSearchMatchIndex(0);
                    }}
                    className="p-1 rounded-full text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-colors cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1">
              {onBack && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onBack();
                  }}
                  className="md:hidden w-9 h-9 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] flex-shrink-0 bouncy-icon cursor-pointer"
                  title="Back to conversations"
                >
                  <span className="material-symbols-outlined text-[20px]">arrow_back</span>
                </button>
              )}

              <div
                onClick={() => {
                  if (selectedChat.type === "room") setIsGroupInfoOpen(true);
                  else setContactInfoUserId(selectedChat.id);
                }}
                title={selectedChat.type === "room" ? "Group info" : "Contact info"}
                className="flex items-center gap-2.5 sm:gap-3 min-w-0 cursor-pointer group select-none py-0.5 pr-2 rounded-2xl hover:bg-[var(--glass-hover)] bouncy-card"
              >
                <div key={selectedChat.id} className="flex items-center gap-2.5 sm:gap-3 min-w-0 animate-header-flow">
                {selectedChat.type === "room" ? (
                  <div className="relative flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 rounded-2xl bg-gradient-to-br from-zinc-800 to-zinc-950 text-white dark:from-white dark:to-zinc-200 dark:text-zinc-900 font-bold shrink-0 shadow-sm ring-1 ring-black/10 dark:ring-white/20">
                    <span className="material-symbols-outlined text-[20px]">groups</span>
                  </div>
                ) : (
                  <div className="relative shrink-0 w-9 h-9 sm:w-10 sm:h-10">
                    <img
                      src={selectedChat.profilePic || selectedChat.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(selectedChat.name || selectedChat.username || "Chat")}&background=27272a&color=ffffff`}
                      alt={selectedChat.name || selectedChat.username || "Chat"}
                      className="w-full h-full rounded-full object-cover shadow-sm ring-1 ring-black/10 dark:ring-white/15 group-hover:scale-[1.03] transition-transform"
                    />
                    {isUserOnline && (
                      <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 sm:w-3.5 sm:h-3.5 rounded-full ring-2 ring-white dark:ring-[#121117] z-10 bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]" />
                    )}
                  </div>
                )}
                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h2 className="text-theme-main font-semibold truncate text-[15px] sm:text-[16px] leading-tight tracking-tight group-hover:text-accent-primary transition-colors">
                      {(selectedChat.name || selectedChat.username || "Chat").replace(/^#/, "")}
                    </h2>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] sm:text-[11.5px] leading-tight mt-0.5 truncate text-theme-muted">
                    {activeTypers.length > 0 ? (
                      <span className="text-emerald-500 dark:text-emerald-400 font-semibold inline-flex items-center gap-1 animate-fadeIn">
                        {selectedChat.type === "room" ? (
                          <span className="truncate">{activeTypers.join(", ")} {activeTypers.length === 1 ? "is" : "are"} typing</span>
                        ) : (
                          <span>typing</span>
                        )}
                        <span className="inline-flex items-center gap-0.5 shrink-0 ml-0.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-typing-dot-1" />
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-typing-dot-2" />
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-typing-dot-3" />
                        </span>
                      </span>
                    ) : selectedChat.type === "room" ? (
                      <span className="truncate">{selectedChat.members?.length || 1} members</span>
                    ) : isUserOnline ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />
                        <span>Active now</span>
                      </span>
                    ) : (
                      <span>Offline</span>
                    )}
                  </div>
                </div>
                </div>
              </div>
            </div>

            {/* Consolidated Floating Pill Action Dock */}
            <div className="flex items-center gap-0.5 p-1 rounded-full bg-black/[0.04] dark:bg-white/[0.05] border border-[var(--glass-border)] shrink-0">
              {!(
                selectedChat.type === "user" &&
                (selectedChat.id || selectedChat._id)?.toString() === (authUser?._id || authUser?.id)?.toString()
              ) && (
                <>
                  <button
                    onClick={() => handleStartCall("audio")}
                    className="w-8 h-8 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] bouncy-icon cursor-pointer"
                    title="Voice Call"
                    type="button"
                  >
                    <span className="material-symbols-outlined text-[18px]">call</span>
                  </button>
                  <button
                    onClick={() => handleStartCall("video")}
                    className="w-8 h-8 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] bouncy-icon cursor-pointer"
                    title="Video Call"
                    type="button"
                  >
                    <span className="material-symbols-outlined text-[18px]">videocam</span>
                  </button>
                </>
              )}
              <button
                onClick={() => setIsSearchOpen(true)}
                className="hidden sm:flex w-8 h-8 rounded-full items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] bouncy-icon cursor-pointer"
                title="Search in thread"
                type="button"
              >
                <span className="material-symbols-outlined text-[18px]">search</span>
              </button>
              <button
                onClick={() => setIsQuickNotesOpen(true)}
                className="hidden lg:flex w-8 h-8 rounded-full items-center justify-center text-amber-500/85 hover:text-amber-500 hover:bg-[var(--glass-hover)] bouncy-icon cursor-pointer"
                title="Scratchpad & Notes"
                type="button"
              >
                <StickyNote size={16} />
              </button>
              <button
                onClick={() => setIsTasksOpen(true)}
                className="hidden lg:flex w-8 h-8 rounded-full items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] bouncy-icon cursor-pointer"
                title="Tasks for this chat"
                type="button"
              >
                <span className="material-symbols-outlined text-[18px]">task_alt</span>
              </button>

          <div className="relative" ref={chatOptionsRef}>
            <button
              onClick={openChatOptions}
              className={`w-8 h-8 rounded-full flex items-center justify-center bouncy-icon cursor-pointer ${
                showChatOptions
                  ? "bg-accent-primary/15 text-accent-primary"
                  : "text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)]"
              }`}
              title="Thread details"
              type="button"
            >
              <span className="material-symbols-outlined text-[18px]">more_vert</span>
            </button>
            {showChatOptions && typeof document !== "undefined" && createPortal(
                <>
                  <div
                    className="fixed inset-0 z-[99998] bg-black/40 animate-backdropIn"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowChatOptions(false);
                    }}
                  />
                  <div
                    ref={chatOptionsMenuRef}
                    className="rounded-2xl bg-white dark:bg-[#0a1812] text-theme-main border border-black/10 dark:border-emerald-500/25 shadow-2xl py-1.5 animate-scaleIn smooth-gpu text-[13px] overflow-hidden"
                    style={{ ...chatOptionsStyle, backgroundColor: "var(--glass-heavy-opaque, #0a1812)" }}
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => e.stopPropagation()}
                    onTouchStart={(e) => e.stopPropagation()}
                  >
                  {selectedChat.type === "room" && (
                    <button
                      onClick={() => {
                        setIsGroupInfoOpen(true);
                        setShowChatOptions(false);
                      }}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors"
                    >
                      <Info size={14} className="text-accent-primary" /> Group Info
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setIsStarredOpen(true);
                      setShowChatOptions(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors"
                  >
                    <Star size={14} className="text-accent-primary" /> Starred Messages
                  </button>
                  <button
                    onClick={() => {
                      setIsSearchOpen(true);
                      setShowChatOptions(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors"
                  >
                    <Search size={14} className="text-theme-muted" /> Find in Chat
                  </button>
                  <button
                    onClick={() => {
                      setIsQuickNotesOpen(true);
                      setShowChatOptions(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors lg:hidden"
                  >
                    <StickyNote size={14} className="text-amber-500" /> Scratchpad & Notes
                  </button>
                  <button
                    onClick={() => {
                      setIsTasksOpen(true);
                      setShowChatOptions(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors lg:hidden"
                  >
                    <span className="material-symbols-outlined text-[15px] text-accent-primary">task_alt</span> Tasks
                  </button>

                  <div className="h-px bg-[var(--glass-border)] my-1" />

                  {/* Sound FX Toggle */}
                  <button
                    onClick={() => {
                      toggleSound();
                      setShowChatOptions(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center justify-between text-theme-main transition-colors"
                  >
                    <div className="flex items-center gap-2.5">
                      {soundMuted ? (
                        <VolumeX size={14} className="text-red-400" />
                      ) : (
                        <Volume2 size={14} className="text-accent-primary" />
                      )}
                      <span>{soundMuted ? "Unmute Sound FX" : "Mute Sound FX"}</span>
                    </div>
                    <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${soundMuted ? "bg-red-500/15 text-red-400" : "bg-accent-primary/15 text-accent-primary"}`}>
                      {soundMuted ? "Off" : "On"}
                    </span>
                  </button>

                  {/* Desktop Push Notifications */}
                  <button
                    onClick={() => {
                      handleToggleNotifications();
                      setShowChatOptions(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center justify-between text-theme-main transition-colors"
                  >
                    <div className="flex items-center gap-2.5">
                      {hasNotificationPermission ? (
                        <Bell size={14} className="text-accent-primary" />
                      ) : (
                        <BellOff size={14} className="text-theme-muted" />
                      )}
                      <span>Desktop Alerts</span>
                    </div>
                    <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${hasNotificationPermission ? "bg-status-online/15 text-status-online" : "bg-[var(--glass-hover)] text-theme-muted"}`}>
                      {hasNotificationPermission ? "Enabled" : "Off"}
                    </span>
                  </button>

                  {/* Chat Theme Option */}
                  <button
                    onClick={() => {
                      setIsChatThemeOpen(true);
                      setShowChatOptions(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors cursor-pointer"
                  >
                    <Palette size={14} className="text-accent-primary" /> Chat Theme
                  </button>

                  <button
                    onClick={async () => {
                      const success = await toggleArchiveChat(selectedChat.id);
                      if (success) {
                        setShowChatOptions(false);
                        onBack?.();
                      }
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors"
                  >
                    <span className="material-symbols-outlined text-[16px] text-accent-primary leading-none">archive</span> 
                    {archivedChats.includes((selectedChat.id)?.toString()) ? "Unarchive Chat" : "Archive Chat"}
                  </button>

                  {/* Scheduled Messages Option */}
                  <button
                    onClick={() => {
                      setIsScheduledOpen(true);
                      setShowChatOptions(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors"
                  >
                    <Clock size={14} className="text-accent-primary" /> Scheduled Messages
                  </button>

                  {/* Chat History Export */}
                  <div className="px-3.5 pt-2 pb-1 text-[10px] font-bold text-theme-muted uppercase tracking-wider">
                    Export Chat
                  </div>
                  <button
                    onClick={() => {
                      handleExportChat("html");
                      setShowChatOptions(false);
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2 text-theme-main hover:text-accent-primary transition-colors text-xs"
                  >
                    <DownloadCloud size={13} className="text-accent-primary" />
                    <span>Export Styled HTML</span>
                  </button>
                  <button
                    onClick={() => {
                      handleExportChat("json");
                      setShowChatOptions(false);
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2 text-theme-main hover:text-accent-primary transition-colors text-xs"
                  >
                    <FileCode size={13} className="text-cyan-400" />
                    <span>Export JSON Data</span>
                  </button>
                  <button
                    onClick={() => {
                      handleExportChat("txt");
                      setShowChatOptions(false);
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2 text-theme-main hover:text-accent-primary transition-colors text-xs"
                  >
                    <FileText size={13} className="text-zinc-400" />
                    <span>Export Plain Text (.txt)</span>
                  </button>

                  {pinnedMessages.length > 0 && (
                    <>
                      <div className="h-px bg-[var(--glass-border)] my-1" />
                      <button
                        onClick={() => {
                          scrollToMessage(pinnedMessages[0]._id);
                          setShowChatOptions(false);
                        }}
                        className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors"
                      >
                        <Pin size={14} className="text-accent-primary" /> Pinned ({pinnedMessages.length})
                      </button>
                    </>
                  )}
                </div>
              </>,
              document.body
            )}
          </div>
        </div>
        </>
      )}
      </header>

      {/* Active Group Call Banner */}
      {selectedChat.type === "room" &&
        activeGroupCalls?.[(selectedChat.id || selectedChat._id)?.toString()] &&
        (groupCallState === "idle" ||
          groupCallRoomId !== (selectedChat.id || selectedChat._id)?.toString()) && (
          <div className="mx-3 sm:mx-4 mt-2 px-3.5 py-2 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 backdrop-blur-xl flex items-center justify-between gap-2 animate-slideDown z-20">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
              <span className="text-xs font-semibold text-emerald-500 dark:text-emerald-300 truncate">
                Group call in progress ·{" "}
                {activeGroupCalls[(selectedChat.id || selectedChat._id)?.toString()].count}{" "}
                {activeGroupCalls[(selectedChat.id || selectedChat._id)?.toString()].count === 1
                  ? "person"
                  : "people"}
              </span>
            </div>
            <button
              type="button"
              onClick={() =>
                handleStartCall(
                  activeGroupCalls[(selectedChat.id || selectedChat._id)?.toString()].callType ||
                    "video"
                )
              }
              className="px-3 py-1 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-[11px] font-semibold bouncy-pill cursor-pointer shrink-0"
            >
              Join Call
            </button>
          </div>
        )}

      {/* Bulk Action Header for Selection Mode */}
      {isSelectionMode && (
        <div
          className="absolute top-0 left-0 right-0 z-50 flex items-center justify-between px-4 xl:px-6 py-3 bg-surface-container-highest backdrop-blur-xl border-b border-[var(--glass-border)] shadow-md animate-slideDown"
          style={{ paddingTop: "max(env(safe-area-inset-top, 0px), 12px)" }}
        >
          <div className="flex items-center gap-4">
            <button
              onClick={() => setSelectedMessageIds([])}
              className="p-1.5 rounded-full hover:bg-surface-container-high transition-colors"
              title="Cancel Selection"
            >
              <X size={20} className="text-on-surface" />
            </button>
            <span className="font-semibold text-on-surface">
              {selectedMessageIds.length} Selected
            </span>
          </div>
          <div className="flex items-center gap-1 sm:gap-2">
            {selectedMessages.length === 1 && selectedMessages[0] && (selectedMessages[0].decryptedText || selectedMessages[0].text) && (
              <button
                onClick={handleCopySelected}
                className="p-2 rounded-lg hover:bg-surface-container-high text-on-surface transition-colors flex items-center gap-2"
                title="Copy Text"
              >
                <Copy size={18} />
                <span className="hidden sm:inline text-sm font-medium">Copy</span>
              </button>
            )}
            <button
              onClick={handleStarSelected}
              className="p-2 rounded-lg hover:bg-surface-container-high text-on-surface transition-colors flex items-center gap-2"
              title="Star Selected"
            >
              <Star size={18} />
              <span className="hidden sm:inline text-sm font-medium">Star</span>
            </button>
            <button
              onClick={() => setBulkForwardMessages(selectedMessages)}
              className="p-2 rounded-lg hover:bg-surface-container-high text-on-surface transition-colors flex items-center gap-2"
              title="Forward Selected"
            >
              <Forward size={18} />
              <span className="hidden sm:inline text-sm font-medium">Forward</span>
            </button>
            <button
              onClick={async () => {
                // Delete all selected messages directly
                const ids = [...selectedMessageIds];
                setSelectedMessageIds([]);
                for (const id of ids) {
                  try { await deleteMessage(id); } catch {}
                }
              }}
              className="p-2 rounded-lg hover:bg-error/20 text-error transition-colors flex items-center gap-2"
              title="Delete Selected"
            >
              <Trash2 size={18} />
              <span className="hidden sm:inline text-sm font-medium">Delete</span>
            </button>
          </div>
        </div>
      )}

      {/* Announcements Banner (group admin broadcasts) */}
      {selectedChat?.type === "room" && announcements.length > 0 && (
        <div className="flex items-center justify-between px-4 xl:px-6 py-2 bg-amber-500/10 backdrop-blur-md border-b border-amber-500/25 z-20 animate-slideDown">
          <button
            type="button"
            onClick={() => setShowAnnouncementsOnly((v) => !v)}
            className="flex items-center gap-2 min-w-0 flex-1 text-left"
            title={showAnnouncementsOnly ? "Show all messages" : "Show announcements only"}
          >
            <span className="material-symbols-outlined text-base text-amber-500 shrink-0">campaign</span>
            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-500 font-mono text-[10px] uppercase font-bold shrink-0">
              {showAnnouncementsOnly ? "Showing" : "Announcements"}
            </span>
            <span className="text-xs text-on-surface-variant truncate">
              {announcements.length} announcement{announcements.length === 1 ? "" : "s"} — tap to {showAnnouncementsOnly ? "see everything" : "filter"}
            </span>
          </button>
        </div>
      )}

      {/* Sticky Pinned Message Banner (Stitch Specification) */}
      {currentPinned && (
        <div className="flex items-center justify-between px-4 xl:px-6 py-2 bg-surface-container-high/70 backdrop-blur-md border-b border-[var(--glass-border)] shadow-sm z-20 animate-slideDown">
          <div className="flex items-center gap-space-md min-w-0 flex-1">
            <div className="flex items-center justify-center w-6 h-6 rounded-full bg-amber-500/20 text-amber-400 shrink-0">
              <span className="material-symbols-outlined text-sm">push_pin</span>
            </div>
            <div className="flex items-center gap-space-sm min-w-0 flex-1 cursor-pointer" onClick={() => scrollToMessage(currentPinned._id)}>
              <span className="px-1.5 py-0.5 rounded bg-surface-container-highest text-amber-400 font-mono text-[10px] uppercase font-bold shrink-0">
                PINNED {pinnedMessages.length > 1 && `${pinnedIndex + 1}/${pinnedMessages.length}`}
              </span>
              <p className="text-xs text-on-surface-variant truncate">
                {getPinnedPreview(currentPinned, pinnedDecryptedText)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-space-xs shrink-0">
            {pinnedMessages.length > 1 && (
              <>
                <button
                  onClick={() => setPinnedIndex((p) => (p - 1 + pinnedMessages.length) % pinnedMessages.length)}
                  className="p-1 rounded text-outline hover:text-on-surface"
                  title="Previous pinned message"
                  type="button"
                >
                  <span className="material-symbols-outlined text-base">chevron_left</span>
                </button>
                <button
                  onClick={() => setPinnedIndex((p) => (p + 1) % pinnedMessages.length)}
                  className="p-1 rounded text-outline hover:text-on-surface"
                  title="Next pinned message"
                  type="button"
                >
                  <span className="material-symbols-outlined text-base">chevron_right</span>
                </button>
              </>
            )}
            <button
              onClick={() => togglePinMessage(currentPinned._id)}
              className="p-1 rounded text-outline hover:text-error transition-colors"
              title="Unpin from top"
              type="button"
            >
              <span className="material-symbols-outlined text-base">close</span>
            </button>
          </div>
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative w-full">
        {isMessagesLoading ? (
          <div className="flex-1 flex flex-col justify-end px-4 sm:px-6 md:px-8 py-6 gap-3 select-none">
            <div className="w-[54%] sm:w-[38%] h-12 rounded-[20px] rounded-bl-[6px] bg-black/[0.05] dark:bg-white/[0.06] animate-pulse" />
            <div className="self-end w-[48%] sm:w-[34%] h-10 rounded-[20px] rounded-br-[6px] bg-accent-primary/15 animate-pulse" />
            <div className="w-[62%] sm:w-[44%] h-14 rounded-[20px] rounded-bl-[6px] bg-black/[0.05] dark:bg-white/[0.06] animate-pulse" />
            <div className="flex items-center justify-center gap-2 pt-2 text-[11px] text-theme-muted">
              <Loader className="size-3.5 animate-spin text-accent-primary" />
              <span>Syncing messages...</span>
            </div>
          </div>
        ) : visibleMessages.length === 0 ? (
          <div key={selectedChat.id} className="flex-1 flex items-center justify-center px-5 py-8 select-none animate-conversation-flow">
            {searchQuery.trim() ? (
              <div className="px-5 py-4 rounded-2xl chat-date-pill backdrop-blur-xl text-center max-w-xs space-y-1.5 animate-fadeIn">
                <Search size={20} className="mx-auto text-theme-muted opacity-70" />
                <p className="text-[13px] font-semibold text-theme-main">No matching messages</p>
                <p className="text-[11px] text-theme-muted">Nothing matched &ldquo;{searchQuery}&rdquo;</p>
              </div>
            ) : (
              <div className="w-full max-w-sm rounded-3xl bg-[var(--glass-surface)] backdrop-blur-xl border border-[var(--glass-border)] p-5 sm:p-6 text-center shadow-glass space-y-4 animate-scaleIn">
                <div className="relative mx-auto w-14 h-14">
                  {selectedChat.type === "room" ? (
                    <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-zinc-800 to-zinc-950 text-white dark:from-white dark:to-zinc-200 dark:text-zinc-900 flex items-center justify-center shadow-md">
                      <span className="material-symbols-outlined text-[28px]">groups</span>
                    </div>
                  ) : (
                    <img
                      src={selectedChat.profilePic || selectedChat.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(selectedChat.name || selectedChat.username || "Chat")}&background=27272a&color=ffffff`}
                      alt={selectedChat.name || "Chat"}
                      className="w-14 h-14 rounded-full object-cover ring-2 ring-accent-primary/25 shadow-md"
                    />
                  )}
                </div>
                <div className="space-y-1">
                  <h3 className="text-[15px] font-bold text-theme-main truncate">
                    {(selectedChat.name || selectedChat.username || "Chat").replace(/^#/, "")}
                  </h3>
                  <p className="text-[11.5px] text-theme-muted leading-relaxed">
                    Say hello to start your end-to-end encrypted thread.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                  {["Hey! 👋", "How's it going?", "Got a minute?"].map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      onClick={() => sendMessage({ text: starter })}
                      className="px-3 py-1.5 rounded-full text-[11.5px] font-semibold bg-black/[0.05] hover:bg-accent-primary/15 text-theme-main hover:text-accent-primary dark:bg-white/[0.07] dark:hover:bg-accent-primary/20 border border-[var(--glass-border)] hover:border-accent-primary/40 bouncy-pill cursor-pointer"
                    >
                      {starter}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div
            ref={scrollerElementRef}
            onTouchStart={(e) => {
              isUserTouchScrollingRef.current = true;
              touchStartXRef.current = e.touches?.[0]?.clientX || 0;
              touchStartYRef.current = e.touches?.[0]?.clientY || 0;
            }}
            onTouchMove={(e) => {
              const currentX = e.touches?.[0]?.clientX || 0;
              const currentY = e.touches?.[0]?.clientY || 0;
              const dx = Math.abs(currentX - touchStartXRef.current);
              const dy = Math.abs(currentY - touchStartYRef.current);
              // Only dismiss the soft keyboard during a clear vertical scroll drag,
              // never during horizontal swipe-to-reply gestures.
              if (dy > 32 && dy > dx * 1.4) {
                const active = document.activeElement;
                if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) {
                  active.blur();
                }
              }
            }}
            onTouchEnd={() => {
              setTimeout(() => {
                isUserTouchScrollingRef.current = false;
              }, 200);
            }}
            onTouchCancel={() => {
              isUserTouchScrollingRef.current = false;
            }}
            onScroll={(e) => {
              handleScroll(e);
              if (openMenuMessageId && isUserTouchScrollingRef.current && Date.now() - menuOpenedAtRef.current > 400) {
                setOpenMenuMessageId(null);
                setMenuAnchor(null);
              }
            }}
            className="flex-1 w-full h-full overflow-y-auto overflow-x-hidden custom-scrollbar overscroll-contain flex flex-col relative select-text"
            style={{ overflowAnchor: "auto" }}
          >
            <div ref={messagesContainerRef} className="mt-auto flex flex-col w-full">
              <div key={selectedChat.id} className="flex flex-col w-full animate-conversation-flow">
                <ChatHeader />
                {hiddenEarlierCount > 0 && (
                  <div className="flex items-center justify-center py-2">
                    <button
                      type="button"
                      onClick={() => setVisibleCount((c) => c + MESSAGE_PAGE_SIZE)}
                      className="px-3.5 py-1.5 rounded-full chat-date-pill backdrop-blur-md text-[11px] font-semibold hover:text-accent-primary hover:border-accent-primary/40 transition-colors cursor-pointer"
                    >
                      Show earlier messages ({hiddenEarlierCount} more)
                    </button>
                  </div>
                )}
                <div className="flex flex-col min-h-0 w-full pb-3.5">
                {visibleMessages.map((message, index, currentList) => (
                  <MessageBubble
                    key={message._id || message.tempId || `${message.createdAt || index}-${index}`}
                    message={message}
                    index={index}
                    currentList={currentList}
                    authUser={authUser}
                    selectedChat={selectedChat}
                    searchQuery={searchQuery}
                    isMenuOpen={openMenuMessageId === message._id}
                    setOpenMenuMessageId={setOpenMenuMessageId}
                    setMenuAnchor={setMenuAnchor}
                    setFullReactionPickerMsgId={setFullReactionPickerMsgId}
                    reactToMessage={reactToMessage}
                    setReplyingTo={setReplyingTo}
                    toggleStarMessage={toggleStarMessage}
                    setEditingMessage={setEditingMessage}
                    deleteMessage={handleDelete}
                    forwardMessage={setForwardingMessage}
                    setRemindMessage={setRemindMessage}
                    onCreateTask={(message) => { setTaskPrefill(message); setIsTasksOpen(true); }}
                    togglePinMessage={togglePinMessage}
                    openMessageInfo={setInfoModalMessage}
                    setActiveImage={setActiveImage}
                    setDownloadingFileId={setDownloadingFileId}
                    downloadingFileId={downloadingFileId}
                    downloadFile={downloadFile}
                    scrollToMessage={scrollToMessage}
                    getMenuPositionStyle={getMenuPositionStyle}
                    isSelectionMode={isSelectionMode}
                    isSelected={selectedMessageIds.includes(message._id)}
                    toggleSelection={(id) => {
                      setSelectedMessageIds(prev => 
                        prev.includes(id) ? prev.filter(mid => mid !== id) : [...prev, id]
                      );
                    }}
                  />
                ))}
                {/* Real-time Incoming Typing Indicator Speech Bubble */}
                {activeTypers.length > 0 && (
                  <div className="flex items-end gap-2 px-3 sm:px-5 md:px-7 mt-2 mb-1 animate-messageIn select-none">
                    {selectedChat.type === "room" ? (
                      <div className="w-7 h-7 rounded-full bg-zinc-900 text-white dark:bg-white dark:text-black flex items-center justify-center text-[10px] font-bold shrink-0 shadow-sm border border-black/10 dark:border-white/10 mb-0.5">
                        {(activeTypers[0] || "U").slice(0, 2).toUpperCase()}
                      </div>
                    ) : (
                      <img
                        src={
                          selectedChat.profilePic ||
                          selectedChat.avatar ||
                          `https://ui-avatars.com/api/?name=${encodeURIComponent(selectedChat.name)}&background=27272a&color=ffffff`
                        }
                        alt={selectedChat.name}
                        className="w-7 h-7 rounded-full object-cover shadow-sm border border-black/10 dark:border-white/10 shrink-0 mb-0.5"
                      />
                    )}
                    <div className="flex flex-col items-start max-w-[80%]">
                      {selectedChat.type === "room" && (
                        <span className="text-[11px] font-semibold text-theme-muted ml-1 mb-0.5 truncate">
                          {activeTypers.join(", ")}
                        </span>
                      )}
                      <div
                        className="px-3.5 py-2.5 rounded-[20px] rounded-bl-[5px] shadow-sm flex items-center gap-1.5 backdrop-blur-xl border"
                        style={{
                          background: themeStyles.bubbleIncomingSurface,
                          color: themeStyles.bubbleIncomingText,
                          borderColor: "var(--bubble-incoming-border)",
                        }}
                      >
                        <span className="w-2 h-2 rounded-full bg-current opacity-70 animate-typing-dot-1" />
                        <span className="w-2 h-2 rounded-full bg-current opacity-70 animate-typing-dot-2" />
                        <span className="w-2 h-2 rounded-full bg-current opacity-70 animate-typing-dot-3" />
                      </div>
                    </div>
                  </div>
                )}
              </div>
              </div>
              {/* Scroll bottom sentinel with automatic hardware anchor */}
              <div ref={messagesEndRef} className="h-3 w-full shrink-0" style={{ overflowAnchor: "auto" }} />
            </div>
          </div>
        )}

        {/* Bottom fade scrim above the floating composer */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-6 composer-fade-scrim z-20" />

        {/* Floating Scroll-to-Bottom Button */}
        {showScrollBottomBtn && (
          <button
            type="button"
            onClick={() => scrollToBottom("smooth")}
            className="absolute right-3.5 sm:right-6 bottom-3.5 z-30 flex items-center justify-center w-10 h-10 rounded-full bg-[var(--glass-heavy-opaque)] text-theme-main shadow-2xl border border-[var(--glass-border)] hover:border-accent-primary/45 backdrop-blur-xl animate-scaleIn bouncy-icon cursor-pointer"
            title="Scroll to bottom"
          >
            <span className="material-symbols-outlined text-[20px]">arrow_downward</span>
            {unreadBelowCount > 0 && (
              <span className="absolute -top-1.5 -right-1 min-w-[19px] h-[19px] px-1 rounded-full bg-accent-primary text-black font-mono text-[9.5px] font-bold flex items-center justify-center shadow-md animate-badge-pop">
                {unreadBelowCount}
              </span>
            )}
          </button>
        )}
      </div>

      {/* Pending scheduled messages banner */}
      {scheduledMessages && scheduledMessages.length > 0 && (
        <div className="px-4 sm:px-5 py-1.5 flex items-center justify-between text-[11.5px] text-accent-primary bg-[var(--glass-surface)] backdrop-blur-xl border-t border-[var(--glass-border)] animate-composer-tray">
          <div className="flex items-center gap-2">
            <Clock size={13} className="text-accent-primary animate-pulse flex-shrink-0" />
            <span className="font-medium">
              {scheduledMessages.length} scheduled {scheduledMessages.length === 1 ? "message" : "messages"} pending
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIsScheduledOpen(true)}
            className="px-2.5 py-0.5 rounded-full bg-accent-primary/15 hover:bg-accent-primary/25 text-accent-primary text-[11px] font-semibold transition-all cursor-pointer"
          >
            View
          </button>
        </div>
      )}

      <MessageInput
        droppedFile={droppedFile}
        onClearDroppedFile={() => setDroppedFile(null)}
        isKeyboardOpen={isKeyboardOpen}
      />
      {activeImage && (
        <ImageModal
          imageUrl={activeImage}
          images={messages.filter(m => m.image && !m.isDeleted && !m.viewOnce).map(m => m.image)}
          initialIndex={messages.filter(m => m.image && !m.isDeleted && !m.viewOnce).findIndex(m => m.image === activeImage)}
          onClose={() => setActiveImage(null)}
        />
      )}

      {/* Delete confirmation */}
      {messageToDelete && typeof document !== "undefined" && createPortal(
        <div onClick={() => setMessageToDelete(null)} className="fixed inset-0 z-50 bg-[var(--modal-backdrop)] flex items-center justify-center p-4 animate-backdropIn">
          <div onClick={(e) => e.stopPropagation()} className="bg-[var(--glass-heavy-opaque)] border border-[var(--glass-border)] rounded-3xl p-6 max-w-sm w-full shadow-glass space-y-4 animate-scaleIn text-theme-main">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-red-500/15 text-red-500 flex items-center justify-center flex-shrink-0"><Trash2 size={18} /></div>
              <div>
                <h3 className="font-semibold text-[15px] text-theme-main">Delete message?</h3>
                <p className="text-[12px] text-theme-muted mt-1 leading-relaxed">This will delete the message for everyone.</p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-3">
              <button onClick={() => setMessageToDelete(null)} className="px-4 py-2 rounded-xl text-[12px] font-medium text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-colors">Cancel</button>
              <button onClick={async () => { const id = messageToDelete; setMessageToDelete(null); await deleteMessage(id); }}
                className="px-4 py-2 rounded-xl text-[12px] font-medium text-white bg-red-500 hover:bg-red-600 shadow-md transition-all active:scale-[0.97]">Delete</button>
            </div>
          </div>
        </div>,
        document.body
      )}

      <Suspense fallback={CHAT_MODAL_FALLBACK}>
        {forwardingMessage && <ForwardModal message={forwardingMessage} onClose={() => setForwardingMessage(null)} />}
        {bulkForwardMessages && (
          <ForwardModal
            messages={bulkForwardMessages}
            onClose={() => {
              setBulkForwardMessages(null);
              setSelectedMessageIds([]);
            }}
          />
        )}
        {isStarredOpen && <StarredDrawer onClose={() => setIsStarredOpen(false)} />}
        {isGroupInfoOpen && selectedChat.type === "room" && (
          <GroupInfoModal group={selectedChat} onClose={() => setIsGroupInfoOpen(false)} onSelectUser={(userChat) => setSelectedChat(userChat)} />
        )}
        {contactInfoUserId && selectedChat.type === "user" && (
          <ContactInfoModal userId={contactInfoUserId} onClose={() => setContactInfoUserId(null)} />
        )}
        {isScheduledOpen && <ScheduledMessagesModal isOpen={isScheduledOpen} onClose={() => setIsScheduledOpen(false)} />}
        {isChatThemeOpen && <ChatThemeModal isOpen={isChatThemeOpen} onClose={() => setIsChatThemeOpen(false)} />}
        {isThreadOpen && <ThreadDrawer onClose={() => closeThread()} />}
        {infoModalMessage && <MessageInfoModal message={infoModalMessage} onClose={() => setInfoModalMessage(null)} />}
        {remindMessage && <RemindModal message={remindMessage} onClose={() => setRemindMessage(null)} />}
        {isTasksOpen && (
          <TasksDrawer
            onClose={() => { setIsTasksOpen(false); setTaskPrefill(null); }}
            prefill={taskPrefill}
            onClearPrefill={() => setTaskPrefill(null)}
          />
        )}
      </Suspense>

      {/* Full Reaction Emoji Picker Modal */}
      {fullReactionPickerMsgId && typeof document !== "undefined" && createPortal(
        <div
          onClick={() => setFullReactionPickerMsgId(null)}
          className="fixed inset-0 z-50 bg-[var(--modal-backdrop)] flex items-center justify-center p-4 animate-backdropIn"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[340px] rounded-3xl shadow-2xl animate-scaleIn overflow-hidden border border-[var(--glass-border)] bg-[var(--glass-heavy-opaque)] text-theme-main"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--glass-border)] bg-[var(--glass-header)]">
              <span className="text-xs font-semibold text-theme-main">React with Any Emoji</span>
              <button
                type="button"
                onClick={() => setFullReactionPickerMsgId(null)}
                className="text-theme-muted hover:text-theme-main p-1 rounded-full hover:bg-[var(--glass-hover)] transition-colors"
              >
                <X size={15} />
              </button>
            </div>
            <div className="emoji-picker-container w-full overflow-hidden">
              <Suspense fallback={<div className="flex items-center justify-center h-[320px]"><Loader className="size-6 animate-spin text-theme-muted" /></div>}>
                <EmojiPicker
                  theme={theme === "dark" ? "dark" : "light"}
                  onEmojiClick={(emojiData) => {
                    reactToMessage(fullReactionPickerMsgId, emojiData.emoji);
                    setFullReactionPickerMsgId(null);
                  }}
                  autoFocusSearch={false}
                  searchPlaceHolder="Search all emojis..."
                  width="100%"
                  height={320}
                  lazyLoadEmojis={true}
                  previewConfig={{ showPreview: false }}
                  skinTonesDisabled={false}
                />
              </Suspense>
            </div>
          </div>
        </div>,
        document.body
      )}

      <QuickNotesDrawer
        isOpen={isQuickNotesOpen}
        onClose={() => setIsQuickNotesOpen(false)}
        onSendToChat={handleSendNoteToChat}
      />
    </div>
  );
};

export default memo(ChatPane);
