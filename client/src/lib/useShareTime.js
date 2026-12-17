import { useEffect, useState } from "react";

export function useShareTime(liveUntil) {
  const [now, setNow] = useState(Date.now);
  const expiry = Date.parse(liveUntil);
  const minutes = Math.ceil((expiry - now) / 60000);
  useEffect(() => {
    if (!(minutes > 0)) return;
    const refresh = () => setNow(Date.now());
    const wait = expiry - Date.now() - (minutes - 1) * 60000;
    const timer = setTimeout(refresh, Math.max(0, wait) + 5);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [expiry, minutes]);
  const hours = Math.floor(minutes / 60);
  const duration = hours ? hours + "h" + (minutes % 60 ? " " + minutes % 60 + "m" : "") : minutes + " min";
  return { active: minutes > 0, label: minutes > 0 ? duration + " left" : "Live sharing ended" };
}
