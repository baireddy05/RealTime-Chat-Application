package com.navodita.pulse;

import android.content.Intent;
import android.hardware.display.DisplayManager;
import android.net.Uri;
import android.os.Bundle;
import android.view.Display;
import android.view.WindowManager;
import androidx.core.view.WindowCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    // The display can change while resumed (foldables, external displays,
    // resolution changes). Never poll the display from a scroll or key event.
    private final DisplayManager.DisplayListener displayListener = new DisplayManager.DisplayListener() {
        @Override public void onDisplayAdded(int id) {}
        @Override public void onDisplayRemoved(int id) {}
        @Override public void onDisplayChanged(int id) {
            Display display = getWindow().getDecorView().getDisplay();
            if (display != null && display.getDisplayId() == id) requestSmoothRefreshRate();
        }
    };

    public static volatile boolean isAppInForeground = false;
    public static volatile String activeChatId = null;
    // The plugin thread updates this for this activity's WebView only.
    volatile boolean inboxSearchFocused;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Register custom native plugins
        registerPlugin(PulseNativePlugin.class);
        PulseFirebaseMessagingService.ensureNotificationChannel(this);

        super.onCreate(savedInstanceState);

        // Cancel and delete any legacy foreground keepalive notification (ID 9999)
        try {
            android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService(android.content.Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(9999);
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                    nm.deleteNotificationChannel("pulse_bg_keepalive");
                }
            }
        } catch (Exception ignored) {}

        // Enable true edge-to-edge layout so webview extends behind translucent/transparent system bars
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (android.os.Build.VERSION.SDK_INT < 35) {
            applyLegacySystemBarColors();
        }
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q && android.os.Build.VERSION.SDK_INT < 35) {
            applyLegacyContrastFlags();
        }

        // Configure WebRTC & permissions on the WebView
        if (getBridge() != null && getBridge().getWebView() != null) {
            android.webkit.WebView webView = getBridge().getWebView();
            webView.getSettings().setMediaPlaybackRequiresUserGesture(false);
            webView.setWebChromeClient(new PulseWebChromeClient(getBridge()));
            webView.setLayerType(android.view.View.LAYER_TYPE_NONE, null);
            webView.setOverScrollMode(android.view.View.OVER_SCROLL_NEVER);
            webView.setVerticalScrollBarEnabled(false);
            webView.setHorizontalScrollBarEnabled(false);

            webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
                if (url == null || url.isEmpty() || url.startsWith("blob:") || url.startsWith("data:")) {
                    return;
                }
                try {
                    android.app.DownloadManager.Request req = new android.app.DownloadManager.Request(Uri.parse(url));
                    if (mimetype != null && !mimetype.isEmpty()) {
                        req.setMimeType(mimetype);
                    }
                    String cookies = android.webkit.CookieManager.getInstance().getCookie(url);
                    if (cookies != null && !cookies.isEmpty()) {
                        req.addRequestHeader("cookie", cookies);
                    }
                    if (userAgent != null && !userAgent.isEmpty()) {
                        req.addRequestHeader("User-Agent", userAgent);
                    }
                    req.setDescription("Downloading file...");
                    String filename = android.webkit.URLUtil.guessFileName(url, contentDisposition, mimetype);
                    req.setTitle(filename);
                    req.setNotificationVisibility(android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    req.setDestinationInExternalPublicDir(android.os.Environment.DIRECTORY_DOWNLOADS, filename);
                    android.app.DownloadManager dm = (android.app.DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                    if (dm != null) {
                        dm.enqueue(req);
                        android.widget.Toast.makeText(getApplicationContext(), "Downloading " + filename + "...", android.widget.Toast.LENGTH_SHORT).show();
                    }
                } catch (Exception e) {
                    try {
                        Intent i = new Intent(Intent.ACTION_VIEW);
                        i.setData(Uri.parse(url));
                        startActivity(i);
                    } catch (Exception ignored) {}
                }
            });

            // API 30 introduced real, interruptible IME animation insets.
            // Older releases keep Capacitor's adjustResize handling.
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                KeyboardInsets.install(getWindow(), webView, () -> inboxSearchFocused);
            }
        }

        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        String type = intent.getStringExtra("type");
        String settingsTab = intent.getStringExtra("settingsTab");
        String chatId = intent.getStringExtra("chatId");
        String chatType = intent.getStringExtra("chatType");
        String senderName = intent.getStringExtra("senderName");

        // Inspect Uri data if passed like pulse://settings/updates, pulse://chat/user/123, or pulse://call/123
        Uri data = intent.getData();
        if (data != null && "pulse".equals(data.getScheme())) {
            java.util.List<String> segments = data.getPathSegments();
            String host = data.getHost();
            if ("settings".equals(host)) {
                settingsTab = (segments != null && !segments.isEmpty() && !segments.get(0).isEmpty())
                    ? segments.get(0)
                    : "updates";
                type = "update";
            } else if ("chat".equals(host) && segments != null && segments.size() >= 2) {
                chatType = segments.get(0);
                chatId = segments.get(1);
                String qSender = data.getQueryParameter("senderName");
                if (qSender != null && !qSender.isEmpty()) {
                    senderName = qSender;
                }
            } else if ("call".equals(host) && !segments.isEmpty()) {
                chatType = "user";
                chatId = segments.get(0);
                senderName = data.getQueryParameter("callerName");
            }
        }

        if ("update".equals(type) || (settingsTab != null && !settingsTab.isEmpty())
                || PulseFirebaseMessagingService.UPDATE_NOTIF_TAG.equals(chatId) || "system".equals(chatType)) {
            String targetTab = (settingsTab != null && !settingsTab.isEmpty()) ? settingsTab : "updates";
            PulseNativePlugin.queueSettingsTab(targetTab);
            intent.removeExtra("type");
            intent.removeExtra("settingsTab");
            intent.removeExtra("chatId");
            intent.removeExtra("chatType");
            intent.removeExtra("senderName");
            intent.setData(null);

            PulseFirebaseMessagingService.cancelUpdateNotification(this);
            if (getBridge() != null) getBridge().triggerWindowJSEvent("pulse:pending-settings");
            return;
        }

        String callerId = intent.getStringExtra("callerId");
        if (callerId != null && !callerId.isEmpty()) {
            chatId = callerId;
            chatType = "user";
            senderName = intent.getStringExtra("callerName");
        }
        if (chatId == null || chatId.isEmpty() || "default".equals(chatId)) return;

        PulseNativePlugin.queueChat(chatId, chatType, senderName);
        intent.removeExtra("chatId");
        intent.removeExtra("callerId");
        intent.removeExtra("callType");
        intent.removeExtra("chatType");
        intent.removeExtra("senderName");
        intent.removeExtra("callerName");
        intent.removeExtra("type");
        intent.setData(null);

        PulseFirebaseMessagingService.clearStackForChat(this, chatId);
        // A cold start drains this same queue when the authenticated view mounts.
        if (getBridge() != null) getBridge().triggerWindowJSEvent("pulse:pending-chat");
    }

    @Override
    public void onResume() {
        super.onResume();
        getSystemService(DisplayManager.class).registerDisplayListener(displayListener, null);
        requestSmoothRefreshRate();
        isAppInForeground = true;
        try {
            getSharedPreferences("pulse_active_chat", android.content.Context.MODE_PRIVATE)
                .edit()
                .putBoolean("is_foreground", true)
                .apply();
        } catch (Exception ignored) {}
    }

    @Override
    public void onPause() {
        getSystemService(DisplayManager.class).unregisterDisplayListener(displayListener);
        super.onPause();
        isAppInForeground = false;
        try {
            getSharedPreferences("pulse_active_chat", android.content.Context.MODE_PRIVATE)
                .edit()
                .putBoolean("is_foreground", false)
                .apply();
        } catch (Exception ignored) {}
    }

    @SuppressWarnings("deprecation")
    private void applyLegacyContrastFlags() {
        getWindow().setStatusBarContrastEnforced(false);
        getWindow().setNavigationBarContrastEnforced(false);
    }

    @SuppressWarnings("deprecation")
    private void applyLegacySystemBarColors() {
        getWindow().setStatusBarColor(android.graphics.Color.TRANSPARENT);
        getWindow().setNavigationBarColor(android.graphics.Color.TRANSPARENT);
    }

    @SuppressWarnings("deprecation")
    private Display getLegacyDefaultDisplay() {
        return getWindowManager().getDefaultDisplay();
    }

    private void requestSmoothRefreshRate() {
        Display display = android.os.Build.VERSION.SDK_INT >= 30
            ? getDisplay() : getLegacyDefaultDisplay();
        if (display == null) return;
        Display.Mode current = display.getMode();
        Display.Mode[] modes = display.getSupportedModes();
        float[] rates = new float[modes.length];
        for (int i = 0; i < modes.length; i++) {
            Display.Mode mode = modes[i];
            if (mode.getPhysicalWidth() == current.getPhysicalWidth()
                    && mode.getPhysicalHeight() == current.getPhysicalHeight()) {
                rates[i] = mode.getRefreshRate();
            }
        }
        float preferred = android.os.Build.VERSION.SDK_INT >= 31
            ? RefreshRatePolicy.chooseSeamless(current.getRefreshRate(), current.getAlternativeRefreshRates(), rates)
            : RefreshRatePolicy.choose(rates);
        // Adaptive refresh rate devices also take votes from individual views.
        if (android.os.Build.VERSION.SDK_INT >= 35 && getBridge() != null) {
            android.webkit.WebView webView = getBridge().getWebView();
            // Some adaptive panels expose only a base mode. Let Android
            // choose its high category for changing WebView content there.
            float vote = preferred > 0f ? preferred : android.view.View.REQUESTED_FRAME_RATE_CATEGORY_HIGH;
            if (webView != null && webView.getRequestedFrameRate() != vote) {
                webView.setRequestedFrameRate(vote);
            }
        }
        WindowManager.LayoutParams attrs = getWindow().getAttributes();
        if (attrs.preferredRefreshRate != preferred) {
            attrs.preferredRefreshRate = preferred;
            getWindow().setAttributes(attrs);
        }
    }

    @Override
    public void onDestroy() {
        stopService(new Intent(this, PulseCallService.class));
        super.onDestroy();
        isAppInForeground = false;
        activeChatId = null;
    }
}
