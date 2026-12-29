import { orderedMessages } from "../lib/messageSync";
import { useCompactLayout } from "../hooks/useCompactLayout";
import { useMobileKeyboard } from "../hooks/useMobileKeyboard";
import ThreadMenu from "./ThreadMenu";
import { prefersReducedMotion, scrollBehavior } from "../lib/motion";
import { ChevronLeft } from "lucide-react";
import PulseBackdrop from "./PulseBackdrop";
import MessageSheet from "./MessageSheet";
import { startTransition, useDeferredValue, useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo, memo, Suspense } from "react";
import { Virtuoso } from "react-virtuoso";
import { useChatStore } from "../store/useChatStore";
import { useAuthStore } from "../store/useAuthStore";
import { useThemeStore } from "../store/useThemeStore";
import { useCallStore } from "../store/useCallStore";
import { useGroupCallStore } from "../store/useGroupCallStore";
import ChatAvatar from "./ChatAvatar";
import EmojiSpan from "./EmojiSpan";
import MessageInput from "./MessageInput";
import { getAppleEmojiUrl } from "../lib/emoji";
import { lazyWithRetry, preloadLazyComponents } from "../lib/lazyWithRetry";
import { lazyPanel } from "./lazyPanel";
// Modals and secondary drawers are code-split to keep ChatPane initial mount fast and lean
const MediaViewer = lazyWithRetry(() => import("./MediaViewer"));
const SharedMediaDrawer = lazyPanel(() => import("./SharedMediaDrawer"));
const ForwardModal = lazyPanel(() => import("./ForwardModal"));
const TasksDrawer = lazyPanel(() => import("./TasksDrawer"));
const GroupInfoModal = lazyPanel(() => import("./GroupInfoModal"));
const ContactInfoModal = lazyPanel(() => import("./ContactInfoModal"));
const EmojiPicker = lazyWithRetry(() => import("emoji-picker-react"));
const QuickNotesDrawer = lazyPanel(() => import("./QuickNotesDrawer"));
const ScheduledMessagesModal = lazyPanel(() => import("./ScheduledMessagesModal"));
const ThreadDrawer = lazyPanel(() => import("./ThreadDrawer"));
const MessageInfoModal = lazyPanel(() => import("./MessageInfoModal"));
const RemindModal = lazyPanel(() => import("./RemindModal"));

const CHAT_LAZY_MODALS = [
  MediaViewer,
  SharedMediaDrawer,
  ForwardModal,
  TasksDrawer,
  GroupInfoModal,
  ContactInfoModal,
  QuickNotesDrawer,
  ScheduledMessagesModal,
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
  StickyNote, FileCode, FileText, Image as ImageIcon
} from "lucide-react";
import { resolveThemeStyles, CHAT_DOODLE_SVG } from "../lib/chatThemes";
import MessageBubble from "./MessageBubble";
import ChatLockGate from "./ChatLockGate";
import { isChatLockedAnywhere } from "../lib/chatLock";
import { useBackHandler } from "../lib/backNavigation";
import { downloadFile, triggerBlobDownload } from "../lib/download";
import { imageSnippet } from "../lib/attachments";
import { isEncryptedMessage } from "../lib/crypto";
import { decryptMessageDoc } from "../lib/chatStoreHelpers";
import { getVisibleMessageText, formatMediaNotificationLabel } from "../lib/e2eeV2";

