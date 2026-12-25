import { useEffect, useMemo, useState } from "react";
import ChatAvatar from "./ChatAvatar";
import EmojiSpan from "./EmojiSpan";
import MessageSheet from "./MessageSheet";
import { idStr } from "../lib/messageSync";

function resolveAvatar(userId, myId, authUser, selectedChat) {
  if (myId && userId === myId) return authUser?.profilePic || "";
  if (selectedChat?.type === "user" && idStr(selectedChat.id) === userId) {
    return selectedChat.profilePic || "";
  }
  const members = selectedChat?.members;
  if (Array.isArray(members)) {
    const member = members.find((m) => idStr(m) === userId);
    if (member?.profilePic) return member.profilePic;
  }
  return "";
}

export default function ReactionsSheet({
  reactions = [],
  groups = [],
  initialEmoji = "all",
  authUser,
  selectedChat,
  onToggleReaction,
  onClose,
}) {
  const myId = idStr(authUser?._id);
  const [activeTab, setActiveTab] = useState(() =>
    initialEmoji !== "all" && groups.some((g) => g.emoji === initialEmoji) ? initialEmoji : "all"
  );

  // If the last reaction on the active tab (or overall) is removed, adjust cleanly.
  const effectiveTab =
    activeTab !== "all" && !groups.some((g) => g.emoji === activeTab) ? "all" : activeTab;

  useEffect(() => {
    if (reactions.length === 0) onClose();
  }, [reactions.length, onClose]);

  const rows = useMemo(() => {
    const filtered =
      effectiveTab === "all"
        ? reactions
        : reactions.filter((r) => r?.emoji === effectiveTab);
    return filtered
      .map((r, idx) => {
        const uid = idStr(r?.userId);
        const isMine = Boolean(myId && uid === myId);
        const displayName = isMine ? "You" : r?.username || "User";
        const avatarSrc = resolveAvatar(uid, myId, authUser, selectedChat);
        return { key: `${uid}-${r?.emoji}-${idx}`, uid, isMine, displayName, avatarSrc, emoji: r?.emoji || "" };
      })
      .sort((a, b) => Number(b.isMine) - Number(a.isMine));
  }, [effectiveTab, reactions, myId, authUser, selectedChat]);

  const total = reactions.length;
  const title = `${total} ${total === 1 ? "reaction" : "reactions"}`;

  return (
    <MessageSheet title={title} onClose={onClose}>
      {groups.length > 1 && (
        <div className="reaction-tabs" role="tablist" aria-label="Filter reactions by emoji">
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === "all"}
            onClick={() => setActiveTab("all")}
          >
            All <span className="tabular-nums">{total}</span>
          </button>
          {groups.map((g) => (
            <button
              key={g.emoji}
              type="button"
              role="tab"
              aria-selected={effectiveTab === g.emoji}
              onClick={() => setActiveTab(g.emoji)}
            >
              <EmojiSpan text={g.emoji} />
              <span className="tabular-nums">{g.count}</span>
            </button>
          ))}
        </div>
      )}
      <ul className="reaction-list" aria-label="People who reacted">
        {rows.map((row) =>
          row.isMine ? (
            <li key={row.key}>
              <button
                type="button"
                className="reaction-row is-mine"
                onClick={() => onToggleReaction(row.emoji)}
              >
                <ChatAvatar name={authUser?.username || "You"} src={row.avatarSrc} />
                <span className="reaction-row-meta">
                  <strong>You</strong>
                  <small>Tap to remove</small>
                </span>
                <span className="reaction-row-emoji">
                  <EmojiSpan text={row.emoji} />
                </span>
              </button>
            </li>
          ) : (
            <li key={row.key} className="reaction-row">
              <ChatAvatar name={row.displayName} src={row.avatarSrc} />
              <span className="reaction-row-meta">
                <strong dir="auto">{row.displayName}</strong>
              </span>
              <span className="reaction-row-emoji">
                <EmojiSpan text={row.emoji} />
              </span>
            </li>
          )
        )}
      </ul>
    </MessageSheet>
  );
}
