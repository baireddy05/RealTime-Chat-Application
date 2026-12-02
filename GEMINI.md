# Project Rules & Guidelines

## Auto-Publish & APK Auto-Rebuild Rule (Mandatory)
Whenever you (the agent) make ANY modification, fix, or feature change to the app (`client`, `server`, `styles`, `configuration`, `assets`, or `android`) — **every single time**, without asking or waiting for the user to run anything manually:

### 1. Client Web / UI / JS / CSS / Asset Changes (no Android native changes)
1. **Lint Check**: Run `cd client; npx oxlint --quiet` (and verify 0 errors/warnings).
2. **Publish Silent OTA Update**: Automatically run:
   ```powershell
   .\scripts\publish-update.ps1 -Mode web -Notes "<brief summary of changes>"
   ```
   This builds `client/dist`, zips the OTA web bundle, uploads it + updated `manifest.json` to OCI (`ubuntu@129.225.121.196`), and broadcasts `app:update-available` to connected apps.
3. **Sync & Rebuild Local APK**: Run `npx --prefix client cap sync android`, `cd client\android; .\gradlew.bat assembleDebug`, copy `client\android\app\build\outputs\apk\debug\app-debug.apk` to `PulseChat.apk` at workspace root, and verify the file size and SHA-256 hash of `PulseChat.apk`.

### 2. Android Native / Java / Manifest / Capacitor Plugin Changes
1. **Publish Native APK Update**: Automatically run:
   ```powershell
   .\scripts\publish-update.ps1 -Mode apk -AutoBumpApk -Notes "<brief summary of changes>"
   ```
   This auto-increments `versionCode` and `versionName` across `build.gradle`, `client/package.json`, and `client/src/lib/appVersion.js`, runs `oxlint`, builds web assets, runs `cap sync android` + `.\gradlew.bat assembleDebug`, updates root `PulseChat.apk`, uploads the new APK + `manifest.json` to OCI, and notifies all active users in-app.
2. **Verify**: Check the file size and SHA-256 hash of `PulseChat.apk` and confirm `https://pulsechat-backend-api.duckdns.org/api/updates/manifest` reflects the new build.

### 3. Server / Backend Changes (`server/`)
1. Run `node --check` on modified server files.
2. Deploy changed server files via `scp -i ~/.ssh/oci-pulse.key` to `/home/ubuntu/pulsechat-server/`, restart `pm2 restart pulsechat-api`, and verify `https://pulsechat-backend-api.duckdns.org/api/health` returns `200 OK`.

### 4. GitHub Push & Sync Rule (Mandatory)
Every time you make ANY changes in the repository:
1. Verify no secrets (`.env`, `.env.*`, keys), binaries (`*.apk`, `*.zip`), or build outputs (`releases/`, `client/dist/`) are staged.
2. Stage all changes (`git add -A`), commit with a clear descriptive commit message, sync with `origin/main` (`git pull --rebase origin main`), and push (`git push origin main`).



