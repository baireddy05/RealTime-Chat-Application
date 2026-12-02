import { useEffect, useRef, useState } from "react";

/**
 * Computes a smoothed 0..1 audio energy level from a MediaStream with at least
 * one live audio track. Fails silently when AudioContext or audio tracks are absent.
 */
export function useAudioLevel(stream, enabled = true) {
  const [level, setLevel] = useState(0);
  const rafRef = useRef(null);

  const hasAudio = Boolean(
    enabled && stream && typeof stream.getAudioTracks === "function" && stream.getAudioTracks().length > 0
  );

  useEffect(() => {
    if (!hasAudio || typeof window === "undefined") {
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    let ctx = null;
    let source = null;
    let analyser = null;
    let cancelled = false;
    let lastSampleAt = 0;
    let smoothed = 0;

    try {
      ctx = new AudioCtx();
      source = ctx.createMediaStreamSource(stream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = (ts) => {
        if (cancelled) return;
        if (ts - lastSampleAt >= 66) {
          lastSampleAt = ts;
          try {
            analyser.getByteFrequencyData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i += 1) sum += data[i];
            const avg = sum / (data.length * 255);
            smoothed = smoothed * 0.55 + avg * 0.45;
            const norm = Math.min(1, Math.max(0, smoothed * 2.6));
            setLevel((prev) => (Math.abs(prev - norm) > 0.03 ? norm : prev));
          } catch {}
        }
        rafRef.current = window.requestAnimationFrame(tick);
      };

      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
      rafRef.current = window.requestAnimationFrame(tick);
    } catch {
      // Headless or restricted AudioContext environment
    }

    return () => {
      cancelled = true;
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
      try {
        source?.disconnect();
      } catch {}
      try {
        analyser?.disconnect();
      } catch {}
      try {
        if (ctx && ctx.state !== "closed") ctx.close().catch(() => {});
      } catch {}
    };
  }, [stream, hasAudio]);

  return hasAudio ? level : 0;
}
