# Video Call Orientation & Zero-Crop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Guarantee zero video cropping on every device (1-to-1, PiP preview, minimized call pill, and group calls) and enforce device-appropriate outgoing camera orientation (laptop always horizontal, mobile follows live screen rotation including mid-call rotation).

**Architecture:**
1. Centralize orientation detection and constraint selection in `client/src/lib/webrtcConfig.js` (`getDeviceLayout`, `getVideoConstraints`, `applyTrackOrientation`, `clampVideoAspectRatio`).
2. Add mid-call mobile rotation re-constraint (`applyVideoOrientation`) and orientation-aware `switchCamera` in `useCallStore.js` and `useGroupCallStore.js`.
3. Update `<Media>` in `client/src/components/call/CallUI.jsx` to default to uncropped `contain` (`fit={true}`), track live natural video aspect ratio (`onAspectChange`), and update `CallModal.jsx` + `GroupCallModal.jsx` + `call.css` so main stage, PiP `<Preview>` boxes, minimized thumbnails, and group tiles never crop and dynamically shape PiP cards to match the stream's real portrait/landscape ratio.

**Tech Stack:** React 19, Zustand, WebRTC (`MediaStreamTrack.applyConstraints`), CSS `object-fit: contain` / `aspect-ratio`, Node `node:test`, Playwright Chromium.

## Global Constraints
- Laptop/desktop (`!isMobile`) outgoing video MUST always request horizontal constraints (`1280×720` ideal), even if the browser window is narrow/tall.
- Mobile (`isMobile`) outgoing video MUST follow the device's screen rotation (`portrait` → `720×1280` ideal, `landscape` → `1280×720` ideal), and re-apply constraints when rotated mid-call.
- **No video may be cropped by default on any device** (`object-fit: contain` on main stage, PiP preview, minimized pill, and group tiles). Users can still explicitly opt into **Fill screen** inside the **More** menu during 1-to-1 calls.
- PiP `<Preview>` containers must adapt their `aspect-ratio` to the stream's actual orientation/aspect ratio (clamped safely to `[0.5, 1.85]`) so horizontal laptop/rotated-mobile streams stay horizontal and vertical phone streams stay vertical.
- Zero Java/native changes (OTA-compatible + root APK rebuild per `GEMINI.md`).

## Review Focus
1. Narrow/split-screen laptop browser window (`700×900`, `!isMobile`): must still request landscape (`1280×720`) constraints, not portrait.
2. Mobile user rotating mid-call (portrait → landscape → portrait): `applyConstraints` is called only when orientation actually changes, never crashes if rejected by WebView HAL, and never runs for screen share or desktop.
3. `mobile-laptop` 1-to-1 call: laptop shows uncropped vertical phone video (`object-fit: contain`) + horizontal self PiP (`aspectRatio >= 1.2`); mobile shows uncropped horizontal laptop video (`object-fit: contain`) + vertical self PiP (`aspectRatio <= 0.85`).
4. `mobile-mobile` call with one phone rotated to landscape: both streams render uncropped (`object-fit: contain`) and PiP adopts the matching orientation dynamically.
5. `laptop-laptop` call and group calls (2–6 tiles, pinned/unpinned): every tile uses `object-fit: contain` with zero cropping, and manual **Fill screen** / **Fit video to screen** toggle still works in 1-to-1 calls.

---

### Task 1: Pure orientation helpers + unit tests

**Files:**
- Modify: `client/src/lib/webrtcConfig.js`
- Create: `client/test/video-orientation.test.js`

**Interfaces:**
- Produces:
  - `getDeviceLayout()` → `{ isPortrait: boolean, isMobile: boolean }` (uses `screen.orientation.type` when available on mobile, falling back to `window.innerHeight >= window.innerWidth`).
  - `getVideoConstraints(facingMode = "user", layoutOverride?)` → laptop always horizontal (`width: 1280, height: 720` ideal), mobile follows `isPortrait`.
  - `clampVideoAspectRatio(videoWidth, videoHeight, fallbackIsPortrait = false)` → finite number clamped to `[0.5, 1.85]` for PiP container `aspect-ratio`.
  - `applyTrackOrientation(track, facingMode, layoutOverride?)` → safely calls `track.applyConstraints(...)` (swallows HAL rejections cleanly, returns `{ applied: boolean, isPortrait: boolean }`).

