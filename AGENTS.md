# PulseChat releases

The user wants completed, OTA-compatible client updates published to production by default. After verifying each update, run `scripts/publish-update.ps1 -Mode web` with concise release notes. Choose a version newer than the live OTA and supported native releases, preserve the APK entry, and verify the public manifest and downloaded bundle checksum before reporting success.

If the user asks to keep a change local or hold a release, follow that instruction. Native-only and server changes require separate releases.
