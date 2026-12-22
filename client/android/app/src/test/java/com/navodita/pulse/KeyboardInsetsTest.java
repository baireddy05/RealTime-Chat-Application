package com.navodita.pulse;

import static org.junit.Assert.*;

import android.app.Activity;
import android.graphics.Insets;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsAnimation;
import androidx.coordinatorlayout.widget.CoordinatorLayout;
import java.util.Collections;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, manifest = Config.NONE)
public class KeyboardInsetsTest {
    private static final int IME = WindowInsets.Type.ime();
    private static final int NAV = WindowInsets.Type.navigationBars();
    private View decor;
    private CoordinatorLayout host;
    private View web;
    private int sizeChanges;
    private boolean inboxSearchFocused;

    private static WindowInsets insets(int keyboard) {
        return new WindowInsets.Builder()
            .setInsets(NAV, Insets.of(0, 0, 0, 72))
            .setVisible(NAV, true)
            .setInsets(IME, Insets.of(0, 0, 0, keyboard))
            .setVisible(IME, keyboard > 0)
            .build();
    }

    private void layoutHost() {
        host.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(2200, View.MeasureSpec.EXACTLY));
        host.layout(0, 0, 1080, 2200);
    }

    @Before public void install() {
        Activity activity = Robolectric.buildActivity(Activity.class).create().get();
        decor = activity.getWindow().getDecorView();
        host = new CoordinatorLayout(activity);
        // Exercise Android layout with a MATCH_PARENT child. Robolectric's
        // WebView shadow does not implement Chromium's bounds handling.
        web = new View(activity) {
            @Override protected void onSizeChanged(int w, int h, int oldw, int oldh) {
                super.onSizeChanged(w, h, oldw, oldh);
                if (h != oldh) sizeChanges++;
            }
        };
        host.addView(web, -1, -1);
        KeyboardInsets.install(activity.getWindow(), web, () -> inboxSearchFocused);
        decor.dispatchApplyWindowInsets(insets(0));
        layoutHost();
    }

    @Test public void timedChatTransitionsResizeChromiumOnlyOncePerDirection() {
        MainActivity.activeChatId = "chat";
        try {
            assertSingleResize();
        } finally {
            MainActivity.activeChatId = null;
        }
    }

    @Test public void inboxSearchOptsInWithoutChangingChatOrOtherInputs() {
        inboxSearchFocused = true;
        assertSingleResize();
        assertNull(MainActivity.activeChatId);
        inboxSearchFocused = false;
        WindowInsetsAnimation show = new WindowInsetsAnimation(IME, null, 250);
        decor.dispatchWindowInsetsAnimationPrepare(show);
        decor.dispatchApplyWindowInsets(insets(900));
        decor.dispatchWindowInsetsAnimationStart(show, new WindowInsetsAnimation.Bounds(
            Insets.NONE, Insets.of(0, 0, 0, 900)));
        decor.dispatchWindowInsetsAnimationProgress(insets(450), Collections.singletonList(show));
        assertEquals(1750, web.getBottom());
        decor.dispatchWindowInsetsAnimationEnd(show);
    }

    private void assertSingleResize() {
        for (int target : new int[]{900, 0}) {
            sizeChanges = 0;
            WindowInsetsAnimation animation = new WindowInsetsAnimation(IME, null, 250);
            decor.dispatchWindowInsetsAnimationPrepare(animation);
            decor.dispatchApplyWindowInsets(insets(target));
            decor.dispatchWindowInsetsAnimationStart(animation, new WindowInsetsAnimation.Bounds(
                Insets.NONE, Insets.of(0, 0, 0, 900)));
            for (int i = 1; i <= 30; i++) {
                int px = target == 0 ? 900 - 30 * i : 30 * i;
                decor.dispatchWindowInsetsAnimationProgress(insets(px), Collections.singletonList(animation));
                assertEquals(0, web.getTop());
                assertEquals(0f, web.getTranslationY(), 0f);
            }
            decor.dispatchWindowInsetsAnimationEnd(animation);
            layoutHost();
            assertEquals(2200 - Math.max(72, target), web.getBottom());
            assertEquals(1, sizeChanges);
        }
    }

    @Test public void interactiveInsetsKeepHeaderFixedAcrossBothDirections() {
        assertEquals(2128, web.getBottom());
        assertFalse(host.getClipToPadding());
        for (int direction : new int[]{1, -1}) {
            WindowInsetsAnimation animation = new WindowInsetsAnimation(IME, null, -1);
            decor.dispatchWindowInsetsAnimationPrepare(animation);
            int start = web.getBottom();
            int target = direction == 1 ? 900 : 0;
            WindowInsets forwarded = decor.dispatchApplyWindowInsets(insets(target));
            assertEquals(0, forwarded.getInsets(IME).bottom);
            assertEquals(start, web.getBottom());
            decor.dispatchWindowInsetsAnimationStart(animation, new WindowInsetsAnimation.Bounds(
                Insets.NONE, Insets.of(0, 0, 0, 900)));
            // 30 delivered positions in a quarter second at 120 Hz.
            for (int frame = 1; frame <= 30; frame++) {
                int px = direction == 1 ? frame * 30 : 900 - frame * 30;
                decor.dispatchWindowInsetsAnimationProgress(insets(px), Collections.singletonList(animation));
                assertEquals(2200 - Math.max(72, px), web.getBottom());
                assertEquals(0, web.getTop());
                assertEquals(0f, web.getTranslationY(), 0f);
                assertFalse(host.isLayoutRequested());
            }
            decor.dispatchWindowInsetsAnimationEnd(animation);
            layoutHost();
            assertEquals(2200 - Math.max(72, target), web.getBottom());
        }
    }

    @Test public void reopeningDuringDismissalKeepsExpandedSurfaceUntilSettled() {
        MainActivity.activeChatId = "chat";
        try {
            decor.dispatchApplyWindowInsets(insets(900));
            layoutHost();
            WindowInsetsAnimation hide = new WindowInsetsAnimation(IME, null, 250);
            WindowInsetsAnimation show = new WindowInsetsAnimation(IME, null, 250);
            WindowInsetsAnimation.Bounds range = new WindowInsetsAnimation.Bounds(
                Insets.NONE, Insets.of(0, 0, 0, 900));
            decor.dispatchWindowInsetsAnimationPrepare(hide);
            decor.dispatchApplyWindowInsets(insets(0));
            decor.dispatchWindowInsetsAnimationStart(hide, range);
            decor.dispatchWindowInsetsAnimationProgress(insets(450), Collections.singletonList(hide));
            assertEquals(2128, web.getBottom());
            decor.dispatchWindowInsetsAnimationPrepare(show);
            decor.dispatchApplyWindowInsets(insets(900));
            decor.dispatchWindowInsetsAnimationStart(show, range);
            decor.dispatchWindowInsetsAnimationEnd(hide);
            assertEquals(2128, web.getBottom());
            decor.dispatchWindowInsetsAnimationEnd(show);
            layoutHost();
            assertEquals(1300, web.getBottom());
        } finally {
            MainActivity.activeChatId = null;
        }
    }

    @Test public void timelinePreservesAndroidDurationAndEasing() throws Exception {
        WindowInsetsAnimation animation = new WindowInsetsAnimation(IME, t -> t * t, 275);
        org.json.JSONObject event = new org.json.JSONObject(KeyboardInsets.timeline(animation, 2128, 1300));
        assertEquals(275, event.getInt("duration"));
        assertEquals(2128, event.getInt("from"));
        assertEquals(1300, event.getInt("to"));
        org.json.JSONArray curve = event.getJSONArray("curve");
        assertEquals(0.0, curve.getDouble(0), 0.0);
        assertEquals(0.25, curve.getDouble(curve.length() / 2), 0.001);
        assertEquals(1.0, curve.getDouble(curve.length() - 1), 0.0);
    }

    @Test public void acceptsInstantInsetsAndKeyboardHeightChanges() {
        for (int px : new int[]{850, 1000, 650, 0, 0}) {
            decor.dispatchApplyWindowInsets(insets(px));
            layoutHost();
            assertEquals(2200 - Math.max(px, 72), web.getBottom());
        }
    }
}
