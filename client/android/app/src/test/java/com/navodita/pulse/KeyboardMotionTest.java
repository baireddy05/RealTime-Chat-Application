package com.navodita.pulse;

import static org.junit.Assert.*;
import org.junit.Test;

public class KeyboardMotionTest {
    @Test public void interruptedOpenCannotCompleteOverNewerDismissal() {
        KeyboardMotion motion = new KeyboardMotion();
        Object open = new Object(), close = new Object();
        motion.apply(60, 0);
        motion.prepare(open);
        motion.apply(60, 900);
        assertEquals(60, motion.inset());
        motion.progress(60, 540);
        motion.prepare(close);
        motion.apply(60, 0);
        assertFalse(motion.end(open));
        assertEquals(540, motion.inset());
        motion.progress(60, 410);
        assertEquals(410, motion.inset());
        assertTrue(motion.end(close));
        assertEquals(60, motion.inset());
        motion.progress(60, 800);
        assertEquals(60, motion.inset());
    }

    @Test public void noKeyboardOverlapKeepsNavigationInsetAndSmallWindowsStayValid() {
        KeyboardMotion motion = new KeyboardMotion();
        motion.apply(96, 0);
        assertEquals(1104, motion.bottom(1200, 0));
        motion.apply(96, 920);
        assertEquals(280, motion.bottom(1200, 0));
        assertEquals(41, motion.bottom(600, 40));
        motion.apply(0, 0);
        assertEquals(1200, motion.bottom(1200, 0));
    }

    @Test public void usesDeliveredPixelsAtAnyRefreshRateAndFinishesAtTarget() {
        for (int hz : new int[]{60, 90, 120, 144}) {
            KeyboardMotion motion = new KeyboardMotion();
            Object opening = new Object();
            motion.prepare(opening);
            motion.apply(0, 1000);
            for (int frame = 0; frame < hz; frame++) {
                int px = (int) Math.round(1000 * Math.sin(Math.PI * frame / (2 * hz)));
                motion.progress(0, px);
                assertEquals(2000 - px, motion.bottom(2000, 0));
            }
            assertTrue(motion.end(opening));
            assertFalse(motion.animating());
            assertEquals(1000, motion.bottom(2000, 0));
        }
    }
}
