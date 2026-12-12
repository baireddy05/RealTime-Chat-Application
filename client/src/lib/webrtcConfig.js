import { axiosInstance } from "./axios";

const directServers = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:global.stun.twilio.com:3478" },
];

export async function getCallConfig() {
  const iceServers = [...directServers];
  try {
    const { data } = await axiosInstance.get("/calls/ice", { timeout: 3000 });
    if (data?.username && data?.credential && Array.isArray(data.urls) &&
        data.urls.length && data.urls.every(url => /^turns?:[a-z0-9.-]+:\d+\?transport=(udp|tcp)$/i.test(url))) {
      iceServers.push(data);
    }
  } catch {
    // A relay outage should still allow direct calls.
  }
  return { iceServers };
}

export const getAudioConstraints = () => ({
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
});

export const getDeviceLayout = () => {
  const isPortrait =
    typeof window !== "undefined" ? window.innerHeight >= window.innerWidth : false;
  const isMobile =
    typeof navigator !== "undefined" &&
    /Mobi|Android|iPhone|iPad|Mobile/i.test(navigator.userAgent || "");
  return { isPortrait, isMobile };
};

export const getVideoConstraints = (facingMode = "user") => {
  const isPortraitWindow =
    typeof window !== "undefined" && window.innerHeight > window.innerWidth;
  if (isPortraitWindow) {
    return {
      facingMode: facingMode ? { ideal: facingMode } : "user",
      width: { ideal: 720, max: 1080 },
      height: { ideal: 1280, max: 1920 },
    };
  }
  return {
    facingMode: facingMode ? { ideal: facingMode } : "user",
    width: { ideal: 1280, max: 1920 },
    height: { ideal: 720, max: 1080 },
  };
};

// Reserve a video sender without opening the camera. Either side can upgrade a voice call.
export function addCallTracks(pc, stream, initiator) {
  stream.getTracks().forEach(track => pc.addTrack(track, stream));
  if (initiator && !stream.getVideoTracks().length) {
    pc.addTransceiver("video", { direction: "sendrecv", streams: [stream] });
  }
}

export function createCallAnswer(pc) {
  for (const transceiver of pc.getTransceivers()) {
    if (transceiver.receiver.track.kind === "video" && transceiver.direction === "recvonly") {
      transceiver.direction = "sendrecv";
    }
  }
  return pc.createAnswer();
}

export function findVideoSender(pc) {
  return pc?.getTransceivers().find(t => !t.stopped && t.receiver.track.kind === "video")?.sender;
}

export async function acquireCamera(facingMode) {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: getVideoConstraints(facingMode) });
    return stream.getVideoTracks()[0];
  } catch {
    return null;
  }
}

export const formatCallTimer = (seconds = 0) => {
  const safe = Math.max(0, Number(seconds) || 0);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${mins < 10 ? "0" : ""}${mins}:${secs < 10 ? "0" : ""}${secs}`;
  }
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
};

/**
 * Acquire camera + mic with deterministic fallback to basic video or audio-only
 * when cameras are absent, busy, or OverconstrainedError is raised.
 */
export const acquireCallMediaStream = async ({ wantVideo = true, facingMode = "user" } = {}) => {
  if (typeof navigator === "undefined" || !navigator?.mediaDevices?.getUserMedia) {
    return {
      stream: null,
      hasVideo: false,
      error: "Camera and microphone access requires HTTPS or localhost.",
    };
  }

  let stream = null;
  let hasVideo = wantVideo;
  let fallbackNotice = null;

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: getAudioConstraints(),
      video: wantVideo ? getVideoConstraints(facingMode) : false,
    });
  } catch (err) {
    console.warn("[PulseWebRTC] Optimal media constraints failed, trying relaxed:", err);
    if (wantVideo) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: { facingMode: facingMode || "user" },
        });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          hasVideo = false;
          fallbackNotice = "Camera unavailable — continuing with voice only";
        } catch (audioErr) {
          const name = audioErr?.name || err?.name || "";
          return {
            stream: null,
            hasVideo: false,
            error:
              name === "NotAllowedError"
                ? "Microphone/Camera permission was denied."
                : "Microphone or Camera is unavailable on this device.",
          };
        }
      }
    } else {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        hasVideo = false;
      } catch (audioErr) {
        const name = audioErr?.name || err?.name || "";
        return {
          stream: null,
          hasVideo: false,
          error:
            name === "NotAllowedError"
              ? "Microphone permission was denied."
              : "Microphone is unavailable on this device.",
        };
      }
    }
  }

  const videoTracks = stream?.getVideoTracks?.() || [];
  return {
    stream,
    hasVideo: hasVideo && videoTracks.length > 0,
    notice: fallbackNotice,
    error: null,
  };
};

/**
 * Attach track lifecycle listeners onto a remote MediaStream and emit a fresh
 * MediaStream reference whenever tracks are added, muted, unmuted, or ended so
 * Zustand subscribers cleanly re-render video tiles.
 */
export const bindRemoteTracks = (event, targetStream, notify) => {
  const incomingTracks = event.track ? [event.track] : event.streams?.[0]?.getTracks() || [];

  incomingTracks.forEach((track) => {
    if (!targetStream.getTracks().some((t) => t.id === track.id)) {
      targetStream.addTrack(track);
    }
    track.onmute = notify;
    track.onunmute = notify;
    track.onended = () => {
      try {
        targetStream.removeTrack(track);
      } catch {}
      notify();
    };
  });
  notify();
};
