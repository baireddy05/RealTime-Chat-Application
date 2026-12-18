package com.navodita.pulse;

final class RefreshRatePolicy {
    private RefreshRatePolicy() {}

    // A 120 Hz mode in a different switch group can leave a seamless-only
    // window request stuck at 60 Hz even when 90 Hz is available right now.
    static float chooseSeamless(float current, float[] alternatives, float[] supported) {
        if (alternatives.length == 0) return choose(supported);
        float seamless = choose(current, choose(alternatives));
        return seamless > 0f ? seamless : choose(supported);
    }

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
