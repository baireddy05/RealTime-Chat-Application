package com.navodita.pulse;

import android.content.pm.PackageInfo;
import android.graphics.Insets;
import android.os.Build;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsAnimation;
import android.webkit.WebView;
import androidx.annotation.RequiresApi;
import java.util.List;
import java.util.function.BooleanSupplier;

/** Keep the top of Capacitor's WebView stationary throughout an IME transition. */
@RequiresApi(30)
final class KeyboardInsets extends WindowInsetsAnimation.Callback {
    private static final int IME = WindowInsets.Type.ime();
    private static final int BARS = WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout();
    private final KeyboardMotion motion = new KeyboardMotion();
    private final View web;
    private final ViewGroup host;
    private final boolean webSafeAreas;
    private final BooleanSupplier inboxSearchFocused;
    private WindowInsetsAnimation awaitingStart;
    private float previousRate;
    private boolean timedMotion;
    private int expandedInset;
    private int destination;
    private boolean replacingMotion;

    static void install(Window window, View web, BooleanSupplier inboxSearchFocused) {
        if (!(web.getParent() instanceof ViewGroup host)) return;
        final View decor = window.getDecorView();
        final KeyboardInsets keyboard = new KeyboardInsets(web, host, inboxSearchFocused);
        // Replace SystemBars' final-height decor padding. Keeping that listener
        // would shrink the host before the first progress frame.
        decor.setOnApplyWindowInsetsListener(keyboard::apply);
        decor.setWindowInsetsAnimationCallback(keyboard);
        decor.requestApplyInsets();
    }

    private KeyboardInsets(View web, ViewGroup host, BooleanSupplier inboxSearchFocused) {
        super(DISPATCH_MODE_STOP);
        this.web = web;
        this.host = host;
        this.inboxSearchFocused = inboxSearchFocused;
        // On dismissal the child grows into the old keyboard padding before
        // the final layout. Clipping there would hide the entire close motion.
        host.setClipToPadding(false);
        web.addOnLayoutChangeListener((v, l, t, r, b, oldL, oldT, oldR, oldB) -> {
            if (motion.animating()) positionWebView();
        });
        PackageInfo info = WebView.getCurrentWebViewPackage();
        int major = 0;
        if (info != null && info.versionName != null) {
            try {
                major = Integer.parseInt(info.versionName.split("\\.", 2)[0]);
            } catch (NumberFormatException ignored) { /* Native safe areas below. */ }
        }
        webSafeAreas = major >= 144;
    }

    private WindowInsets apply(View decor, WindowInsets insets) {
        Insets bars = insets.getInsets(BARS);
        motion.apply(bars.bottom, insets.getInsets(IME).bottom);
        // Older WebViews don't expose reliable CSS safe areas outside
        // fullscreen. Preserve the edge-to-edge top and sides on modern ones.
        Insets padding = webSafeAreas ? Insets.NONE : bars;
        decor.setPadding(padding.left, padding.top, padding.right, 0);
        if (!motion.animating()) settle();

        // The host owns the bottom edge. Do not let Chromium also subtract
        // the IME from its visual viewport or pan the focused field twice.
        WindowInsets.Builder result = new WindowInsets.Builder(insets)
            .setInsets(IME, Insets.NONE).setVisible(IME, false);
        if (webSafeAreas) {
            Insets nav = insets.getInsets(WindowInsets.Type.navigationBars());
            result.setInsets(WindowInsets.Type.navigationBars(), Insets.of(nav.left, nav.top, nav.right, 0));
        } else {
            result.setInsets(BARS, Insets.NONE);
        }
        return result.build();
    }

    @Override public void onPrepare(WindowInsetsAnimation animation) {
        if ((animation.getTypeMask() & IME) == 0) return;
        if (Build.VERSION.SDK_INT >= 35 && !motion.animating()) {
            previousRate = host.getRequestedFrameRate();
            host.setRequestedFrameRate(View.REQUESTED_FRAME_RATE_CATEGORY_HIGH);
        }
        // A reversal can start before the previous host padding commits.
        // Retain the existing surface and replace its transform atomically.
        replacingMotion |= timedMotion;
        expandedInset = Math.max(0, host.getHeight() - web.getBottom());
        timedMotion = false;
        motion.prepare(animation);
        if (Build.VERSION.SDK_INT == 30) {
            // Android 11 omits onEnd when cancelled before the first draw.
            // Check after the next traversal, without driving the animation.
            awaitingStart = animation;
            web.postOnAnimation(() -> web.post(() -> {
                if (awaitingStart == animation) onEnd(animation);
            }));
        }
    }

