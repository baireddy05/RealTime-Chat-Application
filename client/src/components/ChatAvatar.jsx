import { useState } from "react";

const colors = ["#bce2ff", "#ffc9ae", "#cfc3ff", "#abeada", "#ffbfd7", "#ffdd95", "#b8dbbb"];

export default function ChatAvatar({ name = "", src, icon, story }) {
  const [failed, setFailed] = useState(null);
  const label = name?.trim() || "User";
  const initials = label.split(/[ ._-]+/).filter(Boolean).slice(0, 2).map(part => [...part][0]).join("");
  const index = [...label].reduce((sum, c) => sum + c.codePointAt(0), 0) % colors.length;
  return (
    <span className="chat-avatar" data-story={story || undefined} aria-hidden="true"
      style={{ background: icon === "bookmark" ? "var(--mobile-action, #2563eb)" : colors[index] }}>
      {src && failed !== src ? (
        <img alt="" src={src} onError={() => setFailed(src)} className="w-full h-full object-cover" />
      ) : icon ? (
        <span className="material-symbols-outlined" style={{ color: icon === "bookmark" ? "white" : "inherit" }}>{icon}</span>
      ) : initials.toUpperCase() || "?"}
    </span>
  );
}
