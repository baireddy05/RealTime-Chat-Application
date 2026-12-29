import { useLayoutEffect, useRef } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";

/**
 * Mobile & Browser Back Navigation Manager for Pulse Messenger
 * 
 * Intercepts phone hardware back buttons, swipe-to-go-back gestures,
 * and browser back navigation to close open modals, drawers, and active chat views
 * in LIFO (stack) order, giving a true native-app mobile experience.
 */
export function shouldHandleEscapeEvent(event, { hasOpenDialog = false } = {}) {
  if (!event || hasOpenDialog) return false;
  if (event.key !== "Escape") return false;
  if (event.defaultPrevented || event.isComposing || event.repeat) return false;
  if (event.ctrlKey || event.altKey || event.metaKey) return false;
  return true;
}

export class BackNavigationManager {
  constructor() {
    this.stack = []; // array of { id, onBack }
    this.programmaticBackCount = 0;
    this.lastExitPromptTime = 0;
    this.exitToastTimeout = null;
    this.isListening = false;
    this.hasRootGuard = false;

    if (typeof window !== "undefined") {
      this.init();
    }
  }

  init() {
    if (this.isListening) return;
    this.isListening = true;
    window.addEventListener("popstate", this.handlePopState);
    window.addEventListener("keydown", this.handleKeyDown);

    // Native Android hardware back button handler via Capacitor
    if (Capacitor.isNativePlatform()) {
      CapApp.addListener("backButton", () => {
        if (this.stack.length > 0) {
          const top = this.stack.pop();
          try {
            if (typeof top?.onBack === "function") {
              top.onBack();
            }
          } catch (err) {
            console.error("[PulseBack] Native back error:", err);
          }
        } else {
          const now = Date.now();
          if (now - this.lastExitPromptTime < 2000) {
            CapApp.exitApp();
          } else {
            this.lastExitPromptTime = now;
            this.showExitToast();
          }
        }
      });
    }
  }

  shouldUseHistoryApi() {
    if (typeof window === "undefined") return false;
    return this.isMobileDevice() && !Capacitor.isNativePlatform();
  }

  ensureRootGuard() {
    if (!this.shouldUseHistoryApi() || this.hasRootGuard) return;
    try {
      this.hasRootGuard = true;
      window.history.pushState({ pulseRoot: true }, "");
    } catch {
      // ignore
    }
  }

  isMobileDevice() {
    if (typeof window === "undefined") return false;
    return (
      Capacitor.isNativePlatform() ||
      window.innerWidth < 768 ||
      /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
    );
  }

  handlePopState = () => {
    // If popstate was triggered by our own history.back() after manual UI close, ignore it
    if (this.programmaticBackCount > 0) {
      this.programmaticBackCount--;
      this.ensureOverlayGuard();
      return;
    }

    if (this.stack.length > 0) {
      // Pop the topmost handler from our stack (the browser already popped the history entry)
      const top = this.stack.pop();
      try {
        if (typeof top.onBack === "function") {
          top.onBack();
        }
      } catch (err) {
        console.error("[PulseBack] Error executing back handler:", err);
      }
      this.ensureOverlayGuard();
    } else if (this.shouldUseHistoryApi() && this.hasRootGuard && window.location.pathname === "/") {
      // Stack is empty - user is at the root screen (chat list) on mobile web
      const now = Date.now();
      if (now - this.lastExitPromptTime < 2000) {
        this.hasRootGuard = false;
        window.history.back();
        return;
      }

      // First back press at root: re-push root state and show toast
      this.lastExitPromptTime = now;
      try {
        window.history.pushState({ pulseRoot: true }, "");
      } catch {
        // ignore
      }
      this.showExitToast();
    }
  };

  push(id, onBack) {
    if (typeof window === "undefined") return;

    const existingIndex = this.stack.findIndex((item) => item.id === id);
    if (existingIndex !== -1) {
      this.stack[existingIndex].onBack = onBack;
      return;
    }

    this.stack.push({ id, onBack });
    this.ensureOverlayGuard();
  }

