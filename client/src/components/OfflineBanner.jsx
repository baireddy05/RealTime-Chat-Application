import { useEffect, useRef, useState } from "react";
import { WifiOff, Wifi } from "lucide-react";

/** Subtle global connectivity banner that reacts to browser online/offline events. */
export default function OfflineBanner() {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine !== false
  );
  const [showReconnected, setShowReconnected] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => {
    const handleOffline = () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      setShowReconnected(false);
      setOnline(false);
    };
    const handleOnline = () => {
      setOnline(true);
      setShowReconnected(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setShowReconnected(false);
      }, 2400);
    };
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  if (online && !showReconnected) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-offline-banner=""
      className={`fixed top-[max(0.5rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-[120] px-3.5 py-1.5 rounded-full text-[11.5px] font-semibold shadow-lg border flex items-center gap-1.5 pointer-events-none select-none animate-fadeIn ${
        online
          ? "bg-emerald-600 border-emerald-400/40 text-white"
          : "bg-amber-600 border-amber-400/40 text-white"
      }`}
    >
      {online ? <Wifi size={13} /> : <WifiOff size={13} />}
      <span>{online ? "Back online" : "You're offline — waiting to reconnect"}</span>
    </div>
  );
}
