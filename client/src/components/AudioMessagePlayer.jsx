import { useState, useRef, useEffect } from "react";
import { Play, Pause, Mic } from "lucide-react";

// Acoustic visual profile for waveform bars
const ACOUSTIC_WAVE_PROFILE = [
  35, 55, 75, 45, 90, 65, 80, 40, 50, 70, 85, 45, 95, 60, 80, 50,
  65, 90, 75, 40, 60, 85, 100, 70, 55, 80, 65, 45, 70, 85, 50, 60,
  75, 45, 65, 40
];

// Global duration cache so repeated mounts don't re-decode WebM audio.
// Bounded (LRU-200): hundreds of voice notes used to pin URLs forever.
const audioDurationCache = new Map();
const cacheAudioDuration = (url, dur) => {
  try {
    if (audioDurationCache.size >= 200) {
      audioDurationCache.delete(audioDurationCache.keys().next().value);
    }
    audioDurationCache.set(url, dur);
  } catch {}
};

// Helper to decode WebM / audio duration accurately using Web Audio API
// Shared singleton context (browsers cap ~6 contexts) + abortable decode.
let sharedAudioCtx = null;
const getSharedAudioCtx = () => {
  try {
    if (sharedAudioCtx && sharedAudioCtx.state !== "closed") return sharedAudioCtx;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    sharedAudioCtx = new AudioCtx();
    return sharedAudioCtx;
  } catch {
    return null;
  }
};
const fetchExactAudioDuration = async (url, signal) => {
  if (!url) return 0;
  if (audioDurationCache.has(url)) return audioDurationCache.get(url);
  try {
    const response = await fetch(url, signal ? { signal } : undefined);
    if (!response.ok) return 0;
    const arrayBuffer = await response.arrayBuffer();
    if (signal?.aborted) return 0;
    const ctx = getSharedAudioCtx();
    if (ctx) {
      try {
        if (ctx.state === "suspended") await ctx.resume().catch(() => {});
      } catch {}
      const copy = arrayBuffer.slice(0);
      const audioBuffer = await ctx.decodeAudioData(copy);
      const dur = audioBuffer.duration;
      if (dur && isFinite(dur) && dur > 0) {
        cacheAudioDuration(url, dur);
        return dur;
      }
    }
  } catch (err) {
    if (err?.name === "AbortError") return 0;
    // Fallback gracefully if fetch or decode is blocked
  }
  return 0;
};

