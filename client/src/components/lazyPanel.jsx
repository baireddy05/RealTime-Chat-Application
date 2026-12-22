import { Suspense } from "react";
import { useBackHandler } from "../lib/backNavigation";
import { lazyWithRetry } from "../lib/lazyWithRetry";

function LoadingPanel({ onClose }) {
  useBackHandler(true, onClose);
  return <div className="fixed inset-0 z-50 bg-[var(--modal-backdrop)] animate-backdropIn" />;
}

// Back cancels a slow import. Once mounted, only the panel handles Back
// so a parent layout effect cannot unmount it ahead of its exit transition.
export function lazyPanel(importer) {
  const Panel = lazyWithRetry(importer);
  function LazyPanel(props) {
    return (
      <Suspense fallback={props.isOpen === false ? null : <LoadingPanel onClose={props.onClose} />}>
        <Panel {...props} />
      </Suspense>
    );
  }
  LazyPanel.preload = Panel.preload;
  return LazyPanel;
}
