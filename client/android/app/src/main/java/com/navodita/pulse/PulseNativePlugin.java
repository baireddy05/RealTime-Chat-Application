package com.navodita.pulse;

import android.Manifest;
import android.app.Activity;
import android.content.res.AssetFileDescriptor;
import android.media.AudioAttributes;
import android.media.SoundPool;
import java.io.File;
import java.io.IOException;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.view.HapticFeedbackConstants;
import android.view.View;
import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "PulseBackground", permissions = {
    @Permission(alias = "legacyDownloads", strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE })
})
public class PulseNativePlugin extends Plugin {

    @PluginMethod
    public void setInboxSearchFocused(PluginCall call) {
        if (getActivity() instanceof MainActivity activity) {
            activity.inboxSearchFocused = Boolean.TRUE.equals(call.getBoolean("focused"));
        }
        call.resolve();
    }

    @PluginMethod
    public void stopSync(PluginCall call) {
        // Remove only the retired polling service credentials, not FCM state.
        getContext().getSharedPreferences("pulse_prefs", Context.MODE_PRIVATE)
            .edit().remove("server_url").remove("token").apply();
        call.resolve();
    }

    @PluginMethod
    public void clearNotificationStack(PluginCall call) {
        String chatId = call.getString("chatId", "");
        if (chatId != null && !chatId.isEmpty()) {
            PulseFirebaseMessagingService.clearStackForChat(getContext(), chatId);
        }
        call.resolve();
    }

    private SoundPool feedback;
    private int sendSample;
    private boolean destroyed;

    // Capacitor invokes these methods on its plugin thread. Decode the
    // short UI sound asynchronously once, before the first send.
    private synchronized boolean prepareFeedback() {
        if (destroyed) return false;
        if (feedback != null) return sendSample != 0;
        try (AssetFileDescriptor sound = getContext().getAssets().openFd("public/pulse-send.wav")) {
            feedback = new SoundPool.Builder().setMaxStreams(2)
                .setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                .build();
            sendSample = feedback.load(sound, 1);
            return sendSample != 0;
        } catch (IOException | RuntimeException unavailable) {
            return false;
        }
    }

    @PluginMethod
    public synchronized void playSendSound(PluginCall call) {
        boolean played = feedback != null && sendSample != 0 &&
            feedback.play(sendSample, 1f, 1f, 1, 0, 1f) != 0;
        JSObject result = new JSObject();
        result.put("played", played);
        call.resolve(result);
    }

    @PluginMethod
    public void setActiveChat(PluginCall call) {
        String chatId = call.getString("chatId", null);
        SharedPreferences sp = getContext().getSharedPreferences("pulse_active_chat", Context.MODE_PRIVATE);
        if (chatId != null && !chatId.trim().isEmpty()) {
            MainActivity.activeChatId = chatId.trim();
            sp.edit().putString("active_chat_id", chatId.trim()).apply();
            PulseFirebaseMessagingService.clearStackForChat(getContext(), MainActivity.activeChatId);
        } else {
            MainActivity.activeChatId = null;
            sp.edit().remove("active_chat_id").apply();
        }
        JSObject result = new JSObject();
        result.put("nativeSendSound", MainActivity.activeChatId != null && prepareFeedback());
        call.resolve(result);
    }

    private static final java.util.concurrent.atomic.AtomicReference<JSObject> pendingChat =
        new java.util.concurrent.atomic.AtomicReference<>();
    private static final java.util.concurrent.atomic.AtomicReference<String> pendingSettingsTab =
        new java.util.concurrent.atomic.AtomicReference<>();

    static void queueChat(String chatId, String chatType, String senderName) {
        JSObject target = new JSObject();
        target.put("chatId", chatId);
        target.put("chatType", "room".equals(chatType) ? "room" : "user");
        target.put("senderName", senderName == null ? "" : senderName);
        pendingChat.set(target);
    }

    static void queueSettingsTab(String tab) {
        pendingSettingsTab.set(tab == null || tab.trim().isEmpty() ? "updates" : tab.trim());
    }

    @PluginMethod
    public void getPendingChat(PluginCall call) {
        JSObject target = pendingChat.getAndSet(null);
        call.resolve(target != null ? target : new JSObject());
    }

