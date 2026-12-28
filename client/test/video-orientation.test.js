import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveDeviceLayout,
  resolveVideoConstraints,
  clampVideoAspectRatio,
  applyTrackOrientation,
} from "../src/lib/videoLayout.js";

test("laptop/desktop always resolves horizontal constraints even in narrow windows", () => {
  const layout = resolveDeviceLayout({
    width: 700,
    height: 920,
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0",
    screenOrientationType: "portrait-primary",
  });
  assert.deepEqual(layout, { isPortrait: true, isMobile: false });

  const constraints = resolveVideoConstraints("user", layout);
  assert.deepEqual(constraints.width, { ideal: 1280, max: 1920 });
  assert.deepEqual(constraints.height, { ideal: 720, max: 1080 });
  assert.deepEqual(constraints.facingMode, { ideal: "user" });
});

test("mobile follows screen rotation between portrait and landscape", () => {
  const mobilePortrait = resolveDeviceLayout({
    width: 390,
    height: 844,
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36",
    screenOrientationType: "portrait-primary",
  });
  assert.deepEqual(mobilePortrait, { isPortrait: true, isMobile: true });
  const pConstraints = resolveVideoConstraints("environment", mobilePortrait);
  assert.deepEqual(pConstraints.width, { ideal: 720, max: 1080 });
  assert.deepEqual(pConstraints.height, { ideal: 1280, max: 1920 });
  assert.deepEqual(pConstraints.facingMode, { ideal: "environment" });

  const mobileLandscape = resolveDeviceLayout({
    width: 844,
    height: 390,
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36",
    screenOrientationType: "landscape-primary",
  });
  assert.deepEqual(mobileLandscape, { isPortrait: false, isMobile: true });
  const lConstraints = resolveVideoConstraints("user", mobileLandscape);
  assert.deepEqual(lConstraints.width, { ideal: 1280, max: 1920 });
  assert.deepEqual(lConstraints.height, { ideal: 720, max: 1080 });
});

test("mobile falls back to viewport ratio when screen orientation API is unavailable", () => {
  const portraitFallback = resolveDeviceLayout({
    width: 390,
    height: 844,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile",
  });
  assert.deepEqual(portraitFallback, { isPortrait: true, isMobile: true });

  const landscapeFallback = resolveDeviceLayout({
    width: 844,
    height: 390,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile",
  });
  assert.deepEqual(landscapeFallback, { isPortrait: false, isMobile: true });
});

test("clampVideoAspectRatio keeps PiP cards matching orientation inside safe bounds", () => {
  assert.equal(clampVideoAspectRatio(720, 1280), 0.5625);
  assert.equal(clampVideoAspectRatio(1280, 720), 1280 / 720);
  assert.equal(clampVideoAspectRatio(100, 500), 0.5);
  assert.equal(clampVideoAspectRatio(5000, 500), 1.85);
  assert.equal(clampVideoAspectRatio(0, 0, true), 0.75);
  assert.equal(clampVideoAspectRatio(0, 0, false), 4 / 3);
});

test("applyTrackOrientation updates mobile tracks only and swallows HAL errors cleanly", async () => {
  const calls = [];
  const track = {
    kind: "video",
    readyState: "live",
    applyConstraints: async (c) => { calls.push(c); },
  };

  // Desktop never re-constrains mid-call to portrait
  const desktopRes = await applyTrackOrientation(track, "user", { isMobile: false, isPortrait: true });
  assert.deepEqual(desktopRes, { applied: false, isPortrait: false });
  assert.equal(calls.length, 0);

  // Mobile landscape re-constrains horizontally
  const landRes = await applyTrackOrientation(track, "user", { isMobile: true, isPortrait: false });
  assert.deepEqual(landRes, { applied: true, isPortrait: false });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].width, { ideal: 1280, max: 1920 });

  // Mobile portrait re-constrains vertically
  const portRes = await applyTrackOrientation(track, "environment", { isMobile: true, isPortrait: true });
  assert.deepEqual(portRes, { applied: true, isPortrait: true });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].height, { ideal: 1280, max: 1920 });

  // Rejected applyConstraints never throws
  const failingTrack = {
    kind: "video",
    readyState: "live",
    applyConstraints: async () => { throw new Error("OverconstrainedError"); },
  };
  const failRes = await applyTrackOrientation(failingTrack, "user", { isMobile: true, isPortrait: true });
  assert.deepEqual(failRes, { applied: false, isPortrait: true });
});
