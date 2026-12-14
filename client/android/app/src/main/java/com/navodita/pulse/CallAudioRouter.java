package com.navodita.pulse;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothHeadset;
import android.bluetooth.BluetoothProfile;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

/** One main-thread audio session shared by direct and group calls. */
final class CallAudioRouter {
    private final Context context;
    private final AudioManager audio;
    private final Consumer<JSObject> publish;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<String, AudioDeviceInfo> devices = new LinkedHashMap<>();
    private boolean active, usedHeadset, sco, scoConnected, registered;
    private String override, pending;
    private Runnable removeListener;
    private final Runnable refresh = () -> update(null);
    private final Runnable timeout = () -> {
        if (pending != null) {
            pending = null;
            report("Audio did not switch. Check your headset and try again.");
        }
    };

    CallAudioRouter(Context context, Consumer<JSObject> publish) {
        this.context = context;
        this.audio = context.getSystemService(AudioManager.class);
        this.publish = publish;
    }

    static String kind(int type) {
        switch (type) {
            case AudioDeviceInfo.TYPE_BLUETOOTH_SCO:
            case AudioDeviceInfo.TYPE_BLE_HEADSET:
            case AudioDeviceInfo.TYPE_HEARING_AID: return "bluetooth";
            case AudioDeviceInfo.TYPE_USB_HEADSET:
            case AudioDeviceInfo.TYPE_WIRED_HEADSET:
            case AudioDeviceInfo.TYPE_WIRED_HEADPHONES: return "wired";
            case AudioDeviceInfo.TYPE_BUILTIN_EARPIECE: return "earpiece";
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER: return "speaker";
            default: return null;
        }
    }

    static String choose(Set<String> available, String requested, boolean usedHeadset) {
        if (requested != null && available.contains(requested)) return requested;
        if (available.contains("bluetooth")) return "bluetooth";
        if (available.contains("wired")) return "wired";
        // Avoid broadcasting private audio after a headset disconnects.
        if (usedHeadset && available.contains("earpiece")) return "earpiece";
        return available.contains("speaker") ? "speaker" : "earpiece";
    }