const AudioMessagePlayer = ({ audioUrl }) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(() => (audioUrl ? audioDurationCache.get(audioUrl) || 0 : 0));
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [hoverIndex, setHoverIndex] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const isSeekingRef = useRef(false);

  const audioRef = useRef(null);
  const played = useRef(null);

  // Reveal the played waveform continuously on the media clock. React only
  // updates the clock label and accessible range on native timeupdate events.
  useEffect(() => {
    const audio = audioRef.current;
    const layer = played.current;
    if (!audio || !layer || !isPlaying || !Number.isFinite(duration) || duration <= 0) return;
    const timeline = layer.animate([
      { clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)" },
    ], { duration: duration * 1000, fill: "both" });
    timeline.pause();
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      const time = Math.min(duration, audio.currentTime) * 1000;
      if (Math.abs(timeline.currentTime - time) > 60 || audio.paused || audio.seeking) timeline.currentTime = time;
      timeline.playbackRate = audio.playbackRate;
      if (reduced.matches || audio.paused || audio.ended || audio.seeking || audio.readyState < 3) timeline.pause();
      else if (timeline.playState !== "running" && time < duration * 1000) timeline.play();
    };
    const events = ["playing", "pause", "waiting", "seeking", "seeked", "ratechange", "timeupdate", "ended"];
    reduced.addEventListener("change", sync);
    events.forEach(name => audio.addEventListener(name, sync));
    sync();
    return () => {
      reduced.removeEventListener("change", sync);
      events.forEach(name => audio.removeEventListener(name, sync));
      timeline.cancel();
    };
  }, [audioUrl, duration, isPlaying]);

  // Fetch audio duration via Web Audio API decode on mount
  useEffect(() => {
    let isMounted = true;
    const ctrl = new AbortController();
    if (audioUrl && !audioDurationCache.get(audioUrl)) {
      fetchExactAudioDuration(audioUrl, ctrl.signal).then((dur) => {
        if (isMounted && dur > 0) {
          setDuration(dur);
        }
      });
    }
    return () => {
      isMounted = false;
      try {
        ctrl.abort();
      } catch {}
    };
  }, [audioUrl]);

  // Handle native audio element lifecycle
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    let isActive = true;
    let probedInfinity = false;
    let pendingSeeked = null;

    setIsPlaying(false);
    setCurrentTime(0);
    setLoadError(false);
    setDuration(audioUrl ? audioDurationCache.get(audioUrl) || 0 : 0);

    audio.preservesPitch = true;
    audio.webkitPreservesPitch = true;

    const setAudioData = () => {
      if (!isActive) return;
      if (audio.duration && isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
        if (audioUrl) cacheAudioDuration(audioUrl, audio.duration);
      } else if (audio.duration === Infinity && !probedInfinity) {
        probedInfinity = true;
        // Chromium WebM Infinity duration bug fix: seek once to force duration probe
        const wasPaused = audio.paused;
        pendingSeeked = () => {
          audio.removeEventListener("seeked", pendingSeeked);
          pendingSeeked = null;
          if (!isActive) return;
          if (isFinite(audio.duration) && audio.duration > 0) {
            setDuration(audio.duration);
            if (audioUrl) cacheAudioDuration(audioUrl, audio.duration);
          }
          if (wasPaused || audio.currentTime > 1e6) {
            audio.currentTime = 0;
          }
        };
        audio.addEventListener("seeked", pendingSeeked);
        audio.currentTime = 1e10;
      }
    };

    const onPlay = () => {
      setIsPlaying(true);
    };

    const onPause = () => {
      setIsPlaying(false);
      if (audio) setCurrentTime(audio.currentTime);
    };

    const onTimeUpdate = () => {
      if (!isSeekingRef.current) {
        setCurrentTime(audio.currentTime);
      }
    };

    const onEnded = () => {
      setIsPlaying(false);
      setCurrentTime(0);
      if (audio) audio.currentTime = 0;
    };

    const onError = () => {
      if (!isActive) return;
      setIsPlaying(false);
      setLoadError(true);
    };

    audio.addEventListener("loadedmetadata", setAudioData);
    audio.addEventListener("durationchange", setAudioData);
    audio.addEventListener("canplay", setAudioData);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);

    return () => {
      isActive = false;
      if (pendingSeeked) {
        audio.removeEventListener("seeked", pendingSeeked);
        pendingSeeked = null;
      }
      try {
        audio.pause();
      } catch {}
      audio.removeEventListener("loadedmetadata", setAudioData);
      audio.removeEventListener("durationchange", setAudioData);
      audio.removeEventListener("canplay", setAudioData);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
    };
  }, [audioUrl, retryCount]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackSpeed;
    }
  }, [playbackSpeed, audioUrl]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying) {
      audio.pause();
    } else {
      audio.play().catch((err) => {
        console.warn("Audio playback failed:", err);
        setIsPlaying(false);
        setLoadError(true);
      });
    }
  };

  const toggleSpeed = () => {
    if (!audioRef.current) return;
    const speeds = [1, 1.5, 2];
    const nextSpeed = speeds[(speeds.indexOf(playbackSpeed) + 1) % speeds.length];
    setPlaybackSpeed(nextSpeed);
    audioRef.current.playbackRate = nextSpeed;
  };

  const handleSeekChange = (e) => {
    const time = Number(e.target.value);
    setCurrentTime(time);
    if (audioRef.current) {
      audioRef.current.currentTime = time;
    }
  };

  const handleSeekStart = () => {
    isSeekingRef.current = true;
  };

  const handleSeekEnd = () => {
    isSeekingRef.current = false;
  };

  const formatTime = (secs) => {
    if (!secs || isNaN(secs) || !isFinite(secs) || secs < 0) return "0:00";
    const minutes = Math.floor(secs / 60);
    const seconds = Math.floor(secs % 60);
    return `${minutes}:${seconds < 10 ? "0" : ""}${seconds}`;
  };

  const activeDuration = duration > 0 ? duration : 0;

  return (
    <div
      className="flex items-center gap-3 p-3 rounded-2xl min-w-[270px] sm:min-w-[300px] max-w-[340px] select-none shadow-sm transition-[background-color,border-color,color,opacity,transform] border text-current"
      style={{
        backgroundImage: "var(--bubble-polish)",
        backgroundColor: "color-mix(in srgb, currentColor 6%, transparent)",
        borderColor: "color-mix(in srgb, currentColor 14%, transparent)",
      }}
    >
      <audio key={retryCount} ref={audioRef} src={audioUrl} preload="auto" />

      {loadError ? (
        <div className="flex-1 flex items-center justify-between gap-3 py-1 text-xs">
          <span className="opacity-85 font-medium">Audio unavailable</span>
          <button
            type="button"
            onClick={() => {
              setLoadError(false);
              setRetryCount((n) => n + 1);
            }}
            aria-label="Retry loading voice note"
            className="px-3 py-1 rounded-full font-semibold border transition-opacity hover:opacity-100 opacity-90"
            style={{
              backgroundColor: "color-mix(in srgb, currentColor 16%, transparent)",
              borderColor: "color-mix(in srgb, currentColor 28%, transparent)",
            }}
          >
            Retry
          </button>
        </div>
      ) : (
        <>
      {/* Play/Pause Button */}
      <button
        type="button"
        onClick={togglePlay}
        className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 transition-transform active:scale-90 shadow-md text-current border"
        style={{
          backgroundImage: "var(--dark-polish)",
          boxShadow: "var(--orb)",
          backgroundColor: "color-mix(in srgb, currentColor 18%, transparent)",
          borderColor: "color-mix(in srgb, currentColor 28%, transparent)",
        }}
        title={isPlaying ? "Pause" : "Play voice note"}
        aria-label={isPlaying ? "Pause voice note" : "Play voice note"}
      >
        {isPlaying ? (
          <Pause size={16} fill="currentColor" />
        ) : (
          <Play size={16} fill="currentColor" className="ml-0.5" />
        )}
      </button>

      {/* Interactive Waveform & Realtime Progress Scrubber */}
      <div className="flex-1 flex flex-col justify-center gap-1.5 min-w-0">
        <div
          className="relative h-7 flex items-center gap-[2.5px] px-1 cursor-pointer group"
          onMouseLeave={() => setHoverIndex(null)}
        >
          {ACOUSTIC_WAVE_PROFILE.map((height, idx) => (
            <span key={idx} style={{ height: height + "%" }}
              className={`flex-1 rounded-full bg-current transition-opacity duration-100 ${
                hoverIndex !== null && idx <= hoverIndex ? "opacity-100" : "opacity-25 group-hover:opacity-40"
              }`} />
          ))}
          <div ref={played} aria-hidden="true" className="absolute inset-0 flex items-center gap-[2.5px] px-1 pointer-events-none"
            style={{ clipPath: `inset(0 ${activeDuration ? Math.max(0, 100 - currentTime / activeDuration * 100) : 100}% 0 0)` }}>
            {ACOUSTIC_WAVE_PROFILE.map((height, idx) =>
              <span key={idx} className="flex-1 rounded-full bg-current" style={{ height: height + "%" }} />
            )}
          </div>

          {/* Real-time Seek Range Slider over Waveform */}
          <input
            type="range"
            min="0"
            max={activeDuration || 100}
            step="0.05"
            value={currentTime}
            disabled={activeDuration <= 0}
            onMouseDown={handleSeekStart}
            onTouchStart={handleSeekStart}
            onMouseUp={handleSeekEnd}
            onTouchEnd={handleSeekEnd}
            onTouchCancel={handleSeekEnd}
            onPointerCancel={handleSeekEnd}
            onBlur={handleSeekEnd}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              if (rect.width <= 0) return;
              const ratio = Math.max(0, Math.min(0.999, (e.clientX - rect.left) / rect.width));
              setHoverIndex(Math.floor(ratio * ACOUSTIC_WAVE_PROFILE.length));
            }}
            onChange={handleSeekChange}
            className="absolute inset-0 opacity-0 cursor-pointer w-full h-full z-20"
            title="Drag to seek voice note"
            aria-label="Seek voice note"
          />
        </div>

        {/* Time Progress Display (Elapsed / Total Length) & Speed Control */}
        <div className="flex justify-between items-center text-[10.5px] font-mono font-medium px-1 opacity-90 tracking-tight">
          {/* Realtime Elapsed and Full Duration */}
          <span className="flex items-center gap-1">
            <span>{formatTime(currentTime)}</span>
            <span className="opacity-40 font-sans">/</span>
            <span className="opacity-75">{formatTime(activeDuration)}</span>
          </span>

          <div className="flex items-center gap-1.5 font-sans">
            {/* Playback Speed Pill */}
            <button
              type="button"
              onClick={toggleSpeed}
              className="text-[9.5px] font-bold px-2 py-0.5 rounded-full transition-[background-color,border-color,color,opacity,transform] active:scale-95 text-current border"
              style={{
                backgroundColor: "color-mix(in srgb, currentColor 12%, transparent)",
                borderColor: "color-mix(in srgb, currentColor 20%, transparent)",
              }}
              title="Change playback speed"
              aria-label={`Playback speed ${playbackSpeed}x, click to change`}
            >
              {playbackSpeed}x
            </button>
          </div>
        </div>
      </div>

      {/* Microphone Icon Badge */}
      <div
        className="w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 text-current"
        style={{ backgroundColor: "color-mix(in srgb, currentColor 12%, transparent)" }}
      >
        <Mic size={13} className={isPlaying ? "animate-pulse" : "opacity-80"} />
      </div>
        </>
      )}
    </div>
  );
};

export default AudioMessagePlayer;
