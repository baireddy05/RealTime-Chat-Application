import { useState, useEffect, useRef, useMemo, useCallback, Suspense } from "react";
import Sidebar from "../components/Sidebar";
import ChatPane from "../components/ChatPane";
import ErrorBoundary from "../components/ErrorBoundary";
import { lazyWithRetry, preloadLazyComponents } from "../lib/lazyWithRetry";
// Secondary modals/drawers are code-split: they load on first open or idle preload
// instead of inflating the initial HomePage bundle. Sidebar + ChatPane stay eager.
const ProfileModal = lazyWithRetry(() => import("../components/ProfileModal"));
const CallModal = lazyWithRetry(() => import("../components/CallModal"));
const IncomingCallModal = lazyWithRetry(() => import("../components/IncomingCallModal"));
const GroupCallModal = lazyWithRetry(() => import("../components/GroupCallModal"));
const SetStatusModal = lazyWithRetry(() => import("../components/SetStatusModal"));
const ChatThemeModal = lazyWithRetry(() => import("../components/ChatThemeModal"));
const AddFriendModal = lazyWithRetry(() => import("../components/AddFriendModal"));
const StatusModal = lazyWithRetry(() => import("../components/StatusModal"));
const StarredDrawer = lazyWithRetry(() => import("../components/StarredDrawer"));
const CreateGroupModal = lazyWithRetry(() => import("../components/CreateGroupModal"));
const JoinGroupModal = lazyWithRetry(() => import("../components/JoinGroupModal"));
const BroadcastModal = lazyWithRetry(() => import("../components/BroadcastModal"));
const CallsModal = lazyWithRetry(() => import("../components/CallsModal"));
const SettingsModal = lazyWithRetry(() => import("../components/SettingsModal"));
import PulseIllustration from "../components/PulseIllustration";
import PulseLogo from "../components/PulseLogo";
import { useChatStore } from "../store/useChatStore";
import { useAuthStore } from "../store/useAuthStore";

import { useFriendStore } from "../store/useFriendStore";
import { usePWAInstall } from "../hooks/usePWAInstall";
import TypingPulseBackground from "../components/TypingPulseBackground";
import { useBackHandler, backManager } from "../lib/backNavigation";
import { getPendingNativeChat } from "../lib/backgroundSync";

const MENU_MODALS = [
  ProfileModal,
  SetStatusModal,
  AddFriendModal,
  StarredDrawer,
  CreateGroupModal,
  JoinGroupModal,
  BroadcastModal,
  CallsModal,
  SettingsModal,
  ChatThemeModal,
  StatusModal,
];

const NOOP_CHAT_SELECT = () => {};
const MODAL_SUSPENSE_FALLBACK = (
  <div className="fixed inset-0 z-50 bg-[var(--modal-backdrop)] animate-backdropIn" />
);

