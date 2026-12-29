package com.navodita.pulse;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.Rect;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import org.json.JSONArray;
import org.json.JSONException;

import java.util.Map;

public class PulseFirebaseMessagingService extends FirebaseMessagingService {
    private static final String TAG = "PulseFCMService";
    public static final String CHANNEL_MESSAGE_ID = "pulse_v5_messages";
    public static final String CHANNEL_CALL_ID = "pulse_calls_v2";
    public static final String CHANNEL_UPDATES_ID = "pulse_updates_v1";
    public static final String UPDATE_NOTIF_TAG = "app_updates";
    private static final String PREF_STACKS = "pulse_msg_stacks";
    private static volatile boolean channelsInitialized = false;
    private static volatile Bitmap cachedCircularLargeIcon = null;

    private static final java.util.Map<String, Long> processedMessageCache =
        java.util.Collections.synchronizedMap(new java.util.LinkedHashMap<String, Long>(50, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(java.util.Map.Entry<String, Long> eldest) {
                return size() > 50;
            }
        });

    public static void ensureNotificationChannel(Context ctx) {
        if (channelsInitialized) return;
        synchronized (PulseFirebaseMessagingService.class) {
            if (channelsInitialized) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                // High importance message channels with sound, vibration, lights
                String[] messageChannels = new String[]{CHANNEL_MESSAGE_ID, "pulse_v4_messages", "pulse_messages_v2", "pulse_messages", "default"};
                Uri defaultSoundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
                AudioAttributes audioAttributes = new AudioAttributes.Builder()
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .build();

                for (String chId : messageChannels) {
                    NotificationChannel ch = nm.getNotificationChannel(chId);
                    if (ch == null) {
                        ch = new NotificationChannel(chId, "Pulse Messages", NotificationManager.IMPORTANCE_HIGH);
                        ch.setDescription("Incoming chat messages and alerts");
                        ch.enableLights(true);
                        ch.setLightColor(0xFF00E5FF);
                        ch.enableVibration(true);
                        ch.setVibrationPattern(new long[]{0, 250, 250, 250});
                        ch.setShowBadge(true);
                        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                        ch.setSound(defaultSoundUri, audioAttributes);
                        ch.setBypassDnd(true);
                        nm.createNotificationChannel(ch);
                    }
                }

                // Call channel with maximum importance
                NotificationChannel callChannel = nm.getNotificationChannel(CHANNEL_CALL_ID);
                if (callChannel == null) {
                    callChannel = new NotificationChannel(
                        CHANNEL_CALL_ID,
                        "Pulse Calls",
                        NotificationManager.IMPORTANCE_HIGH
                    );
                    callChannel.setDescription("Incoming voice and video calls");
                    callChannel.enableLights(true);
                    callChannel.setLightColor(0xFF00E5FF);
                    callChannel.enableVibration(true);
                    callChannel.setShowBadge(true);
                    callChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);

                    Uri ringtoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
                    AudioAttributes callAudioAttributes = new AudioAttributes.Builder()
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .build();
                    callChannel.setSound(ringtoneUri, callAudioAttributes);
                    nm.createNotificationChannel(callChannel);
                }

                // App updates channel — single replaceable alert, never stacked as chat messages
                NotificationChannel updatesChannel = nm.getNotificationChannel(CHANNEL_UPDATES_ID);
                if (updatesChannel == null) {
                    updatesChannel = new NotificationChannel(
                        CHANNEL_UPDATES_ID,
                        "App Updates",
                        NotificationManager.IMPORTANCE_HIGH
                    );
                    updatesChannel.setDescription("Alerts when a new Pulse Chat update is available");
                    updatesChannel.enableLights(true);
                    updatesChannel.setLightColor(0xFF00E5FF);
                    updatesChannel.setShowBadge(true);
                    updatesChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                    updatesChannel.setSound(defaultSoundUri, audioAttributes);
                    nm.createNotificationChannel(updatesChannel);
                }
            }
        }
        channelsInitialized = true;
    }
}

    private static int safeNotifId(String key) {
        if (key == null) return 1;
        int h = key.hashCode() & 0x7fffffff;
        return h == 0 ? 1 : h;
    }

    public static void cancelUpdateNotification(Context ctx) {
        if (ctx == null) return;
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(UPDATE_NOTIF_TAG, safeNotifId("pulse_app_updates"));
            }
            clearStackForChat(ctx, UPDATE_NOTIF_TAG);
        } catch (Exception e) {
            Log.w(TAG, "cancelUpdateNotification error: " + e.getMessage());
        }
    }

    public static void clearStackForChat(Context ctx, String chatId) {
        if (chatId == null) return;
        final String trimmed = chatId.trim();
        if (trimmed.isEmpty()) return;
        try {
            int notifId = safeNotifId(trimmed);
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel("chat_" + trimmed, notifId);
                nm.cancel(notifId);
            }
            SharedPreferences stackPrefs = ctx.getSharedPreferences(PREF_STACKS, Context.MODE_PRIVATE);
            stackPrefs.edit().remove(trimmed).apply();
            Log.d(TAG, "Cleared notification stack for chat: " + trimmed);
        } catch (Exception e) {
            Log.w(TAG, "clearStackForChat error: " + e.getMessage());
        }
    }

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        SharedPreferences prefs = getSharedPreferences("pulse_prefs", Context.MODE_PRIVATE);
        prefs.edit().putString("fcm_token", token).apply();
        PushNotificationsPlugin.onNewToken(token);
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);
        Log.i(TAG, "FCM message received from: " + remoteMessage.getFrom());

        Map<String, String> data = remoteMessage.getData();

        // De-duplicate: ignore duplicate deliveries of the same message within 15 seconds
        String messageId = remoteMessage.getMessageId();
        if (data != null && data.containsKey("messageId")) {
            messageId = data.get("messageId");
        }
        if (messageId != null && !messageId.isEmpty()) {
            Long lastProcessed = processedMessageCache.get(messageId);
            long now = System.currentTimeMillis();
            if (lastProcessed != null && (now - lastProcessed) < 15000) {
                Log.i(TAG, "Duplicate FCM message ignored: " + messageId);
                return;
            }
            processedMessageCache.put(messageId, now);
        }

        // Always forward to Capacitor plugin safely (never crash onMessageReceived)
        try {
            PushNotificationsPlugin.sendRemoteMessage(remoteMessage);
        } catch (Throwable t) {
            Log.w(TAG, "Capacitor push forward skipped: " + t.getMessage());
        }

        String type = data != null ? data.get("type") : "message";
        String chatId = (data != null && data.containsKey("chatId")) ? data.get("chatId") : null;

        if ("update".equals(type) || UPDATE_NOTIF_TAG.equals(chatId)) {
            handleUpdateNotification(data);
            return;
        }

        if ("call".equals(type)) {
            long remaining = ringTimeLeft(remoteMessage.getSentTime(), System.currentTimeMillis());
            String callId = data.get("callId");
            if (remaining > 0 && !MainActivity.isAppInForeground &&
                    (callId == null || !processedMessageCache.containsKey("cancel:" + callId))) {
                handleCallNotification(data, remaining);
            }
            return;
        }

        if ("call_cancel".equals(type)) {
            try {
                String callId = data.get("callId");
                if (callId != null) processedMessageCache.put("cancel:" + callId, System.currentTimeMillis());
                String callerId = data.get("callerId");
                int notifId = safeNotifId("call_" + (callerId != null ? callerId.trim() : ""));
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.cancel(notifId);
                }
            } catch (Exception e) {
                Log.w(TAG, "Error cancelling call notification: " + e.getMessage());
            }
            return;
        }

        // Suppress tray notification only when MainActivity is actively resumed in foreground
        // and the user is currently viewing this exact chat. Rely on MainActivity.isAppInForeground
        // rather than disk prefs so killed processes never suppress background notifications.
        SharedPreferences activePrefs = getSharedPreferences("pulse_active_chat", Context.MODE_PRIVATE);
        boolean isFg = MainActivity.isAppInForeground;
        String activeId = MainActivity.activeChatId != null ? MainActivity.activeChatId : activePrefs.getString("active_chat_id", null);

        if (isFg && chatId != null && activeId != null
                && chatId.trim().equalsIgnoreCase(activeId.trim())) {
            Log.i(TAG, "User currently in active chat " + chatId + " in foreground — skipping system notification");
            return;
        }

        handleMessageNotification(remoteMessage, data);
    }

    private void handleUpdateNotification(Map<String, String> data) {
        try {
            ensureNotificationChannel(this);
            // Clear any legacy stacked "Pulse Chat Update (N messages)" notification first
            clearStackForChat(this, UPDATE_NOTIF_TAG);

            String title = data != null ? data.get("title") : null;
            String body = data != null ? data.get("body") : null;
            if (title == null || title.trim().isEmpty()) title = "Pulse Chat Update";
            if (body == null || body.trim().isEmpty()) body = "A new update is available. Tap to open Updates.";

            int notifId = safeNotifId("pulse_app_updates");

            Intent launchIntent = new Intent(this, MainActivity.class);
            launchIntent.setAction(Intent.ACTION_VIEW);
            launchIntent.setData(Uri.parse("pulse://settings/updates"));
            launchIntent.setPackage(getPackageName());
            launchIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            launchIntent.putExtra("type", "update");
            launchIntent.putExtra("settingsTab", "updates");

            PendingIntent pendingIntent = PendingIntent.getActivity(
                this,
                notifId,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );

            NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_UPDATES_ID)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body).setBigContentTitle(title))
                .setSmallIcon(R.drawable.ic_stat_pulse)
                .setColor(0xFF00E5FF)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC);

            Bitmap largeIcon = getNotificationLargeIcon();
            if (largeIcon != null) {
                builder.setLargeIcon(largeIcon);
            }

            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(UPDATE_NOTIF_TAG, notifId, builder.build());
                Log.i(TAG, "Displayed replaceable update notification: " + title);
            }
        } catch (Exception e) {
            Log.e(TAG, "Error displaying update notification: " + e.getMessage(), e);
        }
    }

    private void handleMessageNotification(RemoteMessage remoteMessage, Map<String, String> data) {
        try {
            ensureNotificationChannel(this);

            String title = data != null ? data.get("title") : null;
            String body = E2eeCrypto.resolveNotificationBody(this, data);

            if (title == null && remoteMessage.getNotification() != null) {
                title = remoteMessage.getNotification().getTitle();
            }
            if ((data == null || !"2".equals(data.get("e2eeV")))
                    && (data == null || data.get("body") == null || data.get("body").isEmpty())
                    && remoteMessage.getNotification() != null
                    && remoteMessage.getNotification().getBody() != null) {
                body = remoteMessage.getNotification().getBody();
            }

            if (title == null || title.trim().isEmpty()) title = "Pulse Chat";
            if (body == null || body.trim().isEmpty()) body = "New message";

            String rawChatId = (data != null && data.containsKey("chatId")) ? data.get("chatId") : null;
            String chatId = (rawChatId != null && !rawChatId.trim().isEmpty()) ? rawChatId.trim() : "default";
            String chatType = (data != null && data.containsKey("chatType") && data.get("chatType") != null) ? data.get("chatType") : "user";
            String senderName = (data != null && data.containsKey("senderName") && data.get("senderName") != null && !data.get("senderName").trim().isEmpty()) ? data.get("senderName") : title;

            // WhatsApp-style message stacking via SharedPreferences
            SharedPreferences stackPrefs = getSharedPreferences(PREF_STACKS, Context.MODE_PRIVATE);
            String rawJson = stackPrefs.getString(chatId, "[]");
            JSONArray arr;
            try {
                arr = new JSONArray(rawJson);
            } catch (JSONException e) {
                arr = new JSONArray();
            }

            // Append new message line
            arr.put(body);

            // Keep max 10 lines
            if (arr.length() > 10) {
                JSONArray trimmed = new JSONArray();
                for (int i = arr.length() - 10; i < arr.length(); i++) {
                    trimmed.put(arr.getString(i));
                }
                arr = trimmed;
            }
            stackPrefs.edit().putString(chatId, arr.toString()).apply();

            int count = arr.length();
            NotificationCompat.InboxStyle inboxStyle = new NotificationCompat.InboxStyle();

            // WhatsApp style: displays stacked lines inside the notification
            if (count <= 7) {
                for (int i = 0; i < count; i++) {
                    inboxStyle.addLine(arr.getString(i));
                }
            } else {
                int earlier = count - 6;
                inboxStyle.addLine("+ " + earlier + " earlier messages");
                for (int i = count - 6; i < count; i++) {
                    inboxStyle.addLine(arr.getString(i));
                }
            }

            String notifTitle = count > 1 ? (senderName + " (" + count + " messages)") : senderName;
            inboxStyle.setBigContentTitle(notifTitle);
            if (count > 1) {
                inboxStyle.setSummaryText(count + " messages");
            }

            // Clicking notification launches MainActivity with chat details
            int notifId = safeNotifId(chatId);
            String safeSenderName = senderName != null ? senderName : "";

            Intent launchIntent = new Intent(this, MainActivity.class);
            launchIntent.setAction(Intent.ACTION_VIEW);
            launchIntent.setData(Uri.parse("pulse://chat/" + chatType + "/" + chatId + "?senderName=" + Uri.encode(safeSenderName)));
            launchIntent.setPackage(getPackageName());
            launchIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            launchIntent.putExtra("chatId", chatId);
            launchIntent.putExtra("chatType", chatType);
            launchIntent.putExtra("senderName", safeSenderName);
            launchIntent.putExtra("title", notifTitle);
            launchIntent.putExtra("type", "message");

            PendingIntent pendingIntent = PendingIntent.getActivity(
                this,
                notifId,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );

            NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_MESSAGE_ID)
                .setContentTitle(notifTitle)
                .setContentText(body)
                .setStyle(inboxStyle)
                .setSmallIcon(R.drawable.ic_stat_pulse)
                .setColor(0xFF00E5FF)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE);

            Bitmap largeIcon = getNotificationLargeIcon();
            if (largeIcon != null) {
                builder.setLargeIcon(largeIcon);
            }

            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify("chat_" + chatId, notifId, builder.build());
                Log.i(TAG, "Displayed stacked notification for chat: " + chatId + " (count: " + count + ")");
            }
        } catch (Exception e) {
            Log.e(TAG, "Error displaying message notification: " + e.getMessage(), e);
        }
    }

    static long ringTimeLeft(long sentAt, long now) {
        return sentAt <= 0 ? 45000L : Math.max(0L, 45000L - Math.max(0L, now - sentAt));
    }

    private void handleCallNotification(Map<String, String> data, long remaining) {
        try {
            ensureNotificationChannel(this);

            String rawCallerName = data != null ? data.get("callerName") : null;
            String callerName = (rawCallerName != null && !rawCallerName.trim().isEmpty()) ? rawCallerName.trim() : "Someone";
            String rawCallerId = data != null ? data.get("callerId") : null;
            String callerId = (rawCallerId != null) ? rawCallerId.trim() : "";
            String rawCallType = data != null ? data.get("callType") : null;
            String callType = "audio".equalsIgnoreCase(rawCallType) ? "audio" : "video";
            String label = "audio".equals(callType) ? "Voice" : "Video";

            int notifId = safeNotifId("call_" + callerId);

            Intent callIntent = new Intent(this, MainActivity.class);
            callIntent.setAction(Intent.ACTION_VIEW);
            callIntent.setData(Uri.parse("pulse://call/" + Uri.encode(callerId) + "?callType=" + Uri.encode(callType) + "&callerName=" + Uri.encode(callerName)));
            callIntent.setPackage(getPackageName());
            callIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            callIntent.putExtra("callerId", callerId);
            callIntent.putExtra("callerName", callerName);
            callIntent.putExtra("callType", callType);
            callIntent.putExtra("type", "call");

            PendingIntent pi = PendingIntent.getActivity(
                this,
                notifId,
                callIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );

            NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_CALL_ID)
                .setContentTitle("Incoming " + label + " Call")
                .setContentText(callerName + " is calling you")
                .setSmallIcon(R.drawable.ic_stat_pulse)
                .setColor(0xFF00E5FF)
                .setAutoCancel(true)
                .setContentIntent(pi)
                .setFullScreenIntent(pi, true)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setTimeoutAfter(remaining)
                .setDefaults(NotificationCompat.DEFAULT_ALL);

            Bitmap largeIcon = getNotificationLargeIcon();
            if (largeIcon != null) {
                builder.setLargeIcon(largeIcon);
            }

            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(notifId, builder.build());
                Log.i(TAG, "Displayed incoming call notification from: " + callerName);
            }
        } catch (Exception e) {
            Log.e(TAG, "Error displaying call notification: " + e.getMessage(), e);
        }
    }

    private Bitmap getNotificationLargeIcon() {
        if (cachedCircularLargeIcon != null && !cachedCircularLargeIcon.isRecycled()) {
            return cachedCircularLargeIcon;
        }
        synchronized (PulseFirebaseMessagingService.class) {
            if (cachedCircularLargeIcon != null && !cachedCircularLargeIcon.isRecycled()) {
                return cachedCircularLargeIcon;
            }
            try {
                Bitmap bmp = BitmapFactory.decodeResource(getResources(), R.drawable.ic_notification_large);
                if (bmp != null) {
                    cachedCircularLargeIcon = getCircularBitmap(bmp);
                    return cachedCircularLargeIcon;
                }
            } catch (Throwable t) {
                Log.w(TAG, "Failed to decode ic_notification_large: " + t.getMessage());
            }

            try {
                Drawable drawable = ContextCompat.getDrawable(this, R.mipmap.ic_launcher_round);
                if (drawable == null) {
                    drawable = ContextCompat.getDrawable(this, R.mipmap.ic_launcher);
                }
                if (drawable == null) {
                    drawable = getPackageManager().getApplicationIcon(getPackageName());
                }
                if (drawable instanceof BitmapDrawable) {
                    cachedCircularLargeIcon = getCircularBitmap(((BitmapDrawable) drawable).getBitmap());
                    return cachedCircularLargeIcon;
                }
                if (drawable != null) {
                    int width = drawable.getIntrinsicWidth() > 0 ? drawable.getIntrinsicWidth() : 192;
                    int height = drawable.getIntrinsicHeight() > 0 ? drawable.getIntrinsicHeight() : 192;
                    Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
                    Canvas canvas = new Canvas(bitmap);
                    drawable.setBounds(0, 0, canvas.getWidth(), canvas.getHeight());
                    drawable.draw(canvas);
                    cachedCircularLargeIcon = getCircularBitmap(bitmap);
                    return cachedCircularLargeIcon;
                }
            } catch (Throwable t) {
                Log.w(TAG, "Failed to load notification large icon: " + t.getMessage());
            }
            return null;
        }
    }

    private Bitmap getCircularBitmap(Bitmap bitmap) {
        if (bitmap == null) return null;
        try {
            int width = bitmap.getWidth();
            int height = bitmap.getHeight();
            int diameter = Math.min(width, height);

            Bitmap output = Bitmap.createBitmap(diameter, diameter, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(output);

            final Paint paint = new Paint();
            final Rect srcRect = new Rect((width - diameter) / 2, (height - diameter) / 2, (width + diameter) / 2, (height + diameter) / 2);
            final Rect destRect = new Rect(0, 0, diameter, diameter);

            paint.setAntiAlias(true);
            paint.setFilterBitmap(true);
            paint.setDither(true);
            canvas.drawARGB(0, 0, 0, 0);
            canvas.drawCircle(diameter / 2f, diameter / 2f, diameter / 2f, paint);
            paint.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SRC_IN));
            canvas.drawBitmap(bitmap, srcRect, destRect, paint);

            return output;
        } catch (Throwable t) {
            Log.w(TAG, "Failed to mask circular icon: " + t.getMessage());
            return bitmap;
        }
    }
}

