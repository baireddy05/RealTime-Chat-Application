package com.navodita.pulse;

import static org.junit.Assert.*;
import org.junit.Test;

public class AndroidRegressionTest {
    @org.junit.Rule public org.junit.rules.TemporaryFolder downloads = new org.junit.rules.TemporaryFolder();

    @Test
    public void autoRouteUsesCallCapableHeadphonesAndRespectsSpeakerOverride() {
        java.util.Set<String> devices = new java.util.HashSet<>(java.util.Arrays.asList("speaker", "earpiece"));
        assertEquals("speaker", CallAudioRouter.choose(devices, null, false));
        devices.add("wired");
        assertEquals("wired", CallAudioRouter.choose(devices, null, false));
        devices.add("bluetooth");
        assertEquals("bluetooth", CallAudioRouter.choose(devices, null, false));
        assertEquals("speaker", CallAudioRouter.choose(devices, "speaker", true));
        assertEquals("earpiece", CallAudioRouter.choose(devices, "earpiece", true));
        devices.remove("bluetooth");
        assertEquals("wired", CallAudioRouter.choose(devices, "bluetooth", true));
        devices.remove("wired");
        assertEquals("earpiece", CallAudioRouter.choose(devices, null, true));
        devices.remove("earpiece");
        assertEquals("speaker", CallAudioRouter.choose(devices, "bluetooth", true));
    }

    @Test
    public void musicOnlyDevicesAreNotCallHeadsets() {
        assertEquals("bluetooth", CallAudioRouter.kind(android.media.AudioDeviceInfo.TYPE_BLUETOOTH_SCO));
        assertEquals("bluetooth", CallAudioRouter.kind(android.media.AudioDeviceInfo.TYPE_BLE_HEADSET));
        assertNull(CallAudioRouter.kind(android.media.AudioDeviceInfo.TYPE_BLUETOOTH_A2DP));
        assertEquals("wired", CallAudioRouter.kind(android.media.AudioDeviceInfo.TYPE_USB_HEADSET));
    }

    @Test
    public void delayedRingsCannotOutliveTheServerTimeout() {
        assertEquals(45000, PulseFirebaseMessagingService.ringTimeLeft(0, 100000));
        assertEquals(5000, PulseFirebaseMessagingService.ringTimeLeft(60000, 100000));
        assertEquals(0, PulseFirebaseMessagingService.ringTimeLeft(50000, 100000));
    }

    @Test
    public void savingAnAttachmentTwiceKeepsBothCopies() throws Exception {
        java.io.File dir = downloads.getRoot();
        java.io.File first = PulseNativePlugin.newDownload(dir, "photo.jpg");
        java.io.File second = PulseNativePlugin.newDownload(dir, "photo.jpg");
        assertTrue(first.exists() && second.exists());
        assertEquals("photo (1).jpg", second.getName());
        assertEquals("photo.jpg", first.getName());
    }

    @Test
    public void mediaRequiresLocalOriginAndKnownResources() {
        String local = "https://pulsechatmessenger.vercel.app";
        String audio = "android.webkit.resource.AUDIO_CAPTURE";
        String video = "android.webkit.resource.VIDEO_CAPTURE";
        assertTrue(PulseWebChromeClient.allowMedia(local, local + "/", new String[]{audio}));
        assertTrue(PulseWebChromeClient.allowMedia(local, local, new String[]{audio, video}));
        assertFalse(PulseWebChromeClient.allowMedia(local, local + ".example", new String[]{audio}));
        assertFalse(PulseWebChromeClient.allowMedia(local, local, new String[]{audio, "unknown"}));
        assertFalse(PulseWebChromeClient.allowMedia(local, local, new String[]{}));
    }
}
