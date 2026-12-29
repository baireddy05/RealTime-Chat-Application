// Unified E2EE v2 client bridge for Web/PWA (WebCrypto + IndexedDB) and Android (Keystore).
// Strictly handles 1:1 DMs; legacy [e2ee]: fallback stays in crypto.js.
import { Capacitor } from "@capacitor/core";
import { axiosInstance } from "./axios.js";
import { PulseBackground } from "./backgroundSync.js";
import {
  E2EE_V2_SENTINEL,
  E2EE_V2_VERSION,
  encryptEnvelopeForDevice,
  decryptEnvelopeForDevice,
  computeSafetyNumber,
} from "./e2eeV2.js";
import { getOrCreateWebDeviceIdentity, getPreKeyPrivateKey } from "./deviceKeyStore.js";

export const UNLINKED_DEVICE_TEXT = "Sent before this device was linked";
export const V2_DECRYPT_ERROR_TEXT = "Unable to decrypt message";

const DEVICE_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_PLAIN_CACHE = 1000;
const MAX_ENVELOPES = 24;

const userDevicesCache = new Map(); // userId -> { devices, fetchedAt }
const plainCache = new Map(); // `${msgId}:${deviceId}` -> plaintext
let cachedIdentity = null; // { mode: "native"|"web", deviceId, preKeyId, signPublicKeySpki, encPublicKeySpki, preKeySpki, preKeyExpiresAt, signPrivateKey?, encPrivateKey?, preKeyPrivateKey? }
let registerInFlight = null;
let registerUserId = null;

const getId = (val) => {
  if (!val) return "";
  if (typeof val === "object") return String(val._id || val.id || "");
  return String(val);
};

