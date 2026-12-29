import { usePanelMotion } from "../hooks/usePanelMotion";
import ChatAvatar from "./ChatAvatar";
import { useState, useEffect, useRef } from "react";
import { X, UserPlus, Search, Loader, Check, UserCheck, Inbox, Ban } from "lucide-react";
import { useFriendStore } from "../store/useFriendStore";
import { useAuthStore } from "../store/useAuthStore";
import { useBackHandler } from "../lib/backNavigation";

const AddFriendModal = ({ onClose }) => {
  const { panelRef, dismiss } = usePanelMotion(onClose);
  useBackHandler(true, dismiss, "add-friend-modal");
  const [searchQuery, setSearchQuery] = useState("");
  const [actionLoadingId, setActionLoadingId] = useState(null);

  const searchResults = useFriendStore((s) => s.searchResults);
  const isSearching = useFriendStore((s) => s.isSearching);
  const searchUsers = useFriendStore((s) => s.searchUsers);
  const sendFriendRequest = useFriendStore((s) => s.sendFriendRequest);
  const incomingRequests = useFriendStore((s) => s.incomingRequests);
  const acceptFriendRequest = useFriendStore((s) => s.acceptFriendRequest);
  const rejectFriendRequest = useFriendStore((s) => s.rejectFriendRequest);
  const getFriendRequests = useFriendStore((s) => s.getFriendRequests);
  const blockedUsers = useFriendStore((s) => s.blockedUsers);
  const getBlockedUsers = useFriendStore((s) => s.getBlockedUsers);
  const unblockUser = useFriendStore((s) => s.unblockUser);

  const authUser = useAuthStore((s) => s.authUser);

  const isFirstSearchEffect = useRef(true);

  // Load latest pending requests and blocked list on mount; reset stale search results
  useEffect(() => {
    getFriendRequests();
    getBlockedUsers();
    searchUsers("");
  }, [getFriendRequests, getBlockedUsers, searchUsers]);

  // Debounced search when typing (skip initial mount since initial fetch runs above)
  useEffect(() => {
    if (isFirstSearchEffect.current) {
      isFirstSearchEffect.current = false;
      return;
    }
    const timer = setTimeout(() => {
      searchUsers(searchQuery);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery, searchUsers]);

  const handleSendRequest = async (userId) => {
    setActionLoadingId(userId);
    await sendFriendRequest(userId);
    await searchUsers(searchQuery);
    setActionLoadingId(null);
  };

  const handleAccept = async (requestId) => {
    setActionLoadingId(requestId);
    await acceptFriendRequest(requestId);
    await searchUsers(searchQuery);
    setActionLoadingId(null);
  };

  const handleReject = async (requestId) => {
    setActionLoadingId(requestId);
    await rejectFriendRequest(requestId);
    await searchUsers(searchQuery);
    setActionLoadingId(null);
  };

  const handleUnblock = async (userId) => {
    setActionLoadingId(userId);
    await unblockUser(userId);
    setActionLoadingId(null);
  };

  const pendingCount = incomingRequests?.length || 0;

  return (
    <div
      onClick={dismiss}
      ref={panelRef} className="panel-overlay fixed inset-0 z-50 bg-[var(--modal-backdrop)] flex items-center justify-center p-4 motion-panel select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        data-panel="AddFriend" role="dialog" aria-modal="true" aria-label="Add Friend" className="bg-[var(--glass-heavy-opaque)] border border-black/10 dark:border-white/10 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl text-zinc-900 dark:text-white flex flex-col max-h-[85vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-2xl bg-zinc-900 text-white dark:bg-white dark:text-black flex items-center justify-center font-bold shadow-md">
              <UserPlus size={18} />
            </div>
            <div>
              <h3 className="font-bold text-sm text-zinc-900 dark:text-white tracking-tight">Add Contact</h3>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5 flex-wrap">
                <span>Find people and manage requests</span>
                {authUser?.username && (
                  <span className="hidden md:inline text-zinc-700 dark:text-zinc-300 font-semibold bg-black/5 dark:bg-white/10 border border-black/10 dark:border-white/10 px-2 py-0.5 rounded-full text-[10px]">
                    Signed in as @{authUser.username}
                  </span>
                )}
              </p>
            </div>
          </div>

          <button type="button" aria-label="Close"
            onClick={dismiss}
            className="p-2 rounded-full text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        {/* Search Bar */}
        <div className="p-4 border-b border-black/10 dark:border-white/10 shrink-0">
          <div className="relative flex items-center">
            <Search size={14} className="absolute left-3.5 text-zinc-400" />
            <input
              type="text"
              aria-label="Search by username or email" placeholder="Username or email"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              autoFocus
              className="w-full bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 rounded-2xl pl-10 pr-9 py-2.5 text-xs text-zinc-900 dark:text-white placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:border-zinc-900 dark:focus:border-white transition-[background-color,border-color,color,opacity,transform] shadow-inner"
            />
            {searchQuery && (
              <button type="button" aria-label="Clear search"
                onClick={() => setSearchQuery("")}
                className="absolute right-3 text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 custom-scrollbar space-y-4">
          {/* 1. Pending Friend Requests Section (When available) */}
          {pendingCount > 0 && (
            <div className="p-3.5 rounded-2xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/10 dark:border-white/20 shadow-glass flex flex-col gap-2.5">
              <div className="flex items-center justify-between px-1">
                <div className="flex items-center gap-2">
                  <Inbox size={15} className="text-zinc-900 dark:text-white" />
                  <span className="text-xs font-bold text-zinc-900 dark:text-white tracking-wide">
                    Friend Requests ({pendingCount})
                  </span>
                </div>
                <span className="text-[10px] text-zinc-500 dark:text-zinc-400">Pending approval</span>
              </div>

              <div className="space-y-2">
                {incomingRequests.map((req) => {
                  const sender = req.sender || {};
                  const isLoading = actionLoadingId === req._id;

                  return (
                    <div
                      key={req._id}
                      className="flex items-center justify-between p-2.5 rounded-xl bg-black/[0.02] dark:bg-white/[0.04] border border-black/5 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/[0.08] transition-[background-color,border-color,color,opacity,transform]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="person-avatar w-9 h-9 text-sm shrink-0"><ChatAvatar name={sender.username} src={sender.profilePic} /></span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-zinc-900 dark:text-white truncate">{sender.username}</p>
                          <p className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">{sender.status || "Wants to connect"}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button type="button"
                          onClick={() => handleAccept(req._id)}
                          disabled={isLoading}
                          className="px-3 py-1 rounded-full bg-zinc-900 text-white dark:bg-white dark:text-black font-bold text-xs hover:bg-zinc-800 dark:hover:bg-zinc-200 transition-[background-color,border-color,color,opacity,transform] active:scale-95 disabled:opacity-50 flex items-center gap-1 shadow-sm cursor-pointer"
                        >
                          {isLoading ? <Loader size={12} className="animate-spin text-white dark:text-black" /> : <Check size={12} />}
                          <span>Accept</span>
                        </button>
                        <button type="button"
                          onClick={() => handleReject(req._id)}
                          disabled={isLoading}
                          className="p-1.5 rounded-full text-zinc-400 hover:text-red-500 hover:bg-red-500/10 transition-colors disabled:opacity-50 cursor-pointer"
                          title="Decline"
                         aria-label="Decline">
                          <X size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 2. Search Results List */}
          <div>
            <div className="hidden md:flex items-center justify-between px-1 mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                {searchQuery.trim().length > 0
                  ? `Search Results (${searchResults.length})`
                  : "Find People on Pulse"}
              </span>
              <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                {searchQuery.trim().length > 0 ? "Filtered" : "By username or email"}
              </span>
            </div>

            {isSearching ? (
              <div className="flex justify-center p-8">
                <Loader className="animate-spin text-zinc-900 dark:text-white size-6" />
              </div>
            ) : searchResults.length === 0 ? (
              <div className="text-center py-10 px-4">
                <div className="w-12 h-12 rounded-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 flex items-center justify-center mx-auto mb-3 text-zinc-400">
                  <UserPlus size={20} />
                </div>
                <p className="text-xs text-zinc-700 dark:text-zinc-300 font-semibold mb-1">
                  {searchQuery.trim().length > 0 ? "No users found" : "Search by username or email"}
                </p>
                <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
                  {searchQuery.trim().length > 0
                    ? `No registered user matches "${searchQuery}"`
                    : "Enter a name or email above to connect with friends."}
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                {searchResults.map((user) => {
                  const isSelf = user._id === authUser?._id || user.relationship === "self";
                  const isFriend = user.relationship === "friend";
                  const isPendingOut = user.relationship === "pending_outgoing";
                  const isPendingIn = user.relationship === "pending_incoming";
                  const matchingReq = isPendingIn
                    ? incomingRequests.find(
                        (r) => (r.sender?._id || r.sender)?.toString() === user._id?.toString()
                      )
                    : null;

                  return (
                    <div
                      key={user._id}
                      className="flex items-center justify-between p-3 rounded-2xl border border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 transition-[background-color,border-color,color,opacity,transform] bg-black/[0.02] dark:bg-white/[0.03]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="person-avatar w-10 h-10 text-sm shrink-0"><ChatAvatar name={user.username} src={user.profilePic} /></span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="text-xs font-semibold text-zinc-900 dark:text-white truncate">{user.username}</p>
                            {isSelf && (
                              <span className="text-[10px] font-bold text-white bg-zinc-900 dark:text-black dark:bg-white px-1.5 py-0.5 rounded-full leading-tight">
                                You
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                            {isSelf ? "Your active account" : (user.status || "Available")}
                          </p>
                        </div>
                      </div>

                      <div className="shrink-0 ml-2">
                        {isSelf ? (
                          <span className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 px-3 py-1 rounded-full">
                            Current User
                          </span>
                        ) : isFriend ? (
                          <span className="text-[11px] font-bold text-white bg-zinc-900 dark:text-black dark:bg-white px-3 py-1 rounded-full shadow-sm flex items-center gap-1">
                            <UserCheck size={12} />
                            <span>Contact</span>
                          </span>
                        ) : isPendingOut ? (
                          <span className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400 bg-black/5 dark:bg-white/10 border border-black/10 dark:border-white/10 px-3 py-1 rounded-full">
                            Sent
                          </span>
                        ) : isPendingIn ? (
                          <button type="button"
                            onClick={() => {
                              if (matchingReq) handleAccept(matchingReq._id);
                            }}
                            disabled={!matchingReq || actionLoadingId === matchingReq._id}
                            className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-zinc-900 text-white dark:bg-white dark:text-black font-bold text-xs shadow-sm hover:bg-zinc-800 dark:hover:bg-zinc-200 transition-[background-color,border-color,color,opacity,transform] active:scale-95 disabled:opacity-50 cursor-pointer"
                          >
                            <Check size={12} />
                            <span>Accept</span>
                          </button>
                        ) : (
                          <button type="button"
                            onClick={() => handleSendRequest(user._id)}
                            disabled={actionLoadingId === user._id}
                            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-zinc-900 text-white dark:bg-white dark:text-black font-bold text-xs shadow-sm hover:bg-zinc-800 dark:hover:bg-zinc-200 transition-[background-color,border-color,color,opacity,transform] active:scale-95 disabled:opacity-50 cursor-pointer"
                          >
                            {actionLoadingId === user._id ? (
                              <Loader size={12} className="animate-spin text-white dark:text-black" />
                            ) : (
                              <UserPlus size={12} className="text-white dark:text-black" />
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
          </div>

          {/* 3. Blocked Contacts Section */}
          {(blockedUsers || []).length > 0 && (
            <div className="p-3.5 rounded-2xl bg-red-500/[0.04] dark:bg-red-500/[0.06] border border-red-500/20 flex flex-col gap-2.5">
              <div className="flex items-center gap-2 px-1">
                <Ban size={15} className="text-red-400" />
                <span className="text-xs font-bold text-zinc-900 dark:text-white tracking-wide">
                  Blocked ({blockedUsers.length})
                </span>
              </div>
              <div className="space-y-2">
                {blockedUsers.map((user) => (
                  <div
                    key={user._id}
                    className="flex items-center justify-between p-2.5 rounded-xl bg-black/[0.02] dark:bg-white/[0.04] border border-black/5 dark:border-white/10"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="person-avatar w-9 h-9 text-sm shrink-0"><ChatAvatar name={user.username} src={user.profilePic} /></span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-zinc-900 dark:text-white truncate">{user.username}</p>
                        <p className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">Blocked — no messages either way</p>
                      </div>
                    </div>
                    <button type="button"
                      onClick={() => handleUnblock(user._id)}
                      disabled={actionLoadingId === user._id}
                      className="px-3 py-1 rounded-full bg-zinc-900 text-white dark:bg-white dark:text-black font-bold text-xs hover:bg-zinc-800 dark:hover:bg-zinc-200 transition-[background-color,border-color,color,opacity,transform] active:scale-95 disabled:opacity-50 shrink-0 cursor-pointer"
                    >
                      {actionLoadingId === user._id ? <Loader size={12} className="animate-spin" /> : "Unblock"}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default AddFriendModal;
