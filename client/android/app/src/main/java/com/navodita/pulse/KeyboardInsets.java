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

/** Keep the top of Capacitor's WebView stationary throughout an IME transition. */
@RequiresApi(30)
final class KeyboardInsets extends WindowInsetsAnimation.Callback {
    private static final int IME = WindowInsets.Type.ime();
    private static final int BARS = WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout();
    private final KeyboardMotion motion = new KeyboardMotion();
    private final View web;
    private final ViewGroup host;
    private final boolean webSafeAreas;
    private WindowInsetsAnimation awaitingStart;
    private float previousRate;

    static void install(Window window, View web) {
        if (!(web.getParent() instanceof ViewGroup host)) return;
        final View decor = window.getDecorView();
        final KeyboardInsets keyboard = new KeyboardInsets(web, host);
        // Replace SystemBars' final-height decor padding. Keeping that listener
        // would shrink the host before the first progress frame.
        decor.setOnApplyWindowInsetsListener(keyboard::apply);
        decor.setWindowInsetsAnimationCallback(keyboard);
        decor.requestApplyInsets();
    }

    private KeyboardInsets(View web, ViewGroup host) {
        super(DISPATCH_MODE_STOP);
        this.web = web;
        this.host = host;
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
        return bounds;
    }

    @Override public WindowInsets onProgress(WindowInsets insets, List<WindowInsetsAnimation> animations) {
        if (!motion.animating()) return insets;
        motion.progress(insets.getInsets(BARS).bottom, insets.getInsets(IME).bottom);
        // Follow the actual system position, including interactive back and
        // reversals. No bridge calls, timers or parent layout requests here.
        positionWebView();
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
            int bottom = motion.bottom(host.getHeight(), web.getTop());
            if (web.getBottom() != bottom) web.setBottom(bottom);
        }
    }
}
