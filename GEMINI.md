# Project Rules & Guidelines

## APK Auto-Rebuild Rule (Mandatory)
Whenever any modification, fix, or feature change is made to the codebase (client, server, styles, configuration, or assets):
1. **Lint Check**: Run `cd client; npx oxlint --quiet` to ensure 0 errors.
2. **Web Build**: Run `npm --prefix client run build`.
3. **Capacitor Sync**: Run `npx --prefix client cap sync android`.
4. **Assemble Android Debug APK**: Run `cd client\android; .\gradlew.bat assembleDebug`.
5. **Update Root APK**: Copy `client\android\app\build\outputs\apk\debug\app-debug.apk` to `PulseChat.apk` at the workspace root.
6. **Verify**: Check the file size and SHA-256 hash of `PulseChat.apk`.

