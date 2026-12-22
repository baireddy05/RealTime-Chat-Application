import { useEffect, useEffectEvent } from "react";

/**
 * Computes a smoothed 0..1 audio energy level from a MediaStream with at least
 * one live audio track. Fails silently when AudioContext or audio tracks are absent.
 */
export function useAudioLevel(stream, enabled, onLevel) {
  // Meter frames don't need a React render. Each consumer decides whether
  // a sample changes anything beyond a visual indicator.
  const report = useEffectEvent(onLevel);

  const hasAudio = Boolean(
    enabled && stream && typeof stream.getAudioTracks === "function" && stream.getAudioTracks().length > 0
  );

  useEffect(() => {
    report(0);
    if (!hasAudio || typeof window === "undefined") {
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    let ctx = null;
    let source = null;
    let analyser = null;
    let frame;
    let lastLevel = 0;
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
        if (ts - lastSampleAt >= 66) {
          lastSampleAt = ts;
          try {
            analyser.getByteFrequencyData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i += 1) sum += data[i];
            const avg = sum / (data.length * 255);
            smoothed = smoothed * 0.55 + avg * 0.45;
            const norm = Math.min(1, Math.max(0, smoothed * 2.6));
            if (Math.abs(lastLevel - norm) > 0.03 || (lastLevel > 0.08) !== (norm > 0.08)) {
              lastLevel = norm;
              report(norm);
            }
          } catch {}
        }
        frame = window.requestAnimationFrame(tick);
      };

      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
      frame = window.requestAnimationFrame(tick);
    } catch {
      // Headless or restricted AudioContext environment
    }

    return () => {
      window.cancelAnimationFrame(frame);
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
}
