import { useSyncExternalStore } from "react";

const compact = window.matchMedia("(max-width: 767px)");
const subscribe = notify => {
  compact.addEventListener("change", notify);
  return () => compact.removeEventListener("change", notify);
};
const snapshot = () => compact.matches;

export function useCompactLayout() {
  return useSyncExternalStore(subscribe, snapshot);
}