- [ ] **Step 1:** Write `client/test/video-orientation.test.js` covering laptop narrow window, mobile portrait, mobile landscape, PiP aspect clamping, and `applyTrackOrientation` resilience.
- [ ] **Step 2:** Run `node --test test/video-orientation.test.js` in `client/` and confirm it fails before implementation.
- [ ] **Step 3:** Implement helpers in `client/src/lib/webrtcConfig.js`. (Note: move pure math into `client/src/lib/videoLayout.js` if `webrtcConfig.js` importing `./axios` breaks Node test loading!)
- [ ] **Step 4:** Re-run `node --test test/video-orientation.test.js` and verify PASS.

---

### Task 2: Mid-call mobile rotation tracking & orientation-aware camera switch

**Files:**
- Modify: `client/src/store/useCallStore.js`
- Modify: `client/src/store/useGroupCallStore.js`

**Interfaces:**
- Consumes: `getDeviceLayout`, `getVideoConstraints`, `applyTrackOrientation` from `client/src/lib/webrtcConfig.js`.
- Produces: `syncVideoOrientation()` on `useCallStore` and `useGroupCallStore`.

- [ ] **Step 1:** Update `switchCamera()` in `useCallStore.js` (and `useGroupCallStore.js`) to pass `getVideoConstraints(nextFacing)` on initial attempt (keeping bare `{ facingMode }` fallback for HAL safety).
- [ ] **Step 2:** Add `syncVideoOrientation()` on `useCallStore` and `useGroupCallStore` that tracks last applied orientation per track ID and calls `applyTrackOrientation` on mobile camera tracks when orientation changes (skipping screen share and desktop).
- [ ] **Step 3:** Ensure `sendLayoutUpdate()` runs after orientation changes in `CallModal.jsx`.

---

### Task 3: Zero-crop rendering & dynamic PiP orientation across all call views

**Files:**
- Modify: `client/src/components/call/CallUI.jsx`
- Modify: `client/src/components/CallModal.jsx`
- Modify: `client/src/components/GroupCallModal.jsx`
- Modify: `client/src/components/call/call.css`
- Modify: `client/tests/call-layout.spec.ts`

**Interfaces:**
- `<Media>` accepts `fit = true` (default `true` = uncropped `contain`), optional `onAspectChange(ratio | null)`, and reports live natural `videoWidth / videoHeight` on `loadedmetadata` and `<video>` `resize`.
- `<Preview>` accepts `aspectRatio` (number) and applies clamped `style={{ aspectRatio }}` with `data-orientation="portrait" | "landscape"` so PiP cards dynamically flip orientation with the camera feed and never crop.

- [ ] **Step 1:** Update `<Media>` in `CallUI.jsx` to default to `fit = true` (`contain`) and emit live `onAspectChange(ratio)` on `loadedmetadata` / `resize` (with `peerIsPortrait` initial hint).
- [ ] **Step 2:** Update `CallModal.jsx`:
  - Default `fitMode = true` (`contain`, zero cropping on every device); toggle cleanly between **Fill screen** (`false`) and **Fit video to screen** (`true`).
  - Pass `fit={true}` + `onAspectChange` to standalone self-view, swappable `<Preview>`, and `MiniCall` thumbnail.
  - Call `syncVideoOrientation()` alongside `sendLayoutUpdate()` on `resize` / `orientationchange`.
- [ ] **Step 3:** Update `GroupCallModal.jsx` `<Participant>` to pass `fit={true}` for both pinned and unpinned tiles.
- [ ] **Step 4:** Update `call.css` so `.pc-preview` adapts cleanly for both landscape (`width: clamp(96px, min(32vw, 22dvh), 210px)`) and portrait (`width: clamp(72px, min(27vw, 15dvh), 158px)`) with zero cropping, and `.pc-tile` / `.pc-mini .pc-thumb` show the clean dark gradient behind fitted video.
- [ ] **Step 5:** Update `client/tests/call-layout.spec.ts` fit toggle assertion (`Fill screen` → `data-fit="false"` → `Fit video to screen` → `data-fit="true"`).

---

### Task 4: Verification, Publish, APK Rebuild & Push

- [ ] **Step 1:** Run `cd client; npx oxlint; npm test; npm run build`.
- [ ] **Step 2:** Run Playwright Chromium verification testing all 3 matrices (`mobile-mobile` with rotation flip, `mobile-laptop` both directions, `laptop-laptop`) + group call tiles, asserting `object-fit: contain` on every video and dynamic PiP `aspect-ratio` matching each stream.
- [ ] **Step 3:** Per `GEMINI.md`, publish Web OTA via `.\scripts\publish-update.ps1 -Mode web -Notes "..."`, verify manifest + downloaded bundle SHA-256, rebuild root `app-distribution.apk` and `PulseChat.apk`.
- [ ] **Step 4:** Stage safely (no secrets/binaries/build outputs), commit, rebase, push to `origin/main`, and verify `git ls-remote origin refs/heads/main`.