    private final AudioDeviceCallback changes = new AudioDeviceCallback() {
        @Override public void onAudioDevicesAdded(AudioDeviceInfo[] added) { scheduleRefresh(); }
        @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) { scheduleRefresh(); }
    };

    private void scheduleRefresh() {
        if (!active) return;
        main.removeCallbacks(refresh);
        main.postDelayed(refresh, 250);
    }

    private final BroadcastReceiver legacyChanges = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent intent) {
            if (BluetoothHeadset.ACTION_CONNECTION_STATE_CHANGED.equals(intent.getAction())) {
                scheduleRefresh();
            } else if (AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED.equals(intent.getAction())) {
                scoConnected = intent.getIntExtra(AudioManager.EXTRA_SCO_AUDIO_STATE, -1)
                        == AudioManager.SCO_AUDIO_STATE_CONNECTED;
                report(null);
            }
        }
    };

    @androidx.annotation.RequiresApi(31)
    private void observeRoute() {
        AudioManager.OnCommunicationDeviceChangedListener listener = device -> report(null);
        audio.addOnCommunicationDeviceChangedListener(main::post, listener);
        removeListener = () -> audio.removeOnCommunicationDeviceChangedListener(listener);
    }

    void start() {
        if (!active) {
            active = true;
            audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
            audio.registerAudioDeviceCallback(changes, main);
            if (Build.VERSION.SDK_INT >= 31) observeRoute();
            else {
                IntentFilter filter = new IntentFilter(BluetoothHeadset.ACTION_CONNECTION_STATE_CHANGED);
                filter.addAction(AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED);
                context.registerReceiver(legacyChanges, filter);
                registered = true;
            }
        }
        update(null);
    }

    @SuppressWarnings("MissingPermission")
    private void enumerate() {
        devices.clear();
        if (Build.VERSION.SDK_INT >= 31) {
            AudioDeviceInfo current = audio.getCommunicationDevice();
            for (AudioDeviceInfo d : audio.getAvailableCommunicationDevices()) {
                String route = kind(d.getType());
                if (route != null && (!devices.containsKey(route) ||
                        (current != null && current.getId() == d.getId()))) devices.put(route, d);
            }
        } else {
            for (AudioDeviceInfo d : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
                String route = kind(d.getType());
                if (route != null && !"bluetooth".equals(route)) devices.put(route, d);
            }
            BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
            if (adapter != null && adapter.getProfileConnectionState(BluetoothProfile.HEADSET)
                    == BluetoothProfile.STATE_CONNECTED) devices.put("bluetooth", null);
            // Legacy Android automatically routes to a plugged-in headset instead of the handset.
            if (devices.containsKey("wired")) devices.remove("earpiece");
        }
    }

    private String current() {
        if (Build.VERSION.SDK_INT >= 31) {
            AudioDeviceInfo device = audio.getCommunicationDevice();
            return device == null ? null : kind(device.getType());
        }
        if (audio.isSpeakerphoneOn()) return "speaker";
        if (sco && scoConnected) return "bluetooth";
        return devices.containsKey("wired") ? "wired" : "earpiece";
    }

    void update(String selection) {
        if (!active) return;
        try {
            enumerate();
            if (selection != null) {
                if (!devices.containsKey(selection)) {
                    report("That audio device disconnected.");
                    return;
                }
                override = selection;
            }
            if (override != null && !devices.containsKey(override)) override = null;
            String target = choose(devices.keySet(), override, usedHeadset);
            if ("bluetooth".equals(target) || "wired".equals(target)) usedHeadset = true;
            if (selection == null && target.equals(pending)) return;
            main.removeCallbacks(timeout);
            pending = null;
            if (Build.VERSION.SDK_INT >= 31) {
                AudioDeviceInfo device = devices.get(target);
                if (device == null || !audio.setCommunicationDevice(device)) {
                    audio.clearCommunicationDevice();
                    if (device == null || !audio.setCommunicationDevice(device)) {
                        report("Unable to switch call audio. Choose another output.");
                        return;
                    }
                }
            } else {
                boolean bluetooth = "bluetooth".equals(target);
                if (!bluetooth && sco) stopSco();
                audio.setSpeakerphoneOn("speaker".equals(target));
                if (bluetooth && (!sco || selection != null)) {
                    audio.startBluetoothSco();
                    sco = true;
                    audio.setBluetoothScoOn(true);
                }
            }
            pending = target;
            main.postDelayed(timeout, 10000);
            report(null);
        } catch (RuntimeException e) {
            report("Audio device unavailable. Check your headset.");
        }
    }

    JSObject state() {
        JSObject data = new JSObject();
        String route = active ? current() : null;
        if (pending != null && pending.equals(route)) {
            pending = null;
            main.removeCallbacks(timeout);
        }
        data.put("route", route == null ? "audio" : route);
        data.put("routes", new JSArray(devices.keySet()));
        data.put("pending", pending == null ? "" : pending);
        return data;
    }

    private void report(String error) {
        if (!active) return;
        JSObject data = state();
        if (error != null) data.put("error", error);
        publish.accept(data);
    }

    private void stopSco() {
        audio.setBluetoothScoOn(false);
        audio.stopBluetoothSco();
        sco = false;
        scoConnected = false;
    }

    void stop() {
        if (!active) return;
        active = false;
        main.removeCallbacksAndMessages(null);
        try {
            audio.unregisterAudioDeviceCallback(changes);
            if (removeListener != null) removeListener.run();
            if (registered) context.unregisterReceiver(legacyChanges);
            if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice();
            else {
                if (sco) stopSco();
                audio.setSpeakerphoneOn(false);
            }
        } finally {
            audio.setMode(AudioManager.MODE_NORMAL);
        }
    }
}
