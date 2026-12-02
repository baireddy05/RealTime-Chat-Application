import { memo, useEffect, useState, useRef, useMemo, useCallback, Suspense } from "react";
import { Capacitor } from "@capacitor/core";
import { Ticket, X, Image as ImageIcon, Video, Send, Loader } from "lucide-react";
import { createPortal } from "react-dom";
import { useChatStore } from "../store/useChatStore";
import { useAuthStore } from "../store/useAuthStore";
import { useFriendStore } from "../store/useFriendStore";
import { useCallStore } from "../store/useCallStore";
import { axiosInstance } from "../lib/axios";
import { lazyWithRetry, preloadLazyComponents } from "../lib/lazyWithRetry";
const CreateGroupModal = lazyWithRetry(() => import("./CreateGroupModal"));
const LabelsManagerModal = lazyWithRetry(() => import("./LabelsManagerModal"));
const ChannelsModal = lazyWithRetry(() => import("./ChannelsModal"));

const SIDEBAR_LAZY_MODALS = [CreateGroupModal, LabelsManagerModal, ChannelsModal];
const SIDEBAR_SUSPENSE_FALLBACK = (
  <div className="fixed inset-0 z-50 bg-[var(--modal-backdrop)] animate-backdropIn" />
);
import MessageTicks from "./MessageTicks";
import { soundManager, CHAT_TONES } from "../lib/sound";
import { isChatLocked, isChatLockedAnywhere, setChatLocked, hasChatPin } from "../lib/chatLock";
import { isStickerUrl, imageSnippet } from "../lib/attachments";
import { isEncryptedMessage } from "../lib/crypto";
import { useBackHandler } from "../lib/backNavigation";
import { triggerHaptic } from "../lib/haptics";
import { useAppUpdateStore } from "../lib/appUpdater";
import { useSlidingIndicator } from "../hooks/useSlidingIndicator";
import {
  describeCallLog,
  formatCallDuration,
  formatCallTimestamp,
  matchesCallFilter,
} from "../lib/callHistoryUtils";

const SidebarVersionLabel = () => {
  const nativeVersion = useAppUpdateStore((s) => s.nativeVersion);
  const nativeBuild = useAppUpdateStore((s) => s.nativeBuild);
  const otaVersion = useAppUpdateStore((s) => s.otaVersion);
  return (
    <>
      Pulse v{otaVersion || nativeVersion} (Build {nativeBuild})
    </>
  );
};

const STATUS_BG_COLORS = [
  "bg-gradient-to-tr from-sky-500 to-indigo-600",
  "bg-gradient-to-tr from-violet-500 to-fuchsia-600",
  "bg-gradient-to-tr from-emerald-400 to-teal-600",
  "bg-gradient-to-tr from-amber-400 to-orange-500",
  "bg-gradient-to-tr from-cyan-500 to-blue-600",
];

const ChatLabelDots = memo(({ chatId }) => {
  const labels = useChatStore((s) => s.labels);
  const chatLabels = useChatStore((s) => s.chatLabels);
  const ids = chatLabels[chatId] || [];
  if (ids.length === 0) return null;
  return (
    <span className="flex items-center gap-0.5 shrink-0">
      {ids.slice(0, 3).map((id) => {
        const label = (labels || []).find((l) => l._id === id);
        if (!label) return null;
        return (
          <span key={id} title={label.name} className="w-2 h-2 rounded-full" style={{ background: label.color }} />
        );
      })}
    </span>
  );
});

const formatTimeRelative = (dateStr) => {
  if (!dateStr) return "";
  const date = new Date(dateStr);
  const time = date.getTime();
  if (isNaN(time)) return "";
  const now = new Date();
  const diffMs = now - date;
  if (isNaN(diffMs)) return "";
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins}m`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h`;
  if (diffHours < 48) return "Yesterday";
  try {
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  } catch {
    return "";
  }
};

const getMessageSnippet = (msg) => {
  if (!msg) return "";
  if (msg.isDeleted || msg.text === "This message was deleted" || msg.decryptedText === "This message was deleted") {
    return "🚫 This message was deleted";
  }
  if (msg.poll?.question) return `📊 ${msg.poll.question}`;
  if (msg.videoNote) return "🎥 Video note";
  if (msg.audio) return "🎤 Voice note";
  if (msg.image) {
    const stickerOnly = msg.isSticker || isStickerUrl(msg.image);
    if (stickerOnly && (!msg.text || !msg.text.trim())) return "Sticker";
    return imageSnippet(msg);
  }
  if (msg.file) return `📎️ ${msg.file.name || "Attachment"}`;
  if (msg.location) return `📍 ${msg.location.label || "Location"}`;
  if (msg.contact) return `👤 Contact: ${msg.contact.fullName || msg.contact.username || msg.contact.name || "Shared Contact"}`;

  const text = msg.decryptedText || msg.text || "";
  if (isEncryptedMessage(text)) {
    return "Message";
  }
  return text;
};

// Snippet around the match for unified message search results
const getSearchSnippet = (msg, query) => {
  const text = msg.decryptedText || (!isEncryptedMessage(msg.text) ? msg.text : "") || "";
  if (text) {
    const q = (query || "").trim().toLowerCase();
    const idx = q ? text.toLowerCase().indexOf(q) : 0;
    const start = Math.max(0, idx - 30);
    return (start > 0 ? "…" : "") + text.slice(start, start + 110) + (text.length > start + 110 ? "…" : "");
  }
  if (msg.image) return imageSnippet(msg);
  if (msg.audio) return "🎤 Voice note";
  if (msg.file) return `📎️ ${msg.file.name || "File"}`;
  return "Message";
};