const getPinnedPreview = (msg, fallbackDecryptedText) => {
  if (!msg) return "";
  if (msg.isDeleted || msg.text === "This message was deleted" || msg.decryptedText === "This message was deleted") {
    return "🚫 This message was deleted";
  }
  if (msg.poll?.options?.length > 0) return `📊 Poll: ${msg.poll.question || "Poll"}`;
  if (msg.audio) return "🎤 Voice Note";
  const isSticker = msg.isSticker || Boolean(msg.image && (msg.image.includes("/stickers/") || msg.image.includes("giphy-preview.gif") || msg.image.includes("sticker")));
  const visible = getVisibleMessageText(msg) || fallbackDecryptedText || "";
  if (isSticker && !visible.trim()) return "Sticker";
  if (msg.image) return visible || imageSnippet(msg);
  if (msg.file) return `📎️ ${msg.file.name || "Attachment"}`;
  if (msg.contact) return `👤 Contact: ${msg.contact.fullName || msg.contact.username || "Contact"}`;
  if (!visible && (msg.decryptedMedia || msg.encryptedMedia)) {
    return formatMediaNotificationLabel(msg.decryptedMedia || msg.encryptedMedia);
  }
  const text = visible || (isEncryptedMessage(msg.text) ? "🔒 Encrypted Message" : "");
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
const MESSAGE_TRIM_BATCH = 8;

// Leave a few rows beyond a desktop viewport. Recalculate on chat switch,
// never during keyboard motion.
const openingRowCount = compact => compact ? 18 :
  Math.min(32, Math.max(18, Math.ceil(window.innerHeight / 48) + 3));

const highlightMessage = (msgId) => {
  const el = document.getElementById(`msg-${msgId}`);
  if (el) {
    el.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
    el.classList.add("ring-2", "ring-accent-primary", "rounded-2xl", "shadow-glow");
    setTimeout(() => { el.classList.remove("ring-2", "ring-accent-primary", "shadow-glow"); }, 2000);
    return true;
  }
  return false;
};




const ChatHeader = memo(() => (
  <div className="pt-3.5 pb-1.5 px-4 flex flex-col items-center gap-2 select-none w-full">
    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full chat-date-pill text-[11px] font-medium max-w-md text-center">
      <span className="material-symbols-outlined text-[13px] text-accent-primary">lock</span>
      <span>1:1 and group messages and new media are end-to-end encrypted; channels, legacy history, and scheduled sends are not yet upgraded.</span>
    </div>
  </div>
));

const matchKey = (_, message) => message.tempId || message._id;
const searchParts = { Header: ChatHeader, Footer: () => <div data-thread-end /> };

// The result list has its own scroll position. Its rows can change size as
// media loads, and jumping across the list must not mount intervening rows.
function SearchResults({ matches, active, query, renderMessage }) {
  const list = useRef(null);
  useLayoutEffect(() => {
    // Every jump, including wrapping back to zero, must cancel the
    // virtualizer's pending size correction for the previous result.
    list.current?.scrollToIndex({ index: active, align: "center" });
  }, [active, query]);
  return (
    <Virtuoso ref={list} data-thread-scroll="" className="custom-scrollbar overscroll-contain"
      components={searchParts} data={matches} computeItemKey={matchKey}
      defaultItemHeight={78} increaseViewportBy={160}
      itemContent={(index, message) => (
        <div className="flex flex-col" aria-current={index === active ? "true" : undefined}>
          {renderMessage(message, index, matches)}
        </div>
      )}
    />
  );
}

const ChatPane = ({ onBack }) => {
  const theme = useThemeStore((s) => s.theme);

  useEffect(() => preloadLazyComponents(CHAT_LAZY_MODALS), []);
  // Selective subscriptions: each selector re-renders only when its own slice
  // changes. The previous whole-store subscription re-rendered this entire
  // pane (header, list, input) on every unrelated store write (tasks, events,
  // statuses, ...).
  const messages = useChatStore((s) => s.messages);
  const sendMessage = useChatStore((s) => s.sendMessage);
  const getMessages = useChatStore((s) => s.getMessages);
  const loadingHistory = useChatStore((s) => s.isMessagesLoading);
  // Clear the previous chat synchronously. Render the newly fetched rows at
  // interruptible priority so taps and IME events can run during a cold mount.
  // Once loaded, incoming and optimistic messages stay at normal priority.
  const isMessagesLoading = useDeferredValue(loadingHistory) || loadingHistory;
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
  const setIsStarredOpen = useChatStore((s) => s.setIsStarredOpen);
  const isGroupInfoOpen = useChatStore((s) => s.isGroupInfoOpen);
  const setIsGroupInfoOpen = useChatStore((s) => s.setIsGroupInfoOpen);
  const chatTypers = useChatStore(s => s.typingUsers[selectedChat?.id]);
  const soundMuted = useChatStore((s) => s.soundMuted);
  const toggleSound = useChatStore((s) => s.toggleSound);
  const setIsChatThemeOpen = useChatStore((s) => s.setIsChatThemeOpen);
  const effectiveTheme = useChatStore(s => s.getEffectiveChatTheme(selectedChat?.id));
  const themeStyles = useMemo(() => resolveThemeStyles(effectiveTheme, theme !== "light"), [effectiveTheme, theme]);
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
  const isUserOnline = useAuthStore(s => selectedChat?.type === "user" &&
    s.onlineUsers.includes((selectedChat.id || selectedChat._id)?.toString()));
  const startCall = useCallStore((s) => s.startCall);
  const activeGroupCalls = useGroupCallStore((s) => s.activeGroupCalls);
  const groupCallState = useGroupCallStore((s) => s.groupCallState);
  const groupCallRoomId = useGroupCallStore((s) => s.roomId);
  const [activeMedia, setActiveMedia] = useState(null);
  const [isSharedMediaOpen, setIsSharedMediaOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMatchIndex, setSearchMatchIndex] = useState(0);
  const searchInput = useRef(null);
  const clearSearch = useCallback(() => {
    if (searchInput.current) searchInput.current.value = "";
    setSearchQuery("");
    setSearchMatchIndex(0);
  }, []);
  const closeSearch = useCallback(() => {
    setIsSearchOpen(false);
    clearSearch();
  }, [clearSearch]);
  const compact = useCompactLayout();
  const mentionNames = useMemo(() => selectedChat?.type === "room"
    ? (selectedChat.members || []).map(member => member?.username).filter(Boolean)
    : [], [selectedChat]);
  const [visibleCount, setVisibleCount] = useState(() => openingRowCount(compact));
  const historyAnchor = useRef(null);
  const restoreScroll = useRef(false);
  const pendingJump = useRef(null);
  const currentHistory = useRef([]);
  const [fullReactionPickerMsgId, setFullReactionPickerMsgId] = useState(null);
  const [openMenuMessageId, setOpenMenuMessageId] = useState(null);
  const menuOpenedAtRef = useRef(0);
  const openMenuMessageIdRef = useRef(openMenuMessageId);

  const scrollerElementRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const messageStackRef = useRef(null);
  const isAtBottomRef = useRef(true);
  const [countWhenScrolledUp, setCountWhenScrolledUp] = useState(null);
  // Load on first use and keep the selected note when the drawer closes.
  const [isQuickNotesOpen, setIsQuickNotesOpen] = useState(null);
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
  const [hasNotificationPermission, setHasNotificationPermission] = useState(
    notificationManager.hasPermission()
  );
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [droppedFile, setDroppedFile] = useState(null);
  const clearDroppedFile = useCallback(() => setDroppedFile(null), []);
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
    await Promise.allSettled(targets.map((m) => toggleStarMessage(m._id)));
  };

  // Mobile Back Navigation handlers for ChatPane overlays
  useBackHandler(isSearchOpen, closeSearch, "chat-search-bar");
  useBackHandler(isSelectionMode, () => setSelectedMessageIds([]), "chat-selection-mode");


  const handleSendNoteToChat = (noteText) => {
    if (!noteText?.trim()) return;
    sendMessage({ text: noteText });
    setIsQuickNotesOpen(false);
  };

  // Keep typing status in the header so it never displaces the last row.
  const activeTypers = (chatTypers || []).filter(name => name && name !== authUser?.username);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return messages.filter((m) => {
      if (m.isDeleted) return false;
      const messageText = m.decryptedText || m.text || "";
      return messageText.toLowerCase().includes(q);
    });
  }, [messages, searchQuery]);
  const searching = Boolean(searchQuery.trim());
  const activeMatch = Math.min(searchMatchIndex, Math.max(0, searchMatches.length - 1));

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const previousThread = useRef(null);

  const isSelectedChatLocked = isChatLockedAnywhere(
    selectedChat?.id,
    authUser?.chatPreferences,
    unlockedChats
  );

  const displayedMessages = useMemo(() => {
    const sorted = orderedMessages(messages);
    if (showAnnouncementsOnly) return sorted.filter((m) => m.isAnnouncement && !m.isDeleted);
    return sorted;
  }, [messages, showAnnouncementsOnly]);

  // Keep the first mounted row stable while someone reads older messages.
  // Resume the rolling window when they return to the bottom.
  const pageEnd = Math.min(countWhenScrolledUp ?? Infinity, displayedMessages.length);
  const unreadBelowCount = displayedMessages.length - pageEnd;
  // Keep existing rows at the same coordinates on their composited layer.
  // Evicting the first row on every append repaints all the rows below it.
  const [windowEnd, setWindowEnd] = useState(0);
  const buffered = pageEnd - windowEnd;
  const resetWindow = !windowEnd || buffered < 0 || buffered >= MESSAGE_TRIM_BATCH * 2;
  if (resetWindow && windowEnd !== pageEnd) {
    setWindowEnd(pageEnd);
  }
  const stableEnd = resetWindow ? pageEnd : windowEnd;
  const hiddenEarlierCount = searchQuery.trim() ? 0 : Math.max(0, stableEnd - visibleCount);
  useEffect(() => {
    if (resetWindow) return;
    // Wait for the last bubble to settle, and never trim while reading.
    if (buffered < MESSAGE_TRIM_BATCH || countWhenScrolledUp !== null || searching) return;
    const timer = setTimeout(() => {
      if (isAtBottomRef.current && !openMenuMessageIdRef.current) setWindowEnd(pageEnd);
    }, 750);
    return () => clearTimeout(timer);
  }, [resetWindow, pageEnd, buffered, countWhenScrolledUp, searching]);
  const visibleMessages = useMemo(() => {
    if (searchQuery.trim()) return searchMatches;
    return hiddenEarlierCount ? displayedMessages.slice(hiddenEarlierCount) : displayedMessages;
  }, [searchQuery, searchMatches, displayedMessages, hiddenEarlierCount]);

  const scrollToBottom = useCallback((behavior = "instant") => {
    const el = scrollerElementRef.current;
    if (!el) return;
    const motion = behavior === "smooth" ? scrollBehavior() : "instant";
    const bottom = el.scrollHeight - el.clientHeight;
    const moving = motion === "smooth" && bottom - el.scrollTop > 24;
    el.scrollTo({ top: bottom, behavior: motion });
    // Leave the history window and jump button intact during the scroll.
    // handleScroll releases both at the bottom, even if the user pauses
    // or reverses the trip. Dropping rows here would shift the target.
    if (moving) return;
    isAtBottomRef.current = true;
    setCountWhenScrolledUp(null);
  }, []);

  const isUserTouchScrollingRef = useRef(false);
  const lastScrollTop = useRef(0);
  const geometry = useRef({ bottom: 0, height: 0 });
  const stackMotion = useRef(null);

  // Keep a specific bubble in place even when the earlier-messages button
  // disappears or the browser has already applied scroll anchoring.
  const showEarlier = (amount) => {
    const row = document.getElementById("msg-" + visibleMessages[0]?._id);
    if (row) historyAnchor.current = { row, top: row.getBoundingClientRect().top };
    setVisibleCount(count => count + amount);
  };

  useLayoutEffect(() => {
    currentHistory.current = displayedMessages;
    const anchor = historyAnchor.current;
    const viewport = scrollerElementRef.current;
    if (restoreScroll.current && viewport && !isAtBottomRef.current && !pendingJump.current) {
      viewport.scrollTop = lastScrollTop.current;
    }
    restoreScroll.current = searching;
    if (anchor && viewport && viewport.contains(anchor.row)) {
      viewport.scrollTop += anchor.row.getBoundingClientRect().top - anchor.top;
    }
    historyAnchor.current = null;
    if (pendingJump.current && !isMessagesLoading) {
      highlightMessage(pendingJump.current);
      pendingJump.current = null;
    }
  }, [visibleCount, displayedMessages, searching, isMessagesLoading]);

  const scrollToMessage = useCallback((id) => {
    if (highlightMessage(id)) return;
    const history = currentHistory.current;
    const index = history.findIndex(message => message._id === id);
    if (index < 0) return;
    // Growing the window also resizes the transcript. Stop bottom pinning
    // before its observer can cancel the jump to the newly mounted row.
    isAtBottomRef.current = false;
    setCountWhenScrolledUp(history.length);
    pendingJump.current = id;
    clearSearch();
    setVisibleCount(count => Math.max(count, history.length - index + 4));
  }, [clearSearch]);

  // Expand near the top only once scrolling settles. Adding DOM above the
  // viewport during a fling interrupts native momentum on Android WebView.
  const historyTimer = useRef(null);
  const historyGesture = useRef(false);
  useEffect(() => () => clearTimeout(historyTimer.current),
    [selectedChat?.id, visibleCount, searchQuery]);

  const handleScroll = () => {
    const el = scrollerElementRef.current;
    if (!el) return;
    const top = el.scrollTop;
    let atBottom = geometry.current.bottom - top <= 24;
    // Native textarea sizing can clamp scrollTop between two draft heights
    // before ResizeObserver runs. Leave the pin and the previous height
    // intact for that callback unless the reader is scrolling away.
    if (isAtBottomRef.current !== atBottom) {
      const height = el.clientHeight;
      if (isAtBottomRef.current && height !== geometry.current.height &&
          !isUserTouchScrollingRef.current && !historyGesture.current) return;
      // Trimming older rows after a jump can also clamp the scroll position.
      atBottom = el.scrollHeight - height - top <= 24;
    }
    if (isUserTouchScrollingRef.current) historyGesture.current = top < lastScrollTop.current;
    lastScrollTop.current = top;
    clearTimeout(historyTimer.current);
    if (!atBottom && top < 320 && hiddenEarlierCount && visibleCount < MESSAGE_PAGE_SIZE && historyGesture.current) {
      historyTimer.current = setTimeout(() => {
        historyGesture.current = false;
        if (el.isConnected && el.scrollTop < 320) showEarlier(Math.min(8, MESSAGE_PAGE_SIZE - visibleCount));
      }, 125);
    } else if (atBottom) {
      historyGesture.current = false;
    }
    if (isAtBottomRef.current === atBottom) return;
    isAtBottomRef.current = atBottom;
    // Let WebView paint the scroll before rendering the jump control.
    startTransition(() => setCountWhenScrolledUp(atBottom ? null : displayedMessages.length));
  };

  // Start from the visible position even if another message arrives, the
  // composer wraps, or a reply banner opens before the previous move ends.
  const shiftStack = useCallback((delta, duration) => {
    const stack = messageStackRef.current;
    if (!stack?.animate || !delta || prefersReducedMotion()) return;
    const running = stackMotion.current;
    const transform = running && getComputedStyle(stack).transform;
    const carry = transform && transform !== "none" ? new DOMMatrixReadOnly(transform).m42 : 0;
    const distance = delta + carry;
    running?.cancel();
    if (Math.abs(distance) < 1) return;
    // Clip inside the scroll area. Its parent follows the Android keyboard.
    const animation = stack.animate([
      { transform: `translateY(${distance}px)` }, { transform: "none" },
    ], { duration, easing: "cubic-bezier(.22,.74,.24,1)" });
    stackMotion.current = animation;
    animation.onfinish = animation.oncancel = () => {
      if (stackMotion.current === animation) stackMotion.current = null;
    };
  }, []);

  // Read the final size before scrolling. A rolling window can shrink as a
  // long oldest row leaves it. Its clamped scroll event must see the new bottom.
  const syncBottom = useCallback(() => {
    const viewport = scrollerElementRef.current;
    if (!viewport) return;
    const height = viewport.clientHeight;
    const bottom = viewport.scrollHeight - height;
    geometry.current = { bottom, height };
    if (openMenuMessageIdRef.current || !isAtBottomRef.current) return;
    if (bottom - viewport.scrollTop > 1) viewport.scrollTop = bottom;
  }, []);

  const paneRef = useMobileKeyboard(isSelectedChatLocked, themeStyles, isAtBottomRef, syncBottom);
  const threadVisible = !searching && !isSelectedChatLocked && !isMessagesLoading && visibleMessages.length > 0;
  useLayoutEffect(() => {
    const viewport = scrollerElementRef.current;
    const content = messagesContainerRef.current;
    if (!viewport || !content) return;
    // Establish the initial position before the first paint or gesture.
    // The first observer delivery can arrive after a reader scrolls up.
    syncBottom();
    const dock = paneRef.current?.querySelector(":scope > .composer-dock-wrapper");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const stop = () => stackMotion.current?.cancel();
    reduced.addEventListener("change", stop);
    let dockHeight;
    const observer = new ResizeObserver(() => {
      const previousHeight = geometry.current.height;
      const previousDock = dockHeight;
      dockHeight = dock?.offsetHeight;
      syncBottom();
      // A dock resize takes space from the thread. A viewport resize is
      // handled by the keyboard instead, never add a second slide to it.
      const delta = previousHeight - geometry.current.height;
      if (previousDock && delta && Math.abs(dockHeight - previousDock - delta) <= 1 &&
          isAtBottomRef.current && !openMenuMessageIdRef.current) {
        shiftStack(delta, 165);
      }
    });
    observer.observe(viewport);
    observer.observe(content);
    return () => {
      observer.disconnect();
      reduced.removeEventListener("change", stop);
      stop();
      stackMotion.current = null;
    };
  }, [selectedChat?.id, threadVisible, syncBottom, shiftStack, paneRef]);

  useLayoutEffect(() => {
    const previous = previousThread.current;
    // While A is being confirmed, B can already be the last visible send.
    // Use the same order as the rendered list, including pending messages.
    const latest = displayedMessages.at(-1);
    const chatId = selectedChat?.id;
    if (!threadVisible || !chatId || !latest) {
      previousThread.current = null;
      return;
    }
    previousThread.current = { chatId, count: displayedMessages.length, lastId: latest._id };
    if (previous?.chatId !== chatId) return;
    // A confirmation replaces the pending ID without appending another row.
    if (displayedMessages.length <= previous.count || previous.lastId === latest._id) return;

    const mine = latest.isOptimistic || (latest.senderId?._id ?? latest.senderId) === authUser?._id;
    if (mine) {
      // Make room for the outgoing row once, before paint. Animating the
      // entire history here also moves every already-visible text glyph.
      // The new bubble owns the send animation, even during rapid sends.
      stackMotion.current?.cancel();
      stackMotion.current = null;
      if (isAtBottomRef.current) syncBottom();
      else scrollToBottom("smooth");
      return;
    }
    const appended = displayedMessages.at(-2)?._id === previous.lastId;
    if (appended && isAtBottomRef.current && !openMenuMessageIdRef.current) {
      const stack = messageStackRef.current;
      const before = document.getElementById("msg-" + previous.lastId);
      const after = document.getElementById("msg-" + latest._id);
      const oldHeight = geometry.current.height;
      if (!stack?.animate || !oldHeight || !stack.contains(before) || !stack.contains(after) || prefersReducedMotion()) {
        syncBottom();
        return;
      }
      // The top row may have been discarded as the new message arrived.
      after.querySelector('[data-bubble="in"]')?.classList.add("animate-incoming-glide");
      const added = after.getBoundingClientRect().bottom - before.getBoundingClientRect().bottom;
      syncBottom();
      shiftStack(added + oldHeight - geometry.current.height, 185);
    }
  }, [displayedMessages, threadVisible, selectedChat?.id, authUser?._id, scrollToBottom, syncBottom, shiftStack]);

  // Explicit navigation (e.g. a reminder), independent of socket delivery.
  useEffect(() => {
    const handleScrollReq = () => {
      scrollToBottom("smooth");
    };
    window.addEventListener("pulse:scroll-to-bottom", handleScrollReq);
    return () => window.removeEventListener("pulse:scroll-to-bottom", handleScrollReq);
  }, [scrollToBottom]);

  useEffect(() => {
    if (!selectedChat || isSelectedChatLocked) return;
    if (loadedChatIdRef.current !== selectedChat.id) {
      loadedChatIdRef.current = selectedChat.id;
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
      setActiveMedia(null);
      setVisibleCount(openingRowCount(compact));
      setCountWhenScrolledUp(null);
      historyAnchor.current = null;
      historyGesture.current = false;
      pendingJump.current = null;
      isAtBottomRef.current = true;
      closeSearch();
      setContactInfoUserId(null);
      setOpenMenuMessageId(null);
      setFullReactionPickerMsgId(null);
      setIsDraggingOver(false);
      setSelectedMessageIds([]);
      dragCounterRef.current = 0;
    }
  }, [selectedChat?.id, compact, closeSearch]);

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
      decryptMessageDoc(currentPinned, authUser?._id)
        .then((decMsg) => {
          if (active) setPinnedDecryptedText(decMsg?.decryptedText || "🔒 Encrypted Message");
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
  if (isSelectedChatLocked) {
    return (
      <div className="h-full w-full flex flex-col overflow-hidden relative text-on-surface bg-transparent">
        <div
          className="flex items-center gap-2.5 px-3 sm:px-4 py-2.5 bg-[var(--glass-header)] backdrop-blur-2xl border-b border-[var(--glass-border)] z-30 flex-shrink-0"
          style={{ paddingTop: "max(env(safe-area-inset-top, 0px), 10px)" }}
        >
          {onBack && (
            <button type="button"
              onClick={onBack}
              className="md:hidden p-1.5 text-zinc-500 hover:text-zinc-900 rounded-xl hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/10 flex-shrink-0 transition-colors"
              aria-label="Back to conversations" title="Back to conversations"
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
    setSearchMatchIndex((activeMatch + 1) % searchMatches.length);
  };

  const handlePrevMatch = () => {
    if (searchMatches.length === 0) return;
    setSearchMatchIndex((activeMatch - 1 + searchMatches.length) % searchMatches.length);
  };

  const handleSearchKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) {
        handlePrevMatch();
      } else {
        handleNextMatch();
      }
    } else if (e.key === "Escape") {
      closeSearch();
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
          const text = getVisibleMessageText(m) || (isEncryptedMessage(m.text) ? "[Encrypted message]" : "");
          let mediaHtml = "";
          if (m.image && /^(https?:|data:image\/)/i.test(String(m.image))) {
            mediaHtml += `<div style="margin-top:6px;"><img src="${esc(m.image)}" alt="${esc(m.caption || "Shared image")}" style="max-width:280px;border-radius:12px;display:block;" /></div>`;
          }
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
        const textContent = getVisibleMessageText(msg) || (isEncryptedMessage(msg.text) ? "[Encrypted message]" : "");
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

  const renderMessage = (message, index, currentList) => (
    <MessageBubble
      compact={compact}
      mentionNames={mentionNames}
      key={message.tempId || message._id || `${message.createdAt || index}-${index}`}
      message={message}
      prevMessage={currentList[index - 1]}
      nextMessage={currentList[index + 1]}
      authUser={authUser}
      selectedChat={selectedChat}
      searchQuery={searchQuery}
      isMenuOpen={openMenuMessageId === message._id}
      setOpenMenuMessageId={setOpenMenuMessageId}
      setFullReactionPickerMsgId={setFullReactionPickerMsgId}
      reactToMessage={reactToMessage}
      setReplyingTo={setReplyingTo}
      toggleStarMessage={toggleStarMessage}
      setEditingMessage={setEditingMessage}
      deleteMessage={setMessageToDelete}
      forwardMessage={setForwardingMessage}
      setRemindMessage={setRemindMessage}
      onCreateTask={(message) => { setTaskPrefill(message); setIsTasksOpen(true); }}
      togglePinMessage={togglePinMessage}
      openMessageInfo={setInfoModalMessage}
      setActiveMedia={setActiveMedia}
      setDownloadingFileId={setDownloadingFileId}
      downloadingFileId={downloadingFileId}
      downloadFile={downloadFile}
      scrollToMessage={scrollToMessage}
      isSelectionMode={isSelectionMode}
      isSelected={selectedMessageIds.includes(message._id)}
      toggleSelection={(id) => {
        setSelectedMessageIds(prev =>
          prev.includes(id) ? prev.filter(mid => mid !== id) : [...prev, id]
        );
      }}
    />
  );

  const isSavedMessages = selectedChat.type === "user" &&
    (selectedChat.id || selectedChat._id)?.toString() === (authUser?._id || authUser?.id)?.toString();
  const conversationAvatar = (
    <ChatAvatar name={selectedChat.name || selectedChat.username}
      src={isSavedMessages ? null : selectedChat.profilePic || selectedChat.avatar}
      icon={selectedChat.type === "room" ? (selectedChat.isChannel ? "campaign" : "groups") :
        isSavedMessages ? "bookmark" : undefined} />
  );

  return (
    <div 
      data-conversation={themeStyles.id}
      data-wallpaper={themeStyles.customWallpaperUrl ? "" : undefined}
      data-chat-pane=""
      ref={paneRef}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      // Default conversations inherit live CSS values, including edits within the same preset.
      style={themeStyles.id === "default" ? undefined : {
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
          data-chat-wallpaper=""
          className="absolute inset-0 z-0 bg-cover bg-center pointer-events-none transition-opacity duration-300"
          style={{
            backgroundImage: `url(${themeStyles.customWallpaperUrl})`,
            opacity: themeStyles.wallpaperOpacity ?? 0.3,
          }}
        />
      ) : themeStyles.wallpaperGradient && themeStyles.wallpaperGradient !== "transparent" ? (
        <div
          data-chat-wallpaper=""
          className="absolute inset-0 z-0 pointer-events-none transition-opacity duration-300"
          style={{
            background: themeStyles.wallpaperGradient,
            opacity: 0.85,
          }}
        />
      ) : null}

      {/* Keep artwork selected for individual chats. */}
      {themeStyles.id === "default" && !themeStyles.customWallpaperUrl ? (
        <PulseBackdrop />
      ) : themeStyles.hasDoodles && (
        <div
          className="chat-wallpaper absolute inset-0 z-0 pointer-events-none opacity-[0.055] dark:opacity-[0.045] transition-opacity"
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
        className="thread-head flex items-center justify-between gap-2 px-2.5 sm:px-4 xl:px-5 pb-2.5 bg-[var(--glass-header)] backdrop-blur-2xl border-b border-[var(--glass-border)] shadow-[0_4px_20px_-8px_rgba(0,0,0,0.22)] z-30 flex-shrink-0 relative"
        style={{ paddingTop: "max(env(safe-area-inset-top, 0px), 10px)" }}
      >
        {isSearchOpen ? (
          <div className="flex items-center gap-2 w-full animate-fadeIn">
            <button
              type="button"
              onClick={closeSearch}
              className="w-9 h-9 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] active:scale-95 transition-[background-color,border-color,color,opacity,transform] shrink-0 cursor-pointer"
              title="Close search"
             aria-label="Close search">
              <span className="material-symbols-outlined text-[20px]">arrow_back</span>
            </button>
            <div className="flex-1 flex items-center bg-black/[0.04] dark:bg-white/[0.06] border border-[var(--glass-border)] focus-within:border-accent-primary/50 rounded-full px-3.5 py-1.5 gap-2 min-w-0 transition-colors">
              <Search size={14} className="text-theme-muted shrink-0" />
              <input
                type="text"
                placeholder="Search in conversation..."
                ref={searchInput}
                onChange={(e) => {
                  const value = e.target.value;
                  startTransition(() => {
                    setSearchQuery(value);
                    setSearchMatchIndex(0);
                  });
                }}
                onKeyDown={handleSearchKeyDown}
                autoFocus
                className="bg-transparent text-[13px] text-theme-main placeholder:text-theme-muted/70 focus:outline-none flex-1 min-w-0"
              />
              {searchQuery && (
                <div className="flex items-center gap-1 shrink-0">
                  <span className="text-[10.5px] font-mono tabular-nums px-1.5 py-0.5 rounded-full bg-[var(--glass-hover)] text-theme-muted select-none">
                    {searchMatches.length > 0 ? `${activeMatch + 1}/${searchMatches.length}` : "0"}
                  </span>
                  {searchMatches.length > 0 && (
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={handlePrevMatch}
                        className="p-1 rounded-full text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-colors cursor-pointer"
                        title="Previous match (Shift+Enter)"
                       aria-label="Previous match (Shift+Enter)">
                        <ChevronUp size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={handleNextMatch}
                        className="p-1 rounded-full text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-colors cursor-pointer"
                        title="Next match (Enter)"
                       aria-label="Next match (Enter)">
                        <ChevronDown size={14} />
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    aria-label="Clear conversation search"
                    onClick={clearSearch}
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
            <div className="thread-person flex items-center min-w-0">
              {onBack && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onBack();
                  }}
                  className="md:hidden w-9 h-9 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] flex-shrink-0 bouncy-icon cursor-pointer"
                  aria-label="Back to conversations" title="Back to conversations"
                >
                  <ChevronLeft aria-hidden="true" size={26} />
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
                <div className="thread-avatar relative shrink-0 w-10 h-10">
                  {conversationAvatar}
                </div>
                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h2 className="text-theme-main font-semibold truncate text-[15px] sm:text-[16px] leading-tight tracking-tight group-hover:text-accent-primary transition-colors">
                      {(selectedChat.name || selectedChat.username || "Chat").replace(/^#/, "")}
                    </h2>
                  </div>
                  <div className="thread-status flex items-center gap-1.5 text-[11px] sm:text-[11.5px] leading-tight mt-0.5 min-w-0 max-w-full text-theme-muted">
                    {activeTypers.length > 0 ? (
                      <span className="text-emerald-500 dark:text-emerald-400 font-semibold inline-flex items-center gap-1 min-w-0 max-w-full py-[3px] -my-[3px] animate-fadeIn">
                        {selectedChat.type === "room" ? (
                          <span className="inline-flex items-center min-w-0 max-w-full">
                            <span className="truncate min-w-0">{activeTypers.join(", ")}</span>
                            <span className="shrink-0 whitespace-pre"> {activeTypers.length === 1 ? "is" : "are"} typing</span>
                          </span>
                        ) : (
                          <span className="shrink-0">typing</span>
                        )}
                        <span className="inline-flex items-center gap-0.5 shrink-0 ml-0.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-typing-dot-1" />
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-typing-dot-2" />
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-typing-dot-3" />
                        </span>
                      </span>
                    ) : selectedChat.type === "room" ? (
                      <span className="truncate">{selectedChat.members?.length || 1} members</span>
                    ) : isSavedMessages ? (
                      <span>Private notes</span>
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
            <div className="thread-actions flex items-center gap-0.5 p-1 rounded-full bg-black/[0.04] dark:bg-white/[0.05] border border-[var(--glass-border)] shrink-0">
              {!isSavedMessages && (
                <>
                  <button
                    onClick={() => handleStartCall("audio")}
                    className="w-8 h-8 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] bouncy-icon cursor-pointer"
                    aria-label="Voice Call" title="Voice Call"
                    type="button"
                  >
                    <span className="material-symbols-outlined text-[18px]">call</span>
                  </button>
                  <button
                    onClick={() => handleStartCall("video")}
                    className="w-8 h-8 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] bouncy-icon cursor-pointer"
                    aria-label="Video Call" title="Video Call"
                    type="button"
                  >
                    <span className="material-symbols-outlined text-[18px]">videocam</span>
                  </button>
                </>
              )}
              <button
                onClick={() => setIsSearchOpen(true)}
                className="hidden sm:flex w-8 h-8 rounded-full items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] bouncy-icon cursor-pointer"
                aria-label="Search in thread" title="Search in thread"
                type="button"
              >
                <span className="material-symbols-outlined text-[18px]">search</span>
              </button>
              <button
                onClick={() => setIsQuickNotesOpen(true)}
                className="hidden lg:flex w-8 h-8 rounded-full items-center justify-center text-amber-500/85 hover:text-amber-500 hover:bg-[var(--glass-hover)] bouncy-icon cursor-pointer"
                title="Scratchpad & Notes"
                type="button"
               aria-label="Scratchpad & Notes">
                <StickyNote size={16} />
              </button>
              <button
                onClick={() => setIsTasksOpen(true)}
                className="hidden lg:flex w-8 h-8 rounded-full items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] bouncy-icon cursor-pointer"
                title="Tasks for this chat"
                type="button"
               aria-label="Tasks for this chat">
                <span className="material-symbols-outlined text-[18px]">task_alt</span>
              </button>

          <ThreadMenu key={selectedChat.id}>
            {closeMenu => (
              <>
                {selectedChat.type === "room" && (
                  <button type="button"
                    onClick={() => {
                      setIsGroupInfoOpen(true);
                      closeMenu();
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors"
                  >
                    <Info size={14} className="text-accent-primary" /> Group Info
                  </button>
                )}
                <button type="button"
                  onClick={() => {
                    setIsStarredOpen(true);
                    closeMenu();
                  }}
                  className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors"
                >
                  <Star size={14} className="text-accent-primary" /> Starred Messages
                </button>
                <button type="button"
                  onClick={() => {
                    setIsSharedMediaOpen(true);
                    closeMenu();
                  }}
                  className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors cursor-pointer"
                >
                  <ImageIcon size={14} className="text-accent-primary" /> Media, Docs &amp; Links
                </button>
                <button type="button"
                  onClick={() => {
                    setIsSearchOpen(true);
                    closeMenu();
                  }}
                  className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors"
                >
                  <Search size={14} className="text-theme-muted" /> Find in Chat
                </button>
                <button type="button"
                  onClick={() => {
                    setIsQuickNotesOpen(true);
                    closeMenu();
                  }}
                  className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors lg:hidden"
                >
                  <StickyNote size={14} className="text-amber-500" /> Scratchpad & Notes
                </button>
                <button type="button"
                  onClick={() => {
                    setIsTasksOpen(true);
                    closeMenu();
                  }}
                  className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors lg:hidden"
                >
                  <span className="material-symbols-outlined text-[15px] text-accent-primary">task_alt</span> Tasks
                </button>

                <div className="h-px bg-[var(--glass-border)] my-1" />

                {/* Sound FX Toggle */}
                <button type="button"
                  onClick={() => {
                    toggleSound();
                    closeMenu();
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
                <button type="button"
                  onClick={() => {
                    handleToggleNotifications();
                    closeMenu();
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
                <button type="button"
                  onClick={() => {
                    setIsChatThemeOpen(true);
                    closeMenu();
                  }}
                  className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors cursor-pointer"
                >
                  <Palette size={14} className="text-accent-primary" /> Chat Theme
                </button>

                <button type="button"
                  onClick={async () => {
                    const success = await toggleArchiveChat(selectedChat.id);
                    if (success) {
                      closeMenu();
                      onBack?.();
                    }
                  }}
                  className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors"
                >
                  <span className="material-symbols-outlined text-[16px] text-accent-primary leading-none">archive</span>
                  {archivedChats.includes((selectedChat.id)?.toString()) ? "Unarchive Chat" : "Archive Chat"}
                </button>

                {/* Scheduled Messages Option */}
                <button type="button"
                  onClick={() => {
                    setIsScheduledOpen(true);
                    closeMenu();
                  }}
                  className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors"
                >
                  <Clock size={14} className="text-accent-primary" /> Scheduled Messages
                </button>

                {/* Chat History Export */}
                <div className="px-3.5 pt-2 pb-1 text-[10px] font-bold text-theme-muted uppercase tracking-wider">
                  Export Chat
                </div>
                <button type="button"
                  onClick={() => {
                    handleExportChat("html");
                    closeMenu();
                  }}
                  className="w-full px-3.5 py-2 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2 text-theme-main hover:text-accent-primary transition-colors text-xs"
                >
                  <DownloadCloud size={13} className="text-accent-primary" />
                  <span>Export Styled HTML</span>
                </button>
                <button type="button"
                  onClick={() => {
                    handleExportChat("json");
                    closeMenu();
                  }}
                  className="w-full px-3.5 py-2 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2 text-theme-main hover:text-accent-primary transition-colors text-xs"
                >
                  <FileCode size={13} className="text-accent-primary" />
                  <span>Export JSON Data</span>
                </button>
                <button type="button"
                  onClick={() => {
                    handleExportChat("txt");
                    closeMenu();
                  }}
                  className="w-full px-3.5 py-2 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2 text-theme-main hover:text-accent-primary transition-colors text-xs"
                >
                  <FileText size={13} className="text-zinc-400" />
                  <span>Export Plain Text (.txt)</span>
                </button>

                {pinnedMessages.length > 0 && (
                  <>
                    <div className="h-px bg-[var(--glass-border)] my-1" />
                    <button type="button"
                      onClick={() => {
                        scrollToMessage(pinnedMessages[0]._id);
                        closeMenu();
                      }}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--glass-hover)] flex items-center gap-2.5 text-theme-main hover:text-accent-primary transition-colors"
                    >
                      <Pin size={14} className="text-accent-primary" /> Pinned ({pinnedMessages.length})
                    </button>
                  </>
                )}
              </>
            )}
          </ThreadMenu>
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
            <button type="button"
              onClick={() => setSelectedMessageIds([])}
              className="p-1.5 rounded-full hover:bg-surface-container-high transition-colors"
              title="Cancel Selection"
             aria-label="Cancel Selection">
              <X size={20} className="text-on-surface" />
            </button>
            <span className="font-semibold text-on-surface">
              {selectedMessageIds.length} Selected
            </span>
          </div>
          <div className="flex items-center gap-1 sm:gap-2">
            {selectedMessages.length === 1 && selectedMessages[0] && (selectedMessages[0].decryptedText || selectedMessages[0].text) && (
              <button type="button"
                onClick={handleCopySelected}
                className="p-2 rounded-lg hover:bg-surface-container-high text-on-surface transition-colors flex items-center gap-2"
                title="Copy Text">
                <Copy size={18} />
                <span className="hidden sm:inline text-sm font-medium">Copy</span>
              </button>
            )}
            <button type="button"
              onClick={handleStarSelected}
              className="p-2 rounded-lg hover:bg-surface-container-high text-on-surface transition-colors flex items-center gap-2"
              title="Star Selected">
              <Star size={18} />
              <span className="hidden sm:inline text-sm font-medium">Star</span>
            </button>
            <button type="button"
              onClick={() => setBulkForwardMessages(selectedMessages)}
              className="p-2 rounded-lg hover:bg-surface-container-high text-on-surface transition-colors flex items-center gap-2"
              title="Forward Selected"
             aria-label="Forward Selected">
              <Forward size={18} />
              <span className="hidden sm:inline text-sm font-medium">Forward</span>
            </button>
            <button type="button"
              onClick={async () => {
                // Delete all selected messages directly
                const ids = [...selectedMessageIds];
                setSelectedMessageIds([]);
                await Promise.allSettled(ids.map((id) => deleteMessage(id)));
              }}
              className="p-2 rounded-lg hover:bg-error/20 text-error transition-colors flex items-center gap-2"
              title="Delete Selected"
             aria-label="Delete Selected">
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
           aria-label={showAnnouncementsOnly ? "Show all messages" : "Show announcements only"}>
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
                <EmojiSpan text={getPinnedPreview(currentPinned, pinnedDecryptedText)} />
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
                 aria-label="Previous pinned message">
                  <span className="material-symbols-outlined text-base">chevron_left</span>
                </button>
                <button
                  onClick={() => setPinnedIndex((p) => (p + 1) % pinnedMessages.length)}
                  className="p-1 rounded text-outline hover:text-on-surface"
                  title="Next pinned message"
                  type="button"
                 aria-label="Next pinned message">
                  <span className="material-symbols-outlined text-base">chevron_right</span>
                </button>
              </>
            )}
            <button
              onClick={() => togglePinMessage(currentPinned._id)}
              className="p-1 rounded text-outline hover:text-error transition-colors"
              title="Unpin from top"
              type="button"
             aria-label="Unpin from top">
              <span className="material-symbols-outlined text-base">close</span>
            </button>
          </div>
        </div>
      )}

      {/* Messages */}
      <div className="thread-transcript flex-1 min-h-0 flex flex-col overflow-hidden relative w-full" data-empty={messages.length === 0}>
        {isMessagesLoading ? (
          <div role="status" className="thread-loading flex-1 flex flex-col justify-end px-4 sm:px-6 md:px-8 py-6 gap-3 select-none">
            <div className="w-[54%] sm:w-[38%] h-12 rounded-[20px] rounded-bl-[6px] bg-black/[0.05] dark:bg-white/[0.06] animate-pulse" />
            <div className="self-end w-[48%] sm:w-[34%] h-10 rounded-[20px] rounded-br-[6px] bg-accent-primary/15 animate-pulse" />
            <div className="w-[62%] sm:w-[44%] h-14 rounded-[20px] rounded-bl-[6px] bg-black/[0.05] dark:bg-white/[0.06] animate-pulse" />
            <div className="flex items-center justify-center gap-2 pt-2 text-[11px] text-theme-muted">
              <Loader className="size-3.5 animate-spin text-accent-primary" />
              <span>Syncing messages...</span>
            </div>
          </div>
        ) : visibleMessages.length === 0 ? (
          <div key={selectedChat.id} className="flex-1 flex overflow-y-auto items-start justify-center px-5 py-4 sm:py-8 select-none animate-conversation-flow">
            {searchQuery.trim() ? (
              <div className="my-auto px-5 py-4 rounded-2xl chat-date-pill backdrop-blur-xl text-center max-w-xs space-y-1.5 animate-fadeIn">
                <Search size={20} className="mx-auto text-theme-muted opacity-70" />
                <p className="text-[13px] font-semibold text-theme-main">No matching messages</p>
                <p className="text-[11px] text-theme-muted">Nothing matched &ldquo;{searchQuery}&rdquo;</p>
              </div>
            ) : (
              <div className="empty-thread my-auto w-full max-w-sm rounded-3xl bg-[var(--glass-surface)] backdrop-blur-xl border border-[var(--glass-border)] p-5 sm:p-6 text-center shadow-glass space-y-4 animate-scaleIn">
                <div className="mx-auto w-14 h-14 text-xl">{conversationAvatar}</div>
                <div className="space-y-1">
                  <h3 className="text-[15px] font-bold text-theme-main truncate">
                    {(selectedChat.name || selectedChat.username || "Chat").replace(/^#/, "")}
                  </h3>
                  <p className="text-[11.5px] text-theme-muted leading-relaxed">
                    {isSavedMessages ? "Keep notes, links and files here for later." : "Say hello to start the conversation."}
                  </p>
                </div>
                {!isSavedMessages && <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                  {["Hey! 👋", "How's it going?", "Got a minute?"].map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      onClick={() => sendMessage({ text: starter })}
                      className="px-3 py-1.5 rounded-full text-[11.5px] font-semibold bg-black/[0.05] hover:bg-accent-primary/15 text-theme-main hover:text-accent-primary dark:bg-white/[0.07] dark:hover:bg-accent-primary/20 border border-[var(--glass-border)] hover:border-accent-primary/40 bouncy-pill cursor-pointer"
                    >
                      <EmojiSpan text={starter} />
                    </button>
                  ))}
                </div>}
              </div>
            )}
          </div>
        ) : searching ? (
          <SearchResults matches={searchMatches} active={activeMatch} query={searchQuery} renderMessage={renderMessage} />
        ) : (
          <div
            ref={scrollerElementRef}
            onWheel={(event) => { historyGesture.current = event.deltaY < 0; }}
            onTouchStart={(e) => {
              clearTimeout(historyTimer.current);
              isUserTouchScrollingRef.current = true;
              lastScrollTop.current = e.currentTarget.scrollTop;
            }}
            onTouchEnd={() => { isUserTouchScrollingRef.current = false; }}
            onTouchCancel={() => { isUserTouchScrollingRef.current = false; }}
            onScroll={(e) => {
              handleScroll(e);
              if (openMenuMessageId && isUserTouchScrollingRef.current && Date.now() - menuOpenedAtRef.current > 400) {
                setOpenMenuMessageId(null);
              }
            }}
            data-thread-scroll
            data-extended-history={visibleMessages.length > MESSAGE_PAGE_SIZE || undefined}
            className="flex-1 w-full h-full overflow-y-auto overflow-x-hidden custom-scrollbar overscroll-contain flex flex-col relative select-text"
            // Don't let an equal-height row replacement pull the bottom
            // away from the viewport. Keep native anchoring for readers.
            style={{ overflowAnchor: countWhenScrolledUp === null ? "none" : "auto" }}
          >
            <div ref={messagesContainerRef} className="mt-auto flex flex-col w-full shrink-0 overflow-clip">
              <div key={selectedChat.id} ref={messageStackRef} data-message-stack="" className="flex flex-col w-full">
                <ChatHeader />
                {hiddenEarlierCount > 0 && (
                  <div className="flex items-center justify-center py-2">
                    <button
                      type="button"
                      onClick={() => showEarlier(MESSAGE_PAGE_SIZE)}
                      className="px-3.5 py-1.5 rounded-full chat-date-pill text-[11px] font-semibold hover:text-accent-primary hover:border-accent-primary/40 transition-colors cursor-pointer"
                    >
                      Show earlier messages ({hiddenEarlierCount} more)
                    </button>
                  </div>
                )}
                <div className="flex flex-col min-h-0 w-full pb-3.5">
                  {visibleMessages.map(renderMessage)}
              </div>
              </div>
              {/* Scroll bottom sentinel with automatic hardware anchor */}
              <div data-thread-end className="w-full shrink-0" style={{ overflowAnchor: "auto" }} />
            </div>
          </div>
        )}

        {/* Bottom fade scrim above the floating composer */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-6 composer-fade-scrim z-20" />

        {/* Floating Scroll-to-Bottom Button */}
        {!searching && countWhenScrolledUp !== null && (
          <button
            type="button"
            onClick={() => scrollToBottom("smooth")}
            className="absolute right-3.5 sm:right-6 bottom-3.5 z-30 flex items-center justify-center w-10 h-10 rounded-full bg-[var(--glass-heavy-opaque)] text-theme-main shadow-2xl border border-[var(--glass-border)] hover:border-accent-primary/45 md:backdrop-blur-xl animate-scaleIn bouncy-icon cursor-pointer"
            title="Scroll to bottom"
           aria-label="Scroll to bottom">
            <span className="material-symbols-outlined text-[20px]">arrow_downward</span>
            {unreadBelowCount > 0 && (
              <span className="absolute -top-1.5 -right-1 min-w-[19px] h-[19px] px-1 rounded-full bg-[var(--mobile-action)] text-white font-mono text-[9.5px] font-bold flex items-center justify-center shadow-md animate-badge-pop">
                {unreadBelowCount}
              </span>
            )}
          </button>
        )}
      </div>

      {/* Pending scheduled messages banner */}
      {scheduledMessages && scheduledMessages.length > 0 && (
        <div data-scheduled-banner="" className="relative z-20 px-4 sm:px-5 py-1.5 flex items-center justify-between text-[11.5px] text-accent-primary bg-[var(--glass-surface)] backdrop-blur-xl border-t border-[var(--glass-border)] animate-composer-tray">
          <div className="flex items-center gap-2">
            <Clock size={13} className="text-accent-primary animate-pulse flex-shrink-0" />
            <span className="font-medium">
              {scheduledMessages.length} scheduled {scheduledMessages.length === 1 ? "message" : "messages"} pending
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIsScheduledOpen(true)}
            className="px-2.5 py-0.5 rounded-full bg-accent-primary/15 hover:bg-accent-primary/25 text-accent-primary text-[11px] font-semibold transition-[background-color,border-color,color,opacity,transform] cursor-pointer"
          >
            View
          </button>
        </div>
      )}

      <MessageInput
        droppedFile={droppedFile}
        onClearDroppedFile={clearDroppedFile}
      />

      {messageToDelete && (
        <MessageSheet title="Delete message?" onClose={() => setMessageToDelete(null)}>
          <div className="message-delete">
            <p>{messageToDelete.mine ? "Choose who the message will be removed for." : "This only removes the message from your chat."}</p>
            {messageToDelete.mine && <button type="button" onClick={() => {
              setMessageToDelete(null);
              deleteMessage(messageToDelete.id);
            }}>Delete for everyone</button>}
            <button type="button" onClick={() => {
              setMessageToDelete(null);
              useChatStore.getState().hideMessage(messageToDelete.id);
            }}>Delete for me</button>
            <button type="button" onClick={() => setMessageToDelete(null)}>Cancel</button>
          </div>
        </MessageSheet>
      )}

      <Suspense fallback={CHAT_MODAL_FALLBACK}>
        {activeMedia && (
          <MediaViewer
            selected={activeMedia}
            messages={displayedMessages}
            chat={selectedChat}
            onClose={() => setActiveMedia(null)}
          />
        )}
        {isSharedMediaOpen && (
          <SharedMediaDrawer
            chat={selectedChat}
            messages={displayedMessages}
            onOpenMedia={(msg) => setActiveMedia(msg)}
            onJumpToMessage={(id) => scrollToMessage(id)}
            onClose={() => setIsSharedMediaOpen(false)}
          />
        )}
        {isQuickNotesOpen !== null && (
          <QuickNotesDrawer
            isOpen={isQuickNotesOpen}
            onClose={() => setIsQuickNotesOpen(false)}
            onSendToChat={handleSendNoteToChat}
          />
        )}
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
        {isGroupInfoOpen && selectedChat.type === "room" && (
          <GroupInfoModal group={selectedChat} onClose={() => setIsGroupInfoOpen(false)} onSelectUser={(userChat) => setSelectedChat(userChat)} />
        )}
        {contactInfoUserId && selectedChat.type === "user" && (
          <ContactInfoModal userId={contactInfoUserId} onClose={() => setContactInfoUserId(null)} />
        )}
        {isScheduledOpen && <ScheduledMessagesModal isOpen={isScheduledOpen} onClose={() => setIsScheduledOpen(false)} />}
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
      {fullReactionPickerMsgId && (
        <MessageSheet title="React to message" onClose={() => setFullReactionPickerMsgId(null)}>
            <div className="emoji-picker-container w-full overflow-hidden">
              <Suspense fallback={<div className="flex items-center justify-center h-[320px]"><Loader className="size-6 animate-spin text-theme-muted" /></div>}>
                <EmojiPicker
                  theme={theme === "dark" ? "dark" : "light"}
                  emojiStyle="apple"
                  getEmojiUrl={getAppleEmojiUrl}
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
        </MessageSheet>
      )}
    </div>
  );
};

export default memo(ChatPane);
