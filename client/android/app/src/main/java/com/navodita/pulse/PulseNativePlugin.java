package com.navodita.pulse;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.HapticFeedbackConstants;
import android.view.View;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "PulseBackground",
    permissions = {
        @Permission(
            alias = "camera",
            strings = { Manifest.permission.CAMERA }
        ),
        @Permission(
            alias = "audio",
            strings = { Manifest.permission.RECORD_AUDIO }
        )
    }
)
public class PulseNativePlugin extends Plugin {

    @PluginMethod
    public void configureSync(PluginCall call) {
        Context ctx = getContext();
        try {
            Intent serviceIntent = new Intent(ctx, PulseBackgroundService.class);
            ctx.stopService(serviceIntent);
            android.app.NotificationManager nm = (android.app.NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(9999);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    nm.deleteNotificationChannel(PulseBackgroundService.CHANNEL_SERVICE_ID);
                }
            }
        } catch (Exception ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void stopSync(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences("pulse_prefs", Context.MODE_PRIVATE);
        prefs.edit().clear().apply();

        try {
            Intent serviceIntent = new Intent(ctx, PulseBackgroundService.class);
            ctx.stopService(serviceIntent);
        } catch (Exception ignored) {}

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
        call.resolve();
    }

    @PluginMethod
    public void getPendingChat(PluginCall call) {
        JSObject ret = new JSObject();
        SharedPreferences sp = getContext().getSharedPreferences("pulse_active_chat", Context.MODE_PRIVATE);
        String pId = MainActivity.pendingChatId != null ? MainActivity.pendingChatId : sp.getString("pending_chat_id", null);
        String pType = MainActivity.pendingChatType != null ? MainActivity.pendingChatType : sp.getString("pending_chat_type", "user");
        String pName = MainActivity.pendingSenderName != null ? MainActivity.pendingSenderName : sp.getString("pending_sender_name", "");

        if (pId != null && !pId.isEmpty()) {
            ret.put("chatId", pId);
            ret.put("chatType", pType != null ? pType : "user");
            ret.put("senderName", pName != null ? pName : "");
            MainActivity.pendingChatId = null;
            MainActivity.pendingChatType = null;
            MainActivity.pendingSenderName = null;
            sp.edit().remove("pending_chat_id").remove("pending_chat_type").remove("pending_sender_name").apply();
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void clearPendingChat(PluginCall call) {
        MainActivity.pendingChatId = null;
        MainActivity.pendingChatType = null;
        MainActivity.pendingSenderName = null;
        try {
            getContext().getSharedPreferences("pulse_active_chat", Context.MODE_PRIVATE)
                .edit().remove("pending_chat_id").remove("pending_chat_type").remove("pending_sender_name").apply();
        } catch (Exception ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void requestBatteryOptimization(PluginCall call) {
        Context ctx = getContext();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                if (pm != null && !pm.isIgnoringBatteryOptimizations(ctx.getPackageName())) {
                    Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    intent.setData(Uri.parse("package:" + ctx.getPackageName()));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(intent);
                }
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
    public void requestCallPermissions(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED ||
            getPermissionState("audio") != PermissionState.GRANTED) {
            requestPermissionForAliases(new String[]{"camera", "audio"}, call, "callPermissionsCallback");
        } else {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            ret.put("camera", true);
            ret.put("audio", true);
            call.resolve(ret);
        }
    }

    @PermissionCallback
    private void callPermissionsCallback(PluginCall call) {
        JSObject ret = new JSObject();
        boolean camera = getPermissionState("camera") == PermissionState.GRANTED;
        boolean audio = getPermissionState("audio") == PermissionState.GRANTED;
        ret.put("camera", camera);
        ret.put("audio", audio);
        ret.put("granted", camera && audio);
        call.resolve(ret);
    }

    @PluginMethod
    public void setCallAudioRoute(PluginCall call) {
        boolean active = call.getBoolean("active", false);
        boolean speakerOn = call.getBoolean("speakerOn", true);
        try {
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                if (active) {
                    am.setMode(AudioManager.MODE_IN_COMMUNICATION);
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        try {
                            int targetType = speakerOn
                                ? AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                                : AudioDeviceInfo.TYPE_BUILTIN_EARPIECE;
                            boolean switched = false;
                            for (AudioDeviceInfo dev : am.getAvailableCommunicationDevices()) {
                                if (dev.getType() == targetType) {
                                    switched = am.setCommunicationDevice(dev);
                                    break;
                                }
                            }
                            if (!switched) {
                                am.setSpeakerphoneOn(speakerOn);
                            }
                        } catch (Exception ignored) {
                            am.setSpeakerphoneOn(speakerOn);
                        }
                    } else {
                        am.setSpeakerphoneOn(speakerOn);
                    }
                } else {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        try {
                            am.clearCommunicationDevice();
                        } catch (Exception ignored) {}
                    }
                    am.setSpeakerphoneOn(false);
                    am.setMode(AudioManager.MODE_NORMAL);
                }
            }
        } catch (Exception e) {
            android.util.Log.w("PulseNativePlugin", "setCallAudioRoute failed: " + e.getMessage());
        }
        JSObject ret = new JSObject();
        ret.put("active", active);
        ret.put("speakerOn", speakerOn);
        call.resolve(ret);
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
                    int feedback = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                        ? HapticFeedbackConstants.CONTEXT_CLICK
                        : HapticFeedbackConstants.LONG_PRESS;
                    target.performHapticFeedback(feedback, 0);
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

    @PluginMethod
    public void saveFile(PluginCall call) {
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
                String base64Part = data.split(";base64,")[1];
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
                if (uri != null) {
                    try (java.io.OutputStream os = resolver.openOutputStream(uri)) {
                        if (os != null) {
                            os.write(fileBytes);
                            os.flush();
                        }
                    }
                }
            } else {
                java.io.File downloadDir = android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS);
                if (!downloadDir.exists()) downloadDir.mkdirs();
                java.io.File destFile = new java.io.File(downloadDir, filename);
                try (java.io.FileOutputStream fos = new java.io.FileOutputStream(destFile)) {
                    fos.write(fileBytes);
                    fos.flush();
                }
                android.media.MediaScannerConnection.scanFile(ctx, new String[]{destFile.getAbsolutePath()}, null, null);
            }

            android.app.Activity act = getActivity();
            if (act != null && !act.isFinishing()) {
                act.runOnUiThread(() -> {
                    android.widget.Toast.makeText(ctx, "Saved " + filename + " to Downloads", android.widget.Toast.LENGTH_SHORT).show();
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

                if (expectedSha256 != null && !expectedSha256.trim().isEmpty() &&
                    !expectedSha256.trim().equalsIgnoreCase(actualSha)) {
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

                Activity act = getActivity();
                if (act != null && !act.isFinishing()) {
                    act.runOnUiThread(() -> {
                        try {
                            act.startActivity(installIntent);
                        } catch (Exception ex) {
                            android.util.Log.e("PulseNativePlugin", "Failed to launch installer UI: " + ex.getMessage(), ex);
                        }
                    });
                } else {
                    try {
                        ctx.startActivity(installIntent);
                    } catch (Exception ex) {
                        android.util.Log.e("PulseNativePlugin", "Failed to launch installer ctx: " + ex.getMessage(), ex);
                    }
                }

                JSObject ret = new JSObject();
                ret.put("success", true);
                ret.put("sha256", actualSha);
                call.resolve(ret);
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

