import { useState } from "react";

const colors = ["#c7cfc1", "#ecccb0", "#c6c9c6", "#b5cacb", "#e3bab2", "#e2d1ad", "#ccbfaf"];

export default function ChatAvatar({ name = "", src, icon, story }) {
  const [failed, setFailed] = useState(null);
  const label = name?.trim() || "User";
  const initials = label.split(/[ ._-]+/).filter(Boolean).slice(0, 2).map(part => [...part][0]).join("");
  const index = [...label].reduce((sum, c) => sum + c.codePointAt(0), 0) % colors.length;
  return (
    <span className="chat-avatar" data-story={story || undefined} aria-hidden="true"
      style={{ background: icon === "bookmark" ? "var(--mobile-action)" : colors[index] }}>
      {src && failed !== src ? (
        <img alt="" loading="lazy" decoding="async" src={src} onError={() => setFailed(src)} className="w-full h-full object-cover" />
      ) : icon ? (
        <span className="material-symbols-outlined" style={{ color: icon === "bookmark" ? "white" : "inherit" }}>{icon}</span>
      ) : initials.toUpperCase() || "?"}
    </span>
  );
}
