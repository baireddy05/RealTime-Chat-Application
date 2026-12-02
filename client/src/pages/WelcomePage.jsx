import { useState, useRef, useEffect } from "react";
import { Link } from "react-router-dom";
import { useThemeStore } from "../store/useThemeStore";
import PulseLogo from "../components/PulseLogo";
import {
  Sun,
  Moon,
  Shield,
  Activity,
  ArrowRight,
  Sparkles,
} from "lucide-react";

const WelcomePage = () => {
  const { theme, toggleTheme } = useThemeStore();

  // Interactive mouse physics via direct GPU compositor transforms (zero React re-renders)
  const containerRef = useRef(null);
  const spotlightRef = useRef(null);
  const badgeRef = useRef(null);
  const rectRef = useRef(null);
  const rafRef = useRef(0);
  const pointerRef = useRef({ x: 0, y: 0, nx: 0, ny: 0, hovering: false });
  const [isPointerDevice, setIsPointerDevice] = useState(() => {
    return typeof window !== "undefined" && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(hover: hover) and (pointer: fine)");
    const handler = (e) => setIsPointerDevice(e.matches);
    mq.addEventListener?.("change", handler);
    return () => mq.removeEventListener?.("change", handler);
  }, []);

  useEffect(() => {
    if (!isPointerDevice) return undefined;
    const updateRect = () => {
      if (containerRef.current) {
        rectRef.current = containerRef.current.getBoundingClientRect();
      }
    };
    updateRect();
    window.addEventListener("resize", updateRect, { passive: true });
    return () => {
      window.removeEventListener("resize", updateRect);
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [isPointerDevice]);

  const scheduleVisualUpdate = () => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      const { x, y, nx, ny, hovering } = pointerRef.current;
      if (spotlightRef.current) {
        spotlightRef.current.style.opacity = hovering ? "1" : "0.55";
        if (hovering && rectRef.current) {
          const dx = x - rectRef.current.width / 2;
          const dy = y - rectRef.current.height / 2;
          spotlightRef.current.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
        } else {
          spotlightRef.current.style.transform = "translate3d(0px, 0px, 0)";
        }
      }
      if (badgeRef.current) {
        badgeRef.current.style.transform = hovering
          ? `perspective(900px) rotateY(${nx * 8}deg) rotateX(${-ny * 8}deg)`
          : "perspective(900px) rotateY(0deg) rotateX(0deg)";
      }
    });
  };

  const handleMouseEnter = () => {
    if (!isPointerDevice || !containerRef.current) return;
    rectRef.current = containerRef.current.getBoundingClientRect();
  };

  const handleMouseMove = (e) => {
    if (!isPointerDevice || !containerRef.current) return;
    const rect = rectRef.current || containerRef.current.getBoundingClientRect();
    rectRef.current = rect;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    pointerRef.current = {
      x,
      y,
      nx: rect.width ? (x / rect.width) * 2 - 1 : 0,
      ny: rect.height ? (y / rect.height) * 2 - 1 : 0,
      hovering: true,
    };
    scheduleVisualUpdate();
  };

  const handleMouseLeave = () => {
    if (!isPointerDevice) return;
    pointerRef.current = { ...pointerRef.current, nx: 0, ny: 0, hovering: false };
    scheduleVisualUpdate();
  };

  return (
    <div
      ref={containerRef}
      onMouseEnter={handleMouseEnter}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className="flex flex-col min-h-[100dvh] w-full bg-[rgb(var(--bg-app-rgb))] overflow-x-hidden overflow-y-auto select-none font-sans relative apple-ambient-bg justify-between p-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-8 md:p-10"
    >
      {/* Clipped Ambient Backdrop Layer (prevents spotlight/orbs from affecting layout or repainting) */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none z-0">
        {isPointerDevice && (
          <div
            ref={spotlightRef}
            className="absolute top-1/2 left-1/2 -ml-[360px] -mt-[360px] w-[720px] h-[720px] rounded-full transition-opacity duration-300 hidden md:block will-change-transform"
            style={{
              opacity: 0.55,
              transform: "translate3d(0px, 0px, 0)",
              background:
                "radial-gradient(circle, rgba(0, 240, 255, 0.16), rgba(0, 255, 157, 0.08) 45%, transparent 70%)",
            }}
          />
        )}

        {/* Ambient Glow Spheres */}
        <div className="absolute top-[-10%] left-[-10%] w-[380px] sm:w-[550px] h-[380px] sm:h-[550px] rounded-full blur-spot-1 opacity-70" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[380px] sm:w-[550px] h-[380px] sm:h-[550px] rounded-full blur-spot-2 opacity-70" />
      </div>

      {/* ── Top Header Navigation Bar (Theme Toggle) ── */}
      <div className="w-full flex items-center justify-between z-20 max-w-6xl mx-auto">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center justify-center hover:scale-105 transition-transform">
            <PulseLogo alt="Pulse" className="w-10 h-10 object-contain drop-shadow-sm" />
          </div>
          <span className="text-lg font-extrabold tracking-tight text-theme-main">Pulse</span>
        </div>

        <button
          onClick={toggleTheme}
          className="p-2.5 sm:p-3 rounded-full glass-input hover:bg-[var(--glass-active)] text-theme-muted hover:text-theme-main transition-all active:scale-90 cursor-pointer shadow-sm border border-black/10 dark:border-white/10"
          title={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
          type="button"
        >
          {theme === "dark" ? <Sun size={19} className="text-amber-400" /> : <Moon size={19} className="text-accent-primary" />}
        </button>
      </div>

      {/* ── Central Hero Section ── */}
      <div className="flex-1 flex flex-col items-center justify-center text-center my-auto py-8 sm:py-12 relative z-10 max-w-2xl mx-auto">
        {/* Glowing Liquid Glass Logo Badge */}
        <div
          ref={badgeRef}
          className="relative group mb-6 sm:mb-8 transition-transform duration-200 ease-out will-change-transform"
        >
          <div
            className="absolute -inset-6 rounded-full pointer-events-none opacity-85"
            style={{
              background:
                "radial-gradient(circle, rgba(34, 211, 238, 0.28), rgba(16, 185, 129, 0.14) 55%, transparent 72%)",
            }}
          />
          <div className="relative w-28 h-28 sm:w-36 sm:h-36 flex items-center justify-center transition-transform duration-300 group-hover:scale-105">
            <PulseLogo
              alt="Pulse Logo"
              className="w-full h-full object-contain drop-shadow-[0_8px_20px_rgba(0,240,255,0.3)] transition-transform duration-300 group-hover:scale-105"
            />
          </div>
        </div>

        <h1 className="text-3xl sm:text-5xl md:text-6xl font-extrabold text-theme-main tracking-tight mb-4 sm:mb-5 leading-tight">
          Connect seamlessly <br />
          with{" "}
          <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-500 via-cyan-400 to-emerald-400">
            Pulse
          </span>
        </h1>

        <p className="text-sm sm:text-base md:text-lg text-theme-muted max-w-md sm:max-w-lg mx-auto leading-relaxed font-normal mb-6 sm:mb-8">
          Experience the future of real-time communication with our beautifully crafted, ultra-fast messaging workspace.
        </p>

        {/* Feature Pills */}
        <div className="flex flex-wrap items-center justify-center gap-2.5 mb-8 sm:mb-10">
          <div className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] border border-black/5 dark:border-white/10">
            <Activity className="w-3.5 h-3.5 text-cyan-500" />
            <span className="text-[11.5px] sm:text-xs text-theme-muted font-medium tracking-wide">
              Ultra-Fast Synchronous Engine
            </span>
          </div>
          <div className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] border border-black/10 dark:border-white/10">
            <Shield className="w-3.5 h-3.5 text-cyan-400" />
            <span className="text-[11.5px] sm:text-xs text-theme-muted font-medium tracking-wide">
              E2EE Protected
            </span>
          </div>
        </div>

        {/* Action Buttons - native Links for instant first-tap navigation */}
        <div className="w-full flex flex-col sm:flex-row items-center justify-center gap-3.5 max-w-md relative z-30 touch-manipulation">
          <Link
            to="/login"
            className="w-full sm:w-1/2 py-3.5 px-6 rounded-2xl bg-zinc-900 text-white dark:bg-white dark:text-[#0d0c11] font-bold text-sm shadow-xl active:scale-[0.98] hover:opacity-90 transition-[opacity,transform] duration-150 flex items-center justify-center gap-2 cursor-pointer no-underline text-center"
          >
            <span>Sign In</span>
            <ArrowRight size={16} />
          </Link>

          <Link
            to="/signup"
            className="w-full sm:w-1/2 py-3.5 px-6 rounded-2xl bg-black/[0.05] dark:bg-white/[0.08] border border-black/10 dark:border-white/15 text-zinc-900 dark:text-white font-bold text-sm active:scale-[0.98] hover:bg-black/10 dark:hover:bg-white/15 transition-[background-color,transform] duration-150 flex items-center justify-center gap-2 cursor-pointer no-underline text-center"
          >
            <Sparkles size={15} className="text-amber-400" />
            <span>Create Account</span>
          </Link>
        </div>
      </div>

      {/* ── Footer / Creator Credits ── */}
      <div className="w-full flex flex-col sm:flex-row items-center justify-between gap-2 z-20 max-w-6xl mx-auto pt-4 text-[11.5px] text-theme-muted select-none border-t border-black/5 dark:border-white/5">
        <div className="flex items-center gap-1.5">
          <Shield className="w-3.5 h-3.5 text-indigo-400" />
          <span>End-to-End Encrypted & Secure</span>
        </div>
        <div className="flex items-center gap-1">
          <span>Created by</span>
          <span className="font-semibold text-theme-main">Byreddy Rithwik Reddy</span>
        </div>
      </div>
    </div>
  );
};

export default WelcomePage;

