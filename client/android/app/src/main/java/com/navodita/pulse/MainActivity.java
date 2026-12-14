package com.navodita.pulse;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.Display;
import android.view.WindowManager;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    public static volatile boolean isAppInForeground = false;
    public static volatile String activeChatId = null;
    private Boolean lastDispatchedImeOpen;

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
        getWindow().setStatusBarColor(android.graphics.Color.TRANSPARENT);
        getWindow().setNavigationBarColor(android.graphics.Color.TRANSPARENT);
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
            getWindow().setStatusBarContrastEnforced(false);
            getWindow().setNavigationBarContrastEnforced(false);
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

            webView.post(() -> {
                try {
                    android.view.View parent = (android.view.View) webView.getParent();
                    if (parent != null) {
                        final float density = Math.max(1f, getResources().getDisplayMetrics().density);
                        ViewCompat.setOnApplyWindowInsetsListener(parent, (v, insets) -> {
                            v.setPadding(0, 0, 0, 0);
                            boolean imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime());
                            int imeBottomPx = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
                            int imeCssPx = imeVisible ? Math.max(0, Math.round(imeBottomPx / density)) : 0;
                            dispatchImeState(webView, imeVisible, imeCssPx);
                            return insets;
                        });
                        webView.requestApplyInsets();
                    }
                } catch (Exception ignored) {}
            });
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
        String chatId = intent.getStringExtra("chatId");
        String chatType = intent.getStringExtra("chatType");
        String senderName = intent.getStringExtra("senderName");

        // Inspect Uri data if passed like pulse://chat/user/123?senderName=rithwik or pulse://call/123
        Uri data = intent.getData();
        if (data != null && "pulse".equals(data.getScheme())) {
            java.util.List<String> segments = data.getPathSegments();
            String host = data.getHost();
            if ("chat".equals(host) && segments != null && segments.size() >= 2) {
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
        super.onPause();
        isAppInForeground = false;
        try {
            getSharedPreferences("pulse_active_chat", android.content.Context.MODE_PRIVATE)
                .edit()
                .putBoolean("is_foreground", false)
                .apply();
        } catch (Exception ignored) {}
    }

    private void requestSmoothRefreshRate() {
        Display display = android.os.Build.VERSION.SDK_INT >= 30
            ? getDisplay() : getWindowManager().getDefaultDisplay();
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
        float preferred = RefreshRatePolicy.choose(rates);
        // Adaptive refresh rate devices also take votes from individual views.
        if (android.os.Build.VERSION.SDK_INT >= 35 && getBridge() != null) {
            android.webkit.WebView webView = getBridge().getWebView();
            if (webView != null && preferred > 0f) webView.setRequestedFrameRate(preferred);
        }
        WindowManager.LayoutParams attrs = getWindow().getAttributes();
        if (attrs.preferredRefreshRate != preferred) {
            attrs.preferredRefreshRate = preferred;
            getWindow().setAttributes(attrs);
        }
    }

    // Android owns the animation. The WebView only needs visibility changes.
    private void dispatchImeState(android.webkit.WebView webView, boolean open, int heightCssPx) {
        if (lastDispatchedImeOpen != null && open == lastDispatchedImeOpen) return;
        lastDispatchedImeOpen = open;
        final String js = "(function(){window.__PULSE_NATIVE_IME__=true;" +
            "var d={open:" + open + ",height:" + heightCssPx + ",animating:false};" +
            "window.__PULSE_IME__=d;" +
            "window.dispatchEvent(new CustomEvent('pulse:ime',{detail:d}));})();";
        runOnUiThread(() -> {
            try {
                webView.evaluateJavascript(js, null);
            } catch (Exception ignored) {}
        });
    }

    @Override
    public void onDestroy() {
        stopService(new Intent(this, PulseCallService.class));
        super.onDestroy();
        isAppInForeground = false;
        activeChatId = null;
    }
}
