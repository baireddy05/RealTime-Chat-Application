import { usePanelMotion } from "../hooks/usePanelMotion";
import { useRef, useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { useBackHandler } from "../lib/backNavigation";
import { 
  X, 
  Send, 
  RotateCcw, 
  Trash2, 
  Download, 
  PenTool, 
  Highlighter, 
  Eraser, 
  Sparkles,
  Check
} from "lucide-react";
import { soundManager } from "../lib/sound";
import { triggerBlobDownload } from "../lib/download";

const COLOR_PALETTE = [
  { name: "White", value: "#ffffff" },
  { name: "Neon Green", value: "#22c55e" },
  { name: "Vibrant Cyan", value: "#06b6d4" },
  { name: "Electric Blue", value: "#3b82f6" },
  { name: "Violet Purple", value: "#a855f7" },
  { name: "Hot Pink", value: "#ec4899" },
  { name: "Crimson Red", value: "#ef4444" },
  { name: "Amber Gold", value: "#f59e0b" },
];

const STROKE_SIZES = [
  { label: "Fine", size: 3 },
  { label: "Medium", size: 7 },
  { label: "Thick", size: 16 },
];

const DrawSketchModal = ({ isOpen, onClose, onSendSketch }) => {
  const canvasRef = useRef(null);
  const strokeBaseRef = useRef(null);
  const strokePointsRef = useRef([]);
  const resizeSeqRef = useRef(0);
  const [color, setColor] = useState("#22c55e");
  const [strokeSize, setStrokeSize] = useState(3);
  const [tool, setTool] = useState("pen"); // "pen" | "highlighter" | "eraser"
  const [isDrawing, setIsDrawing] = useState(false);
  const [history, setHistory] = useState([]); // Array<{ url: string, dirty: boolean }>
  const [isCanvasDirty, setIsCanvasDirty] = useState(false);

  // Initialize canvas with proper DPI scaling
  const setupCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();

    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;

    ctx.scale(dpr, dpr);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Fill canvas with dark background
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, rect.width, rect.height);

    // Save initial state for undo
    setHistory([{ url: canvas.toDataURL(), dirty: false }]);
    setIsCanvasDirty(false);
  }, []);

  useEffect(() => {
    if (isOpen) {
      // Allow modal DOM transition to finish before computing layout rect
      const t = setTimeout(setupCanvas, 150);
      return () => clearTimeout(t);
    }
  }, [isOpen, setupCanvas]);

  const saveHistorySnapshot = useCallback((dirty = true) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL();
    setHistory((prev) => [...prev.slice(-15), { url, dirty }]);
    setIsCanvasDirty(dirty);
  }, []);

  // Window-level pointerup safety when drawing leaves canvas
  useEffect(() => {
    if (!isDrawing) return;
    const handleGlobalUp = () => {
      strokeBaseRef.current = null;
      strokePointsRef.current = [];
      setIsDrawing(false);
      saveHistorySnapshot(true);
    };
    window.addEventListener("pointerup", handleGlobalUp);
    window.addEventListener("pointercancel", handleGlobalUp);
    return () => {
      window.removeEventListener("pointerup", handleGlobalUp);
      window.removeEventListener("pointercancel", handleGlobalUp);
    };
  }, [isDrawing, saveHistorySnapshot]);

  // Handle window/device rotation resize without losing or stretching sketch
  useEffect(() => {
    if (!isOpen) return;
    const handleResize = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const snapshot = canvas.toDataURL();
      const prevDpr = window.devicePixelRatio || 1;
      const prevW = canvas.width / prevDpr;
      const prevH = canvas.height / prevDpr;
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const seq = ++resizeSeqRef.current;
      canvas.width = rect.width * prevDpr;
      canvas.height = rect.height * prevDpr;
      const ctx = canvas.getContext("2d");
      ctx.scale(prevDpr, prevDpr);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(0, 0, rect.width, rect.height);
      const img = new Image();
      img.onload = () => {
        if (seq !== resizeSeqRef.current) return;
        const scale = Math.min(rect.width / (prevW || rect.width), rect.height / (prevH || rect.height));
        const drawW = (prevW || rect.width) * scale;
        const drawH = (prevH || rect.height) * scale;
        const offsetX = (rect.width - drawW) / 2;
        const offsetY = (rect.height - drawH) / 2;
        ctx.fillStyle = "#0f172a";
        ctx.fillRect(0, 0, rect.width, rect.height);
        ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
      };
      img.src = snapshot;
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [isOpen]);

  const undo = () => {
    if (history.length <= 1) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const newHistory = history.slice(0, -1);
    const previousEntry = newHistory[newHistory.length - 1];

    const img = new Image();
    img.onload = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width / (window.devicePixelRatio || 1), canvas.height / (window.devicePixelRatio || 1));
    };
    img.src = previousEntry.url;
    setHistory(newHistory);
    setIsCanvasDirty(Boolean(previousEntry.dirty));
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const rect = canvas.getBoundingClientRect();
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, rect.width, rect.height);
    saveHistorySnapshot(false);
  };

  const getCanvasCoords = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();

    if (e.touches && e.touches[0]) {
      return {
        x: e.touches[0].clientX - rect.left,
        y: e.touches[0].clientY - rect.top,
      };
    }
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const startDrawing = (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      e.currentTarget?.setPointerCapture?.(e.pointerId);
    } catch {}
    const ctx = canvas.getContext("2d");
    const { x, y } = getCanvasCoords(e);

    ctx.beginPath();
    ctx.moveTo(x, y);

    if (tool === "eraser") {
      strokeBaseRef.current = null;
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = strokeSize * 2.5;
    } else if (tool === "highlighter") {
      // Snapshot before stroke so re-stroking a single polyline preserves uniform 40% alpha
      strokeBaseRef.current = ctx.getImageData(0, 0, canvas.width, canvas.height);
      strokePointsRef.current = [{ x, y }];
      ctx.strokeStyle = color + "66";
      ctx.lineWidth = strokeSize * 2.2;
    } else {
      strokeBaseRef.current = null;
      ctx.strokeStyle = color;
      ctx.lineWidth = strokeSize;
    }

    setIsDrawing(true);
  };

  const draw = (e) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const { x, y } = getCanvasCoords(e);

    if (tool === "highlighter" && strokeBaseRef.current) {
      strokePointsRef.current.push({ x, y });
      ctx.putImageData(strokeBaseRef.current, 0, 0);
      const pts = strokePointsRef.current;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.stroke();
      return;
    }

    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const stopDrawing = (e) => {
    if (!isDrawing) return;
    try {
      e?.currentTarget?.releasePointerCapture?.(e.pointerId);
    } catch {}
    strokeBaseRef.current = null;
    strokePointsRef.current = [];
    setIsDrawing(false);
    saveHistorySnapshot(true);
  };

  const handleSend = () => {
    const canvas = canvasRef.current;
    if (!canvas || !isCanvasDirty) return;
    const dataUrl = canvas.toDataURL("image/png");
    soundManager.playSendSound();
    onSendSketch(dataUrl);
    onClose();
  };

  const handleDownload = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (blob) {
        triggerBlobDownload(blob, `pulse-sketch-${Date.now()}.png`);
      }
    }, "image/png");
  };

  const { panelRef, dismiss } = usePanelMotion(onClose);
  useBackHandler(isOpen, dismiss, "draw-sketch-modal");

  if (!isOpen) return null;

  // Portaled to document.body: ancestor backdrop-blur/filter would otherwise
  // hijack `fixed` positioning and clip the modal to the chat pane.
  const modalContent = (
    <div ref={panelRef} className="panel-overlay fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-[var(--modal-backdrop)] motion-panel">
      <div data-panel="DrawSketch" role="dialog" aria-modal="true" aria-label="Draw Sketch" className="bg-[var(--glass-heavy-opaque)] border border-[var(--glass-border)] text-theme-main rounded-3xl w-full max-w-2xl max-h-[94dvh] shadow-2xl flex flex-col overflow-hidden">
        {/* Header Bar */}
        <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-[var(--glass-border)] flex items-center justify-between bg-[var(--glass-hover)] shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-accent-primary/20 text-accent-primary flex items-center justify-center">
              <PenTool size={16} />
            </div>
            <div>
              <h3 className="text-sm font-bold text-theme-main flex items-center gap-1.5">
                <span>Doodle & Sketch</span>
                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-accent-primary/20 text-accent-primary uppercase tracking-wider">
                  Live Canvas
                </span>
              </h3>
              <p className="text-[11px] text-theme-muted">Draw a diagram, doodle, or handwritten note</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownload}
              className="p-2 rounded-xl text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-[background-color,border-color,color,opacity,transform] cursor-pointer"
              title="Download Sketch"
             aria-label="Download Sketch">
              <Download size={16} />
            </button>
            <button
              type="button"
              onClick={dismiss}
              className="p-2 rounded-xl text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-[background-color,border-color,color,opacity,transform] cursor-pointer"
              title="Close"
             aria-label="Close">
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Toolbar Controls */}
        <div className="p-2.5 sm:p-3.5 border-b border-[var(--glass-border)] bg-[var(--glass-hover)] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          {/* Tool selector */}
          <div className="flex items-center gap-0.5 bg-[var(--glass-input)] p-0.5 sm:p-1 rounded-2xl border border-[var(--glass-border)]">
            <button
              type="button"
              onClick={() => setTool("pen")}
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl font-medium transition-[background-color,border-color,color,opacity,transform] cursor-pointer ${
                tool === "pen"
                  ? "bg-[var(--mobile-action)] text-white shadow-md font-semibold"
                  : "text-theme-muted hover:text-theme-main"
              }`}
            >
              <PenTool size={13} />
              <span>Pen</span>
            </button>
            <button
              type="button"
              onClick={() => setTool("highlighter")}
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl font-medium transition-[background-color,border-color,color,opacity,transform] cursor-pointer ${
                tool === "highlighter"
                  ? "bg-[var(--mobile-action)] text-white shadow-md font-semibold"
                  : "text-theme-muted hover:text-theme-main"
              }`}
            >
              <Highlighter size={13} />
              <span>Highlight</span>
            </button>
            <button
              type="button"
              onClick={() => setTool("eraser")}
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl font-medium transition-[background-color,border-color,color,opacity,transform] cursor-pointer ${
                tool === "eraser"
                  ? "bg-[var(--mobile-action)] text-white shadow-md font-semibold"
                  : "text-theme-muted hover:text-theme-main"
              }`}
            >
              <Eraser size={13} />
              <span>Eraser</span>
            </button>
          </div>

          {/* Stroke Size Selector */}
          <div className="flex items-center gap-1 bg-[var(--glass-input)] px-2 py-1 rounded-2xl border border-[var(--glass-border)]">
            <span className="text-[10px] text-theme-muted mr-0.5 hidden xs:inline">Size:</span>
            {STROKE_SIZES.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => setStrokeSize(s.size)}
                className={`px-2 py-1 rounded-lg text-[11px] font-medium transition-[background-color,border-color,color,opacity,transform] cursor-pointer ${
                  strokeSize === s.size
                    ? "bg-black/10 dark:bg-white/20 text-theme-main font-bold"
                    : "text-theme-muted hover:text-theme-main"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {/* Color Palette */}
          {tool !== "eraser" && (
            <div className="flex items-center gap-1.5 bg-[var(--glass-input)] px-2 py-1.5 rounded-2xl border border-[var(--glass-border)] overflow-x-auto max-w-[190px] sm:max-w-none no-scrollbar">
              {COLOR_PALETTE.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => setColor(c.value)}
                  style={{ backgroundColor: c.value }}
                  className={`w-5 h-5 rounded-full transition-transform active:scale-95 shrink-0 flex items-center justify-center cursor-pointer ${
                    color === c.value ? "scale-125 ring-2 ring-accent-primary shadow-glow" : "opacity-80 hover:opacity-100"
                  }`}
                  title={c.name}
                 aria-label={c.name}>
                  {color === c.value && (
                    <Check size={11} className={c.value === "#ffffff" ? "text-black" : "text-white"} strokeWidth={3} />
                  )}
                </button>
              ))}
            </div>
          )}

          {/* History Controls */}
          <div className="flex items-center gap-1 ml-auto">
            <button
              type="button"
              onClick={undo}
              disabled={history.length <= 1}
              className="p-1.5 rounded-xl text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] disabled:opacity-30 disabled:pointer-events-none transition-[background-color,border-color,color,opacity,transform] cursor-pointer"
              title="Undo"
             aria-label="Undo">
              <RotateCcw size={15} />
            </button>
            <button
              type="button"
              onClick={clearCanvas}
              disabled={!isCanvasDirty}
              className="p-1.5 rounded-xl text-red-500 hover:text-red-400 hover:bg-red-500/10 disabled:opacity-30 disabled:pointer-events-none transition-[background-color,border-color,color,opacity,transform] cursor-pointer"
              title="Clear Canvas"
             aria-label="Clear Canvas">
              <Trash2 size={15} />
            </button>
          </div>
        </div>

        {/* Canvas Area */}
        <div className="relative w-full flex-1 min-h-[220px] max-h-[420px] bg-slate-900 overflow-hidden cursor-crosshair">
          <canvas
            ref={canvasRef}
            onPointerDown={startDrawing}
            onPointerMove={draw}
            onPointerUp={stopDrawing}
            onPointerCancel={stopDrawing}
            className="w-full h-full block touch-none"
          />

          {!isCanvasDirty && (
            <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center text-zinc-400 select-none">
              <Sparkles size={28} className="mb-2 opacity-50 text-accent-primary" />
              <p className="text-xs font-medium">Draw, write, or sketch anything here</p>
              <p className="text-[11px] opacity-70">Use pen, highlighter, or colors above</p>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-[var(--glass-border)] bg-[var(--glass-hover)] flex items-center justify-between">
          <span className="text-[11px] text-theme-muted">
            {isCanvasDirty ? "Sketch ready to send" : "Canvas is blank"}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={dismiss}
              className="px-4 py-2 rounded-2xl text-xs font-medium text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-[background-color,border-color,color,opacity,transform]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSend}
              disabled={!isCanvasDirty}
              className="flex items-center gap-2 px-5 py-2 rounded-2xl bg-[var(--mobile-action)] hover:bg-[var(--mobile-action)] hover:opacity-90 text-white text-xs font-semibold shadow-glow active:scale-95 disabled:opacity-40 disabled:pointer-events-none transition-[background-color,border-color,color,opacity,transform]"
            >
              <Send size={13} />
              <span>Send Sketch</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};

export default DrawSketchModal;
