import { useBackHandler } from "../lib/backNavigation";

export default function LoadingPanel({ onClose }) {
  useBackHandler(true, onClose);
  return <div className="fixed inset-0 z-50 bg-[var(--modal-backdrop)] animate-backdropIn" />;
}