    @Override public WindowInsetsAnimation.Bounds onStart(WindowInsetsAnimation animation,
                                                          WindowInsetsAnimation.Bounds bounds) {
        if (awaitingStart == animation) awaitingStart = null;
        // Keep the WebView at the larger endpoint while the keyboard covers
        // the unused pixels. Expand once on close, shrink once after open.
        // A user-controlled animation has no timeline; follow its pixels.
        if (!motion.owns(animation)) return bounds;
        // Only screens that follow the supplied timeline can stay expanded.
        // Other forms still need their focused input kept above the IME.
        if ((MainActivity.activeChatId != null || inboxSearchFocused.getAsBoolean()) &&
                animation.getDurationMillis() > 0 && host.getHeight() > 0) {
            int available = host.getHeight() - web.getTop();
            int from = Math.max(1, available - motion.inset());
            destination = motion.targetInset();
            int to = Math.max(1, available - destination);
            if (from != to) {
                timedMotion = true;
                expandedInset = Math.min(expandedInset, destination);
                dispatchMotion(timeline(animation, from, to));
                positionWebView();
            }
        }
        if (replacingMotion && !timedMotion) dispatchMotion("{cancel:true}");
        replacingMotion = false;
        return bounds;
    }

    // Sample Android's easing curve once. Chromium interpolates on the
    // compositor at the display rate without a JS call per IME frame.
    static String timeline(WindowInsetsAnimation animation, int from, int to) {
        StringBuilder curve = new StringBuilder();
        android.view.animation.Interpolator easing = animation.getInterpolator();
        for (int i = 0; i <= 24; i++) {
            float t = i / 24f;
            if (i > 0) curve.append(',');
            curve.append(easing == null ? t : easing.getInterpolation(t));
        }
        return "{from:" + from + ",to:" + to + ",duration:" + animation.getDurationMillis()
            + ",started:" + System.currentTimeMillis() + ",curve:[" + curve + "]}";
    }

    private void dispatchMotion(String data) {
        if (web instanceof WebView browser) {
            browser.evaluateJavascript("window.dispatchEvent(new CustomEvent('pulse:keyboard-motion',{detail:"
                + data + "}))", null);
        }
    }

    @Override public WindowInsets onProgress(WindowInsets insets, List<WindowInsetsAnimation> animations) {
        if (!motion.animating()) return insets;
        motion.progress(insets.getInsets(BARS).bottom, insets.getInsets(IME).bottom);
        if (!timedMotion) positionWebView();
        return insets;
    }

    @Override public void onEnd(WindowInsetsAnimation animation) {
        if (!motion.end(animation)) return;
        awaitingStart = null;
        if (Build.VERSION.SDK_INT >= 35) host.setRequestedFrameRate(previousRate);
        // On cancellation the actual final visibility may differ from the
        // initial target. Always reconcile with the window before settling.
        WindowInsets actual = web.getRootWindowInsets();
        if (actual != null) motion.apply(actual.getInsets(BARS).bottom, actual.getInsets(IME).bottom);
        if (replacingMotion || (timedMotion && motion.inset() != destination)) dispatchMotion("{cancel:true}");
        replacingMotion = false;
        timedMotion = false;
        settle();
    }

    private void settle() {
        if (host.getPaddingBottom() != motion.inset()) {
            host.setPadding(host.getPaddingLeft(), host.getPaddingTop(), host.getPaddingRight(), motion.inset());
        }
        // A cancelled animation can end at the original padding, in which
        // case setPadding won't schedule another layout.
        positionWebView();
    }

    private void positionWebView() {
        if (host.getHeight() > 0) {
            int bottom = timedMotion
                ? Math.max(web.getTop() + 1, host.getHeight() - expandedInset)
                : motion.bottom(host.getHeight(), web.getTop());
            if (web.getBottom() != bottom) web.setBottom(bottom);
        }
    }
}