const HomePage = () => {
  // Selective subscriptions so header/rail don't re-render on every message.
  const selectedChat = useChatStore((s) => s.selectedChat);
  const setSelectedChat = useChatStore((s) => s.setSelectedChat);
  const rooms = useChatStore((s) => s.rooms);
  const getRooms = useChatStore((s) => s.getRooms);
  const getChannels = useChatStore((s) => s.getChannels);
  const isChatThemeOpen = useChatStore((s) => s.isChatThemeOpen);
  const setIsChatThemeOpen = useChatStore((s) => s.setIsChatThemeOpen);
  const unreadCounts = useChatStore((s) => s.unreadCounts);
  const isStarredOpen = useChatStore((s) => s.isStarredOpen);
  const setIsStarredOpen = useChatStore((s) => s.setIsStarredOpen);
  const subscribeToMessages = useChatStore((s) => s.subscribeToMessages);
  const networkStatuses = useChatStore((s) => s.networkStatuses);
  const isSettingsOpen = useChatStore((s) => s.isSettingsOpen);
  const setIsSettingsOpen = useChatStore((s) => s.setIsSettingsOpen);
  const backgroundAnimationsEnabled = useChatStore((s) => s.backgroundAnimationsEnabled);
  const typingShockwavesEnabled = useChatStore((s) => s.typingShockwavesEnabled);
  const typingAnimationStyle = useChatStore((s) => s.typingAnimationStyle);
  const socket = useAuthStore((s) => s.socket);
  const authUser = useAuthStore((s) => s.authUser);
  const logout = useAuthStore((s) => s.logout);

  const friends = useFriendStore((s) => s.friends);

  const getFriends = useFriendStore((s) => s.getFriends);
  const getFriendRequests = useFriendStore((s) => s.getFriendRequests);
  const { isInstallable, promptInstall } = usePWAInstall();

  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isSetStatusOpen, setIsSetStatusOpen] = useState(false);
  const [isAddFriendOpen, setIsAddFriendOpen] = useState(false);
  const [isContactsModalOpen, setIsContactsModalOpen] = useState(false);
  const [isStatusStoriesOpen, setIsStatusStoriesOpen] = useState(false);
  const [statusViewerTarget, setStatusViewerTarget] = useState(null);
  const [isCreateGroupOpen, setIsCreateGroupOpen] = useState(false);
  const [isJoinGroupOpen, setIsJoinGroupOpen] = useState(false);
  const [isBroadcastOpen, setIsBroadcastOpen] = useState(false);
  const [isCallsOpen, setIsCallsOpen] = useState(false);
  const mobileTab = useChatStore((s) => s.mobileTab);
  const setMobileTab = useChatStore((s) => s.setMobileTab);
  const [hasOpenedChat, setHasOpenedChat] = useState(false);

  useEffect(() => {
    if (selectedChat && !hasOpenedChat) {
      const id = requestAnimationFrame(() => setHasOpenedChat(true));
      return () => cancelAnimationFrame(id);
    }
    return undefined;
  }, [selectedChat, hasOpenedChat]);

  // Initialize mobile root back-navigation guard
  useEffect(() => {
    backManager.ensureRootGuard();
  }, []);

  // Mobile Back Navigation handlers: Intercept phone back button/gestures
  useBackHandler(!!selectedChat, () => setSelectedChat(null), "home-chat-view");
  useBackHandler(isProfileOpen, () => setIsProfileOpen(false), "home-modal-profile");
  useBackHandler(isSetStatusOpen, () => setIsSetStatusOpen(false), "home-modal-status");
  useBackHandler(
    isAddFriendOpen || isContactsModalOpen,
    () => {
      setIsAddFriendOpen(false);
      setIsContactsModalOpen(false);
    },
    "home-modal-contacts"
  );
  useBackHandler(isStatusStoriesOpen, () => setIsStatusStoriesOpen(false), "home-modal-stories");
  useBackHandler(isCreateGroupOpen, () => setIsCreateGroupOpen(false), "home-modal-create-group");
  useBackHandler(isJoinGroupOpen, () => setIsJoinGroupOpen(false), "home-modal-join-group");
  useBackHandler(isBroadcastOpen, () => setIsBroadcastOpen(false), "home-modal-broadcast");
  useBackHandler(isCallsOpen, () => setIsCallsOpen(false), "home-modal-calls");
  useBackHandler(isStarredOpen, () => setIsStarredOpen(false), "home-modal-starred");
  useBackHandler(isChatThemeOpen, () => setIsChatThemeOpen(false), "home-modal-chat-theme");
  useBackHandler(isSettingsOpen, () => setIsSettingsOpen(false), "home-modal-settings");

  // Logo screen coordinate tracking for full UI background pulse waves
  const logoRef = useRef(null);
  const [logoCoords, setLogoCoords] = useState(null);

  // Draggable Resizable Sidebar
  const sidebarContainerRef = useRef(null);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    try {
      const saved = localStorage.getItem("pulse_sidebar_width");
      if (saved) {
        const parsed = parseInt(saved, 10);
        if (!isNaN(parsed) && parsed >= 310 && parsed <= 700) return parsed;
      }
    } catch {}
    return 360;
  });
  const [isResizing, setIsResizing] = useState(false);

  const startResizing = useCallback((e) => {
    e.preventDefault();
    setIsResizing(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }, []);

  const resizeInbox = useCallback((width) => {
    // Reserve space for the rail and a usable conversation, even after a window resize.
    const next = Math.max(310, Math.min(width, 680, window.innerWidth - 476));
    setSidebarWidth(next);
    try {
      localStorage.setItem("pulse_sidebar_width", String(next));
    } catch {}
  }, []);

  const updateLogoCoords = useCallback(() => {
    if (logoRef.current) {
      const lRect = logoRef.current.getBoundingClientRect();
      if (lRect.width > 0 && lRect.height > 0) {
        setLogoCoords({
          x: lRect.left + lRect.width / 2,
          y: lRect.top + lRect.height / 2,
        });
      }
    }
  }, []);

  useEffect(() => {
    if (!isResizing) return;

    const handleMouseMove = (e) => {
      const clientX = e.clientX ?? (e.touches && e.touches[0]?.clientX);
      if (clientX === undefined) return;

      let railOffset = 76;
      if (sidebarContainerRef.current) {
        railOffset = sidebarContainerRef.current.getBoundingClientRect().left;
      }

      resizeInbox(clientX - railOffset);

      // Keep background pulse wave anchored strictly to the logo in real time
      if (logoRef.current) {
        const lRect = logoRef.current.getBoundingClientRect();
        if (lRect.width > 0) {
          setLogoCoords({
            x: lRect.left + lRect.width / 2,
            y: lRect.top + lRect.height / 2,
          });
        }
      }
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("touchmove", handleMouseMove);
    window.addEventListener("touchend", handleMouseUp);

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("touchmove", handleMouseMove);
      window.removeEventListener("touchend", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [isResizing, resizeInbox]);

  // Keep sidebar within bounds when window resizes
  useEffect(() => {
    const handleWindowResize = () => {
      if (typeof window !== "undefined" && window.innerWidth >= 768) {
        const maxWidth = Math.max(310, Math.min(680, window.innerWidth - 476));
        setSidebarWidth((prev) => (prev > maxWidth ? maxWidth : prev));
      }
    };
    handleWindowResize();
    window.addEventListener("resize", handleWindowResize);
    return () => window.removeEventListener("resize", handleWindowResize);
  }, []);

  // Recalculate logo coordinates whenever chat state, sidebar width, or window changes
  useEffect(() => {
    updateLogoCoords();
    const timer = setTimeout(updateLogoCoords, 60);
    window.addEventListener("resize", updateLogoCoords);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", updateLogoCoords);
    };
  }, [selectedChat, sidebarWidth, updateLogoCoords]);

  // Use ResizeObserver for accurate tracking of the central hero logo
  useEffect(() => {
    if (!logoRef.current) return;
    const ro = new ResizeObserver(() => {
      updateLogoCoords();
    });
    ro.observe(logoRef.current);
    return () => ro.disconnect();
  }, [selectedChat, updateLogoCoords]);

  useEffect(() => {
    if (socket && authUser) subscribeToMessages();
  }, [socket, authUser, subscribeToMessages]);

  useEffect(() => {
    getRooms();
    getChannels();
    getFriends();
    getFriendRequests();
  }, [getRooms, getChannels, getFriends, getFriendRequests]);

  useEffect(() => {
    const closeOverlays = () => {
      setIsProfileOpen(false);
      setIsSetStatusOpen(false);
      useChatStore.getState().setIsStarredOpen(false);
    };
    const openDeepChat = (type, id, details = {}) => {
      if (!id) return false;
      closeOverlays();
      useChatStore.getState().openChatById(id, type, details);
      return true;
    };

    const consumeParams = () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const chat = params.get("chat");
        const callFrom = params.get("callFrom");
        let consumed = false;
        if (chat && chat.includes(":")) {
          const idx = chat.indexOf(":");
          if (openDeepChat(chat.slice(0, idx), chat.slice(idx + 1))) consumed = true;
        } else if (callFrom) {
          if (openDeepChat("user", callFrom)) consumed = true;
        }
        if (consumed) {
          const url = new URL(window.location.href);
          url.searchParams.delete("chat");
          url.searchParams.delete("callFrom");
          window.history.replaceState({}, "", url.pathname + url.search + url.hash);
        }
      } catch {}
    };

    const openPending = async () => {
      const pending = await getPendingNativeChat();
      if (pending?.chatId && useAuthStore.getState().authUser) {
        openDeepChat(pending.chatType, pending.chatId, pending);
      }
    };
    window.addEventListener("pulse:pending-chat", openPending);
    window.addEventListener("pulse:open-chat", closeOverlays);
    window.addEventListener("pulse:open-call-from", closeOverlays);
    consumeParams();
    openPending();
    return () => {
      window.removeEventListener("pulse:pending-chat", openPending);
      window.removeEventListener("pulse:open-chat", closeOverlays);
      window.removeEventListener("pulse:open-call-from", closeOverlays);
    };
  }, []);

  // Extract status display
  const rawStatus = authUser?.status || "Coding: Available";
  let statusEmoji = "💻";
  let statusCategory = "Coding";
  let statusDetail = "Available";

  if (rawStatus.includes(":")) {
    const parts = rawStatus.split(":");
    const prefix = parts[0].trim();
    statusDetail = parts.slice(1).join(":").trim();
    const emojiMatch = prefix.match(/\p{Extended_Pictographic}/u);
    if (emojiMatch) {
      statusEmoji = emojiMatch[0];
      statusCategory = prefix.replace(emojiMatch[0], "").trim() || "Status";
    } else {
      statusCategory = prefix;
    }
  } else {
    const emojiMatch = rawStatus.match(/\p{Extended_Pictographic}/u);
    if (emojiMatch) {
      statusEmoji = emojiMatch[0];
      statusDetail = rawStatus.replace(emojiMatch[0], "").trim();
      statusCategory = "Presence";
    } else {
      statusDetail = rawStatus;
    }
  }

  
  // Calculate unread chats (ignoring hidden rooms)
  const unreadChatsCount = useMemo(() => {
    let count = 0;
    const validRooms = (rooms || []).filter((r) => {
      const name = (r.name || "").toLowerCase().trim();
      return name !== "#announcements" && name !== "announcements" && name !== "#dev-hangout" && name !== "dev-hangout";
    });
    
    validRooms.forEach((r) => {
      if (r?._id && (unreadCounts?.[r._id] || 0) > 0) count++;
    });
    
    (friends || []).forEach((f) => {
      if (f?._id && (unreadCounts?.[f._id] || 0) > 0) count++;
    });
    
    return count;
  }, [rooms, friends, unreadCounts]);

  const [hasUnreadStories, setHasUnreadStories] = useState(false);
  useEffect(() => {
    const handleStoryViewed = () => {
      try {
        const viewed = JSON.parse(localStorage.getItem("viewedStories") || "[]");
        const hasUnread = (networkStatuses || []).some((person) =>
          (person?.stories || []).some((story) => !viewed.includes(story.id))
        );
        setHasUnreadStories(hasUnread);
      } catch {
        setHasUnreadStories(false);
      }
    };
    
    handleStoryViewed(); // Initial check
    window.addEventListener("pulse:story-viewed", handleStoryViewed);
    return () => window.removeEventListener("pulse:story-viewed", handleStoryViewed);
  }, [networkStatuses]);

  const handleInstallPWA = useCallback(async () => {
    if (isInstallable) {
      await promptInstall();
    } else {
      alert("Pulse Messenger is ready! You can install it via your browser menu (Add to Home Screen or Install App).");
    }
  }, [isInstallable, promptInstall]);

  const preloadMenuModals = useCallback(() => {
    preloadLazyComponents(MENU_MODALS);
  }, []);

  useEffect(() => {
    if (!authUser?._id) return;
    let cancelled = false;
    const runPreload = () => {
      if (!cancelled) preloadLazyComponents(MENU_MODALS);
    };
    if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
      const idleId = window.requestIdleCallback(runPreload, { timeout: 1500 });
      return () => {
        cancelled = true;
        window.cancelIdleCallback?.(idleId);
      };
    }
    const timer = setTimeout(runPreload, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [authUser?._id]);

  // Stable callbacks so memoized Sidebar + ChatPane never re-render when unrelated modals open
  const handleOpenProfile = useCallback(() => setIsProfileOpen(true), []);
  const handleOpenSetStatus = useCallback(() => setIsSetStatusOpen(true), []);
  const handleOpenAddFriend = useCallback(() => setIsAddFriendOpen(true), []);
  const handleOpenCreateGroup = useCallback(() => setIsCreateGroupOpen(true), []);
  const handleOpenJoinGroup = useCallback(() => setIsJoinGroupOpen(true), []);
  const handleOpenBroadcast = useCallback(() => setIsBroadcastOpen(true), []);
  const handleOpenCalls = useCallback(() => setIsCallsOpen(true), []);
  const handleViewStatus = useCallback((target) => {
    setStatusViewerTarget(target);
    setIsStatusStoriesOpen(true);
  }, []);
  const handleOpenStatus = useCallback(
    (target) => {
      if (target) {
        setStatusViewerTarget(target);
        setIsStatusStoriesOpen(true);
      } else {
        setMobileTab("updates");
      }
    },
    [setMobileTab]
  );
  const handleOpenStarred = useCallback(() => setIsStarredOpen(true), [setIsStarredOpen]);
  const handleBackToList = useCallback(() => setSelectedChat(null), [setSelectedChat]);

  return (
    <>
      <div
        className="pulse-workspace h-full w-full overflow-hidden no-focus-scroll flex flex-row p-0 sm:p-2 md:p-3 gap-0 sm:gap-2 md:gap-3 bg-transparent text-on-surface antialiased select-none relative font-sans transition-colors duration-200"
        style={{
          "--sidebar-width": `${sidebarWidth}px`,
        }}
      >
      {/* 1. Dynamic Liquid Glass Pulse Shockwave Background */}
      {(backgroundAnimationsEnabled || typingShockwavesEnabled) && (
        <TypingPulseBackground
          showAmbient={backgroundAnimationsEnabled}
          showRipples={typingShockwavesEnabled}
          animationStyle={typingAnimationStyle}
        />
      )}

      {/* Full UI Background Pulse: Originates strictly from Home Logo across the entire window (Desktop only) */}
      {!selectedChat && backgroundAnimationsEnabled && (
        <div className="hidden md:block fixed inset-0 pointer-events-none z-0 overflow-hidden select-none">
          <div
            className={`absolute pointer-events-none select-none ${
              isResizing ? "transition-none" : "transition-all duration-300"
            }`}
            style={{
              left: logoCoords ? `${logoCoords.x}px` : "65vw",
              top: logoCoords ? `${logoCoords.y}px` : "33vh",
              opacity: logoCoords ? 1 : 0,
            }}
          >
            {/* Ultra-wide Ambient Breathing Glow across the entire UI (pure radial gradients — zero GPU blur filter) */}
            <div
              className="absolute -top-[750px] -left-[750px] w-[1500px] h-[1500px] rounded-full animate-home-logo-breath pointer-events-none"
              style={{
                background:
                  "radial-gradient(circle, rgba(255,255,255,0.06) 0%, rgba(255,255,255,0.02) 38%, transparent 70%)",
              }}
            />
            <div
              className="absolute -top-[220px] -left-[220px] w-[440px] h-[440px] rounded-full animate-pulse pointer-events-none"
              style={{
                background:
                  "radial-gradient(circle, rgba(255,255,255,0.08) 0%, rgba(255,255,255,0.02) 45%, transparent 72%)",
              }}
            />

            {/* Concentric liquid-glass pulse shockwave rings radiating from the logo across the entire window */}
            <div className="absolute -top-[300px] -left-[300px] w-[600px] h-[600px] rounded-full border-2 border-zinc-900/20 dark:border-white/35 shadow-[0_0_60px_rgba(0,0,0,0.06)] dark:shadow-[0_0_60px_rgba(255,255,255,0.15)] animate-home-logo-wave-1 pointer-events-none" />
            <div className="absolute -top-[300px] -left-[300px] w-[600px] h-[600px] rounded-full border border-zinc-900/15 dark:border-white/25 shadow-[0_0_80px_rgba(0,0,0,0.04)] dark:shadow-[0_0_80px_rgba(255,255,255,0.10)] animate-home-logo-wave-2 pointer-events-none" />
            <div className="absolute -top-[300px] -left-[300px] w-[600px] h-[600px] rounded-full border border-zinc-900/10 dark:border-white/15 shadow-[0_0_100px_rgba(0,0,0,0.02)] dark:shadow-[0_0_100px_rgba(255,255,255,0.06)] animate-home-logo-wave-3 pointer-events-none" />
          </div>
        </div>
      )}

      {/* 2. Zone 1: Slim Activity Rail (Floating Island: 64px width on md+) */}
      <nav
        aria-label="Activity Rail"
        className="hidden md:flex w-16 h-full flex-col items-center justify-between py-3.5 z-40 glass-panel rounded-2xl md:rounded-3xl border border-[var(--glass-border)] border-t-[var(--glass-border-top)] shadow-glass shrink-0 transition-all duration-200"
      >
        {/* Top: Pulse Glowing Monogram */}
        <div className="flex flex-col items-center gap-4">
          <button
            onClick={() => {
              setSelectedChat(null);
              setMobileTab("chats");
            }}
              className="group relative flex items-center justify-center w-12 h-12 bouncy-icon cursor-pointer"
              type="button"
            >
              <PulseLogo className="w-11 h-11 object-contain drop-shadow-sm transition-transform duration-300 ease-bounce-soft group-hover:scale-110" />
            <span className="absolute left-full top-1/2 -translate-y-1/2 ml-3 px-3 py-1.5 rounded-xl bg-zinc-900 text-white dark:bg-[#1c1b24] dark:text-white border border-zinc-700/40 dark:border-white/20 text-xs font-semibold shadow-2xl opacity-0 group-hover:opacity-100 pointer-events-none transition-all duration-150 scale-95 group-hover:scale-100 whitespace-nowrap z-[100] before:content-[''] before:absolute before:right-full before:top-1/2 before:-translate-y-1/2 before:border-4 before:border-transparent before:border-r-zinc-900 dark:before:border-r-[#1c1b24]">
              Pulse Home
            </span>
          </button>

          <div className="w-8 h-[1px] bg-black/10 dark:bg-white/10" />

          {/* Core Navigation Items - same four tabs as the mobile bottom nav */}
          <div data-rail-items="" className="relative w-10 flex flex-col items-center gap-2">
            {/* Chats */}
            <button
              data-rail-tab="chats" aria-label="Chats" aria-current={mobileTab === "chats" ? "page" : undefined}
              onClick={() => {
                setSelectedChat(null);
                setMobileTab("chats");
              }}
              className={`group relative z-10 flex items-center justify-center w-10 h-10 rounded-xl bouncy-icon ${
                mobileTab === "chats"
                  ? "text-white dark:text-[#0d0c11] font-bold"
                  : "text-zinc-500 hover:text-zinc-900 hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/5"
              }`}
              type="button"
            >
              <span className="material-symbols-outlined text-xl">chat</span>
              {unreadChatsCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-zinc-900 text-white dark:bg-white dark:text-black font-mono text-[9px] flex items-center justify-center font-bold animate-badge-pop">
                  {unreadChatsCount}
                </span>
              )}
              <span className="absolute left-full top-1/2 -translate-y-1/2 ml-3 px-3 py-1.5 rounded-xl bg-zinc-900 text-white dark:bg-[#1c1b24] dark:text-white border border-zinc-700/40 dark:border-white/20 text-xs font-semibold shadow-2xl opacity-0 group-hover:opacity-100 pointer-events-none transition-all duration-150 scale-95 group-hover:scale-100 whitespace-nowrap z-[100]">
                Chats
              </span>
            </button>

            {/* Updates */}
            <button
              data-rail-tab="updates" aria-label="Status updates" aria-current={mobileTab === "updates" ? "page" : undefined}
              onClick={() => {
                setMobileTab("updates");
              }}
              className={`group relative z-10 flex items-center justify-center w-10 h-10 rounded-xl bouncy-icon ${
                mobileTab === "updates"
                  ? "text-white dark:text-[#0d0c11] font-bold"
                  : "text-zinc-500 hover:text-zinc-900 hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/5"
              }`}
              type="button"
            >
              <span className="material-symbols-outlined text-xl">motion_photos_on</span>
              {hasUnreadStories && (
                <span className="absolute bottom-1 right-1 w-2 h-2 rounded-full bg-emerald-500 dark:bg-white ring-1 ring-white dark:ring-[#09090b]" />
              )}
              <span className="absolute left-full top-1/2 -translate-y-1/2 ml-3 px-3 py-1.5 rounded-xl bg-zinc-900 text-white dark:bg-[#1c1b24] dark:text-white border border-zinc-700/40 dark:border-white/20 text-xs font-semibold shadow-2xl opacity-0 group-hover:opacity-100 pointer-events-none transition-all duration-150 scale-95 group-hover:scale-100 whitespace-nowrap z-[100]">
                Updates
              </span>
            </button>

            {/* Groups */}
            <button
              data-rail-tab="groups" aria-label="Groups" aria-current={mobileTab === "groups" ? "page" : undefined}
              onClick={() => {
                setMobileTab("groups");
              }}
              className={`group relative z-10 flex items-center justify-center w-10 h-10 rounded-xl bouncy-icon ${
                mobileTab === "groups"
                  ? "text-white dark:text-[#0d0c11] font-bold"
                  : "text-zinc-500 hover:text-zinc-900 hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/5"
              }`}
              type="button"
            >
              <span className="material-symbols-outlined text-xl">groups</span>
              <span className="absolute left-full top-1/2 -translate-y-1/2 ml-3 px-3 py-1.5 rounded-xl bg-zinc-900 text-white dark:bg-[#1c1b24] dark:text-white border border-zinc-700/40 dark:border-white/20 text-xs font-semibold shadow-2xl opacity-0 group-hover:opacity-100 pointer-events-none transition-all duration-150 scale-95 group-hover:scale-100 whitespace-nowrap z-[100]">
                Groups
              </span>
            </button>

            {/* Calls */}
            <button
              data-rail-tab="calls" aria-label="Calls" aria-current={mobileTab === "calls" ? "page" : undefined}
              onClick={() => {
                setMobileTab("calls");
              }}
              className={`group relative z-10 flex items-center justify-center w-10 h-10 rounded-xl bouncy-icon ${
                mobileTab === "calls"
                  ? "text-white dark:text-[#0d0c11] font-bold"
                  : "text-zinc-500 hover:text-zinc-900 hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/5"
              }`}
              type="button"
            >
              <span className="material-symbols-outlined text-xl">call_log</span>
              <span className="absolute left-full top-1/2 -translate-y-1/2 ml-3 px-3 py-1.5 rounded-xl bg-zinc-900 text-white dark:bg-[#1c1b24] dark:text-white border border-zinc-700/40 dark:border-white/20 text-xs font-semibold shadow-2xl opacity-0 group-hover:opacity-100 pointer-events-none transition-all duration-150 scale-95 group-hover:scale-100 whitespace-nowrap z-[100]">
                Calls
              </span>
            </button>
          </div>

        </div>

        {/* Bottom Stack: Settings, Theme, Profile */}
        <div className="flex flex-col items-center gap-3">
          {/* Settings Modal Toggle */}
          <button
            onPointerEnter={() => SettingsModal.preload?.()}
            onTouchStart={() => SettingsModal.preload?.()}
            onFocus={() => SettingsModal.preload?.()}
            onClick={() => setIsSettingsOpen(true)}
            className="group relative flex items-center justify-center w-9 h-9 rounded-xl text-zinc-500 hover:text-zinc-900 hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/5 bouncy-icon cursor-pointer"
            title="Settings"
            type="button"
          >
            <span className="material-symbols-outlined text-lg">settings</span>
            <span className="absolute left-full top-1/2 -translate-y-1/2 ml-3 px-3 py-1.5 rounded-xl bg-zinc-900 text-white dark:bg-[#1c1b24] dark:text-white border border-zinc-700/40 dark:border-white/20 text-xs font-semibold shadow-2xl opacity-0 group-hover:opacity-100 pointer-events-none transition-all duration-150 scale-95 group-hover:scale-100 whitespace-nowrap z-[100] before:content-[''] before:absolute before:right-full before:top-1/2 before:-translate-y-1/2 before:border-4 before:border-transparent before:border-r-zinc-900 dark:before:border-r-[#1c1b24]">
              Settings
            </span>
          </button>

          {/* User Profile Avatar */}
          <button
            type="button"
            onPointerEnter={() => ProfileModal.preload?.()}
            onTouchStart={() => ProfileModal.preload?.()}
            onFocus={() => ProfileModal.preload?.()}
            onClick={() => setIsProfileOpen(true)}
            className="group relative flex items-center justify-center w-9 h-9 rounded-full cursor-pointer"
            title="My Profile"
          >
            <div className="relative w-9 h-9 rounded-full bouncy-icon">
              <div className="w-full h-full rounded-full overflow-hidden border border-black/10 dark:border-white/15 shadow-sm">
                <img
                  alt={authUser?.username || "Profile"}
                  className="w-full h-full rounded-full object-cover"
                  src={
                    authUser?.profilePic ||
                    `https://ui-avatars.com/api/?name=${encodeURIComponent(
                      authUser?.username || "User"
                    )}&background=27272a&color=ffffff&bold=true`
                  }
                />
              </div>
              <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#100f15] z-10" />
            </div>
            <div className="absolute left-full bottom-0 ml-3.5 px-3 py-2 rounded-xl bg-zinc-900 text-white dark:bg-[#1c1b24] dark:text-white border border-zinc-700/40 dark:border-white/20 text-xs shadow-2xl opacity-0 group-hover:opacity-100 pointer-events-none transition-all duration-150 origin-bottom-left scale-95 group-hover:scale-100 whitespace-nowrap max-w-[220px] z-[100] before:content-[''] before:absolute before:right-full before:bottom-3.5 before:border-4 before:border-transparent before:border-r-zinc-900 dark:before:border-r-[#1c1b24] text-left">
              <div className="font-semibold text-white truncate">{authUser?.username || "Profile"}</div>
              <div className="text-[11px] text-zinc-300 dark:text-zinc-400 flex items-center gap-1.5 mt-0.5 truncate">
                <span className="shrink-0">{statusEmoji}</span>
                <span className="truncate">{statusCategory}: {statusDetail}</span>
              </div>
            </div>
          </button>
        </div>
      </nav>

      {/* 2. Zone 2: Conversation Sidebar */}
      <div
        ref={sidebarContainerRef} data-inbox-pane=""
        className={`w-full md:w-[var(--sidebar-width)] h-full z-30 shrink-0 flex flex-col glass-panel sm:rounded-2xl md:rounded-3xl border-x-0 sm:border-x border-y-0 sm:border-y border-[var(--glass-border)] sm:border-t-[var(--glass-border-top)] shadow-none sm:shadow-glass overflow-hidden ${
          isResizing ? "transition-none select-none pointer-events-none" : "transition-[width] duration-75 ease-out"
        } ${selectedChat ? "hidden md:flex" : `flex ${hasOpenedChat ? "animate-sidebar-return md:animate-none" : ""}`}`}
      >
        <Sidebar
          onChatSelect={NOOP_CHAT_SELECT}
          onOpenProfile={handleOpenProfile}
          onOpenSetStatus={handleOpenSetStatus}
          onOpenAddFriend={handleOpenAddFriend}
          onOpenCreateGroup={handleOpenCreateGroup}
          onOpenJoinGroup={handleOpenJoinGroup}
          onOpenBroadcast={handleOpenBroadcast}
          onOpenCalls={handleOpenCalls}
          onViewStatus={handleViewStatus}
          onOpenStatus={handleOpenStatus}
          onOpenStarred={handleOpenStarred}
          onPreloadModals={preloadMenuModals}
          handleInstallPWA={handleInstallPWA}
          logout={logout}
        />
      </div>

      {/* Draggable Resizer Separator (Desktop only) */}
      <div
        onMouseDown={startResizing}
        onTouchStart={startResizing}
        role="separator"
        tabIndex={0}
        aria-label="Conversation list width"
        aria-orientation="vertical"
        aria-valuemin={310}
        aria-valuemax={Math.max(310, Math.min(680, window.innerWidth - 476))}
        aria-valuenow={sidebarWidth}
        onKeyDown={event => {
          if (!["ArrowLeft", "ArrowRight", "Enter"].includes(event.key)) return;
          event.preventDefault();
          resizeInbox(event.key === "Enter" ? 360 : sidebarWidth + (event.key === "ArrowRight" ? 20 : -20));
        }}
        onDoubleClick={() => resizeInbox(360)}
        title="Drag to resize sidebar • Double-click to reset"
        className="hidden md:flex relative items-center justify-center w-0 shrink-0 z-40 select-none group cursor-col-resize h-full"
      >
        {/* Full-height hit area with hover indicator */}
        <div className="absolute -left-2.5 -right-2.5 top-0 bottom-0 cursor-col-resize flex items-center justify-center">
          {/* Visual Vertical Grip Line / Pill */}
          <div
            className={`w-1 rounded-full transition-all duration-200 ${
              isResizing
                ? "bg-zinc-900 dark:bg-white h-24 shadow-[0_0_12px_rgba(0,0,0,0.3)] dark:shadow-[0_0_12px_rgba(255,255,255,0.5)] scale-125"
                : "bg-transparent group-hover:bg-zinc-400/60 dark:group-hover:bg-white/50 h-14 group-hover:h-20"
            }`}
          />
        </div>
      </div>

      {/* 3. Zone 3: Master Active Chat Workstation or Command Center */}
      <main
        className={`flex-1 min-w-0 h-full z-20 overflow-hidden no-focus-scroll flex flex-col glass-panel sm:rounded-2xl md:rounded-3xl border-x-0 sm:border-x border-y-0 sm:border-y border-[var(--glass-border)] sm:border-t-[var(--glass-border-top)] shadow-none sm:shadow-glass transition-colors duration-200 ${
          !selectedChat ? "hidden md:flex" : "flex animate-chat-enter md:animate-none"
        }`}
      >
        {selectedChat ? (
          <ErrorBoundary>
            <ChatPane onBack={handleBackToList} />
          </ErrorBoundary>
        ) : (
          <div className="web-start">
            <div className="web-start-content">
              <div ref={logoRef}><PulseIllustration /></div>
              {/* Personalized Greeting */}
              <h2 className="text-2xl md:text-3xl font-bold text-zinc-900 dark:text-white tracking-tight mb-2">
                Pulse Web Messenger
              </h2>
              <p className="text-sm text-zinc-500 dark:text-zinc-400 max-w-md mb-8">
                Send and receive messages, voice notes, photos, and documents securely.
              </p>

              {/* 4 Quick Launch Cards (container-aware: 2 columns only when the pane fits) */}
              <div className="web-launchers">
                {/* 1. New chat */}
                <button
                  onPointerEnter={() => AddFriendModal.preload?.()}
                  onClick={() => setIsAddFriendOpen(true)}
                  className="group flex items-center gap-3.5 p-3.5 rounded-2xl bg-white/75 hover:bg-white dark:bg-white/[0.06] dark:hover:bg-white/10 border border-black/10 hover:border-black/20 dark:border-white/10 dark:hover:border-white/20 text-left cursor-pointer shadow-sm bouncy-card"
                  type="button"
                >
                  <div className="w-10 h-10 rounded-xl bg-zinc-900 text-white dark:bg-white dark:text-black flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform duration-300 ease-bounce-soft font-bold">
                    <span className="material-symbols-outlined text-lg">chat</span>
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-zinc-900 dark:text-white block truncate">New chat</span>
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400 block truncate">Find a contact</span>
                  </div>
                </button>

                {/* 2. New group */}
                <button
                  onPointerEnter={() => CreateGroupModal.preload?.()}
                  onClick={() => setIsCreateGroupOpen(true)}
                  className="group flex items-center gap-3.5 p-3.5 rounded-2xl bg-white/75 hover:bg-white dark:bg-white/[0.06] dark:hover:bg-white/10 border border-black/10 hover:border-black/20 dark:border-white/10 dark:hover:border-white/20 text-left cursor-pointer shadow-sm bouncy-card"
                  type="button"
                >
                  <div className="w-10 h-10 rounded-xl bg-zinc-900 text-white dark:bg-white dark:text-black flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform duration-300 ease-bounce-soft font-bold">
                    <span className="material-symbols-outlined text-lg">group_add</span>
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-zinc-900 dark:text-white block truncate">New group</span>
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400 block truncate">Choose members</span>
                  </div>
                </button>

                {/* 3. Status updates */}
                <button
                  onClick={() => setMobileTab("updates")}
                  className="group flex items-center gap-3.5 p-3.5 rounded-2xl bg-white/75 hover:bg-white dark:bg-white/[0.06] dark:hover:bg-white/10 border border-black/10 hover:border-black/20 dark:border-white/10 dark:hover:border-white/20 text-left cursor-pointer shadow-sm bouncy-card"
                  type="button"
                >
                  <div className="w-10 h-10 rounded-xl bg-zinc-900 text-white dark:bg-white dark:text-black flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform duration-300 ease-bounce-soft font-bold">
                    <span className="material-symbols-outlined text-lg">motion_photos_on</span>
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-zinc-900 dark:text-white block truncate">Status updates</span>
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400 block truncate">See recent stories</span>
                  </div>
                </button>

                {/* 4. Starred messages */}
                <button
                  onPointerEnter={() => StarredDrawer.preload?.()}
                  onClick={() => setIsStarredOpen(true)}
                  className="group flex items-center gap-3.5 p-3.5 rounded-2xl bg-white/75 hover:bg-white dark:bg-white/[0.06] dark:hover:bg-white/10 border border-black/10 hover:border-black/20 dark:border-white/10 dark:hover:border-white/20 text-left cursor-pointer shadow-sm bouncy-card"
                  type="button"
                >
                  <div className="w-10 h-10 rounded-xl bg-zinc-900 text-white dark:bg-white dark:text-black flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform duration-300 ease-bounce-soft font-bold">
                    <span className="material-symbols-outlined text-lg">star</span>
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-zinc-900 dark:text-white block truncate">Starred messages</span>
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400 block truncate">Revisit favorites</span>
                  </div>
                </button>
              </div>

              {/* Creator Credits */}
              <div className="flex items-center justify-center gap-1.5 text-[11px] text-zinc-400 dark:text-zinc-500 select-none">
                <span>Created by</span>
                <span className="font-semibold text-zinc-600 dark:text-zinc-300">Byreddy Rithwik Reddy</span>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>

    {/* Modals & Overlays - Rendered outside the flex row layout */}
    <Suspense fallback={MODAL_SUSPENSE_FALLBACK}>
      {isProfileOpen && <ProfileModal onClose={() => setIsProfileOpen(false)} />}
      {isSetStatusOpen && <SetStatusModal onClose={() => setIsSetStatusOpen(false)} />}
      {isChatThemeOpen && <ChatThemeModal isOpen={isChatThemeOpen} onClose={() => setIsChatThemeOpen(false)} />}
      {isStatusStoriesOpen && (
        <StatusModal
          initialViewer={statusViewerTarget}
          onClose={() => {
            setIsStatusStoriesOpen(false);
            setStatusViewerTarget(null);
          }}
        />
      )}
      {isStarredOpen && <StarredDrawer onClose={() => setIsStarredOpen(false)} />}
      {isCreateGroupOpen && <CreateGroupModal onClose={() => setIsCreateGroupOpen(false)} />}
      {isJoinGroupOpen && <JoinGroupModal onClose={() => setIsJoinGroupOpen(false)} />}
      {isBroadcastOpen && <BroadcastModal onClose={() => setIsBroadcastOpen(false)} />}
      {isCallsOpen && <CallsModal onClose={() => setIsCallsOpen(false)} />}
      {(isAddFriendOpen || isContactsModalOpen) && (
        <AddFriendModal
          onClose={() => {
            setIsAddFriendOpen(false);
            setIsContactsModalOpen(false);
          }}
        />
      )}
      {isSettingsOpen && <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />}
    </Suspense>

    {/* WebRTC Video & Audio Call Overlays (mounted unconditionally, idle = null) */}
    <Suspense fallback={null}>
      <CallModal />
      <IncomingCallModal />
      <GroupCallModal />
    </Suspense>

    {/* Global Drag Overlay during split pane resizing */}
    {isResizing && (
      <div className="fixed inset-0 z-[100] cursor-col-resize select-none pointer-events-auto bg-transparent" />
    )}
  </>
);
};

export default HomePage;