  // Share one browser entry across nested overlays. A browser Back consumes
  // it, so re-arm it while another layer remains. Manual dismissals need no pop.
  ensureOverlayGuard() {
    if (!this.stack.length || !this.shouldUseHistoryApi() || window.history.state?.pulseBackId) return;
    try {
      window.history.pushState({ pulseBackId: this.stack.at(-1).id }, "");
    } catch (err) {
      console.error("[PulseBack] pushState error:", err);
    }
  }

  remove(id) {
    if (typeof window === "undefined") return;

    const index = this.stack.findIndex((item) => item.id === id);
    if (index === -1) return;

    this.stack.splice(index, 1);

    // Defer browser history pop so synchronous modal handoffs (e.g. Incoming -> Active call)
    // do not trigger a race between remove() and push().
    if (this.shouldUseHistoryApi() && this.stack.length === 0 && window.history.state?.pulseBackId) {
      queueMicrotask(() => {
        if (!this.programmaticBackCount && this.stack.length === 0 && window.history.state?.pulseBackId) {
          this.programmaticBackCount++;
          try {
            window.history.back();
          } catch (err) {
            this.programmaticBackCount = Math.max(0, this.programmaticBackCount - 1);
            console.error("[PulseBack] history.back error:", err);
          }
        }
      });
    }
  }

  handleKeyDown = (event) => {
    if (this.stack.length === 0) return;
    const hasOpenDialog =
      typeof document !== "undefined" && Boolean(document.querySelector?.("dialog[open]"));
    if (!shouldHandleEscapeEvent(event, { hasOpenDialog })) return;

    const top = this.stack.pop();
    if (typeof event.preventDefault === "function") event.preventDefault();
    try {
      if (typeof top?.onBack === "function") {
        top.onBack();
      }
    } catch (err) {
      console.error("[PulseBack] Error executing Escape handler:", err);
    }

    if (this.shouldUseHistoryApi() && this.stack.length === 0 && window.history.state?.pulseBackId) {
      queueMicrotask(() => {
        if (!this.programmaticBackCount && this.stack.length === 0 && window.history.state?.pulseBackId) {
          this.programmaticBackCount++;
          try {
            window.history.back();
          } catch (err) {
            this.programmaticBackCount = Math.max(0, this.programmaticBackCount - 1);
            console.error("[PulseBack] history.back error:", err);
          }
        }
      });
    }
  };

  showExitToast() {
    if (typeof document === "undefined") return;

    let toast = document.getElementById("pulse-exit-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "pulse-exit-toast";
      toast.className = "pulse-exit-toast";
      document.body.appendChild(toast);
    }

    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("class", "w-4 h-4 shrink-0");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    const path = document.createElementNS(svgNS, "path");
    path.setAttribute("d", "m15 18-6-6 6-6");
    svg.appendChild(path);

    const label = document.createElement("span");
    label.textContent = "Press back again to exit";
    toast.replaceChildren(svg, label);
    toast.classList.add("visible");

    if (this.exitToastTimeout) clearTimeout(this.exitToastTimeout);
    this.exitToastTimeout = setTimeout(() => {
      toast.classList.remove("visible");
    }, 2000);
  }
}

export const backManager = new BackNavigationManager();

let backHandlerSeq = 0;

/**
 * React Hook to attach mobile back button behavior to any modal, drawer, or view.
 * 
 * @param {boolean} enabled - Whether the modal/view is currently open/active
 * @param {Function} onBack - Callback executed when phone back or swipe back is triggered
 * @param {string} id - Unique identifier for this handler
 */
export function useBackHandler(enabled, onBack, id) {
  const onBackRef = useRef(onBack);
  // Hardware Back can arrive as soon as a route is painted.
  useLayoutEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);

  const fallbackIdRef = useRef(null);

  useLayoutEffect(() => {
    if (!enabled) return;

    if (!fallbackIdRef.current) {
      fallbackIdRef.current = id || `back_${++backHandlerSeq}`;
    }
    const currentId = id || fallbackIdRef.current;
    backManager.push(currentId, () => {
      if (onBackRef.current) {
        onBackRef.current();
      }
    });

    return () => {
      backManager.remove(currentId);
    };
  }, [enabled, id]);
}
