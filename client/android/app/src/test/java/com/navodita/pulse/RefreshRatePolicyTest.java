package com.navodita.pulse;

import static org.junit.Assert.assertEquals;
import org.junit.Test;

public class RefreshRatePolicyTest {
    @Test public void prefers120EvenWithFasterModes() {
        assertEquals(120f, RefreshRatePolicy.choose(60f, 144f, 120f, 90f), 0f);
        assertEquals(119.88f, RefreshRatePolicy.choose(119.88f, 90f, 60f), 0f);
    }

    @Test public void prefersReachableRatesWithoutDroppingAnActiveFastMode() {
        float[] panel = { 60f, 90f, 120f };
        assertEquals(90f, RefreshRatePolicy.chooseSeamless(60f, new float[]{90f}, panel), 0f);
        assertEquals(120f, RefreshRatePolicy.chooseSeamless(120f, new float[]{60f, 90f}, panel), 0f);
        assertEquals(120f, RefreshRatePolicy.chooseSeamless(60f, new float[]{90f, 120f}, panel), 0f);
        assertEquals(120f, RefreshRatePolicy.chooseSeamless(60f, new float[0], panel), 0f);
    }

    @Test public void usesAnAvailableFastModeOrLeavesSystemDefault() {
        assertEquals(90f, RefreshRatePolicy.choose(60f, 90f), 0f);
        assertEquals(144f, RefreshRatePolicy.choose(60f, 144f), 0f);
        assertEquals(0f, RefreshRatePolicy.choose(59.94f, 60f), 0f);
        assertEquals(0f, RefreshRatePolicy.choose(), 0f);
    }
}
