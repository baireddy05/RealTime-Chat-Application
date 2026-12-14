package com.navodita.pulse;

final class RefreshRatePolicy {
    private RefreshRatePolicy() {}

    // Keep the actual supported rate (including 119.88 Hz) on older Android.
    // Zero leaves ordinary 60 Hz panels under the system's default policy.
    static float choose(float... rates) {
        float best = 0f;
        for (float rate : rates) {
            if (rate > 60.5f && (best == 0f || Math.abs(rate - 120f) < Math.abs(best - 120f))) {
                best = rate;
            }
        }
        return best;
    }
}
