import { Capacitor, registerPlugin } from "@capacitor/core";

export const PulseBackground = Capacitor.isNativePlatform()
  ? registerPlugin("PulseBackground")
  : null;

export async function syncNativeBackgroundService(_userId) {
  // Pure native FCM high-priority data messages deliver notifications 100% reliably.
  // We explicitly disable the persistent foreground service so "Connected in background" notification is removed.
  if (Capacitor.isNativePlatform() && PulseBackground) {
    try {
      await PulseBackground.stopSync();
    } catch {}
  }
}

export async function stopNativeBackgroundService() {
  if (!Capacitor.isNativePlatform() || !PulseBackground) return;
  try {
    await PulseBackground.stopSync();
  } catch (e) {
    console.warn("[Pulse Background Sync] stopSync error:", e);
  }
}

export async function openAutostartSettings() {
  if (!Capacitor.isNativePlatform() || !PulseBackground) return;
  try {
    await PulseBackground.openAutostartSettings();
  } catch (e) {
    console.warn("[Pulse Background Sync] openAutostartSettings error:", e);
  }
}

export async function setNativeCallAudioRoute(active) {
  if (!Capacitor.isNativePlatform() || !PulseBackground) return;
  try {
    await PulseBackground.setCallAudioRoute?.({ active: !!active });
  } catch (e) {
    console.warn("[Pulse Background Sync] setCallAudioRoute error:", e);
  }
}

export async function triggerNativeHaptic(style = "tick") {
  if (!Capacitor.isNativePlatform() || !PulseBackground) return false;
  try {
    await PulseBackground.performHaptic?.({ style });
    return true;
  } catch {
    return false;
  }
}

// Older APKs return no capabilities. Keep their OTA on browser audio.
let nativeSendSound = false;

export function playNativeSendSound() {
  return nativeSendSound ? PulseBackground.playSendSound() : null;
}

export async function setActiveNativeChat(chatId) {
  if (!Capacitor.isNativePlatform() || !PulseBackground) return;
  try {
    const result = await PulseBackground.setActiveChat({ chatId: chatId ? String(chatId) : "" });
    nativeSendSound = Boolean(result?.nativeSendSound);
  } catch (e) {
    console.warn("[Pulse Background Sync] setActiveChat error:", e);
  }
}

export async function getPendingNativeChat() {
  if (!Capacitor.isNativePlatform() || !PulseBackground) return null;
  try {
    const res = await PulseBackground.getPendingChat();
    if (res && res.chatId) {
      return res;
    }
  } catch (e) {
    console.warn("[Pulse Background Sync] getPendingChat error:", e);
  }
  return null;
}

export async function getPendingNativeSettingsTab() {
  if (!Capacitor.isNativePlatform() || !PulseBackground) return null;
  try {
    const res = await PulseBackground.getPendingSettingsTab();
    if (res && res.tab) {
      return res.tab;
    }
  } catch (e) {
    console.warn("[Pulse Background Sync] getPendingSettingsTab error:", e);
  }
  return null;
}