const getPlatformLabel = () => {
  if (Capacitor.isNativePlatform()) return "Android App";
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  if (/Edg\//i.test(ua)) return "Edge Browser";
  if (/Chrome\//i.test(ua)) return "Chrome Browser";
  if (/Firefox\//i.test(ua)) return "Firefox Browser";
  if (/Safari\//i.test(ua)) return "Safari Browser";
  return "Web Browser";
};

function cachePlaintext(key, val) {
  if (!key || typeof val !== "string" || val.length > 8192) return;
  if (plainCache.size >= MAX_PLAIN_CACHE) {
    const oldest = plainCache.keys().next().value;
    plainCache.delete(oldest);
  }
  plainCache.set(key, val);
}

export function clearE2eeClientState() {
  userDevicesCache.clear();
  plainCache.clear();
  registerUserId = null;
}

export function invalidateUserDevices(userId) {
  if (!userId) {
    userDevicesCache.clear();
    return;
  }
  userDevicesCache.delete(String(userId));
}

export function getCachedMyDeviceId() {
  return cachedIdentity?.deviceId || null;
}

export async function ensureMyE2eeIdentity() {
  if (cachedIdentity?.deviceId) return cachedIdentity;

  if (Capacitor.isNativePlatform() && typeof PulseBackground?.ensureE2eeDeviceKey === "function") {
    try {
      const nativeId = await PulseBackground.ensureE2eeDeviceKey();
      if (nativeId?.deviceId && nativeId?.signPublicKeySpki && nativeId?.preKeySpki) {
        cachedIdentity = {
          mode: "native",
          platform: "android",
          ...nativeId,
        };
        return cachedIdentity;
      }
    } catch (err) {
      console.warn("[E2EE v2] Native key init unavailable, falling back to WebCrypto:", err?.message || err);
    }
  }

  const webId = await getOrCreateWebDeviceIdentity();
  cachedIdentity = {
    mode: "web",
    platform: "web",
    ...webId,
  };
  return cachedIdentity;
}

export async function registerMyE2eeDevice(userId) {
  const uid = getId(userId);
  if (!uid) return null;
  if (registerInFlight && registerUserId === uid) return registerInFlight;

  registerUserId = uid;
  registerInFlight = (async () => {
    try {
      const id = await ensureMyE2eeIdentity();
      await axiosInstance.post("/keys/device", {
        deviceId: id.deviceId,
        platform: id.platform,
        label: getPlatformLabel(),
        signPublicKeySpki: id.signPublicKeySpki,
        encPublicKeySpki: id.encPublicKeySpki,
        preKeyId: id.preKeyId,
        preKeySpki: id.preKeySpki,
        preKeyExpiresAt: id.preKeyExpiresAt || undefined,
      });
      userDevicesCache.delete(uid);
      return id.deviceId;
    } catch (err) {
      console.warn("[E2EE v2] Device key registration skipped:", err?.message || err);
      return null;
    } finally {
      registerInFlight = null;
    }
  })();
  return registerInFlight;
}

export async function getUserDevices(userId, { forceRefresh = false } = {}) {
  const uid = getId(userId);
  if (!uid) return [];
  const cached = userDevicesCache.get(uid);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < DEVICE_CACHE_TTL_MS) {
    return cached.devices;
  }
  try {
    const res = await axiosInstance.get(`/keys/user/${encodeURIComponent(uid)}`);
    const devices = Array.isArray(res.data?.devices) ? res.data.devices : [];
    userDevicesCache.set(uid, { devices, fetchedAt: Date.now() });
    return devices;
  } catch (err) {
    console.warn("[E2EE v2] Failed fetching device keys for user:", uid, err?.message || err);
    return cached?.devices || [];
  }
}

async function encryptForTarget({ identity, plaintext, messageClientId, senderId, receiverId, targetDevice }) {
  if (identity.mode === "native") {
    return PulseBackground.encryptE2eeEnvelope({
      plaintext,
      messageClientId,
      senderId,
      receiverId,
      recipientDevice: {
        deviceId: targetDevice.deviceId,
        preKeyId: targetDevice.preKeyId,
        preKeySpki: targetDevice.preKeySpki || targetDevice.encPublicKeySpki,
        encPublicKeySpki: targetDevice.encPublicKeySpki,
      },
    });
  }
  return encryptEnvelopeForDevice({
    plaintext,
    messageClientId,
    senderId,
    senderDeviceId: identity.deviceId,
    senderSignPrivateKey: identity.signPrivateKey,
    receiverId,
    recipientDevice: targetDevice,
  });
}

/**
 * Encrypts a 1:1 DM for every active device of the recipient AND the sender.
 * Returns null if the recipient has no published v2 device keys (signals automatic legacy fallback).
 */
export async function encryptDmForSend({ plaintext, messageClientId, senderId, receiverId }) {
  if (!plaintext || !messageClientId || !senderId || !receiverId) return null;
  const sId = getId(senderId);
  const rId = getId(receiverId);
  if (!sId || !rId) return null;

  const [identity, recipientDevices, myDevices] = await Promise.all([
    ensureMyE2eeIdentity(),
    getUserDevices(rId),
    getUserDevices(sId),
  ]);

  if (!identity?.deviceId || recipientDevices.length === 0) {
    return null;
  }

  // Deduplicate by deviceId: include recipient devices first, then our own (including current device).
  const targetMap = new Map();
  for (const dev of recipientDevices) {
    if (dev?.deviceId && (dev.preKeySpki || dev.encPublicKeySpki)) {
      targetMap.set(String(dev.deviceId), dev);
    }
  }
  const mySelfEntry = {
    deviceId: identity.deviceId,
    preKeyId: identity.preKeyId,
    preKeySpki: identity.preKeySpki,
    encPublicKeySpki: identity.encPublicKeySpki,
    signPublicKeySpki: identity.signPublicKeySpki,
  };
  if (sId === rId) {
    targetMap.set(String(identity.deviceId), mySelfEntry);
  } else {
    for (const dev of myDevices) {
      if (dev?.deviceId && (dev.preKeySpki || dev.encPublicKeySpki) && !targetMap.has(String(dev.deviceId))) {
        targetMap.set(String(dev.deviceId), dev);
      }
    }
    if (!targetMap.has(String(identity.deviceId))) {
      targetMap.set(String(identity.deviceId), mySelfEntry);
    }
  }

  const targets = Array.from(targetMap.values()).slice(0, MAX_ENVELOPES);
  const envelopes = await Promise.all(
    targets.map((targetDevice) =>
      encryptForTarget({
        identity,
        plaintext,
        messageClientId,
        senderId: sId,
        receiverId: rId,
        targetDevice,
      })
    )
  );

  return {
    text: E2EE_V2_SENTINEL,
    isEncrypted: true,
    e2eeVersion: E2EE_V2_VERSION,
    clientMsgId: messageClientId,
    senderDeviceId: identity.deviceId,
    envelopes,
  };
}

export async function decryptV2MessageDoc(msg, myUserId) {
  if (!msg || (msg.e2eeVersion !== E2EE_V2_VERSION && msg.text !== E2EE_V2_SENTINEL)) {
    return msg;
  }
  if (msg.decryptedText && !msg.e2eeUnlinked && !msg.e2eeFailed) return msg;

  try {
    const identity = await ensureMyE2eeIdentity();
    const myDeviceId = identity?.deviceId;
    if (!myDeviceId) {
      return { ...msg, decryptedText: UNLINKED_DEVICE_TEXT, e2eeUnlinked: true };
    }

    const msgKey = `${getId(msg._id) || msg.clientMsgId || ""}:${myDeviceId}`;
    if (msgKey && plainCache.has(msgKey)) {
      return { ...msg, decryptedText: plainCache.get(msgKey) };
    }

    const envelopes = Array.isArray(msg.envelopes) ? msg.envelopes : [];
    const myEnv = envelopes.find((e) => String(e?.deviceId) === String(myDeviceId));
    if (!myEnv) {
      return { ...msg, decryptedText: UNLINKED_DEVICE_TEXT, e2eeUnlinked: true };
    }

    const senderId = getId(msg.senderId);
    const receiverId = getId(msg.receiverId) || getId(myUserId);
    const messageClientId = msg.clientMsgId || "";
    const senderDeviceId = msg.senderDeviceId || "";

    let senderSignKey = null;
    if (senderId === getId(myUserId) && senderDeviceId === myDeviceId) {
      senderSignKey = identity.signPublicKeySpki;
    } else {
      let senderDevices = await getUserDevices(senderId);
      let senderDev = senderDevices.find((d) => String(d.deviceId) === String(senderDeviceId));
      if (!senderDev?.signPublicKeySpki) {
        senderDevices = await getUserDevices(senderId, { forceRefresh: true });
        senderDev = senderDevices.find((d) => String(d.deviceId) === String(senderDeviceId));
      }
      senderSignKey = senderDev?.signPublicKeySpki || null;
    }

    if (!senderSignKey) {
      return { ...msg, decryptedText: V2_DECRYPT_ERROR_TEXT, e2eeFailed: true };
    }

    let plaintext;
    if (identity.mode === "native") {
      const res = await PulseBackground.decryptE2eeEnvelope({
        envelope: myEnv,
        messageClientId,
        senderId,
        senderDeviceId,
        senderSignPublicKeySpki: senderSignKey,
        receiverId,
      });
      plaintext = res?.plaintext;
    } else {
      const preKeyPrivateKey =
        (await getPreKeyPrivateKey(myEnv.preKeyId)) || identity.encPrivateKey;
      if (!preKeyPrivateKey) {
        return { ...msg, decryptedText: UNLINKED_DEVICE_TEXT, e2eeUnlinked: true };
      }
      plaintext = await decryptEnvelopeForDevice({
        envelope: myEnv,
        messageClientId,
        senderId,
        senderDeviceId,
        senderSignPublicKeySpki: senderSignKey,
        receiverId,
        targetDeviceId: myDeviceId,
        preKeyPrivateKey,
      });
    }

    if (typeof plaintext !== "string") {
      return { ...msg, decryptedText: V2_DECRYPT_ERROR_TEXT, e2eeFailed: true };
    }
    cachePlaintext(msgKey, plaintext);
    return { ...msg, decryptedText: plaintext };
  } catch (err) {
    console.warn("[E2EE v2] Failed decrypting message:", getId(msg._id), err?.message || err);
    return { ...msg, decryptedText: V2_DECRYPT_ERROR_TEXT, e2eeFailed: true };
  }
}

export async function getPeerSafetyNumber(myUserId, peerUserId) {
  const mId = getId(myUserId);
  const pId = getId(peerUserId);
  if (!mId || !pId) return null;
  const [myDevices, peerDevices] = await Promise.all([
    getUserDevices(mId, { forceRefresh: true }),
    getUserDevices(pId, { forceRefresh: true }),
  ]);
  const mySignKeys = myDevices.map((d) => d.signPublicKeySpki).filter(Boolean);
  const peerSignKeys = peerDevices.map((d) => d.signPublicKeySpki).filter(Boolean);
  if (mySignKeys.length === 0 || peerSignKeys.length === 0) {
    return {
      safetyNumber: null,
      hasV2: false,
      myDeviceCount: mySignKeys.length,
      peerDeviceCount: peerSignKeys.length,
    };
  }
  const safetyNumber = await computeSafetyNumber({
    myUserId: mId,
    mySignKeys,
    peerUserId: pId,
    peerSignKeys,
  });
  return {
    safetyNumber,
    hasV2: true,
    myDeviceCount: mySignKeys.length,
    peerDeviceCount: peerSignKeys.length,
  };
}

const verifiedKeyFor = (myUserId, peerUserId) => `pulse_verified_safety_v2:${getId(myUserId)}:${getId(peerUserId)}`;

export function getSavedSafetyVerification(myUserId, peerUserId) {
  try {
    const raw = localStorage.getItem(verifiedKeyFor(myUserId, peerUserId));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setSavedSafetyVerification(myUserId, peerUserId, safetyNumber) {
  try {
    if (!safetyNumber) {
      localStorage.removeItem(verifiedKeyFor(myUserId, peerUserId));
    } else {
      localStorage.setItem(
        verifiedKeyFor(myUserId, peerUserId),
        JSON.stringify({ safetyNumber, verifiedAt: Date.now() })
      );
    }
  } catch {}
}