    @PluginMethod
    public void getPendingSettingsTab(PluginCall call) {
        String tab = pendingSettingsTab.getAndSet(null);
        JSObject result = new JSObject();
        if (tab != null && !tab.isEmpty()) {
            result.put("tab", tab);
        }
        call.resolve(result);
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private final MessageSpeech speech = new MessageSpeech();
    private CallAudioRouter router;

    @PluginMethod
    public void speakMessage(PluginCall call) {
        main.post(() -> speech.speak(getContext(), call));
    }

    @PluginMethod
    public void stopSpeech(PluginCall call) {
        main.post(() -> {
            speech.stop();
            call.resolve();
        });
    }

    @PluginMethod
    public void getCallAudio(PluginCall call) {
        main.post(() -> call.resolve(router == null ? new JSObject() : router.state()));
    }

    @PluginMethod
    public void selectCallAudio(PluginCall call) {
        main.post(() -> {
            if (router == null) {
                call.reject("No active call");
                return;
            }
            router.update(call.getString("route"));
            call.resolve();
        });
    }

    private void releaseAudio() {
        CallAudioRouter previous = router;
        router = null;
        if (previous != null) previous.stop();
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (this) {
            destroyed = true;
            if (feedback != null) feedback.release();
            feedback = null;
        }
        main.post(() -> {
            speech.stop();
            releaseAudio();
        });
        super.handleOnDestroy();
    }

    @PluginMethod
    public void setCallAudioRoute(PluginCall call) {
        boolean active = call.getBoolean("active", false);
        Intent ongoing = new Intent(getContext(), PulseCallService.class);
        try {
            if (!active) getContext().stopService(ongoing);
            else if (MainActivity.isAppInForeground) {
                androidx.core.content.ContextCompat.startForegroundService(getContext(), ongoing);
            }
        } catch (RuntimeException e) {
            android.util.Log.w("PulseCall", "Unable to update ongoing call notification", e);
        }
        main.post(() -> {
            try {
                if (active) {
                    speech.stop();
                    if (router == null) {
                        router = new CallAudioRouter(getContext(),
                            data -> notifyListeners("callAudioChanged", data));
                    }
                    router.start();
                } else {
                    releaseAudio();
                }
                call.resolve();
            } catch (RuntimeException e) {
                call.reject("Call audio unavailable", e);
            }
        });
    }

    @PluginMethod
    public void performHaptic(PluginCall call) {
        String style = call.getString("style", "tick");
        Activity act = getActivity();
        if (act == null || act.isFinishing()) {
            call.resolve();
            return;
        }
        act.runOnUiThread(() -> {
            try {
                View target = (getBridge() != null && getBridge().getWebView() != null)
                    ? getBridge().getWebView()
                    : act.getWindow().getDecorView();
                if (target == null) return;
                if ("tap".equals(style) || "keyboard".equals(style)) {
                    target.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP, 0);
                } else if ("context".equals(style) || "longpress".equals(style)) {
                    target.performHapticFeedback(HapticFeedbackConstants.CONTEXT_CLICK, 0);
                } else if ("confirm".equals(style)) {
                    int feedback = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                        ? HapticFeedbackConstants.CONFIRM
                        : HapticFeedbackConstants.KEYBOARD_TAP;
                    target.performHapticFeedback(feedback, 0);
                } else {
                    target.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK, 0);
                }
            } catch (Exception ignored) {}
        });
        call.resolve();
    }

    static File newDownload(File dir, String filename) throws IOException {
        int dot = filename.lastIndexOf('.');
        String name = dot > 0 ? filename.substring(0, dot) : filename;
        String extension = dot > 0 ? filename.substring(dot) : "";
        File target = new File(dir, filename);
        for (int n = 1; !target.createNewFile(); n++) {
            target = new File(dir, name + " (" + n + ")" + extension);
        }
        return target;
    }

    @PermissionCallback
    private void onStoragePermission(PluginCall call) {
        if (getPermissionState("legacyDownloads") == PermissionState.GRANTED) saveFile(call);
        else call.reject("Storage permission is needed to save files on this Android version.");
    }

    @PluginMethod
    public void saveFile(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q &&
            getPermissionState("legacyDownloads") != PermissionState.GRANTED) {
            requestPermissionForAlias("legacyDownloads", call, "onStoragePermission");
            return;
        }
        String data = call.getString("data");
        String rawFilename = call.getString("filename", "downloaded_file");
        String stripped = rawFilename != null ? new java.io.File(rawFilename).getName() : "downloaded_file";
        String sanitized = stripped.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1F]", "_").replaceAll("^\\.+", "");
        String filename = sanitized.isEmpty() ? "downloaded_file" : sanitized;
        String mimeType = call.getString("mimeType", "application/octet-stream");

        if (data == null || data.isEmpty()) {
            call.reject("No data provided");
            return;
        }

        try {
            byte[] fileBytes;
            if (data.contains(";base64,")) {
                String base64Part = data.substring(data.indexOf(";base64,") + 8);
                fileBytes = android.util.Base64.decode(base64Part, android.util.Base64.DEFAULT);
            } else {
                fileBytes = android.util.Base64.decode(data, android.util.Base64.DEFAULT);
            }

            Context ctx = getContext();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                android.content.ContentValues values = new android.content.ContentValues();
                values.put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, filename);
                values.put(android.provider.MediaStore.MediaColumns.MIME_TYPE, mimeType);
                values.put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH, android.os.Environment.DIRECTORY_DOWNLOADS);

                android.content.ContentResolver resolver = ctx.getContentResolver();
                Uri uri = resolver.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) throw new IOException("Could not create download");
                try (java.io.OutputStream os = resolver.openOutputStream(uri)) {
                    if (os == null) throw new IOException("Could not open download");
                    os.write(fileBytes);
                } catch (Exception e) {
                    resolver.delete(uri, null, null);
                    throw e;
                }
            } else {
                File dir = android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS);
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Downloads folder unavailable");
                File destFile = newDownload(dir, filename);
                try (java.io.FileOutputStream fos = new java.io.FileOutputStream(destFile)) {
                    fos.write(fileBytes);
                } catch (Exception e) {
                    destFile.delete();
                    throw e;
                }
                android.media.MediaScannerConnection.scanFile(ctx, new String[]{destFile.getAbsolutePath()}, null, null);
                filename = destFile.getName();
            }

            final String savedName = filename;
            android.app.Activity act = getActivity();
            if (act != null && !act.isFinishing()) {
                act.runOnUiThread(() -> {
                    android.widget.Toast.makeText(ctx, "Saved " + savedName + " to Downloads", android.widget.Toast.LENGTH_SHORT).show();
                });
            }

            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("filename", filename);
            call.resolve(ret);
        } catch (Exception e) {
            android.util.Log.e("PulseNativePlugin", "Error saving file: " + e.getMessage(), e);
            call.reject("Failed to save file: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openAutostartSettings(PluginCall call) {
        Context ctx = getContext();
        boolean opened = false;
        // Try Xiaomi / MIUI / HyperOS autostart activity
        try {
            Intent intent = new Intent();
            intent.setClassName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity");
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            opened = true;
        } catch (Exception ignored) {}

        if (!opened) {
            try {
                Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            } catch (Exception ignored) {}
        }
        call.resolve();
    }

    private static final java.util.concurrent.ExecutorService UPDATE_EXECUTOR =
        java.util.concurrent.Executors.newSingleThreadExecutor();
    private final java.util.concurrent.atomic.AtomicBoolean isDownloadingApk =
        new java.util.concurrent.atomic.AtomicBoolean(false);

    @PluginMethod
    public void canRequestPackageInstalls(PluginCall call) {
        boolean allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            getContext().getPackageManager().canRequestPackageInstalls();
        JSObject ret = new JSObject();
        ret.put("allowed", allowed);
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        Context ctx = getContext();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            }
        } catch (Exception e) {
            try {
                Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            } catch (Exception ignored) {}
        }
        call.resolve();
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String apkUrl = call.getString("url", "");
        String expectedSha256 = call.getString("sha256", "");

        if (expectedSha256 == null || !expectedSha256.matches("[a-fA-F0-9]{64}")) {
            call.reject("Missing or invalid APK checksum");
            return;
        }
        if (apkUrl == null || !apkUrl.startsWith("https://")) {
            call.reject("Invalid APK update URL (must use https://)");
            return;
        }

        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !ctx.getPackageManager().canRequestPackageInstalls()) {
            JSObject ret = new JSObject();
            ret.put("permissionRequired", true);
            call.resolve(ret);
            return;
        }

        if (!isDownloadingApk.compareAndSet(false, true)) {
            call.reject("APK download already in progress");
            return;
        }

        UPDATE_EXECUTOR.execute(() -> {
            java.net.HttpURLConnection conn = null;
            java.io.File partFile = null;
            try {
                java.io.File updatesDir = new java.io.File(ctx.getCacheDir(), "updates");
                if (!updatesDir.exists()) updatesDir.mkdirs();

                // Clean up older staged APKs
                java.io.File[] existingFiles = updatesDir.listFiles();
                if (existingFiles != null) {
                    for (java.io.File f : existingFiles) {
                        if (f.isFile()) f.delete();
                    }
                }

                partFile = new java.io.File(updatesDir, "PulseChat-update.apk.part");
                java.io.File finalFile = new java.io.File(updatesDir, "PulseChat-update.apk");

                java.net.URL url = new java.net.URL(apkUrl);
                conn = (java.net.HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setInstanceFollowRedirects(true);
                conn.connect();

                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    call.reject("HTTP error downloading APK: " + code);
                    return;
                }
                if (conn.getURL() == null || !"https".equalsIgnoreCase(conn.getURL().getProtocol())) {
                    call.reject("APK redirect downgraded from HTTPS");
                    return;
                }

                long totalBytes = conn.getContentLengthLong();
                java.security.MessageDigest digest = java.security.MessageDigest.getInstance("SHA-256");

                try (java.io.InputStream in = conn.getInputStream();
                     java.io.FileOutputStream out = new java.io.FileOutputStream(partFile)) {
                    byte[] buf = new byte[16384];
                    long downloaded = 0;
                    long lastEmitMs = 0;
                    int read;
                    while ((read = in.read(buf)) != -1) {
                        out.write(buf, 0, read);
                        digest.update(buf, 0, read);
                        downloaded += read;

                        long now = System.currentTimeMillis();
                        if (now - lastEmitMs >= 120 || (totalBytes > 0 && downloaded >= totalBytes)) {
                            lastEmitMs = now;
                            int pct = totalBytes > 0
                                ? (int) Math.min(99, Math.round((downloaded * 100.0) / totalBytes))
                                : 0;
                            JSObject prog = new JSObject();
                            prog.put("progress", pct);
                            prog.put("bytesDownloaded", downloaded);
                            prog.put("totalBytes", totalBytes);
                            notifyListeners("apkDownloadProgress", prog);
                        }
                    }
                    out.flush();
                }

                byte[] hashBytes = digest.digest();
                StringBuilder hex = new StringBuilder(hashBytes.length * 2);
                for (byte b : hashBytes) {
                    hex.append(String.format("%02x", b & 0xff));
                }
                String actualSha = hex.toString();

                if (!expectedSha256.equalsIgnoreCase(actualSha)) {
                    partFile.delete();
                    call.reject("APK SHA-256 checksum mismatch");
                    return;
                }

                if (finalFile.exists()) finalFile.delete();
                if (!partFile.renameTo(finalFile)) {
                    partFile.delete();
                    call.reject("Failed finalizing APK file");
                    return;
                }

                JSObject doneProg = new JSObject();
                doneProg.put("progress", 100);
                doneProg.put("bytesDownloaded", finalFile.length());
                doneProg.put("totalBytes", finalFile.length());
                notifyListeners("apkDownloadProgress", doneProg);

                Uri apkUri = androidx.core.content.FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    finalFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);

                getBridge().executeOnMainThread(() -> {
                    try {
                        ctx.startActivity(installIntent);
                        JSObject ret = new JSObject();
                        ret.put("success", true);
                        ret.put("sha256", actualSha);
                        call.resolve(ret);
                    } catch (Exception ex) {
                        call.reject("Could not open the Android installer", ex);
                    }
                });
            } catch (Exception e) {
                if (partFile != null && partFile.exists()) partFile.delete();
                android.util.Log.e("PulseNativePlugin", "APK update error: " + e.getMessage(), e);
                call.reject("APK download failed: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
                isDownloadingApk.set(false);
            }
        });
    }

    @PluginMethod
    public void ensureE2eeDeviceKey(PluginCall call) {
        try {
            org.json.JSONObject out = E2eeCrypto.ensureDeviceIdentity(getContext());
            call.resolve(JSObject.fromJSONObject(out));
        } catch (Exception e) {
            call.reject("E2EE device key init failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void rotateE2eePreKey(PluginCall call) {
        try {
            org.json.JSONObject out = E2eeCrypto.rotatePreKey(getContext());
            call.resolve(JSObject.fromJSONObject(out));
        } catch (Exception e) {
            call.reject("E2EE pre-key rotation failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void encryptE2eeEnvelope(PluginCall call) {
        try {
            String plaintext = call.getString("plaintext", "");
            String messageClientId = call.getString("messageClientId", "");
            String senderId = call.getString("senderId", "");
            String receiverId = call.getString("receiverId", "");
            JSObject recipient = call.getObject("recipientDevice");
            if (recipient == null) {
                call.reject("Missing recipientDevice");
                return;
            }
            org.json.JSONObject env = E2eeCrypto.encryptWithDeviceKey(
                getContext(),
                plaintext,
                messageClientId,
                senderId,
                receiverId,
                recipient.getString("deviceId"),
                recipient.getString("preKeyId"),
                recipient.getString("preKeySpki", recipient.getString("encPublicKeySpki"))
            );
            call.resolve(JSObject.fromJSONObject(env));
        } catch (Exception e) {
            call.reject("E2EE encrypt failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void decryptE2eeEnvelope(PluginCall call) {
        try {
            JSObject envelope = call.getObject("envelope");
            if (envelope == null) {
                call.reject("Missing envelope");
                return;
            }
            String plaintext = E2eeCrypto.decryptWithDeviceKey(
                getContext(),
                envelope,
                call.getString("messageClientId", ""),
                call.getString("senderId", ""),
                call.getString("senderDeviceId", ""),
                call.getString("senderSignPublicKeySpki", ""),
                call.getString("receiverId", "")
            );
            JSObject ret = new JSObject();
            ret.put("plaintext", plaintext);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("E2EE decrypt failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void saveGroupSenderKey(PluginCall call) {
        try {
            E2eeCrypto.saveGroupSenderKey(
                getContext(),
                call.getString("roomId", ""),
                call.getInt("keyEpoch", 1),
                call.getString("senderId", ""),
                call.getString("senderDeviceId", ""),
                call.getString("senderKeyB64u", "")
            );
            call.resolve();
        } catch (Exception e) {
            call.reject("Save group sender key failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void loadGroupSenderKey(PluginCall call) {
        try {
            String key = E2eeCrypto.loadGroupSenderKey(
                getContext(),
                call.getString("roomId", ""),
                call.getInt("keyEpoch", 1),
                call.getString("senderId", ""),
                call.getString("senderDeviceId", "")
            );
            JSObject ret = new JSObject();
            ret.put("senderKeyB64u", key != null ? key : "");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Load group sender key failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void encryptGroupEnvelope(PluginCall call) {
        try {
            org.json.JSONObject out = E2eeCrypto.encryptGroupWithDeviceKey(
                getContext(),
                call.getString("plaintext", ""),
                call.getString("senderKeyB64u", ""),
                call.getString("messageClientId", ""),
                call.getString("roomId", ""),
                call.getInt("keyEpoch", 1),
                call.getString("senderId", "")
            );
            call.resolve(JSObject.fromJSONObject(out));
        } catch (Exception e) {
            call.reject("Group E2EE encrypt failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void decryptGroupEnvelope(PluginCall call) {
        try {
            JSObject groupEnvelope = call.getObject("groupEnvelope");
            if (groupEnvelope == null) {
                call.reject("Missing groupEnvelope");
                return;
            }
            String plaintext = E2eeCrypto.decryptGroupEnvelope(
                groupEnvelope,
                call.getString("senderKeyB64u", ""),
                call.getString("messageClientId", ""),
                call.getString("roomId", ""),
                call.getInt("keyEpoch", 1),
                call.getString("senderId", ""),
                call.getString("senderDeviceId", ""),
                call.getString("senderSignPublicKeySpki", "")
            );
            JSObject ret = new JSObject();
            ret.put("plaintext", plaintext);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Group E2EE decrypt failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void startSpeechRecognition(PluginCall call) {
        try {
            Intent intent = new Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL, android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(android.speech.RecognizerIntent.EXTRA_PROMPT, "Speak now...");
            startActivityForResult(call, intent, "speechRecognitionResult");
        } catch (Exception e) {
            call.reject("Speech recognition failed to start: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void speechRecognitionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        try {
            if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                java.util.ArrayList<String> matches = result.getData().getStringArrayListExtra(android.speech.RecognizerIntent.EXTRA_RESULTS);
                if (matches != null && !matches.isEmpty()) {
                    JSObject ret = new JSObject();
                    ret.put("transcript", matches.get(0));
                    call.resolve(ret);
                    return;
                }
            }
            call.reject("No speech detected or cancelled");
        } catch (Exception e) {
            call.reject("Error parsing speech result: " + e.getMessage());
        }
    }
}

