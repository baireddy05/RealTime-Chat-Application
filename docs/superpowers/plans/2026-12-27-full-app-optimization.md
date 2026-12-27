# PulseChat Full-App Optimization Plan

> **For agentic workers:** Executing inline in this session under `superpowers:executing-plans` and `superpowers:verification-before-completion`. Every optimization must preserve existing behavior and pass server/client unit tests, `oxlint`, `vite build`, and mocked Playwright E2E.

**Goal:** Eliminate verified privacy leaks, N+1 DB queries, RAM spikes, OTA/APK asset bloat, dead code/dependencies, and client hot-path rendering/timer waste across PulseChat.

**Architecture:** Surgical, behavior-preserving fixes grouped into four waves: (1) security/privacy/memory, (2) server DB/socket/scheduler performance + indexes, (3) asset compression + dead file/dependency removal, (4) client render/timer/SW/CI optimizations.

**Tech Stack:** React 19, Vite 8 (Rolldown), Zustand 5, Tailwind CSS 3, Express 5, Mongoose 9, Socket.IO 4, Capacitor 8, Playwright.

## Global Constraints
- Follow `GEMINI.md` and `AGENTS.md`: run `oxlint --quiet`, `node --check`, deploy modified server files to OCI + verify `/api/health` `200 OK`, publish web OTA with preserved `apk` manifest entry + verify SHA-256, rebuild root `PulseChat.apk` (debug) and `app-distribution.apk` (R8), commit cleanly with no secrets/binaries/build outputs, push & verify `origin/main`.
- Do NOT touch Android native Java files in this wave (avoids forced native APK promotion without `adb`/device smoke testing).
- Do NOT alter `ChatPane.jsx` rolling window mechanics or `msg` wire contracts.
- Preserve existing unit test suites (`15/15` server, `53/53` client) and E2E suites.

## Audit Findings Summary (528 tracked files scanned)
- **Privacy leak (CRITICAL)**: `server/src/controllers/chat.controller.js` `getUsersForSidebar` returns `.select("-password")`, exposing every user's `email`, `friends`, `blockedUsers`, `chatPreferences`, `labels`, `chatLabels`, `pinnedChats`, and `readReceipts`.
- **OTA/APK bloat (HIGH)**: `client/public/logo.png` (1,265 KB, 1254×1254) and `logo-dark.png` (511 KB, 1254×1254) make up **1.78 MB (>60%)** of the 2.93 MB OTA bundle; `client/public/create-maskable.cjs` ships in `dist/`.
- **Server N+1 queries (HIGH)**: `friend.controller.js:getFriends` fires 2N queries per call; `broadcast.controller.js:sendBroadcast` loops N sequential block checks + saves + populates; `auth.controller.js:forgotPassword` calls sync `dotenv.config()` per request; `auth.middleware.js` omits `.lean()` on every authenticated request.
- **Memory spikes (HIGH)**: `MessageInput.jsx:handleDocumentChange` reads up to 50 MB documents eagerly into ~67 MB base64 `dataUrl`; `handleImageChange`/`compressImage` use base64 instead of object URLs.
- **Unused deps & dead files (MEDIUM)**: Client `wavesurfer.js`, Server `link-preview-js`, `client/src/App.css`, `client/public/icons.svg`, `client/src/assets/{hero.png,react.svg,vite.svg}`, `client/src/components/{LinkPreviewCard.jsx,PulseIllustration.jsx}`, `server/src/lib/aiCompanion.js`, `server/browser_checklist_test.mjs`, `client/test_ui_features.mjs`.
- **Client hot-path/leaks (MEDIUM)**: `useAuthStore` double-fires `visibilitychange`+`focus` & 1s resync storm; `useChatStore` recreates arrays on `unreadCount: 0` in `messagesRead` & rebuilds mention `RegExp` per message; `useGroupCallStore` leaks `groupCallUnavailable` listener; `useCallStore` misses `isAnswering: false` resets; `useComposerEmojiMirror` calls `getComputedStyle` per keystroke; `useAudioLevel` runs 60/120fps rAF for 15fps sampling; `emoji.js:isOnlyEmojis` builds full HTML; `appUpdater.js` listener race; `Sidebar.jsx` calls `getLockedChats()` (`JSON.parse`) per render; `sw.js` caches `/sw.js`.
- **Test/CI gaps (HIGH)**: `server/test_push.mjs` disables process TLS verification (`NODE_TLS_REJECT_UNAUTHORIZED = "0"`); CI misses `media-viewer.spec.ts` (uses cwd-relative paths).

## Waves
1. **Wave 1 — Security, Privacy & Memory**: Fix `getUsersForSidebar` projection, `auth.middleware.js` `.lean()`, `auth.controller.js` `dotenv.config()` + duplicate query, `upload.route.js` rate limiter + `crypto.randomUUID()`, `push.controller.js` localhost gate + error cleanup, `ChatPane.jsx` HTML export image URL check, `MessageBubble.jsx` clipboard catch, `MessageInput.jsx` lazy doc dataUrl + object URL previews.
2. **Wave 2 — Server DB, Socket, Scheduler & Indexes**: Aggregation in `getFriends`, batched `sendBroadcast`, `Promise.all` / single-populate / skip-noop-`updateMany` in `chat.controller.js` & `friend.controller.js` & `status.controller.js`, `socket.js` cached username + debounced `getOnlineUsers` + stale typing cleanup, `messageScheduler.js` room reuse + parallel expire, `Message.model.js` sparse/partial indexes & drop redundant `hiddenFor`.
3. **Wave 3 — Asset Optimization & Dead Code/Dep Removal**: Resize/optimize `logo.png` & `logo-dark.png` (keep crisp alpha + verify visually!), uninstall `wavesurfer.js` & `link-preview-js`, move `create-maskable.cjs` to `client/scripts/`, remove verified dead files.
4. **Wave 4 — Client Hot-Path, Leaks, SW & CI**: `useAuthStore`, `useChatStore`, `useCallStore`, `useGroupCallStore`, `useFriendStore`, `useComposerEmojiMirror`, `useAudioLevel`, `emoji.js`, `appUpdater.js`, `MessageBubble.jsx`, `Sidebar.jsx`, `sw.js`, `media-viewer.spec.ts` path fix + CI wiring + `client/package.json` `test:e2e`.
5. **Wave 5 — Verify, Deploy, Publish OTA, Rebuild APKs, Commit & Push**.

## Deferred / Flagged for User Decision
- Untracking historical `screenshots_verified/` and `client/screenshots_verified/` binaries from git.
- `server/test_push.mjs`, `server/test_calls_offline.mjs`, `server/test_features.mjs` migration to `MongoMemoryServer` (safe localhost guard noted).
- Android native `PulseNativePlugin.java` / `PulseFirebaseMessagingService.java` (deferred to keep native APK gate honest).
- Splitting large source files (`Sidebar.jsx`, `ChatPane.jsx`, `SettingsModal.jsx`, `useChatStore.js`, `chat.controller.js`) in a dedicated refactor phase.
