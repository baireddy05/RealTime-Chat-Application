const MOBILE_UA_RE = /Mobi|Android|iPhone|iPad|Mobile/i;

export const MIN_PIP_ASPECT = 0.5;
export const MAX_PIP_ASPECT = 1.85;

/**
 * Resolve current device class and orientation. Uses screen.orientation.type
 * when available (accurate during Android/iOS rotations even before viewport
 * resize settles), falling back to viewport height vs width.
 */
export function resolveDeviceLayout({
  width = typeof window !== "undefined" ? window.innerWidth : 1280,
  height = typeof window !== "undefined" ? window.innerHeight : 720,
  userAgent = typeof navigator !== "undefined" ? navigator.userAgent || "" : "",
  screenOrientationType = typeof screen !== "undefined" ? screen?.orientation?.type : undefined,
} = {}) {
  const isMobile = MOBILE_UA_RE.test(userAgent);
  let isPortrait;
  if (typeof screenOrientationType === "string" && screenOrientationType) {
    isPortrait = screenOrientationType.startsWith("portrait");
  } else {
    isPortrait = height >= width;
  }
  return { isPortrait, isMobile };
}

/**
 * Laptop/desktop cameras always request horizontal (landscape) framing even if
 * the browser window is narrow. Mobile cameras follow the device's rotation.
 */
export function resolveVideoConstraints(facingMode = "user", layout = resolveDeviceLayout()) {
  const usePortrait = Boolean(layout?.isMobile && layout?.isPortrait);
  const facing = facingMode ? { ideal: facingMode } : "user";
  if (usePortrait) {
    return {
      facingMode: facing,
      width: { ideal: 720, max: 1080 },
      height: { ideal: 1280, max: 1920 },
    };
  }
  return {
    facingMode: facing,
    width: { ideal: 1280, max: 1920 },
    height: { ideal: 720, max: 1080 },
  };
}

/**
 * Clamp a stream's natural aspect ratio (width / height) to safe PiP bounds so
 * horizontal streams stay horizontal and vertical streams stay vertical without
 * overflowing narrow screens.
 */
export function clampVideoAspectRatio(videoWidth, videoHeight, fallbackIsPortrait = false) {
  const vw = Number(videoWidth);
  const vh = Number(videoHeight);
  if (Number.isFinite(vw) && Number.isFinite(vh) && vw > 0 && vh > 0) {
    const ratio = vw / vh;
    return Math.min(MAX_PIP_ASPECT, Math.max(MIN_PIP_ASPECT, ratio));
  }
  return fallbackIsPortrait ? 0.75 : 4 / 3;
}

/**
 * Re-apply mobile camera constraints after a mid-call screen rotation.
 * Desktop tracks always stay horizontal and never re-constrain on window resize.
 * Swallows OverconstrainedError / HAL rejections safely without stopping the track.
 */
export async function applyTrackOrientation(track, facingMode = "user", layout = resolveDeviceLayout()) {
  if (!track || track.kind !== "video" || track.readyState !== "live" || typeof track.applyConstraints !== "function") {
    return { applied: false, isPortrait: Boolean(layout?.isMobile && layout?.isPortrait) };
  }
  if (!layout?.isMobile) {
    return { applied: false, isPortrait: false };
  }
  const wantPortrait = Boolean(layout.isPortrait);
  try {
    await track.applyConstraints(resolveVideoConstraints(facingMode, layout));
    return { applied: true, isPortrait: wantPortrait };
  } catch {
    return { applied: false, isPortrait: wantPortrait };
  }
}