const getResultChatName = (msg, rooms) => {
  if (msg.roomId) {
    const rid = (msg.roomId?._id || msg.roomId)?.toString();
    const room = (rooms || []).find((r) => (r._id || r.id)?.toString() === rid);
    return room?.name?.replace(/^#/, "") || msg.roomId?.name?.replace(/^#/, "") || "Group";
  }
  return msg.senderId?.username || "Direct message";
};

const MOBILE_TABS = ["chats", "updates", "groups", "calls"];

const Sidebar = ({
  onChatSelect,
  onOpenProfile,
  onOpenSetStatus,
  onOpenAddFriend,
  onOpenCreateGroup,
  onOpenJoinGroup,
  onOpenBroadcast,
  onOpenCalls,
  onOpenStatus,
  onViewStatus,
  onOpenStarred,
  onPreloadModals,
  handleInstallPWA,
  logout,
}) => {
  // Selective subscriptions: this list never reads `messages`, so it must not
  // re-render on every incoming message. Whole-store subscription did that.
  const rooms = useChatStore((s) => s.rooms);
  const users = useChatStore((s) => s.users);
  const getRooms = useChatStore((s) => s.getRooms);
  const channels = useChatStore((s) => s.channels);
  const getChannels = useChatStore((s) => s.getChannels);
  const selectedChat = useChatStore((s) => s.selectedChat);
  const setSelectedChat = useChatStore((s) => s.setSelectedChat);
  const unreadCounts = useChatStore((s) => s.unreadCounts);
  const lastMessages = useChatStore((s) => s.lastMessages);
  const setIsSettingsOpen = useChatStore((s) => s.setIsSettingsOpen);
  const typingUsers = useChatStore((s) => s.typingUsers);
  const drafts = useChatStore((s) => s.drafts);
  const archivedChats = useChatStore((s) => s.archivedChats);
  const labels = useChatStore((s) => s.labels);
  const chatLabels = useChatStore((s) => s.chatLabels);
  const getLabels = useChatStore((s) => s.getLabels);
  const setChatLabels = useChatStore((s) => s.setChatLabels);
  const toggleArchiveChat = useChatStore((s) => s.toggleArchiveChat);
  const togglePinChat = useChatStore((s) => s.togglePinChat);
  const setChatTone = useChatStore((s) => s.setChatTone);
  const setChatLockedRemote = useChatStore((s) => s.setChatLockedRemote);
  const markMessagesAsRead = useChatStore((s) => s.markMessagesAsRead);
  const setIsGroupInfoOpen = useChatStore((s) => s.setIsGroupInfoOpen);
  const globalSearchResults = useChatStore((s) => s.globalSearchResults);
  const isGlobalSearchLoading = useChatStore((s) => s.isGlobalSearchLoading);
  const searchMessages = useChatStore((s) => s.searchMessages);
  const clearGlobalSearch = useChatStore((s) => s.clearGlobalSearch);
  const jumpToMessage = useChatStore((s) => s.jumpToMessage);

  const authUser = useAuthStore((s) => s.authUser);
  const onlineUsers = useAuthStore((s) => s.onlineUsers);
  const socket = useAuthStore((s) => s.socket);
  const friends = useFriendStore((s) => s.friends);
  const incomingRequests = useFriendStore((s) => s.incomingRequests);
  const outgoingRequests = useFriendStore((s) => s.outgoingRequests);
  const searchResults = useFriendStore((s) => s.searchResults);
  const getFriends = useFriendStore((s) => s.getFriends);
  const getFriendRequests = useFriendStore((s) => s.getFriendRequests);
  const searchUsers = useFriendStore((s) => s.searchUsers);
  const sendFriendRequest = useFriendStore((s) => s.sendFriendRequest);
  const acceptFriendRequest = useFriendStore((s) => s.acceptFriendRequest);
  const rejectFriendRequest = useFriendStore((s) => s.rejectFriendRequest);
  const subscribeToFriendEvents = useFriendStore((s) => s.subscribeToFriendEvents);
  const unsubscribeFromFriendEvents = useFriendStore((s) => s.unsubscribeFromFriendEvents);
  const blockUser = useFriendStore((s) => s.blockUser);
  const reportUser = useFriendStore((s) => s.reportUser);
  const blockedUsers = useFriendStore((s) => s.blockedUsers);
  const getBlockedUsers = useFriendStore((s) => s.getBlockedUsers);
  const networkStatuses = useChatStore((s) => s.networkStatuses);

  // Users with stories I haven't opened yet (for presence rings)
  const [storyTick, setStoryTick] = useState(0);
  useEffect(() => {
    const bump = () => setStoryTick((t) => t + 1);
    window.addEventListener("pulse:story-viewed", bump);
    return () => window.removeEventListener("pulse:story-viewed", bump);
  }, []);
  const unviewedStoryUsers = useMemo(() => {
    let viewed = [];
    try {
      viewed = JSON.parse(localStorage.getItem("viewedStories") || "[]");
    } catch {}
    const viewedSet = new Set(viewed);
    const ids = new Set();
    (networkStatuses || []).forEach((p) => {
      if ((p.stories || []).some((s) => !viewedSet.has(s.id))) ids.add(p.id?.toString());
    });
    return ids;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [networkStatuses, storyTick]);
  const unlockedChats = useChatStore((s) => s.unlockedChats);
  const relockChat = useChatStore((s) => s.relockChat);

  const [activeFilter, setActiveFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [actionLoadingId, setActionLoadingId] = useState(null);
  const [isLocalCreateGroupOpen, setIsLocalCreateGroupOpen] = useState(false);
  const [showOptionsDropdown, setShowOptionsDropdown] = useState(false);
  const [activeLabelFilter, setActiveLabelFilter] = useState(null);
  const [showLabelsManager, setShowLabelsManager] = useState(false);
  const searchInputRef = useRef(null);
  const optionsDropdownRef = useRef(null);
  const optionsMenuRef = useRef(null);
  const chatMenuRef = useRef(null);
  const tabsRef = useRef(null);
  const [tabsAtStart, setTabsAtStart] = useState(true);
  const [tabsAtEnd, setTabsAtEnd] = useState(true);
  const cardLongPressTimerRef = useRef(null);
  const cardLongPressFiredRef = useRef(false);
  const [openMenuChat, setOpenMenuChat] = useState(null); // { id, chatType: 'room'|'user', name, room? }
  const [savingToneId, setSavingToneId] = useState(null);
  const [chatMenuAnchor, setChatMenuAnchor] = useState(null); // { top, bottom, left, right }
  const [showChannelsModal, setShowChannelsModal] = useState(false);

  // ---- Primary tabs shared with the desktop activity rail ----
  // Chats / Updates / Groups / Calls live on a finger-following track.
  // The same store tab drives the mobile bottom nav and the desktop rail,
  // so both shells always show the exact same four options.
  const mobileTab = useChatStore((s) => s.mobileTab);
  const setMobileTab = useChatStore((s) => s.setMobileTab);
  const mobileTabIndex = Math.max(0, MOBILE_TABS.indexOf(mobileTab));
  const [viewportW, setViewportW] = useState(0);
  const [isPagerDragging, setIsPagerDragging] = useState(false);
  const pagerViewportRef = useRef(null);
  const pagerTrackRef = useRef(null);
  const mobileNavRef = useRef(null);
  const gestureRef = useRef(null); // { startX, startY, dx, locked, startT, lastX, lastT, vel }
  const rubberRef = useRef({ startY: 0, startX: 0, el: null, pulling: false });

  const handleListTouchStart = useCallback((e) => {
    const t = e.touches?.[0];
    if (!t || e.touches.length !== 1) return;
    rubberRef.current = {
      startY: t.clientY,
      startX: t.clientX,
      el: e.currentTarget.firstElementChild,
      pulling: false,
    };
  }, []);

  const handleListTouchMove = useCallback(
    (e) => {
      const s = rubberRef.current;
      const t = e.touches?.[0];
      const scroller = e.currentTarget;
      const inner = s?.el;
      if (!t || !scroller || !inner || isPagerDragging) return;
      const dy = t.clientY - s.startY;
      const dx = t.clientX - s.startX;
      if (Math.abs(dx) > Math.abs(dy) * 1.1) {
        if (s.pulling) {
          s.pulling = false;
          inner.style.transition = "transform 340ms cubic-bezier(0.34, 1.7, 0.64, 1)";
          inner.style.transform = "translate3d(0, 0, 0)";
        }
        return;
      }
      const atTop = scroller.scrollTop <= 0 && dy > 0;
      const atBottom =
        scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1 && dy < 0;
      if (!atTop && !atBottom) return;
      const pull = Math.max(-18, Math.min(18, dy * 0.22));
      s.pulling = true;
      inner.style.transition = "none";
      inner.style.transform = `translate3d(0, ${pull}px, 0)`;
    },
    [isPagerDragging]
  );

  const handleListTouchEnd = useCallback(() => {
    const s = rubberRef.current;
    if (!s?.pulling || !s.el) return;
    s.pulling = false;
    s.el.style.transition = "transform 380ms cubic-bezier(0.34, 1.75, 0.64, 1)";
    s.el.style.transform = "translate3d(0, 0, 0)";
  }, []);

  const mobileNavIndicator = useSlidingIndicator(
    mobileNavRef,
    mobileTab,
    "data-mobile-nav",
    `${viewportW}`
  );

  useEffect(() => {
    const el = pagerViewportRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setViewportW(el.clientWidth));
    setViewportW(el.clientWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const handlePagerTouchStart = useCallback(
    (e) => {
      const t = e.touches?.[0];
      if (!t || e.touches.length !== 1) return;
      const now = performance.now();
      gestureRef.current = {
        startX: t.clientX,
        startY: t.clientY,
        dx: 0,
        locked: null,
        lastX: t.clientX,
        lastT: now,
        vel: 0,
      };
    },
    []
  );

  const handlePagerTouchMove = useCallback(
    (e) => {
      const g = gestureRef.current;
      const t = e.touches?.[0];
      const track = pagerTrackRef.current;
      if (!g || !t || !track) return;
      if (g.locked === "v") return;
      const dx = t.clientX - g.startX;
      const dy = t.clientY - g.startY;
      if (!g.locked) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
        g.locked = Math.abs(dx) > Math.abs(dy) * 1.15 ? "h" : "v";
        if (g.locked === "v") return;
        setIsPagerDragging(true);
        cancelCardLongPress();
      }
      const now = performance.now();
      const dt = Math.max(1, now - g.lastT);
      g.vel = 0.7 * g.vel + 0.3 * ((t.clientX - g.lastX) / dt);
      g.lastX = t.clientX;
      g.lastT = now;
      // Rubber-band resistance past the first / last page
      let rdx = dx;
      if ((mobileTabIndex === 0 && dx > 0) || (mobileTabIndex === MOBILE_TABS.length - 1 && dx < 0)) {
        rdx = dx * 0.35;
      }
      g.dx = rdx;
      const w = viewportW || pagerViewportRef.current?.clientWidth || 0;
      track.style.transition = "none";
      track.style.willChange = "transform";
      track.style.transform = `translate3d(${-mobileTabIndex * w + rdx}px, 0, 0)`;
    },
    [mobileTabIndex, viewportW]
  );

  const handlePagerTouchEnd = useCallback(
    (e) => {
      const g = gestureRef.current;
      gestureRef.current = null;
      if (!g || g.locked !== "h") return;
      const t = e.changedTouches?.[0];
      const dx = t ? t.clientX - g.startX : g.dx;
      const w = viewportW || pagerViewportRef.current?.clientWidth || 1;
      const distThreshold = w * 0.22;
      const flick = Math.abs(dx) > 32 && Math.abs(g.vel) > 0.45;
      let delta = 0;
      if (dx < -distThreshold || (flick && g.vel < 0)) delta = 1;
      else if (dx > distThreshold || (flick && g.vel > 0)) delta = -1;
      const next = Math.max(0, Math.min(MOBILE_TABS.length - 1, mobileTabIndex + delta));
      g.dx = 0;
      setIsPagerDragging(false);
      if (next !== mobileTabIndex) {
        setSearchQuery("");
        setMobileTab(MOBILE_TABS[next]);
      }
      // Otherwise React re-renders with dragging=false and the CSS transition
      // animates the track back to the current page (snap-back).
    },
    [mobileTabIndex, viewportW, setMobileTab]
  );

  // Inline data for Updates / Calls tabs (no modals on mobile)
  const myStatuses = useChatStore((s) => s.myStatuses);
  const getStatuses = useChatStore((s) => s.getStatuses);
  const callHistory = useCallStore((s) => s.callHistory);
  const isCallHistoryLoading = useCallStore((s) => s.isCallHistoryLoading);
  const getCallHistory = useCallStore((s) => s.getCallHistory);
  const clearCallHistory = useCallStore((s) => s.clearCallHistory);
  const startCall = useCallStore((s) => s.startCall);

  const uploadStatus = useChatStore((s) => s.uploadStatus);
  const [isCreatingStatus, setIsCreatingStatus] = useState(false);
  const [newStatusText, setNewStatusText] = useState("");
  const [selectedBg, setSelectedBg] = useState(STATUS_BG_COLORS[0]);
  const [mediaFile, setMediaFile] = useState(null);
  const [isUploadingMedia, setIsUploadingMedia] = useState(false);
  const [callsFilter, setCallsFilter] = useState("all");
  const [confirmClearCalls, setConfirmClearCalls] = useState(false);
  const [mediaPickerType, setMediaPickerType] = useState("image");
  const mediaInputRef = useRef(null);
  const mediaFileRef = useRef(null);

  const clearMediaFile = useCallback(() => {
    try {
      if (mediaFileRef.current?.preview) URL.revokeObjectURL(mediaFileRef.current.preview);
    } catch {}
    mediaFileRef.current = null;
    setMediaFile(null);
  }, []);

  useEffect(() => {
    return () => {
      try {
        if (mediaFileRef.current?.preview) URL.revokeObjectURL(mediaFileRef.current.preview);
      } catch {}
    };
  }, []);

  const uploadStatusMedia = async (file, type) => {
    try {
      const { data } = await axiosInstance.get("/upload/signature");
      const formData = new FormData();
      formData.append("file", file);
      formData.append("api_key", data.apiKey);
      formData.append("timestamp", data.timestamp);
      formData.append("signature", data.signature);
      const endpoint =
        type === "video"
          ? `https://api.cloudinary.com/v1_1/${data.cloudName}/video/upload`
          : `https://api.cloudinary.com/v1_1/${data.cloudName}/image/upload`;
      const res = await fetch(endpoint, { method: "POST", body: formData });
      const uploadData = await res.json();
      return uploadData.secure_url || null;
    } catch (error) {
      console.error("Status media upload failed", error);
      return null;
    }
  };

  const handleMediaPick = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const type = file.type.startsWith("video/") ? "video" : "image";
    if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) {
      alert("Please select a photo or video file");
      return;
    }
    if (file.size > 30 * 1024 * 1024) {
      alert("Status media must be under 30MB");
      return;
    }
    clearMediaFile();
    const next = { file, preview: URL.createObjectURL(file), type };
    mediaFileRef.current = next;
    setMediaFile(next);
    setIsCreatingStatus(true);
  };

  const handleCreateStatus = async (e) => {
    e.preventDefault();
    if (!newStatusText.trim() && !mediaFile) return;

    setIsUploadingMedia(true);
    try {
      let media = null;
      if (mediaFile) {
        const mediaUrl = await uploadStatusMedia(mediaFile.file, mediaFile.type);
        if (!mediaUrl) {
          alert("Failed to upload status media. Please try again.");
          return;
        }
        media = { mediaUrl, mediaType: mediaFile.type };
      }
      await uploadStatus(newStatusText.trim(), selectedBg, media);
      setNewStatusText("");
      clearMediaFile();
      setIsCreatingStatus(false);
    } catch (error) {
      console.error("Failed to upload status", error);
    } finally {
      setIsUploadingMedia(false);
    }
  };

  useEffect(() => {
    if (mobileTab === "updates") getStatuses?.();
    if (mobileTab === "calls") getCallHistory?.();
  }, [mobileTab, getStatuses, getCallHistory]);

  // Close options dropdown on outside click / tap, anywhere on screen.
  // Document-level capture listener (not an overlay div): overlay divs get
  // clipped to their own pane by ancestor backdrop-filters, so taps in the
  // chat pane would never dismiss this menu.
  useEffect(() => {
    if (!showOptionsDropdown) return;
    const handlePointerDown = (e) => {
      if (
        optionsDropdownRef.current &&
        !optionsDropdownRef.current.contains(e.target) &&
        optionsMenuRef.current &&
        !optionsMenuRef.current.contains(e.target)
      ) {
        setShowOptionsDropdown(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [showOptionsDropdown]);

  // ---- Per-chat context menu (⋮ on desktop, long-press / right-click everywhere)
  const openChatMenu = useCallback((chat, anchor) => {
    cardLongPressFiredRef.current = false;
    setOpenMenuChat(chat);
    setChatMenuAnchor(anchor);
  }, []);

  const closeChatMenu = useCallback(() => {
    setOpenMenuChat(null);
    setChatMenuAnchor(null);
  }, []);

  useBackHandler(!!openMenuChat, closeChatMenu, "sidebar-chat-menu");
  useBackHandler(showChannelsModal, () => setShowChannelsModal(false), "sidebar-channels");

  const getOptionsDropdownStyle = () => {
    const rect = optionsDropdownRef.current?.getBoundingClientRect();
    const menuWidth = 230;
    const padding = 12;
    const winWidth = typeof window !== "undefined" ? window.innerWidth : 400;
    const right = rect ? Math.max(padding, winWidth - rect.right) : padding;
    const top = rect ? rect.bottom + 6 : 50;
    return {
      position: "fixed",
      top: `${top}px`,
      right: `${right}px`,
      width: `${menuWidth}px`,
      zIndex: 99999,
    };
  };

  const getChatMenuStyle = () => {
    const menuWidth = 248;
    const menuHeight = 360;
    const padding = 12;
    const winWidth = typeof window !== "undefined" ? window.innerWidth : 400;
    const winHeight = typeof window !== "undefined" ? window.innerHeight : 700;
    let left = chatMenuAnchor ? chatMenuAnchor.left : winWidth - menuWidth - padding;
    left = Math.max(padding, Math.min(left, winWidth - menuWidth - padding));
    let top;
    if (chatMenuAnchor) {
      const spaceBelow = winHeight - chatMenuAnchor.bottom;
      top = spaceBelow >= menuHeight + 12
        ? chatMenuAnchor.bottom + 6
        : chatMenuAnchor.top - menuHeight - 6;
    } else {
      top = padding;
    }
    top = Math.max(padding, Math.min(top, winHeight - menuHeight - padding));
    return {
      position: "fixed",
      left: `${left}px`,
      top: `${top}px`,
      width: `${menuWidth}px`,
      zIndex: 99999,
      maxHeight: `min(${menuHeight}px, calc(100vh - 24px))`,
      overflowY: "auto",
    };
  };

  const startCardLongPress = (e, chat) => {
    if (e.target.closest("button, a, input, textarea, select")) return;
    const touch = e.touches[0];
    const x = touch.clientX;
    const y = touch.clientY;
    cardLongPressFiredRef.current = false;
    if (cardLongPressTimerRef.current) clearTimeout(cardLongPressTimerRef.current);
    cardLongPressTimerRef.current = setTimeout(() => {
      cardLongPressFiredRef.current = true;
      triggerHaptic("context", { webDuration: 20 });
      openChatMenu(chat, { left: x, right: x, top: y, bottom: y });
    }, 500);
  };

  const cancelCardLongPress = () => {
    if (cardLongPressTimerRef.current) {
      clearTimeout(cardLongPressTimerRef.current);
      cardLongPressTimerRef.current = null;
    }
  };

  const guardCardClick = (e) => {
    if (cardLongPressFiredRef.current) {
      e.preventDefault();
      e.stopPropagation();
      setTimeout(() => {
        cardLongPressFiredRef.current = false;
      }, 300);
    }
  };

  const openChatMenuAtCursor = (e, chat) => {
    e.preventDefault();
    e.stopPropagation();
    openChatMenu(chat, {
      left: e.clientX,
      right: e.clientX,
      top: e.clientY,
      bottom: e.clientY,
    });
  };

  const toggleMenuLabel = async (labelId) => {
    if (!openMenuChat) return;
    const current = chatLabels[openMenuChat.id] || [];
    const next = current.includes(labelId)
      ? current.filter((id) => id !== labelId)
      : [...current, labelId];
    await setChatLabels(openMenuChat.id, next);
  };

  const handleMenuBlock = async () => {
    if (!openMenuChat || openMenuChat.chatType !== "user") return;
    if (!window.confirm(`Block ${openMenuChat.name}? You will stop receiving their messages and they won't see you online.`)) return;
    await blockUser(openMenuChat.id);
    closeChatMenu();
  };

  const handleMenuReport = async () => {
    if (!openMenuChat || openMenuChat.chatType !== "user") return;
    const reason = window.prompt(`Report ${openMenuChat.name} for spam or abuse (optional reason):`, "");
    if (reason === null) return;
    await reportUser(openMenuChat.id, reason);
    closeChatMenu();
  };

  const handleMenuLock = async () => {
    if (!openMenuChat) return;
    const chatId = openMenuChat.id;
    if (isChatLocked(chatId) || isChatLockedAnywhere(chatId, authUser?.chatPreferences, unlockedChats)) {
      // Remove the lock everywhere: local + other devices.
      setChatLocked(chatId, false);
      relockChat(chatId);
      try {
        await setChatLockedRemote(chatId, false);
      } catch {}
    } else {
      if (!hasChatPin()) {
        alert("Set a chat lock PIN first in Settings → Privacy.");
        return;
      }
      setChatLocked(chatId, true);
      relockChat(chatId);
      // Sync the lock flag so the PIN gate appears on mobile too.
      // The PIN hash itself never leaves this device.
      try {
        await setChatLockedRemote(chatId, true);
      } catch {}
    }
    closeChatMenu();
  };

  const handleMenuTone = async (toneId) => {
    if (!openMenuChat || savingToneId) return;
    const chatId = openMenuChat.id;
    const prevTone = authUser?.chatPreferences?.[chatId]?.tone || "chime";
    if (prevTone === toneId) {
      // Still preview so the user hears what the current tone sounds like.
      try {
        await soundManager.previewTone(toneId);
      } catch {}
      return;
    }
    // Audible preview even if global sounds are muted / context suspended.
    try {
      await soundManager.previewTone(toneId);
    } catch {}
    // Optimistic highlight so taps feel instant.
    const prevPrefs = authUser?.chatPreferences || {};
    try {
      if (authUser) {
        useAuthStore.setState({
          authUser: {
            ...authUser,
            chatPreferences: { ...prevPrefs, [chatId]: { ...(prevPrefs[chatId] || {}), tone: toneId } },
          },
        });
      }
    } catch {}
    setSavingToneId(toneId);
    const res = await setChatTone(chatId, toneId);
    setSavingToneId(null);
    if (!res?.success) {
      // Roll back highlight on failure so the UI never lies.
      try {
        if (useAuthStore.getState().authUser) {
          const cur = useAuthStore.getState().authUser;
          useAuthStore.setState({
            authUser: {
              ...cur,
              chatPreferences: { ...(cur.chatPreferences || {}), [chatId]: { ...((cur.chatPreferences || {})[chatId] || {}), tone: prevTone } },
            },
          });
        }
      } catch {}
      alert(`Couldn't save "${toneId}" tone: ${res?.error || "network error"}`);
    }
  };

  // ---- Filter-tabs overflow: arrows + mouse-wheel support for laptop
  // The tabs strip hides its scrollbar, so without affordances laptop users
  // can never reach overflowed tabs (e.g. Archived). Track both ends and
  // translate vertical wheel motion into horizontal scrolling.
  useEffect(() => {
    const el = tabsRef.current;
    if (!el) return;
    const update = () => {
      setTabsAtStart(el.scrollLeft <= 4);
      setTabsAtEnd(el.scrollLeft + el.clientWidth >= el.scrollWidth - 4);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    let ro = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(update);
      ro.observe(el);
    }
    return () => {
      el.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      if (ro) ro.disconnect();
    };
  }, []);

  useEffect(() => {
    const el = tabsRef.current;
    if (!el) return;
    const onWheel = (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 0) return;
      if ((e.deltaY > 0 && el.scrollLeft < max - 1) || (e.deltaY < 0 && el.scrollLeft > 1)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const scrollTabs = (dir) => {
    const el = tabsRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.7, behavior: "smooth" });
  };

  // Mobile Back Navigation handlers
  useBackHandler(isLocalCreateGroupOpen, () => setIsLocalCreateGroupOpen(false), "sidebar-create-group");
  useBackHandler(showOptionsDropdown, () => setShowOptionsDropdown(false), "sidebar-options-dropdown");
  useBackHandler(showLabelsManager, () => setShowLabelsManager(false), "sidebar-labels-manager");

  useEffect(() => {
    getRooms();
    getChannels();
    getFriends();
    getFriendRequests();
    getLabels();
    getBlockedUsers();
    subscribeToFriendEvents();
    return () => {
      unsubscribeFromFriendEvents();
    };
  }, [getRooms, getChannels, getFriends, getFriendRequests, getLabels, getBlockedUsers, subscribeToFriendEvents, unsubscribeFromFriendEvents, socket]);

  // Keyboard shortcut: Command+K or Ctrl+K focuses the search input
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleAcceptRequest = async (requestId) => {
    setActionLoadingId(requestId);
    await acceptFriendRequest(requestId);
    setActionLoadingId(null);
  };

  const handleRejectRequest = async (requestId) => {
    setActionLoadingId(requestId);
    await rejectFriendRequest(requestId);
    setActionLoadingId(null);
  };

  const handleSendRequest = async (userId) => {
    setActionLoadingId(userId);
    await sendFriendRequest(userId);
    setActionLoadingId(null);
  };

  const selectChat = (chat) => {
    setSelectedChat(chat);
    onChatSelect?.();
  };

  const openChannelChat = (room) => {
    const rid = (room._id || room.id)?.toString();
    if (!rid) return;
    selectChat({
      id: rid,
      _id: room._id || rid,
      name: room.name,
      type: "room",
      description: room.description,
      members: room.members,
      createdBy: room.createdBy,
      admins: room.admins,
      avatar: room.avatar,
      profilePic: room.profilePic,
      isChannel: true,
    });
    setShowChannelsModal(false);
    onChatSelect?.();
  };

  // Unified search (WhatsApp-style): the main bar filters chats AND searches
  // message text across every conversation in one debounced pass.
  const [searchMediaOnly, setSearchMediaOnly] = useState(false);
  const [searchFrom, setSearchFrom] = useState("");
  const [searchTo, setSearchTo] = useState("");
  const [showSearchFilters, setShowSearchFilters] = useState(false);
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length >= 2) {
      const timer = setTimeout(() => {
        searchUsers(searchQuery);
        searchMessages({
          query: q,
          ...(searchMediaOnly ? { hasMedia: true } : {}),
          ...(searchFrom ? { from: searchFrom } : {}),
          ...(searchTo ? { to: searchTo } : {}),
        });
      }, 400);
      return () => clearTimeout(timer);
    }
    clearGlobalSearch();
  }, [searchQuery, searchUsers, searchMessages, clearGlobalSearch, searchMediaOnly, searchFrom, searchTo]);

  // Drop stale message results when the sidebar unmounts
  useEffect(() => {
    return () => clearGlobalSearch();
  }, [clearGlobalSearch]);

  const pendingCount = incomingRequests?.length || 0;
  const onlineUsersSet = useMemo(() => new Set(onlineUsers || []), [onlineUsers]);

  // Clean groups: exclude Discord seed groups
  const filteredRooms = useMemo(() => {
    const nonDiscord = (rooms || []).filter((r) => {
      const name = (r.name || "").toLowerCase().trim();
      return (
        name !== "#announcements" &&
        name !== "announcements" &&
        name !== "#dev-hangout" &&
        name !== "dev-hangout"
      );
    });
    const q = searchQuery.toLowerCase().trim();
    if (!q) return nonDiscord;
    return nonDiscord.filter((r) => (r.name || "").toLowerCase().includes(q));
  }, [rooms, searchQuery]);

  const filteredFriends = useMemo(() => {
    const allKnownUsers = new Map();
    
    // Add all friends
    (friends || []).forEach(f => {
      if (f && f._id) allKnownUsers.set(f._id, f);
    });

    // Add any user from `users` that we have a chat history with
    (users || []).forEach(u => {
      if (u && u._id && lastMessages[u._id] && !allKnownUsers.has(u._id)) {
        allKnownUsers.set(u._id, u);
      }
    });

    const chatList = Array.from(allKnownUsers.values());
    const q = searchQuery.toLowerCase().trim();
    if (!q) return chatList;
    return chatList.filter((f) => (f.username || f.name || "").toLowerCase().includes(q));
  }, [friends, users, lastMessages, searchQuery]);

  // Sort helper by recent message
  const getChatTimestamp = useCallback((item) => {
    const lastMsg = lastMessages[item._id] || item.lastMessage;
    if (lastMsg?.createdAt) {
      const time = new Date(lastMsg.createdAt).getTime();
      if (!isNaN(time) && time > 0) return time;
    }
    if (item.updatedAt) {
      const time = new Date(item.updatedAt).getTime();
      if (!isNaN(time) && time > 0) return time;
    }
    if (item.createdAt) {
      const time = new Date(item.createdAt).getTime();
      if (!isNaN(time) && time > 0) return time;
    }
    return 0;
  }, [lastMessages]);

  // Saved Messages always floats to the very top, followed by pinned chats, then recent chats.
  // O(N) single partition with O(1) set lookup instead of O(N * K) filter passes.
  const pinFirst = useCallback((list) => {
    const myId = authUser?._id?.toString();
    const pinned = authUser?.pinnedChats || [];
    const pinnedSet = new Set(pinned.map(String));
    const selfItems = [];
    const pinnedItems = [];
    const regularItems = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const id = (item._id || item.id)?.toString();
      const isSelf = Boolean(
        item.isSelfChat || (myId && id === myId && !item.members && item.chatType !== "room")
      );
      if (isSelf) {
        selfItems.push(item);
      } else if (id && pinnedSet.has(id)) {
        pinnedItems.push(item);
      } else {
        regularItems.push(item);
      }
    }
    return [...selfItems, ...pinnedItems, ...regularItems];
  }, [authUser?._id, authUser?.pinnedChats]);

  // Sorted lists by recent activity with pre-calculated timestamps
  const sortedRooms = useMemo(() => {
    const decorated = filteredRooms.map((r) => ({ r, ts: getChatTimestamp(r) }));
    decorated.sort((a, b) => b.ts - a.ts);
    return pinFirst(decorated.map((x) => x.r));
  }, [filteredRooms, getChatTimestamp, pinFirst]);

  const sortedFriends = useMemo(() => {
    const decorated = filteredFriends.map((f) => ({ f, ts: getChatTimestamp(f) }));
    decorated.sort((a, b) => b.ts - a.ts);
    return pinFirst(decorated.map((x) => x.f));
  }, [filteredFriends, getChatTimestamp, pinFirst]);

  const filteredChannels = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    const list = channels || [];
    if (!q) return list;
    return list.filter((r) => (r.name || "").toLowerCase().includes(q));
  }, [channels, searchQuery]);

  const sortedChannels = useMemo(() => {
    const decorated = filteredChannels.map((c) => ({ c, ts: getChatTimestamp(c) }));
    decorated.sort((a, b) => b.ts - a.ts);
    return pinFirst(decorated.map((x) => x.c));
  }, [filteredChannels, getChatTimestamp, pinFirst]);

  // Unified all chats stream (Groups + Direct combined, sorted by recent messages)
  const allChats = useMemo(() => {
    const roomItems = filteredRooms.map((r) => ({ ...r, chatType: "room", _ts: getChatTimestamp(r) }));
    const channelItems = filteredChannels.map((r) => ({ ...r, chatType: "room", _ts: getChatTimestamp(r) }));
    const friendItems = filteredFriends.map((f) => ({ ...f, chatType: "user", _ts: getChatTimestamp(f) }));

    // Add Saved Messages (Self Chat)
    if (authUser && !friendItems.some((f) => f._id?.toString() === authUser._id?.toString())) {
      friendItems.push({
        ...authUser,
        chatType: "user",
        isSelfChat: true,
        _ts: getChatTimestamp(authUser),
      });
    }

    const combined = [...roomItems, ...channelItems, ...friendItems];
    combined.sort((a, b) => b._ts - a._ts);
    return pinFirst(combined);
  }, [filteredRooms, filteredChannels, filteredFriends, authUser, getChatTimestamp, pinFirst]);

  // Compute Unread lists
  const unreadChats = useMemo(() => {
    return allChats.filter((c) => {
      const u = unreadCounts[c._id] !== undefined ? unreadCounts[c._id] : (c.unreadCount || 0);
      return u > 0;
    });
  }, [allChats, unreadCounts]);

  const visibleChatsList = useMemo(() => {
    const archivedSet = new Set((archivedChats || []).map(String));
    return allChats.filter(c => {
      const chatId = (c._id || c.id)?.toString();
      const isArchived = chatId && archivedSet.has(chatId);
      if (activeFilter === "archived") {
        if (isArchived && activeLabelFilter) {
          return (chatLabels[chatId] || []).includes(activeLabelFilter);
        }
        return isArchived;
      }
      // Archived chats are hidden from all other views
      if (isArchived) return false;
      if (activeLabelFilter) {
        return (chatLabels[chatId] || []).includes(activeLabelFilter);
      }
      return true;
    });
  }, [allChats, archivedChats, activeFilter, activeLabelFilter, chatLabels]);

  const totalUnreadCount = unreadChats.length;
  const roomsCount = filteredRooms.length;
  const directCount = filteredFriends.length;
  const channelsCount = filteredChannels.length;
  const allCount = roomsCount + directCount + channelsCount;

  const filterIndicator = useSlidingIndicator(
    tabsRef,
    mobileTab === "chats" ? activeFilter : null,
    "data-filter-tab",
    `${allCount}-${totalUnreadCount}-${pendingCount}-${roomsCount}-${channelsCount}-${directCount}`
  );


  const handleOpenGroupModal = () => {
    if (onOpenCreateGroup) {
      onOpenCreateGroup();
    } else {
      setIsLocalCreateGroupOpen(true);
    }
  };

  const renderRoomCard = (room, idx = 0) => {
    const roomId = (room._id || room.id)?.toString();
    const isSelected = (selectedChat?.id || selectedChat?._id)?.toString() === roomId;
    const unread = unreadCounts[roomId] !== undefined ? unreadCounts[roomId] : (room.unreadCount || 0);
    const lastMsg = lastMessages[roomId] || room.lastMessage;
    const timeStr = lastMsg?.createdAt ? formatTimeRelative(lastMsg.createdAt) : "";
    // Locked chats hide their contents until unlocked (PIN gate)
    const roomLocked = isChatLockedAnywhere(roomId, authUser?.chatPreferences, unlockedChats);
    const previewText = roomLocked ? "🔒 Locked chat" : getMessageSnippet(lastMsg);
    const authUserId = authUser?._id?.toString();
    const msgSenderId = (lastMsg?.senderId?._id || lastMsg?.senderId)?.toString();
    const isOutgoing = msgSenderId === authUserId;
    const senderUsername = isOutgoing ? "You" : lastMsg?.senderId?.username || "";
    const typers = (typingUsers[roomId] || []).filter((u) => u && u !== authUser?.username);
    const isTyping = typers.length > 0;
    const draftText = roomLocked || isSelected ? null : drafts[roomId];

    const menuChat = { id: roomId, chatType: "room", name: room.name?.replace(/^#/, ""), room };

    return (
      <div
        key={`room-${roomId}`}
        onClick={() =>
          selectChat({
            id: roomId,
            _id: room._id || roomId,
            name: room.name,
            type: "room",
            description: room.description,
            members: room.members,
            createdBy: room.createdBy,
            admins: room.admins,
            avatar: room.avatar,
            profilePic: room.profilePic,
            isChannel: !!room.isChannel,
          })
        }
        onClickCapture={guardCardClick}
        onContextMenu={(e) => openChatMenuAtCursor(e, menuChat)}
        onTouchStart={(e) => startCardLongPress(e, menuChat)}
        onTouchMove={cancelCardLongPress}
        onTouchEnd={cancelCardLongPress}
        onTouchCancel={cancelCardLongPress}
        className={`group relative flex items-center gap-3 px-3 sm:px-4 py-2.5 md:rounded-2xl cursor-pointer bouncy-card animate-card-enter ${
          isSelected
            ? "bg-zinc-900 text-white dark:bg-white dark:text-[#0d0c11] shadow-lg font-semibold border border-transparent"
            : "hover:bg-black/5 text-zinc-800 hover:text-zinc-950 dark:hover:bg-white/5 dark:text-zinc-300 dark:hover:text-white border border-transparent"
        }`}
        style={idx < 10 ? { animationDelay: `${idx * 24}ms` } : undefined}
      >
        <button
          type="button"
          title="Chat options"
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            openChatMenu(menuChat, { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right });
          }}
          className="hidden md:flex absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 items-center justify-center rounded-full bg-black/10 dark:bg-white/10 backdrop-blur-md opacity-0 group-hover:opacity-100 transition-opacity z-10 text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white"
        >
          <span className="material-symbols-outlined text-lg">more_vert</span>
        </button>
        <div
          className={`relative shrink-0 flex items-center justify-center w-10 h-10 rounded-2xl transition-all duration-150 ${
            isSelected
              ? "bg-white text-zinc-900 dark:bg-[#0d0c11] dark:text-white shadow-md font-bold scale-105"
              : "bg-black/5 border border-black/10 text-zinc-600 group-hover:text-zinc-900 group-hover:scale-105 dark:bg-white/5 dark:border-white/10 dark:text-zinc-400 dark:group-hover:text-white"
          }`}
        >
          <span className="material-symbols-outlined text-xl">{room.isChannel ? "campaign" : "groups"}</span>
        </div>

        <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
          <div className="flex-1 min-w-0 flex flex-col">
            <div className="flex items-center gap-1 min-w-0">
              <span
                className={`text-xs font-semibold truncate ${
                  isSelected ? "text-white dark:text-[#0d0c11] font-bold" : "text-zinc-900 dark:text-zinc-200 group-hover:text-black dark:group-hover:text-white"
                }`}
              >
                {(room.name || "Group").replace(/^#/, "")}
              </span>
              <ChatLabelDots chatId={roomId} />
            </div>

            <div className={`flex items-center gap-1 text-[11px] truncate mt-0.5 ${isSelected ? "text-zinc-300 dark:text-zinc-600" : "text-zinc-500 dark:text-zinc-400"}`}>
              {isTyping ? (
                <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-semibold animate-fadeIn min-w-0">
                  <span className="truncate">{typers.join(", ")} {typers.length === 1 ? "is" : "are"} typing</span>
                  <span className="inline-flex items-center gap-0.5 shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-typing-dot-1" />
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-typing-dot-2" />
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-typing-dot-3" />
                  </span>
                </div>
              ) : draftText ? (
                <div className="flex items-center gap-1 min-w-0 truncate">
                  <span className="text-red-500 font-bold shrink-0">[Draft]</span>
                  <span className="truncate text-zinc-900 dark:text-white font-medium">{draftText}</span>
                </div>
              ) : previewText ? (
                <>
                  {isOutgoing && !lastMsg?.isDeleted && !lastMsg?.isSystemMessage && (
                    <MessageTicks
                      messageId={lastMsg?._id}
                      scope="sidebar"
                      status="sent"
                      size={13}
                      className={isSelected ? "text-white dark:text-black" : "text-zinc-400"}
                    />
                  )}
                  {senderUsername && (
                    <span className={`font-medium shrink-0 ${isSelected ? "text-white dark:text-black" : "text-zinc-700 dark:text-zinc-300"}`}>
                      {senderUsername}:
                    </span>
                  )}
                  <span className="truncate">{previewText}</span>
                </>
              ) : (
                <span className="truncate opacity-75">{room.description || (room.isChannel ? "Channel" : "Group chat")}</span>
              )}
            </div>
          </div>

          <div className="shrink-0 flex flex-col items-end justify-center self-stretch gap-1 text-right">
            <span className={`text-[10px] font-mono leading-none flex items-center gap-1 ${isSelected ? "text-zinc-300 dark:text-zinc-600 font-medium" : "text-zinc-400 dark:text-zinc-500"}`}>
              {(authUser?.pinnedChats || []).some((id) => id?.toString() === roomId) && (
                <span className="material-symbols-outlined text-[11px]">push_pin</span>
              )}
              {timeStr || "Active"}
            </span>
            {unread > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold shadow-sm animate-badge-pop ${
                  isSelected ? "bg-white text-zinc-900 dark:bg-black dark:text-white" : "bg-zinc-900 text-white dark:bg-white dark:text-black"
                }`}
              >
                {unread}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderFriendCard = (friend, idx = 0) => {
    const friendId = (friend._id || friend.id)?.toString();
    const authUserId = authUser?._id?.toString();
    const isSelfChat = friend.isSelfChat || friendId === authUserId;
    const isSelected = (selectedChat?.id || selectedChat?._id)?.toString() === friendId;
    const isOnline = isSelfChat
      ? true
      : onlineUsersSet.has(friendId) &&
        !(blockedUsers || []).some((b) => (b._id || b)?.toString() === friendId);
    const unread = unreadCounts[friendId] !== undefined ? unreadCounts[friendId] : (friend.unreadCount || 0);
    const lastMsg = lastMessages[friendId] || friend.lastMessage;
    const timeStr = lastMsg?.createdAt ? formatTimeRelative(lastMsg.createdAt) : "";
    // Locked chats hide their contents until unlocked (PIN gate)
    const friendLocked = isChatLockedAnywhere(friendId, authUser?.chatPreferences, unlockedChats);
    const previewText = friendLocked ? "🔒 Locked chat" : getMessageSnippet(lastMsg);
    const msgSenderId = (lastMsg?.senderId?._id || lastMsg?.senderId)?.toString();
    const isOutgoing = Boolean(msgSenderId && authUserId && msgSenderId === authUserId);
    const isRead = Boolean(
      lastMsg &&
      !lastMsg.isDeleted &&
      !lastMsg.isSystemMessage &&
      authUser?.readReceipts !== false &&
      ((lastMsg.reads || []).some((r) => (r.userId?._id || r.userId)?.toString() === friendId) ||
        (lastMsg.readBy || []).some((id) => (id?._id || id)?.toString() === friendId))
    );
    const isDelivered = Boolean(
      lastMsg &&
      !lastMsg.isDeleted &&
      !lastMsg.isSystemMessage &&
      (lastMsg.deliveries || []).some((d) => (d.userId?._id || d.userId)?.toString() === friendId)
    );
    const typers = (typingUsers[friendId] || []).filter((u) => u && u !== authUser?.username);
    const isTyping = typers.length > 0;
    const draftText = friendLocked || isSelected ? null : drafts[friendId];

    const menuChat = {
      id: friendId,
      chatType: "user",
      name: isSelfChat ? "Saved Messages" : friend.username,
    };

    return (
      <div
        key={`friend-${friendId}`}
        onClick={() =>
          selectChat({
            id: friendId,
            name: isSelfChat ? "Saved Messages" : friend.username,
            type: "user",
            profilePic: friend.profilePic,
          })
        }
        onClickCapture={guardCardClick}
        onContextMenu={(e) => openChatMenuAtCursor(e, menuChat)}
        onTouchStart={(e) => startCardLongPress(e, menuChat)}
        onTouchMove={cancelCardLongPress}
        onTouchEnd={cancelCardLongPress}
        onTouchCancel={cancelCardLongPress}
        className={`group relative flex items-center gap-3 px-3 sm:px-4 py-2.5 md:rounded-2xl cursor-pointer bouncy-card animate-card-enter ${
          isSelected
            ? "bg-zinc-900 text-white dark:bg-white dark:text-[#0d0c11] shadow-lg font-semibold border border-transparent"
            : "hover:bg-black/5 text-zinc-800 hover:text-zinc-950 dark:hover:bg-white/5 dark:text-zinc-300 dark:hover:text-white border border-transparent"
        }`}
        style={idx < 10 ? { animationDelay: `${idx * 24}ms` } : undefined}
      >
        <button
          type="button"
          title="Chat options"
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            openChatMenu(menuChat, { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right });
          }}
          className="hidden md:flex absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 items-center justify-center rounded-full bg-black/10 dark:bg-white/10 backdrop-blur-md opacity-0 group-hover:opacity-100 transition-opacity z-10 text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white"
        >
          <span className="material-symbols-outlined text-lg">more_vert</span>
        </button>
        <div className="relative shrink-0 w-10 h-10">
          <img
            className={`w-full h-full rounded-full object-cover bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 ${
              unviewedStoryUsers.has(friendId) ? "ring-2 ring-emerald-500 ring-offset-1 ring-offset-transparent" : ""
            }`}
            alt={isSelfChat ? "Saved Messages" : friend.username}
            src={
              isSelfChat
                ? friend.profilePic || `https://ui-avatars.com/api/?name=Saved&background=3b82f6&color=ffffff`
                : friend.profilePic || `https://ui-avatars.com/api/?name=${encodeURIComponent(friend.username)}&background=27272a&color=ffffff`
            }
          />
          {isOnline && (
            <span
              className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full ring-2 ring-white dark:ring-[#121117] z-10 bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.5)]"
            />
          )}
        </div>

        <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
          <div className="flex-1 min-w-0 flex flex-col">
            <div className="flex items-center gap-1 min-w-0">
              <span
                className={`text-xs font-semibold truncate ${
                  isSelected ? "text-white dark:text-[#0d0c11] font-bold" : "text-zinc-900 dark:text-zinc-200 group-hover:text-black dark:group-hover:text-white"
                }`}
              >
                {isSelfChat ? (
                  <div className="flex items-center gap-1"><span className="material-symbols-outlined text-[14px]">bookmark</span>Saved Messages (You)</div>
                ) : (
                  friend.username
                )}
              </span>
              <ChatLabelDots chatId={friendId} />
            </div>

            <div className={`flex items-center gap-1 text-[11px] truncate mt-0.5 ${isSelected ? "text-zinc-300 dark:text-zinc-600" : "text-zinc-500 dark:text-zinc-400"}`}>
              {isTyping ? (
                <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-semibold animate-fadeIn min-w-0">
                  <span>typing</span>
                  <span className="inline-flex items-center gap-0.5 shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-typing-dot-1" />
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-typing-dot-2" />
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-typing-dot-3" />
                  </span>
                </div>
              ) : draftText ? (
                <div className="flex items-center gap-1 min-w-0 truncate">
                  <span className="text-red-500 font-bold shrink-0">[Draft]</span>
                  <span className="truncate text-zinc-900 dark:text-white font-medium">{draftText}</span>
                </div>
              ) : previewText ? (
                <>
                  {isOutgoing && !lastMsg?.isDeleted && !lastMsg?.isSystemMessage && (
                    <MessageTicks
                      messageId={lastMsg?._id}
                      scope="sidebar"
                      status={isRead ? "read" : isDelivered ? "delivered" : "sent"}
                      size={13}
                      className={isSelected ? "text-white dark:text-black" : "text-zinc-400"}
                    />
                  )}
                  <span className="truncate">{previewText}</span>
                </>
              ) : (
                <span className="truncate opacity-75">{isOnline ? "Online" : "Offline"}</span>
              )}
            </div>
          </div>

          <div className="shrink-0 flex flex-col items-end justify-center self-stretch gap-1 text-right">
            <span className={`text-[10px] font-mono leading-none flex items-center gap-1 ${isSelected ? "text-zinc-300 dark:text-zinc-600 font-medium" : "text-zinc-400 dark:text-zinc-500"}`}>
              {(authUser?.pinnedChats || []).some((id) => id?.toString() === friendId) && (
                <span className="material-symbols-outlined text-[11px]">push_pin</span>
              )}
              {timeStr || (isOnline ? "Online" : "")}
            </span>
            {unread > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold shadow-sm animate-badge-pop ${
                  isSelected ? "bg-white text-zinc-900 dark:bg-black dark:text-white" : "bg-zinc-900 text-white dark:bg-white dark:text-black"
                }`}
              >
                {unread}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderChatCard = (item, idx = 0) => {
    if (item.chatType === "room") {
      return renderRoomCard(item, idx);
    }
    return renderFriendCard(item, idx);
  };

  const renderUpdatesTabContent = () => (
    <div className="space-y-3 p-1">
      <div className="flex items-center justify-between px-1 pt-1">
        <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-900 dark:text-white">Status</span>
        <button
          type="button"
          onClick={() => {
            if ((myStatuses || []).length > 0) {
              onViewStatus?.({ type: "my", storyIndex: 0 });
            } else if ((networkStatuses || []).length > 0) {
              onViewStatus?.({ type: "network", personIndex: 0, storyIndex: 0 });
            } else {
              setIsCreatingStatus((prev) => !prev);
            }
          }}
          className="text-[11px] font-semibold text-accent-primary hover:underline cursor-pointer"
        >
          {(myStatuses || []).length > 0 || (networkStatuses || []).length > 0 ? "View all" : isCreatingStatus ? "Cancel" : "+ Add"}
        </button>
      </div>

      {/* My Status Item */}
      <div
        onClick={() => {
          if ((myStatuses || []).length > 0) {
            onViewStatus?.({ type: "my", storyIndex: 0 });
          } else {
            setIsCreatingStatus((prev) => !prev);
          }
        }}
        className="flex items-center gap-3 p-2.5 rounded-2xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/10 dark:border-white/10 cursor-pointer hover:bg-black/[0.05] dark:hover:bg-white/[0.08] bouncy-card animate-card-enter"
      >
        <div className="relative shrink-0">
          <img
            src={authUser?.profilePic || `https://ui-avatars.com/api/?name=${encodeURIComponent(authUser?.username || "You")}&background=27272a&color=ffffff`}
            alt="My status"
            className={`w-11 h-11 rounded-full object-cover border border-black/10 dark:border-white/10 ${
              (myStatuses || []).length > 0 ? "ring-2 ring-accent-primary p-0.5" : ""
            }`}
          />
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsCreatingStatus((prev) => !prev);
            }}
            className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-zinc-900 text-white dark:bg-white dark:text-black flex items-center justify-center ring-2 ring-white dark:ring-[#121117] text-sm font-bold leading-none cursor-pointer bouncy-icon"
            title="Add status update"
          >
            +
          </button>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-zinc-900 dark:text-white">My status</p>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
            {(myStatuses || []).length > 0
              ? `${myStatuses.length} update${myStatuses.length === 1 ? "" : "s"} • Tap to view`
              : isCreatingStatus
              ? "Creating status update below…"
              : "Tap to add status update"}
          </p>
        </div>
        {(myStatuses || []).length > 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsCreatingStatus((prev) => !prev);
            }}
            className="px-2.5 py-1 rounded-xl text-xs font-semibold text-accent-primary bg-accent-primary/10 hover:bg-accent-primary/20 bouncy-pill shrink-0 cursor-pointer"
            title="Add status update"
          >
            {isCreatingStatus ? "Cancel" : "+ Add"}
          </button>
        )}
      </div>

      {/* Inline Status Composer (No separate screen opens!) */}
      {isCreatingStatus && (
        <form
          onSubmit={handleCreateStatus}
          className="bg-black/[0.03] dark:bg-white/[0.05] border border-black/10 dark:border-white/10 p-3.5 rounded-2xl space-y-3 animate-scaleIn select-none"
        >
          <input
            ref={mediaInputRef}
            type="file"
            accept={mediaPickerType === "video" ? "video/*" : "image/*"}
            onChange={handleMediaPick}
            className="hidden"
          />
          {mediaFile && (
            <div className="relative rounded-xl overflow-hidden border border-black/10 dark:border-white/10 bg-black/5 dark:bg-white/5">
              {mediaFile.type === "video" ? (
                <video src={mediaFile.preview} className="w-full max-h-44 object-cover" muted playsInline />
              ) : (
                <img src={mediaFile.preview} alt="Status preview" className="w-full max-h-44 object-cover" />
              )}
              <button
                type="button"
                onClick={clearMediaFile}
                className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80 transition-colors cursor-pointer"
                title="Remove media"
              >
                <X size={12} />
              </button>
            </div>
          )}
          <textarea
            rows={2}
            placeholder={mediaFile ? "Add a caption (optional)..." : "Share an update with your contacts..."}
            value={newStatusText}
            onChange={(e) => setNewStatusText(e.target.value)}
            autoFocus={!mediaFile}
            className="w-full bg-white dark:bg-black/20 rounded-xl p-2.5 text-xs text-zinc-900 dark:text-white placeholder-zinc-400 focus:outline-none focus:ring-1 focus:ring-accent-primary border border-black/10 dark:border-white/10 resize-none"
          />
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setMediaPickerType("image");
                mediaInputRef.current?.click();
              }}
              className="flex-1 py-1.5 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1.5 border border-black/10 dark:border-white/10 text-zinc-600 dark:text-zinc-300 hover:bg-black/5 dark:hover:bg-white/10 transition-all cursor-pointer"
            >
              <ImageIcon size={13} /> Photo
            </button>
            <button
              type="button"
              onClick={() => {
                setMediaPickerType("video");
                mediaInputRef.current?.click();
              }}
              className="flex-1 py-1.5 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1.5 border border-black/10 dark:border-white/10 text-zinc-600 dark:text-zinc-300 hover:bg-black/5 dark:hover:bg-white/10 transition-all cursor-pointer"
            >
              <Video size={13} /> Video
            </button>
          </div>

          {/* Background color picker for text updates */}
          {!mediaFile && (
            <div className="flex items-center justify-between pt-0.5">
              <span className="text-[10px] text-zinc-500 font-medium">Color:</span>
              <div className="flex gap-2">
                {STATUS_BG_COLORS.map((bg, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setSelectedBg(bg)}
                    className={`w-5 h-5 rounded-full ${bg} transition-transform cursor-pointer ${
                      selectedBg === bg ? "scale-125 ring-2 ring-accent-primary" : "opacity-70 hover:opacity-100"
                    }`}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Action buttons */}
          <div className="flex items-center justify-end gap-2 pt-1 border-t border-black/5 dark:border-white/5">
            <button
              type="button"
              onClick={() => {
                setIsCreatingStatus(false);
                clearMediaFile();
                setNewStatusText("");
              }}
              className="px-3 py-1.5 rounded-xl text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-white transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={(!newStatusText.trim() && !mediaFile) || isUploadingMedia}
              className="px-4 py-1.5 rounded-xl bg-accent-primary hover:bg-accent-primary/80 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-all disabled:opacity-40 cursor-pointer"
            >
              {isUploadingMedia ? <Loader size={12} className="animate-spin" /> : <Send size={12} />}
              <span>{isUploadingMedia ? "Uploading…" : "Post"}</span>
            </button>
          </div>
        </form>
      )}

      <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
        Recent updates
      </div>
      {(networkStatuses || []).length === 0 ? (
        <div className="p-6 text-center text-xs text-zinc-500 dark:text-zinc-400 bg-black/[0.02] dark:bg-white/[0.03] border border-black/10 dark:border-white/10 rounded-2xl">
          No status updates yet. Swipe back to Chats or tap + on My status.
        </div>
      ) : (
        <div className="space-y-1">
          {(networkStatuses || []).map((person, idx) => (
            <div
              key={person.id}
              onClick={() => onViewStatus?.({ type: "network", personIndex: idx, storyIndex: 0 })}
              className="flex items-center gap-3 p-2.5 rounded-2xl hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer bouncy-card animate-card-enter"
              style={idx < 10 ? { animationDelay: `${idx * 24}ms` } : undefined}
            >
              <img
                src={person.stories?.[0]?.mediaUrl || person.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(person.user || "User")}&background=27272a&color=ffffff`}
                alt={person.user}
                className="w-10 h-10 rounded-full object-cover ring-2 ring-emerald-500/70 p-0.5 shrink-0"
              />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-zinc-900 dark:text-white truncate">{person.user}</p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                  {(person.stories || []).length > 1 ? `${person.stories.length} updates` : person.stories?.[0]?.time || "Recently"}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="text-center text-[10px] text-zinc-400 dark:text-zinc-500 px-6 pt-1">
        Tip: swipe left / right anywhere here to switch tabs like WhatsApp.
      </p>
    </div>
  );

  const renderGroupsTabContent = () => (
    <div className="space-y-2 p-1">
      <button
        type="button"
        onClick={handleOpenGroupModal}
        className="w-full flex items-center gap-3 p-3 rounded-2xl bg-zinc-900 text-white dark:bg-white dark:text-black shadow-sm bouncy-card animate-card-enter"
      >
        <span className="w-10 h-10 rounded-2xl bg-white/15 dark:bg-black/10 flex items-center justify-center shrink-0">
          <span className="material-symbols-outlined text-xl">group_add</span>
        </span>
        <span className="text-left min-w-0">
          <span className="block text-xs font-bold">New group</span>
          <span className="block text-[11px] opacity-70 truncate">Create a group with your contacts</span>
        </span>
      </button>
      <div className="px-1 pt-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
        <span>Your groups</span>
        <span className="font-mono">{sortedRooms.length}</span>
      </div>
      {sortedRooms.length === 0 ? (
        <div className="p-8 text-center text-xs text-zinc-500">
          No groups yet. Tap New group above to create one.
        </div>
      ) : (
        sortedRooms.map(renderRoomCard)
      )}
    </div>
  );

  const renderCallsTabContent = () => {
    const myId = authUser?._id?.toString();
    const filteredCalls = (callHistory || []).filter((log) =>
      matchesCallFilter(log, myId, callsFilter, searchQuery)
    );

    const startRedial = (other, otherId, callType) => {
      if (!otherId) return;
      soundManager.initContext();
      startCall({
        targetUser: {
          _id: otherId,
          id: otherId,
          name: other?.username || "User",
          username: other?.username || "User",
          profilePic: other?.profilePic || "",
          authName: authUser?.username,
        },
        callType,
      });
    };

    return (
      <div className="space-y-2 p-1">
        <div className="flex items-center justify-between px-1 pt-1">
          <div className="flex items-center gap-1.5">
            {["all", "missed"].map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setCallsFilter(tab)}
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold capitalize bouncy-pill cursor-pointer transition-colors ${
                  callsFilter === tab
                    ? "bg-accent-primary text-white"
                    : "bg-black/[0.04] dark:bg-white/[0.06] text-zinc-600 dark:text-zinc-300"
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {(callHistory || []).length > 0 && !confirmClearCalls && (
              <button
                type="button"
                onClick={() => setConfirmClearCalls(true)}
                className="text-[11px] text-zinc-500 hover:text-rose-500 dark:text-zinc-400 transition-colors cursor-pointer"
              >
                Clear
              </button>
            )}
            {onOpenCalls && (
              <button type="button" onClick={onOpenCalls} className="text-[11px] font-semibold text-accent-primary hover:underline cursor-pointer">
                View all
              </button>
            )}
          </div>
        </div>

        {confirmClearCalls && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-[11px] animate-scaleIn">
            <span className="text-rose-500 dark:text-rose-400 font-medium">Clear call logs?</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setConfirmClearCalls(false)}
                className="px-2 py-0.5 rounded-full bg-black/10 dark:bg-white/10 text-zinc-700 dark:text-zinc-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await clearCallHistory();
                  setConfirmClearCalls(false);
                }}
                className="px-2 py-0.5 rounded-full bg-rose-500 text-white font-semibold cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {isCallHistoryLoading && (callHistory || []).length === 0 ? (
          <div className="flex items-center justify-center py-10 gap-2 text-zinc-500 text-xs">
            <span className="material-symbols-outlined text-base animate-spin">progress_activity</span>
            Loading calls…
          </div>
        ) : filteredCalls.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500">
            {(callHistory || []).length === 0
              ? "No calls yet. Your recent calls will appear here."
              : "No matching calls."}
          </div>
        ) : (
          filteredCalls.slice(0, 30).map((log, idx) => {
            const { other, otherId, missed, label, tone } = describeCallLog(log, myId);
            const duration = formatCallDuration(log.durationSec);
            const isSelf = myId && otherId && String(otherId) === myId;
            return (
              <div
                key={log._id}
                onClick={() => {
                  if (!isSelf && otherId) {
                    useChatStore.getState().openChatById?.(otherId, "user", other);
                  }
                }}
                className="flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-black/[0.02] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 bouncy-card animate-card-enter cursor-pointer"
                style={idx < 10 ? { animationDelay: `${idx * 24}ms` } : undefined}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src={other?.profilePic || `https://ui-avatars.com/api/?name=${encodeURIComponent(other?.username || "User")}&background=27272a&color=ffffff`}
                    alt={other?.username}
                    className="w-9 h-9 rounded-full object-cover border border-black/10 dark:border-white/10 shrink-0"
                  />
                  <div className="min-w-0">
                    <p className={`text-xs font-semibold truncate ${missed ? "text-rose-500" : "text-zinc-900 dark:text-white"}`}>
                      {other?.username || "User"}
                    </p>
                    <p className={`text-[10px] truncate ${missed ? tone : "text-zinc-500 dark:text-zinc-400"}`}>
                      {label} • {log.callType === "audio" ? "Voice" : "Video"}
                      {duration ? ` • ${duration}` : ""} • {formatCallTimestamp(log.startedAt)}
                    </p>
                  </div>
                </div>
                {!isSelf && (
                  <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => startRedial(other, otherId, "audio")}
                      className="p-2 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25 bouncy-icon cursor-pointer"
                      title="Voice Call"
                    >
                      <span className="material-symbols-outlined text-[17px]">call</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => startRedial(other, otherId, "video")}
                      className="p-2 rounded-full bg-accent-primary/15 text-accent-primary hover:bg-accent-primary/25 bouncy-icon cursor-pointer"
                      title="Video Call"
                    >
                      <span className="material-symbols-outlined text-[17px]">videocam</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    );
  };

  return (
    <section
      aria-label="Chats List"
      className="h-full flex flex-col p-0 md:p-3 text-on-surface select-none overflow-hidden transition-colors duration-200 bg-transparent"
    >
      {/* 1. Sleek Top Header Bar with Actions */}
      <div
        className="flex flex-col gap-2 pb-2 px-3 sm:px-4 border-b border-[var(--glass-border)] md:border-b-0 bg-[var(--glass-header)] md:bg-transparent backdrop-blur-2xl md:backdrop-blur-none"
        style={{ paddingTop: "max(env(safe-area-inset-top, 0px), 10px)" }}
      >
        <div className="flex items-center justify-between pt-1">
          <div className="flex items-center gap-2.5">
            {onOpenProfile && (
              <button
                type="button"
                onClick={onOpenProfile}
                className="md:hidden relative shrink-0 w-8 h-8 bouncy-icon cursor-pointer"
                title="Open Profile & Status"
              >
                <img
                  src={
                    authUser?.profilePic ||
                    `https://ui-avatars.com/api/?name=${encodeURIComponent(authUser?.username || "User")}&background=27272a&color=ffffff&bold=true`
                  }
                  alt={authUser?.username || "User"}
                  className="w-full h-full rounded-full object-cover border border-black/10 dark:border-white/15"
                />
                <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#121117] z-10" />
              </button>
            )}
            <div className="flex items-center cursor-pointer bouncy-pill" onClick={() => setSelectedChat(null)}>
              <h1 className="font-bold tracking-tight text-zinc-900 dark:text-white text-xl leading-tight">
                {mobileTab === "updates" ? "Updates" : mobileTab === "groups" ? "Groups" : mobileTab === "calls" ? "Calls" : "Chats"}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {/* 24-Hour Status Stories Button (Mobile Only, hidden when already on Updates tab) */}
            {onOpenStatus && mobileTab !== "updates" && (
              <button
                onClick={onOpenStatus}
                className="md:hidden p-2 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/10 bouncy-icon"
                title="Status Stories"
                type="button"
              >
                <span className="material-symbols-outlined text-xl">motion_photos_on</span>
              </button>
            )}

            {/* New Group Button (Mobile Only) */}
            <button
              onClick={handleOpenGroupModal}
              className="md:hidden p-2 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/10 bouncy-icon"
              title="New Group"
              type="button"
            >
              <span className="material-symbols-outlined text-xl">group_add</span>
            </button>

            {/* Add Contact Button (Mobile Only) */}
            <button
              onClick={onOpenAddFriend}
              className="md:hidden relative p-2 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/10 bouncy-icon"
              title="Add Contact"
              type="button"
            >
              <span className="material-symbols-outlined text-xl">person_add</span>
              {pendingCount > 0 && (
                <span className="absolute -top-1 -right-1 px-1.5 py-0.2 rounded-full bg-zinc-900 text-white dark:bg-white dark:text-black font-mono text-[9px] font-bold shadow-md animate-badge-pop">
                  {pendingCount}
                </span>
              )}
            </button>

            {/* Options Dropdown Menu */}
            <div className="relative" ref={optionsDropdownRef}>
              <button
                onPointerEnter={() => {
                  preloadLazyComponents(SIDEBAR_LAZY_MODALS);
                  onPreloadModals?.();
                }}
                onPointerDown={() => {
                  preloadLazyComponents(SIDEBAR_LAZY_MODALS);
                  onPreloadModals?.();
                }}
                onClick={() => {
                  preloadLazyComponents(SIDEBAR_LAZY_MODALS);
                  onPreloadModals?.();
                  setShowOptionsDropdown(!showOptionsDropdown);
                }}
                className="p-2 md:p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/10 bouncy-icon"
                title="More options"
                type="button"
              >
                <span className="material-symbols-outlined text-xl md:text-lg">more_vert</span>
              </button>

              
            </div>
          </div>
        </div>

        {/* Search Bar with ⌘K — Chats tab only on mobile */}
        <div className={`w-full px-3 sm:px-4 mt-1 ${mobileTab === "chats" ? "block" : "hidden"}`}>
          <div className="relative flex items-center w-full search-pill-bounce">
            <span className="material-symbols-outlined absolute left-3 text-zinc-400 dark:text-zinc-500 pointer-events-none text-base">
              search
            </span>
            <input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-9 sm:pr-11 py-2 rounded-full text-zinc-900 dark:text-white placeholder:text-zinc-400 dark:placeholder:text-zinc-500 text-xs focus:outline-none focus:ring-1 focus:ring-zinc-400/50 dark:focus:ring-white/40 transition-all bg-black/[0.04] dark:bg-white/5 border border-black/10 dark:border-white/10"
              placeholder="Search or start new chat..."
              type="text"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-3 p-0.5 rounded-full text-zinc-400 hover:text-zinc-700 dark:hover:text-white bouncy-icon"
                title="Clear search"
              >
                <span className="material-symbols-outlined text-sm">close</span>
              </button>
            ) : (
              <kbd className="hidden sm:inline-block absolute right-3 px-1.5 py-0.5 rounded-md bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 text-zinc-500 dark:text-zinc-400 font-mono text-[9px] pointer-events-none">
                ⌘K
              </kbd>
            )}
          </div>
        </div>

        {/* Category Filter Tabs: All, Unread, Requests, Groups, Direct — Chats tab only on mobile */}
        <div className={`relative select-none px-3 sm:px-4 ${mobileTab === "chats" ? "" : "hidden"}`}>
          <div ref={tabsRef} className="relative flex items-center gap-1 overflow-x-auto no-scrollbar pt-1.5 pb-1">
            {filterIndicator.visible && (
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute top-0 left-0 rounded-full bg-zinc-900 dark:bg-white shadow-md z-0 ${
                  filterIndicator.animate ? "sliding-indicator" : "sliding-indicator-static"
                }`}
                style={{
                  width: `${filterIndicator.width}px`,
                  height: `${filterIndicator.height}px`,
                  transform: `translate3d(${filterIndicator.left}px, ${filterIndicator.top}px, 0)`,
                }}
              />
            )}
            <button
              data-filter-tab="all"
              onClick={() => setActiveFilter("all")}
            className={`relative z-10 flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium shrink-0 bouncy-pill ${
              activeFilter === "all"
                ? "text-white dark:text-[#0d0c11] font-bold"
                : "text-zinc-600 hover:text-zinc-900 hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/5"
            }`}
            type="button"
          >
            <span>All</span>
            <span className="text-[10px] opacity-75 font-mono">({allCount})</span>
          </button>

          <button
            data-filter-tab="unread"
            onClick={() => setActiveFilter("unread")}
            className={`relative z-10 flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium shrink-0 bouncy-pill ${
              activeFilter === "unread"
                ? "text-white dark:text-[#0d0c11] font-bold"
                : "text-zinc-600 hover:text-zinc-900 hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/5"
            }`}
            type="button"
          >
            <span>Unread</span>
            {totalUnreadCount > 0 && (
              <span className={`px-1.5 py-0.2 rounded-full text-[9px] font-bold animate-badge-pop ${
                activeFilter === "unread"
                  ? "bg-white text-zinc-900 dark:bg-black dark:text-white"
                  : "bg-zinc-900 text-white dark:bg-white dark:text-black"
              }`}>
                {totalUnreadCount}
              </span>
            )}
          </button>

          {pendingCount > 0 && (
            <button
              data-filter-tab="requests"
              onClick={() => setActiveFilter("requests")}
              className={`relative z-10 flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium shrink-0 bouncy-pill ${
                activeFilter === "requests"
                  ? "text-white dark:text-[#0d0c11] font-bold"
                  : "text-zinc-900 bg-black/5 border border-black/10 hover:bg-black/10 dark:text-white dark:bg-white/10 dark:border-white/20 dark:hover:bg-white/20 font-semibold"
              }`}
              type="button"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-white animate-pulse" />
              <span>Requests</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[9px] font-bold animate-badge-pop ${
                activeFilter === "requests"
                  ? "bg-white text-zinc-900 dark:bg-black dark:text-white"
                  : "bg-zinc-900 text-white dark:bg-white dark:text-black"
              }`}>
                {pendingCount}
              </span>
            </button>
          )}

          <button
            data-filter-tab="groups"
            onClick={() => setActiveFilter("groups")}
            className={`relative z-10 flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium shrink-0 bouncy-pill ${
              activeFilter === "groups"
                ? "text-white dark:text-[#0d0c11] font-bold"
                : "text-zinc-600 hover:text-zinc-900 hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/5"
            }`}
            type="button"
          >
            <span>Groups</span>
            <span className="text-[10px] opacity-75 font-mono">({roomsCount})</span>
          </button>

          <button
            data-filter-tab="channels"
            onClick={() => setActiveFilter("channels")}
            className={`relative z-10 flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium shrink-0 bouncy-pill ${
              activeFilter === "channels"
                ? "text-white dark:text-[#0d0c11] font-bold"
                : "text-zinc-600 hover:text-zinc-900 hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/5"
            }`}
            type="button"
          >
            <span>Channels</span>
            <span className="text-[10px] opacity-75 font-mono">({channelsCount})</span>
          </button>

          <button
            data-filter-tab="direct"
            onClick={() => setActiveFilter("direct")}
            className={`relative z-10 flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium shrink-0 bouncy-pill ${
              activeFilter === "direct"
                ? "text-white dark:text-[#0d0c11] font-bold"
                : "text-zinc-600 hover:text-zinc-900 hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/5"
            }`}
            type="button"
          >
            <span>Direct</span>
            <span className="text-[10px] opacity-75 font-mono">({directCount})</span>
          </button>

          <button
            data-filter-tab="archived"
            onClick={() => setActiveFilter("archived")}
            className={`relative z-10 flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium shrink-0 bouncy-pill ${
              activeFilter === "archived"
                ? "text-white dark:text-[#0d0c11] font-bold"
                : "text-zinc-600 hover:text-zinc-900 hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/5"
            }`}
            type="button"
          >
            <span>Archived</span>
          </button>
          </div>
          {!tabsAtStart && (
            <>
              <div
                className="absolute left-0 top-0 bottom-0 w-7 pointer-events-none"
                style={{ background: "linear-gradient(to right, rgb(var(--bg-sidebar-rgb)), transparent)" }}
              />
              <button
                type="button"
                onClick={() => scrollTabs(-1)}
                title="Scroll tabs left"
                className="absolute left-0 top-0 bottom-0 w-7 hidden md:flex items-center justify-start text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors"
              >
                <span className="material-symbols-outlined text-xl drop-shadow">chevron_left</span>
              </button>
            </>
          )}
          {!tabsAtEnd && (
            <>
              <div
                className="absolute right-0 top-0 bottom-0 w-7 pointer-events-none"
                style={{ background: "linear-gradient(to left, rgb(var(--bg-sidebar-rgb)), transparent)" }}
              />
              <button
                type="button"
                onClick={() => scrollTabs(1)}
                title="More filters — scroll right"
                className="absolute right-0 top-0 bottom-0 w-7 hidden md:flex items-center justify-end animate-fadeIn text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors"
              >
                <span className="material-symbols-outlined text-xl drop-shadow">chevron_right</span>
              </button>
            </>
          )}
        </div>

        {/* Label folders toolbar — hidden entirely when no labels exist
            so it never leaves a dead gap in the header */}
        {/* Label folders toolbar — chats tab only (desktop included) */}
        {(labels || []).length > 0 && mobileTab === "chats" && (
          <div className="flex items-center gap-1.5 pt-1 pb-0.5 select-none">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar flex-1 min-w-0">
            {(labels || []).map((label) => {
              const active = activeLabelFilter === label._id;
              return (
                <button
                  key={label._id}
                  onClick={() => setActiveLabelFilter(active ? null : label._id)}
                  className={`flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-semibold shrink-0 border transition-all ${
                    active
                      ? "border-accent-primary bg-accent-primary/15 text-accent-primary"
                      : "border-black/10 dark:border-white/10 text-zinc-500 dark:text-zinc-400 hover:text-theme-main"
                  }`}
                  type="button"
                  title={`Show chats labeled ${label.name}`}
                >
                  <span className="w-2 h-2 rounded-full" style={{ background: label.color }} />
                  <span className="max-w-[80px] truncate">{label.name}</span>
                </button>
              );
            })}
          </div>
          <button
            onClick={() => setShowLabelsManager(true)}
            className="p-1.5 rounded-full text-zinc-500 hover:text-theme-main hover:bg-black/5 dark:text-zinc-400 dark:hover:bg-white/10 transition-colors shrink-0"
            type="button"
            title="Manage labels"
          >
            <span className="material-symbols-outlined text-[16px]">label</span>
          </button>
          </div>
        )}
        {activeLabelFilter && (
          <div className="flex items-center justify-between px-1 pt-0.5 text-[11px] text-theme-muted">
            <span className="truncate">
              Filtered by {(labels || []).find((l) => l._id === activeLabelFilter)?.name || "label"}
            </span>
            <button type="button" onClick={() => setActiveLabelFilter(null)} className="text-accent-primary font-semibold shrink-0 ml-2">
              Clear
            </button>
          </div>
        )}
      </div>

      {/* 2. Pending Friend Requests Banner List — Chats tab only on mobile */}
      {incomingRequests && incomingRequests.length > 0 && (
        <div className={`my-2 p-2.5 rounded-2xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/10 dark:border-white/20 backdrop-blur-xl shadow-glass flex-col gap-2 shrink-0 animate-fadeIn ${mobileTab === "chats" ? "flex" : "hidden"}`}>
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500 dark:bg-white animate-pulse" />
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-900 dark:text-white">
                Friend Requests ({incomingRequests.length})
              </span>
            </div>
            {onOpenAddFriend && (
              <button
                type="button"
                onClick={onOpenAddFriend}
                className="text-[10px] text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white transition-colors cursor-pointer"
              >
                View all
              </button>
            )}
          </div>

          <div className="space-y-1.5 max-h-40 overflow-y-auto custom-scrollbar">
            {incomingRequests.map((req) => {
              const sender = req.sender || {};
              const isLoading = actionLoadingId === req._id;

              return (
                <div
                  key={req._id}
                  className="p-2 rounded-xl bg-black/[0.02] border border-black/10 hover:bg-black/[0.05] dark:bg-white/[0.04] dark:border-white/10 dark:hover:bg-white/[0.08] transition-all flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      className="w-8 h-8 rounded-full object-cover shrink-0 border border-black/10 dark:border-white/10"
                      alt={sender.username || "Contact"}
                      src={
                        sender.profilePic ||
                        `https://ui-avatars.com/api/?name=${encodeURIComponent(
                          sender.username || "User"
                        )}&background=27272a&color=ffffff`
                      }
                    />
                    <div className="flex flex-col min-w-0">
                      <span className="text-xs font-semibold truncate text-zinc-900 dark:text-white">
                        {sender.username || "Unknown User"}
                      </span>
                      <span className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                        {sender.status || "Wants to connect"}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleAcceptRequest(req._id)}
                      disabled={isLoading}
                      className="px-2.5 py-1 rounded-lg bg-zinc-900 text-white dark:bg-white dark:text-black text-[11px] font-bold hover:bg-zinc-800 dark:hover:bg-zinc-200 transition-all active:scale-95 disabled:opacity-50 shadow-sm flex items-center gap-1 cursor-pointer"
                      title="Accept Request"
                    >
                      <span className="material-symbols-outlined text-xs">check</span>
                      <span>Accept</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRejectRequest(req._id)}
                      disabled={isLoading}
                      className="p-1 rounded-lg text-zinc-500 hover:text-red-500 hover:bg-red-500/10 dark:text-zinc-400 dark:hover:text-red-400 dark:hover:bg-red-500/10 transition-colors disabled:opacity-50 cursor-pointer"
                      title="Decline"
                    >
                      <span className="material-symbols-outlined text-xs">close</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. Global User Search Results (When typing) */}
      {searchQuery.trim().length >= 2 && searchResults.length > 0 && (
        <div className="mb-2 p-2 rounded-2xl bg-white/95 dark:bg-[#14131a]/90 border border-black/10 dark:border-white/10 shadow-xl flex flex-col gap-1 shrink-0 max-h-48 overflow-y-auto custom-scrollbar">
          <div className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400 uppercase font-semibold px-1">
            Global Search
          </div>
          {searchResults.map((user) => {
            const isAlreadyFriend = friends.some((f) => f._id?.toString() === user._id?.toString()) || user.relationship === "friend";
            const isMe = user._id?.toString() === authUser?._id?.toString() || user.relationship === "self";
            const isPendingOutgoing =
              user.relationship === "pending_outgoing" ||
              outgoingRequests?.some((r) => (r.receiver?._id || r.receiver)?.toString() === user._id?.toString());
            const isPendingIncoming =
              user.relationship === "pending_incoming" ||
              incomingRequests?.some((r) => (r.sender?._id || r.sender)?.toString() === user._id?.toString());
            const isLoading = actionLoadingId === user._id;

            return (
              <div
                key={user._id}
                onClick={() => {
                  selectChat({
                    id: user._id,
                    name: user.username,
                    type: "user",
                    avatar: user.profilePic,
                    status: user.status || "Available",
                    email: user.email,
                  });
                }}
                className="flex items-center justify-between p-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer group"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src={user.profilePic || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.username || "User")}&background=27272a&color=ffffff`}
                    alt={user.username}
                    className="w-8 h-8 rounded-full object-cover border border-black/10 dark:border-white/10 shrink-0"
                  />
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-zinc-900 dark:text-white block truncate">{user.username}</span>
                    <span className="text-[10px] text-zinc-500 dark:text-zinc-400 block truncate">{user.email}</span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0 ml-2" onClick={(e) => e.stopPropagation()}>
                  {isMe ? (
                    <span className="text-[10px] text-zinc-500 font-mono px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/5">You</span>
                  ) : isAlreadyFriend ? (
                    <button
                      type="button"
                      onClick={() => {
                        selectChat({
                          id: user._id,
                          name: user.username,
                          type: "user",
                          avatar: user.profilePic,
                          status: user.status || "Available",
                          email: user.email,
                        });
                      }}
                      className="px-2.5 py-1 rounded-full bg-zinc-900 text-white dark:bg-white dark:text-black text-[11px] font-bold shadow-sm hover:bg-zinc-800 dark:hover:bg-zinc-200 transition-all active:scale-95 flex items-center gap-1"
                      title="Open conversation"
                    >
                      <span className="material-symbols-outlined text-xs">chat</span>
                      <span>Chat</span>
                    </button>
                  ) : isPendingOutgoing ? (
                    <div className="px-2.5 py-1 rounded-full bg-black/5 border border-black/10 dark:bg-white/10 dark:border-white/20 text-zinc-600 dark:text-zinc-300 text-[10px] font-medium flex items-center gap-1">
                      <span className="material-symbols-outlined text-xs text-zinc-900 dark:text-white">done</span>
                      <span>Sent</span>
                    </div>
                  ) : isPendingIncoming ? (
                    <button
                      type="button"
                      onClick={() => {
                        const req = incomingRequests.find((r) => (r.sender?._id || r.sender)?.toString() === user._id?.toString());
                        if (req) handleAcceptRequest(req._id);
                      }}
                      disabled={isLoading}
                      className="px-2.5 py-1 rounded-full bg-zinc-900 text-white dark:bg-white dark:text-black text-[11px] font-bold shadow-sm hover:bg-zinc-800 dark:hover:bg-zinc-200 transition-all active:scale-95 flex items-center gap-1"
                      title="Accept request"
                    >
                      <span className="material-symbols-outlined text-xs">check</span>
                      <span>Accept</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={async () => {
                        await handleSendRequest(user._id);
                      }}
                      disabled={isLoading}
                      className="px-3 py-1.5 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200 text-xs font-semibold shadow-md transition-all active:scale-95 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      title="Send Contact Request"
                    >
                      {isLoading ? (
                        <span className="material-symbols-outlined text-xs animate-spin">progress_activity</span>
                      ) : (
                        <span className="material-symbols-outlined text-xs">person_add</span>
                      )}
                      <span>Add</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 3b. Matching messages across all chats (unified search) */}
      {searchQuery.trim().length >= 2 && (isGlobalSearchLoading || globalSearchResults.length > 0) && (
        <div className="mb-2 p-2 rounded-2xl bg-white/95 dark:bg-[#14131a]/90 border border-black/10 dark:border-white/10 shadow-xl flex flex-col gap-1 shrink-0 max-h-56 overflow-y-auto custom-scrollbar">
          <div className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400 uppercase font-semibold px-1 flex items-center justify-between">
            <span>Messages</span>
            <span className="flex items-center gap-1">
              {!isGlobalSearchLoading && <span>{globalSearchResults.length}</span>}
              <button
                type="button"
                onClick={() => setShowSearchFilters((v) => !v)}
                title="Message filters"
                className={`p-0.5 rounded-full transition-colors ${
                  searchMediaOnly || searchFrom || searchTo || showSearchFilters
                    ? "text-accent-primary"
                    : "text-zinc-400 hover:text-zinc-700 dark:hover:text-white"
                }`}
              >
                <span className="material-symbols-outlined text-[15px]">tune</span>
              </button>
            </span>
          </div>
          {showSearchFilters && (
            <div className="flex flex-wrap items-center gap-1.5 px-1 py-1">
              <button
                type="button"
                onClick={() => setSearchMediaOnly((v) => !v)}
                className={`px-2 py-1 rounded-full text-[10px] font-semibold border transition-all ${
                  searchMediaOnly
                    ? "border-accent-primary bg-accent-primary/15 text-accent-primary"
                    : "border-black/10 dark:border-white/10 text-zinc-500 dark:text-zinc-400"
                }`}
              >
                Media
              </button>
              <input
                type="date"
                value={searchFrom}
                onChange={(e) => setSearchFrom(e.target.value)}
                title="From date"
                className="glass-input rounded-full px-2 py-1 text-[10px] text-theme-main border border-black/10 dark:border-white/10 max-w-[118px]"
              />
              <input
                type="date"
                value={searchTo}
                onChange={(e) => setSearchTo(e.target.value)}
                title="To date"
                className="glass-input rounded-full px-2 py-1 text-[10px] text-theme-main border border-black/10 dark:border-white/10 max-w-[118px]"
              />
              {(searchMediaOnly || searchFrom || searchTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchMediaOnly(false);
                    setSearchFrom("");
                    setSearchTo("");
                  }}
                  className="text-[10px] font-semibold text-accent-primary hover:underline"
                >
                  Clear
                </button>
              )}
            </div>
          )}
          {isGlobalSearchLoading && globalSearchResults.length === 0 ? (
            <div className="flex items-center justify-center py-6 gap-2 text-zinc-500 dark:text-zinc-400">
              <span className="material-symbols-outlined text-base animate-spin">progress_activity</span>
              <span className="text-[11px]">Searching messages...</span>
            </div>
          ) : (
            globalSearchResults.map((m) => (
              <div
                key={m._id}
                onClick={() => {
                  jumpToMessage(m);
                  setSearchQuery("");
                }}
                className="p-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <span className="text-[11px] font-semibold text-accent-primary truncate">
                    {getResultChatName(m, rooms)}
                  </span>
                  <span className="text-[10px] text-zinc-500 dark:text-zinc-400 shrink-0">
                    {m.createdAt
                      ? new Date(m.createdAt).toLocaleDateString([], { month: "short", day: "numeric" })
                      : ""}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-700 dark:text-zinc-300 truncate">
                  {getSearchSnippet(m, searchQuery)}
                </p>
              </div>
            ))
          )}
        </div>
      )}

      {/* 4. Conversation List - desktop single pane, true swipeable pager on mobile */}

      <div
        ref={pagerViewportRef}
        onTouchStart={handlePagerTouchStart}
        onTouchMove={handlePagerTouchMove}
        onTouchEnd={handlePagerTouchEnd}
        onTouchCancel={handlePagerTouchEnd}
        className="flex-1 min-h-0 overflow-hidden touch-pan-y"
      >
        <div
          ref={pagerTrackRef}
          className="flex h-full"
          style={{
            transform: `translate3d(${-mobileTabIndex * viewportW + (isPagerDragging ? gestureRef.current?.dx || 0 : 0)}px, 0, 0)`,
            transition: isPagerDragging ? "none" : "transform 380ms cubic-bezier(0.28, 1.32, 0.44, 1)",
            willChange: isPagerDragging ? "transform" : "auto",
          }}
        >
          {/* Page: Chats */}
          <div
            onTouchStart={handleListTouchStart}
            onTouchMove={handleListTouchMove}
            onTouchEnd={handleListTouchEnd}
            onTouchCancel={handleListTouchEnd}
            className="w-full shrink-0 h-full min-h-0 overflow-y-auto overflow-x-hidden px-1 pb-2.5 custom-scrollbar"
          >
            <div key={activeFilter} className="space-y-1 px-0.5 pt-0.5 pb-1 animate-tab-flow">
        {/* Empty States */}
        {activeFilter === "unread" && totalUnreadCount === 0 && (
          <div className="p-8 text-center text-zinc-500 text-xs">No unread chats.</div>
        )}
        {activeFilter === "groups" && filteredRooms.length === 0 && (
          <div className="p-8 text-center text-zinc-500 text-xs">No groups found.</div>
        )}
        {activeFilter === "direct" && filteredFriends.length === 0 && (
          <div className="p-8 text-center text-zinc-500 text-xs">No direct contacts yet.</div>
        )}

        {/* Requests Tab Dedicated View */}
        {activeFilter === "requests" && (
          <div className="space-y-2 p-1">
            <div className="px-1 py-1 flex items-center justify-between text-[10px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
              <span>Incoming Friend Requests</span>
              <span className="text-[9px] font-mono">{incomingRequests.length}</span>
            </div>
            {incomingRequests.length === 0 ? (
              <div className="p-8 text-center text-zinc-500 text-xs">No pending friend requests.</div>
            ) : (
              incomingRequests.map((req) => {
                const sender = req.sender || {};
                const isLoading = actionLoadingId === req._id;

                return (
                  <div
                    key={req._id}
                    className="p-3 rounded-2xl bg-black/[0.02] border border-black/10 hover:bg-black/[0.05] dark:bg-white/[0.05] dark:border-white/10 dark:hover:bg-white/[0.08] transition-all flex items-center justify-between gap-3 shadow-sm"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        className="w-10 h-10 rounded-full object-cover shrink-0 border border-black/10 dark:border-white/10 shadow-sm"
                        alt={sender.username || "User"}
                        src={
                          sender.profilePic ||
                          `https://ui-avatars.com/api/?name=${encodeURIComponent(
                            sender.username || "User"
                          )}&background=27272a&color=ffffff&bold=true`
                        }
                      />
                      <div className="flex flex-col min-w-0">
                        <span className="text-xs font-semibold text-zinc-900 dark:text-white truncate">
                          {sender.username || "Unknown User"}
                        </span>
                        <span className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                          {sender.status || "Wants to connect"}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleAcceptRequest(req._id)}
                        disabled={isLoading}
                        className="px-3 py-1.5 rounded-xl bg-zinc-900 text-white dark:bg-white dark:text-black text-xs font-bold hover:bg-zinc-800 dark:hover:bg-zinc-200 transition-all active:scale-95 disabled:opacity-50 shadow-sm flex items-center gap-1 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-xs">check</span>
                        <span>Accept</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRejectRequest(req._id)}
                        disabled={isLoading}
                        className="p-1.5 rounded-xl text-zinc-500 hover:text-red-500 hover:bg-red-500/10 dark:text-zinc-400 dark:hover:text-red-400 dark:hover:bg-red-500/10 transition-colors disabled:opacity-50 cursor-pointer"
                        title="Decline"
                      >
                        <span className="material-symbols-outlined text-sm">close</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* ALL TAB: Unified Chat Stream (Groups + Direct merged, chronologically sorted by recent activity) */}
        {activeFilter === "all" && (
          visibleChatsList.length === 0 ? (
            <div className="p-8 text-center text-zinc-500 text-xs">
              No conversations yet. Start a chat or create a group!
            </div>
          ) : (
            visibleChatsList.map(renderChatCard)
          )
        )}

        {/* ARCHIVED TAB: Unified Chat Stream for Archived Chats */}
        {activeFilter === "archived" && (
          visibleChatsList.length === 0 ? (
            <div className="p-8 text-center text-zinc-500 text-xs">
              No archived chats.
            </div>
          ) : (
            visibleChatsList.map(renderChatCard)
          )
        )}

        {/* UNREAD TAB: Unified Unread Stream */}
        {activeFilter === "unread" && (
          unreadChats.length === 0 ? (
            <div className="p-8 text-center text-zinc-500 text-xs">
              No unread messages.
            </div>
          ) : (
            unreadChats.map(renderChatCard)
          )
        )}

        {/* GROUPS TAB: Only Groups sorted by recent */}
        {activeFilter === "groups" && (
          sortedRooms.length === 0 ? (
            <div className="p-8 text-center text-zinc-500 text-xs">
              No groups found.
            </div>
          ) : (
            sortedRooms.map(renderRoomCard)
          )
        )}

        {/* DIRECT TAB: Only Direct Chats sorted by recent */}
        {activeFilter === "direct" && (
          sortedFriends.length === 0 ? (
            <div className="p-8 text-center text-zinc-500 text-xs">
              No direct chats found.
            </div>
          ) : (
            sortedFriends.map(renderFriendCard)
          )
        )}

        {/* CHANNELS TAB: Followed broadcast channels + discovery */}
        {activeFilter === "channels" && (
          <>
            <button
              type="button"
              onClick={() => setShowChannelsModal(true)}
              className="w-full flex items-center justify-center gap-1.5 p-2.5 mb-1 rounded-2xl text-xs font-bold text-accent-primary bg-accent-primary/10 border border-accent-primary/25 hover:bg-accent-primary/20 bouncy-pill"
            >
              <span className="material-symbols-outlined text-[16px]">travel_explore</span>
              Discover channels
            </button>
            {sortedChannels.length === 0 ? (
              <div className="p-8 text-center text-zinc-500 text-xs">
                No followed channels yet.
              </div>
            ) : (
              sortedChannels.map(renderRoomCard)
            )}
          </>
        )}
            </div>
          </div>
          {/* Page: Updates */}
          <div
            onTouchStart={handleListTouchStart}
            onTouchMove={handleListTouchMove}
            onTouchEnd={handleListTouchEnd}
            onTouchCancel={handleListTouchEnd}
            className="w-full shrink-0 h-full min-h-0 overflow-y-auto overflow-x-hidden px-1 pb-2.5 custom-scrollbar"
          >
            {renderUpdatesTabContent()}
          </div>
          {/* Page: Groups */}
          <div
            onTouchStart={handleListTouchStart}
            onTouchMove={handleListTouchMove}
            onTouchEnd={handleListTouchEnd}
            onTouchCancel={handleListTouchEnd}
            className="w-full shrink-0 h-full min-h-0 overflow-y-auto overflow-x-hidden px-1 pb-2.5 custom-scrollbar space-y-1"
          >
            {renderGroupsTabContent()}
          </div>
          {/* Page: Calls */}
          <div
            onTouchStart={handleListTouchStart}
            onTouchMove={handleListTouchMove}
            onTouchEnd={handleListTouchEnd}
            onTouchCancel={handleListTouchEnd}
            className="w-full shrink-0 h-full min-h-0 overflow-y-auto overflow-x-hidden px-1 pb-2.5 custom-scrollbar"
          >
            {renderCallsTabContent()}
          </div>
        </div>
      </div>

      <Suspense fallback={SIDEBAR_SUSPENSE_FALLBACK}>
        {isLocalCreateGroupOpen && <CreateGroupModal onClose={() => setIsLocalCreateGroupOpen(false)} />}
        {showLabelsManager && <LabelsManagerModal onClose={() => setShowLabelsManager(false)} />}
        {showChannelsModal && (
          <ChannelsModal onClose={() => setShowChannelsModal(false)} onOpenChannel={openChannelChat} />
        )}
      </Suspense>

      {showOptionsDropdown && typeof document !== "undefined" && createPortal(
        <>
          <div
            className="fixed inset-0 z-[99998] bg-black/40 animate-backdropIn"
            onClick={(e) => {
              e.stopPropagation();
              setShowOptionsDropdown(false);
            }}
          />
          <div
            ref={optionsMenuRef}
            style={{ ...getOptionsDropdownStyle(), backgroundColor: "var(--glass-heavy-opaque, #0a1812)" }}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            className="rounded-2xl bg-white dark:bg-[#0a1812] text-theme-main border border-black/10 dark:border-emerald-500/25 shadow-2xl py-1.5 animate-scaleIn select-none text-[13px] overflow-hidden"
          >
            {onOpenProfile && (
              <button
                onClick={() => { onOpenProfile(); setShowOptionsDropdown(false); }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-theme-main hover:bg-[var(--glass-hover)] hover:text-accent-primary transition-colors text-left text-xs font-medium cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px] text-accent-primary">person</span>
                <span>My Profile</span>
              </button>
            )}
            {onOpenStarred && (
              <button
                onClick={() => { onOpenStarred(); setShowOptionsDropdown(false); }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-theme-main hover:bg-[var(--glass-hover)] hover:text-accent-primary transition-colors text-left text-xs font-medium cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px] text-accent-primary">star</span>
                <span>Starred Messages</span>
              </button>
            )}
            {onOpenAddFriend && (
              <button
                onClick={() => { onOpenAddFriend(); setShowOptionsDropdown(false); }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-theme-main hover:bg-[var(--glass-hover)] hover:text-accent-primary transition-colors text-left text-xs font-medium cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px] text-accent-primary">person_add</span>
                <span>Contacts ({friends?.length || 0})</span>
                {pendingCount > 0 && (
                  <span className="ml-auto px-1.5 rounded-full bg-emerald-500 text-black font-mono text-[9px] font-bold">
                    {pendingCount}
                  </span>
                )}
              </button>
            )}
            {onOpenSetStatus && (
              <button
                onClick={() => { onOpenSetStatus(); setShowOptionsDropdown(false); }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-theme-main hover:bg-[var(--glass-hover)] hover:text-accent-primary transition-colors text-left text-xs font-medium cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px] text-accent-primary">sentiment_satisfied</span>
                <span>Set Status Mood</span>
              </button>
            )}
            <button
              onClick={() => { setShowLabelsManager(true); setShowOptionsDropdown(false); }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-theme-main hover:bg-[var(--glass-hover)] hover:text-accent-primary transition-colors text-left text-xs font-medium cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px] text-accent-primary">label</span>
              <span>Chat Labels</span>
            </button>
            {!Capacitor.isNativePlatform() && handleInstallPWA && (
              <button
                onClick={() => { handleInstallPWA(); setShowOptionsDropdown(false); }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-theme-main hover:bg-[var(--glass-hover)] hover:text-accent-primary transition-colors text-left text-xs font-medium cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px] text-accent-primary">install_desktop</span>
                <span>Install Pulse PWA</span>
              </button>
            )}
            {onOpenJoinGroup && (
              <button
                onClick={() => { onOpenJoinGroup(); setShowOptionsDropdown(false); }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-theme-main hover:bg-[var(--glass-hover)] hover:text-accent-primary transition-colors text-left text-xs font-medium cursor-pointer"
              >
                <Ticket size={16} className="text-accent-primary shrink-0" />
                <span>Join Group with Code</span>
              </button>
            )}
            {onOpenBroadcast && (
              <button
                onClick={() => { onOpenBroadcast(); setShowOptionsDropdown(false); }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-theme-main hover:bg-[var(--glass-hover)] hover:text-accent-primary transition-colors text-left text-xs font-medium cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px] text-accent-primary">campaign</span>
                <span>Broadcast Lists</span>
              </button>
            )}
            {onOpenCalls && (
              <button
                onClick={() => { onOpenCalls(); setShowOptionsDropdown(false); }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-theme-main hover:bg-[var(--glass-hover)] hover:text-accent-primary transition-colors text-left text-xs font-medium cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px] text-accent-primary">call_log</span>
                <span>Call History</span>
              </button>
            )}
            <button
              onPointerEnter={() => onPreloadModals?.()}
              onPointerDown={() => onPreloadModals?.()}
              onClick={() => {
                setShowOptionsDropdown(false);
                setIsSettingsOpen(true);
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-theme-main hover:bg-[var(--glass-hover)] hover:text-accent-primary transition-colors text-left text-xs font-medium cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px] text-accent-primary">settings</span>
              <span>Settings & Animations</span>
            </button>

            {logout && (
              <>
                <div className="my-1 border-t border-white/10" />
                <button
                  onClick={() => { logout(); setShowOptionsDropdown(false); }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-xs font-medium text-red-400 hover:bg-red-500/10 transition-colors text-left cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">logout</span>
                  <span>Sign Out</span>
                </button>
              </>
            )}

            <div className="px-3.5 py-1.5 text-[10px] text-zinc-500 dark:text-zinc-400 font-mono text-center border-t border-black/5 dark:border-white/5 select-none">
              <SidebarVersionLabel />
            </div>
          </div>
        </>,
        document.body
      )}

      {/* Per-chat context menu (⋮ / right-click / long-press) */}
      {openMenuChat && typeof document !== "undefined" && createPortal(
        <>
          <div
            className="fixed inset-0 z-[9998] bg-transparent"
            onClick={closeChatMenu}
          />
          <div
            ref={chatMenuRef}
            style={{ ...getChatMenuStyle(), backgroundColor: "var(--glass-heavy-opaque, #0c1613)" }}
            onClick={(e) => e.stopPropagation()}
            className="rounded-2xl bg-white dark:bg-[#0c1613] border border-black/10 dark:border-white/15 shadow-2xl py-1.5 animate-scaleIn select-none text-[13px] max-w-[calc(100vw-24px)]"
          >
            <div className="px-3.5 pt-2 pb-1.5">
              <p className="text-xs font-bold text-theme-main truncate">{openMenuChat.name}</p>
              <p className="text-[10px] text-theme-muted">
                {openMenuChat.chatType === "room" ? "Group" : "Direct chat"}
              </p>
            </div>

              <div className="px-2 pb-1">
              <p className="px-2 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-theme-muted">
                Notification tone
              </p>
              <div className="flex flex-wrap gap-1.5 px-2 pb-1">
                {CHAT_TONES.map((t) => {
                  const active =
                    (authUser?.chatPreferences?.[openMenuChat.id]?.tone || "chime") === t.id;
                  const saving = savingToneId === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      disabled={!!savingToneId}
                      onClick={() => handleMenuTone(t.id)}
                      title={`Preview & set ${t.name}`}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all disabled:opacity-60 ${
                        active
                          ? "border-accent-primary bg-accent-primary/15 text-accent-primary"
                          : "border-[var(--glass-border)] text-theme-muted hover:text-theme-main"
                      }`}
                    >
                      {saving ? "Saving…" : t.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="px-2 pb-1">
              <p className="px-2 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-theme-muted">
                Labels
              </p>
              {(labels || []).length === 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowLabelsManager(true);
                    closeChatMenu();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 text-xs font-medium text-accent-primary hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
                >
                  <span className="material-symbols-outlined text-[16px]">add</span>
                  <span>New label…</span>
                </button>
              ) : (
                <div className="max-h-40 overflow-y-auto custom-scrollbar">
                  {labels.map((label) => {
                    const active = (chatLabels[openMenuChat.id] || []).includes(label._id);
                    return (
                      <button
                        key={label._id}
                        type="button"
                        onClick={() => toggleMenuLabel(label._id)}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs font-medium rounded-xl transition-colors text-left text-theme-main hover:bg-[var(--glass-hover)]"
                      >
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: label.color }} />
                        <span className="truncate flex-1">{label.name}</span>
                        {active && (
                          <span className="material-symbols-outlined text-[16px] text-accent-primary">check</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="h-px bg-[var(--glass-border)] my-1" />

            <div className="px-1.5 pb-1 flex flex-col">
              <button
                type="button"
                onClick={async () => {
                  await togglePinChat(openMenuChat.id);
                  closeChatMenu();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
              >
                <span className="material-symbols-outlined text-[16px] text-theme-muted">
                  {(authUser?.pinnedChats || []).some((id) => id?.toString() === openMenuChat.id) ? "keep_off" : "push_pin"}
                </span>
                <span>{(authUser?.pinnedChats || []).some((id) => id?.toString() === openMenuChat.id) ? "Unpin chat" : "Pin to top"}</span>
              </button>
              <button
                type="button"
                onClick={handleMenuLock}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
              >
                <span className="material-symbols-outlined text-[16px] text-theme-muted">
                  {isChatLockedAnywhere(openMenuChat.id, authUser?.chatPreferences, unlockedChats) ? "lock_open" : "lock"}
                </span>
                <span>{isChatLockedAnywhere(openMenuChat.id, authUser?.chatPreferences, unlockedChats) ? "Unlock chat" : "Lock chat"}</span>
              </button>
              {(unreadCounts[openMenuChat.id] || 0) > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    markMessagesAsRead(openMenuChat.id, openMenuChat.chatType);
                    closeChatMenu();
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
                >
                  <span className="material-symbols-outlined text-[16px] text-theme-muted">mark_chat_read</span>
                  <span>Mark as read</span>
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  await toggleArchiveChat(openMenuChat.id);
                  closeChatMenu();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
              >
                <span className="material-symbols-outlined text-[16px] text-theme-muted">
                  {archivedChats.includes(openMenuChat.id) ? "unarchive" : "archive"}
                </span>
                <span>{archivedChats.includes(openMenuChat.id) ? "Unarchive chat" : "Archive chat"}</span>
              </button>
              {openMenuChat.chatType === "room" && openMenuChat.room && (
                <button
                  type="button"
                  onClick={() => {
                    const room = openMenuChat.room;
                    selectChat({
                      id: openMenuChat.id,
                      _id: room._id || openMenuChat.id,
                      name: room.name,
                      type: "room",
                      description: room.description,
                      members: room.members,
                      createdBy: room.createdBy,
                      admins: room.admins,
                      avatar: room.avatar,
                      profilePic: room.profilePic,
                    });
                    setIsGroupInfoOpen(true);
                    closeChatMenu();
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium text-theme-main hover:bg-[var(--glass-hover)] rounded-xl transition-colors text-left"
                >
                  <span className="material-symbols-outlined text-[16px] text-theme-muted">info</span>
                  <span>Group info</span>
                </button>
              )}
            </div>
            {openMenuChat.chatType === "user" && openMenuChat.id !== authUser?._id && (
              <>
                <div className="h-px bg-[var(--glass-border)] my-1" />
                <div className="px-1.5 pb-1 flex flex-col">
                  <button
                    type="button"
                    onClick={handleMenuBlock}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium text-red-500 hover:bg-red-500/10 dark:text-red-400 dark:hover:bg-red-500/20 rounded-xl transition-colors text-left"
                  >
                    <span className="material-symbols-outlined text-[16px]">block</span>
                    <span>Block {openMenuChat.name}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleMenuReport}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium text-red-500 hover:bg-red-500/10 dark:text-red-400 dark:hover:bg-red-500/20 rounded-xl transition-colors text-left"
                  >
                    <span className="material-symbols-outlined text-[16px]">flag</span>
                    <span>Report spam</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </>,
        document.body
      )}
      {/* 5. Mobile bottom navigation (WhatsApp-style swipeable primary tabs).
          Rendered inside the sidebar column so it never overlaps content;
          hidden on desktop where the activity rail serves this role.
          Tapping switches the inline page — swiping the list above does the same. */}
      <nav
        ref={mobileNavRef}
        aria-label="Primary"
        className="relative md:hidden shrink-0 w-full border-t border-[var(--glass-border)] bg-[var(--glass-header)] backdrop-blur-2xl px-2 pt-1.5 grid grid-cols-4 z-30"
        style={{ paddingBottom: "max(env(safe-area-inset-bottom, 0px), 18px)" }}
      >
        {mobileNavIndicator.visible && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute top-0 left-0 rounded-full bg-zinc-900/[0.08] dark:bg-white/[0.12] z-0 ${
              mobileNavIndicator.animate ? "sliding-indicator" : "sliding-indicator-static"
            }`}
            style={{
              width: `${mobileNavIndicator.width}px`,
              height: `${mobileNavIndicator.height}px`,
              transform: `translate3d(${mobileNavIndicator.left}px, ${mobileNavIndicator.top}px, 0)`,
            }}
          />
        )}
        <button
          type="button"
          onClick={() => {
            setSelectedChat(null);
            setActiveFilter("all");
            setSearchQuery("");
            setMobileTab("chats");
          }}
          className={`relative z-10 flex flex-col items-center gap-0.5 py-1 bouncy-pill ${
            mobileTab === "chats" ? "text-zinc-900 dark:text-white" : "text-zinc-500 dark:text-zinc-400"
          }`}
        >
          <span
            data-mobile-nav="chats"
            className="relative flex items-center justify-center w-12 h-7 rounded-full"
          >
            <span
              key={mobileTab === "chats" ? "on" : "off"}
              className={`material-symbols-outlined text-[20px] ${mobileTab === "chats" ? "animate-icon-pop" : ""}`}
            >
              chat
            </span>
            {totalUnreadCount > 0 && (
              <span className="absolute -top-1 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-zinc-900 text-white dark:bg-white dark:text-black font-mono text-[9px] font-bold flex items-center justify-center shadow animate-badge-pop">
                {totalUnreadCount > 99 ? "99+" : totalUnreadCount}
              </span>
            )}
          </span>
          <span className={`text-[10px] ${mobileTab === "chats" ? "font-semibold" : "font-medium"}`}>Chats</span>
        </button>

        <button
          type="button"
          onClick={() => { setSearchQuery(""); setMobileTab("updates"); }}
          className={`relative z-10 flex flex-col items-center gap-0.5 py-1 bouncy-pill ${
            mobileTab === "updates" ? "text-zinc-900 dark:text-white" : "text-zinc-500 dark:text-zinc-400"
          }`}
        >
          <span
            data-mobile-nav="updates"
            className="relative flex items-center justify-center w-12 h-7 rounded-full"
          >
            <span
              key={mobileTab === "updates" ? "on" : "off"}
              className={`material-symbols-outlined text-[20px] ${mobileTab === "updates" ? "animate-icon-pop" : ""}`}
            >
              motion_photos_on
            </span>
            {unviewedStoryUsers.size > 0 && (
              <span className="absolute top-0.5 right-2.5 w-2 h-2 rounded-full bg-emerald-500 ring-1 ring-white dark:ring-black animate-badge-pop" />
            )}
          </span>
          <span className={`text-[10px] ${mobileTab === "updates" ? "font-semibold" : "font-medium"}`}>Updates</span>
        </button>

        <button
          type="button"
          onClick={() => { setSearchQuery(""); setMobileTab("groups"); }}
          className={`relative z-10 flex flex-col items-center gap-0.5 py-1 bouncy-pill ${
            mobileTab === "groups" ? "text-zinc-900 dark:text-white" : "text-zinc-500 dark:text-zinc-400"
          }`}
        >
          <span
            data-mobile-nav="groups"
            className="flex items-center justify-center w-12 h-7 rounded-full"
          >
            <span
              key={mobileTab === "groups" ? "on" : "off"}
              className={`material-symbols-outlined text-[20px] ${mobileTab === "groups" ? "animate-icon-pop" : ""}`}
            >
              groups
            </span>
          </span>
          <span className={`text-[10px] ${mobileTab === "groups" ? "font-semibold" : "font-medium"}`}>Groups</span>
        </button>

        <button
          type="button"
          onClick={() => { setSearchQuery(""); setMobileTab("calls"); }}
          className={`relative z-10 flex flex-col items-center gap-0.5 py-1 bouncy-pill ${
            mobileTab === "calls" ? "text-zinc-900 dark:text-white" : "text-zinc-500 dark:text-zinc-400"
          }`}
        >
          <span
            data-mobile-nav="calls"
            className="flex items-center justify-center w-12 h-7 rounded-full"
          >
            <span
              key={mobileTab === "calls" ? "on" : "off"}
              className={`material-symbols-outlined text-[20px] ${mobileTab === "calls" ? "animate-icon-pop" : ""}`}
            >
              call_log
            </span>
          </span>
          <span className={`text-[10px] ${mobileTab === "calls" ? "font-semibold" : "font-medium"}`}>Calls</span>
        </button>
      </nav>
    </section>
  );
};

export default memo(Sidebar);


