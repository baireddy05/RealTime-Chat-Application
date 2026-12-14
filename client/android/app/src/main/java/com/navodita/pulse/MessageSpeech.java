package com.navodita.pulse;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import com.getcapacitor.PluginCall;
import java.util.Locale;

/** Complete the JS request when playback finishes, including cancellation. */
final class MessageSpeech {
    private final Handler main = new Handler(Looper.getMainLooper());
    private TextToSpeech engine;
    private PluginCall active;
    private int generation;

    void speak(Context context, PluginCall call) {
        stop();
        String text = call.getString("text", "").trim();
        if (text.isEmpty() || text.length() > TextToSpeech.getMaxSpeechInputLength()) {
            call.reject("Select a shorter message to read aloud.");
            return;
        }
        active = call;
        int id = ++generation;
        main.postDelayed(() -> finish(id, false), 15000);
        try {
            engine = new TextToSpeech(context, result -> main.post(() -> {
                if (generation != id) return;
                main.removeCallbacksAndMessages(null);
                if (result != TextToSpeech.SUCCESS) {
                    finish(id, false);
                    return;
                }
                try {
                    String lang = call.getString("lang", "");
                    if (!lang.isEmpty() && engine.setLanguage(Locale.forLanguageTag(lang)) < 0) {
                        finish(id, false);
                        return;
                    }
                    engine.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override public void onStart(String key) {}
                        @Override public void onDone(String key) { main.post(() -> finish(id, true)); }
                        @Override public void onError(String key) { main.post(() -> finish(id, false)); }
                    });
                    if (engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, "message-" + id)
                            == TextToSpeech.ERROR) finish(id, false);
                } catch (RuntimeException e) {
                    finish(id, false);
                }
            }));
        } catch (RuntimeException e) {
            finish(id, false);
        }
    }

    private void finish(int id, boolean ok) {
        if (active == null || id != generation) return;
        generation++;
        main.removeCallbacksAndMessages(null);
        PluginCall request = active;
        active = null;
        if (engine != null) {
            engine.stop();
            engine.shutdown();
            engine = null;
        }
        if (ok) request.resolve();
        else request.reject("Check the speech engine and installed voices in Android settings.");
    }

    void stop() { finish(generation, true); }
}
