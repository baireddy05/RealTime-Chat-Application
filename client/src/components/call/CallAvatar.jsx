import { useState } from "react";

export default function CallAvatar({ src, name = "Pulse User", className = "w-24 h-24", textSize = "text-2xl" }) {
  const [failedSrc, setFailedSrc] = useState(null);
  const imgError = Boolean(src) && failedSrc === src;
  const label = String(name || "Pulse User").trim() || "Pulse User";
  const initials = label
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("") || "P";

  if (src && !imgError) {
    return (
      <img
        src={src}
        alt={label}
        onError={() => setFailedSrc(src)}
        className={`${className} rounded-full object-cover select-none`}
      />
    );
  }

  return (
    <div
      className={`${className} rounded-full flex items-center justify-center font-bold text-white bg-gradient-to-br from-sky-500 via-blue-600 to-indigo-700 select-none ${textSize}`}
      aria-label={label}
    >
      {initials}
    </div>
  );
}
