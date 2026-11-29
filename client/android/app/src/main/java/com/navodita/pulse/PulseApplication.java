package com.navodita.pulse;

import android.app.Application;
import android.util.Log;

public class PulseApplication extends Application {
    private static final String TAG = "PulseApp";

    @Override
    public void onCreate() {
        super.onCreate();
        Log.i(TAG, "PulseApplication onCreate - ensuring notification channels");
        try {
            // Reset volatile foreground suppression state in case the previous process was killed abruptly
            getSharedPreferences("pulse_active_chat", MODE_PRIVATE)
                .edit()
                .putBoolean("is_foreground", false)
                .remove("active_chat_id")
                .apply();
            PulseFirebaseMessagingService.ensureNotificationChannel(this);
        } catch (Exception e) {
            Log.e(TAG, "Failed to initialize notification channels in Application: " + e.getMessage());
        }
    }
}

