import { useRef } from "react";

// Ordinary dismissal can finish in place. Actions that navigate or open a
// different modal still call onClose directly so the next screen never waits.
export function usePanelMotion(onClose) {
  const panelRef = useRef(null);
  const dismiss = () => {
    const layer = panelRef.current;
    if (!layer) return onClose();
    if (layer.hasAttribute("data-closing")) return;
    layer.setAttribute("data-closing", "");
    // Leave the backdrop in the hit test until the fade is complete.
    const content = layer.querySelector("[data-panel], :scope > section, [data-story-card]");
    if (content) content.inert = true;
    else if (layer.matches("dialog")) layer.inert = true;
    const fade = layer.getAnimations?.().find(a => a.transitionProperty === "opacity");
    if (!fade) return onClose();
    const finish = () => {
      if (panelRef.current === layer && layer.isConnected) onClose();
    };
    fade.finished.then(finish, finish);
  };
  return { panelRef, dismiss };
}
