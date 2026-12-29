// Unified E2EE v2 client bridge for Web/PWA (WebCrypto + IndexedDB) and Android (Keystore).
// Strictly handles 1:1 DMs; legacy [e2ee]: fallback stays in crypto.js.
import { Capacitor } from "@capacitor/core";
import { axiosInstance } from "./axios.js";
import { PulseBackground } from "./backgroundSync.js";
import {
  E2EE_V2_SENTINEL,
  E2EE_GROUP_SENTINEL,
  E2EE_V2_VERSION,
  isV2GroupMessage,
  generateSenderKey,
  encryptEnvelopeForDevice,
  decryptEnvelopeForDevice,
  encryptGroupPayload,
  decryptGroupPayload,
  unpackEnvelopePayload,
  computeSafetyNumber,
} from "./e2eeV2.js";
import {
  getOrCreateWebDeviceIdentity,
  getPreKeyPrivateKey,
  saveSenderKey,
  getSenderKey,
  readAndClearStoredWebDeviceId,
} from "./deviceKeyStore.js";
import { clearDecryptedMediaCache } from "./e2eeMedia.js";

export const UNLINKED_DEVICE_TEXT = "Sent before this device was linked";
export const V2_DECRYPT_ERROR_TEXT = "Unable to decrypt message";

const DEVICE_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_PLAIN_CACHE = 1000;
const MAX_ENVELOPES = 24;

const userDevicesCache = new Map(); // userId -> { devices, fetchedAt }
const groupEpochCache = new Map(); // roomId -> { keyEpoch, members, fetchedAt }
const mySenderKeyCache = new Map(); // `${roomId}:${keyEpoch}:${deviceId}` -> { senderKeyB64u, distributedTo: Set }
const mySenderKeyInit = new Map(); // `${roomId}:${keyEpoch}:${deviceId}` -> Promise<entry>
const plainCache = new Map(); // `${msgId}:${deviceId}` -> { text, media }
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

function cacheUnpackedPayload(key, text, media) {
  if (!key || typeof text !== "string" || text.length > 8192) return;
  if (plainCache.size >= MAX_PLAIN_CACHE) {
    const oldest = plainCache.keys().next().value;
    plainCache.delete(oldest);
  }
  plainCache.set(key, { text, media: media || null });
}

function hydrateCachedPayload(msg, cached) {
  if (!cached) return msg;
  if (typeof cached === "string") {
    const { text, media } = unpackEnvelopePayload(cached);
    return { ...msg, decryptedText: text, ...(media ? { decryptedMedia: media } : {}) };
  }
  return { ...msg, decryptedText: cached.text, ...(cached.media ? { decryptedMedia: cached.media } : {}) };
}

export function clearE2eeClientState() {
  userDevicesCache.clear();
  groupEpochCache.clear();
  mySenderKeyCache.clear();
  mySenderKeyInit.clear();
  plainCache.clear();
  clearDecryptedMediaCache();
  registerUserId = null;
}

export function invalidateRoomEpochCache(roomId) {
  if (!roomId) {
    groupEpochCache.clear();
    return;
  }
  groupEpochCache.delete(String(roomId));
}

export function invalidateRoomSenderKeys(roomId) {
  if (!roomId) {
    groupEpochCache.clear();
    mySenderKeyCache.clear();
    mySenderKeyInit.clear();
    return;
  }
  const prefix = `${String(roomId)}:`;
  groupEpochCache.delete(String(roomId));
  for (const k of mySenderKeyCache.keys()) {
    if (k.startsWith(prefix)) mySenderKeyCache.delete(k);
  }
  for (const k of mySenderKeyInit.keys()) {
    if (k.startsWith(prefix)) mySenderKeyInit.delete(k);
  }
}

export async function canUseV2ForChat(selectedChat) {
  if (!selectedChat?.id) return false;
  if (selectedChat.type === "user") {
    const devs = await getUserDevices(selectedChat.id);
    return devs.length > 0;
  }
  if (selectedChat.type === "room" && !selectedChat.isChannel) {
    try {
      const rId = getId(selectedChat.id);
      let roomMeta = groupEpochCache.get(rId);
      if (!roomMeta || Date.now() - roomMeta.fetchedAt > 60_000) {
        const { data } = await axiosInstance.get(`/keys/group/${encodeURIComponent(rId)}/members`);
        roomMeta = {
          keyEpoch: data.keyEpoch || 1,
          isChannel: Boolean(data.isChannel),
          members: Array.isArray(data.members) ? data.members : [],
          fetchedAt: Date.now(),
        };
        groupEpochCache.set(rId, roomMeta);
      }
      return (
        !roomMeta.isChannel &&
        roomMeta.members.length > 0 &&
        roomMeta.members.every((m) => Array.isArray(m.devices) && m.devices.length > 0)
      );
    } catch {
      return false;
    }
  }
  return false;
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
    const nativeId = await PulseBackground.ensureE2eeDeviceKey();
    if (!nativeId?.deviceId || !nativeId?.signPublicKeySpki || !nativeId?.preKeySpki) {
      throw new Error("Native E2EE Keystore returned incomplete identity");
    }
    cachedIdentity = {
      mode: "native",
      platform: "android",
      ...nativeId,
    };
    return cachedIdentity;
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
      // If this native Android device previously ran the OTA web bundle on an older APK,
      // remove the orphaned WebCrypto deviceId so senders never encrypt to a dead key.
      if (id.mode === "native") {
        const oldWebId = await readAndClearStoredWebDeviceId();
        if (oldWebId && oldWebId !== id.deviceId) {
          await axiosInstance.delete(`/keys/device/${encodeURIComponent(oldWebId)}`).catch(() => {});
        }
      }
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
  if (
    typeof msg.decryptedText === "string" &&
    !msg.e2eeUnlinked &&
    !msg.e2eeFailed &&
    (!msg.encryptedMedia?.fileId || msg.decryptedMedia)
  ) {
    const { text: cleanText, media } = unpackEnvelopePayload(msg.decryptedText);
    if (media || cleanText !== msg.decryptedText) {
      return { ...msg, decryptedText: cleanText, ...(media ? { decryptedMedia: media } : {}) };
    }
    return msg;
  }

  try {
    const identity = await ensureMyE2eeIdentity();
    const myDeviceId = identity?.deviceId;
    if (!myDeviceId) {
      return { ...msg, decryptedText: UNLINKED_DEVICE_TEXT, e2eeUnlinked: true };
    }

    const msgKey = `${getId(msg._id) || msg.clientMsgId || ""}:${myDeviceId}`;
    if (msgKey && plainCache.has(msgKey)) {
      return hydrateCachedPayload(msg, plainCache.get(msgKey));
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
    const { text: unpackedText, media } = unpackEnvelopePayload(plaintext);
    cacheUnpackedPayload(msgKey, unpackedText, media);
    return { ...msg, decryptedText: unpackedText, ...(media ? { decryptedMedia: media } : {}) };
  } catch (err) {
    console.warn("[E2EE v2] Failed decrypting message:", getId(msg._id), err?.message || err);
    return { ...msg, decryptedText: V2_DECRYPT_ERROR_TEXT, e2eeFailed: true };
  }
}

export async function encryptGroupForSend({ plaintext, messageClientId, roomId, senderId }) {
  if (!plaintext || !messageClientId || !roomId || !senderId) return null;
  const rId = getId(roomId);
  const sId = getId(senderId);
  const identity = await ensureMyE2eeIdentity();
  if (!identity?.deviceId) return null;

  let roomMeta = groupEpochCache.get(rId);
  if (!roomMeta || Date.now() - roomMeta.fetchedAt > 60_000) {
    try {
      const { data } = await axiosInstance.get(`/keys/group/${encodeURIComponent(rId)}/members`);
      roomMeta = {
        keyEpoch: data.keyEpoch || 1,
        isChannel: Boolean(data.isChannel),
        members: Array.isArray(data.members) ? data.members : [],
        fetchedAt: Date.now(),
      };
      groupEpochCache.set(rId, roomMeta);
    } catch {
      return null;
    }
  }
  if (roomMeta.isChannel || roomMeta.members.length === 0) return null;
  // Automatic legacy fallback while any member has 0 published v2 devices.
  const anyMissing = roomMeta.members.some((m) => !Array.isArray(m.devices) || m.devices.length === 0);
  if (anyMissing) return null;

  const keyEpoch = roomMeta.keyEpoch;
  const cacheKey = `${rId}:${keyEpoch}:${identity.deviceId}`;
  let entry = mySenderKeyCache.get(cacheKey);
  if (!entry) {
    let initPromise = mySenderKeyInit.get(cacheKey);
    if (!initPromise) {
      initPromise = (async () => {
        let stored = null;
        if (identity.mode === "web") {
          stored = await getSenderKey({ roomId: rId, keyEpoch, senderId: sId, senderDeviceId: identity.deviceId });
        } else if (typeof PulseBackground?.loadGroupSenderKey === "function") {
          const res = await PulseBackground.loadGroupSenderKey({
            roomId: rId,
            keyEpoch,
            senderId: sId,
            senderDeviceId: identity.deviceId,
          }).catch(() => null);
          stored = res?.senderKeyB64u || null;
        }
        const created = {
          senderKeyB64u: stored || generateSenderKey(),
          distributedTo: new Set(),
        };
        if (!stored) {
          if (identity.mode === "web") {
            await saveSenderKey({
              roomId: rId,
              keyEpoch,
              senderId: sId,
              senderDeviceId: identity.deviceId,
              senderKeyB64u: created.senderKeyB64u,
            }).catch(() => {});
          } else if (typeof PulseBackground?.saveGroupSenderKey === "function") {
            await PulseBackground.saveGroupSenderKey({
              roomId: rId,
              keyEpoch,
              senderId: sId,
              senderDeviceId: identity.deviceId,
              senderKeyB64u: created.senderKeyB64u,
            }).catch(() => {});
          }
        }
        mySenderKeyCache.set(cacheKey, created);
        return created;
      })().finally(() => {
        mySenderKeyInit.delete(cacheKey);
      });
      mySenderKeyInit.set(cacheKey, initPromise);
    }
    entry = await initPromise;
  }

  // Distribute Sender Key to any member device not yet covered in this epoch.
  const pendingTargets = [];
  for (const m of roomMeta.members) {
    for (const dev of m.devices || []) {
      if (dev?.deviceId && !entry.distributedTo.has(String(dev.deviceId))) {
        pendingTargets.push({ recipientUserId: String(m.userId), targetDevice: dev });
      }
    }
  }
  if (pendingTargets.length > 0) {
    const bundles = await Promise.all(
      pendingTargets.map(async ({ recipientUserId, targetDevice }) => ({
        recipientUserId,
        recipientDeviceId: String(targetDevice.deviceId),
        envelope: await encryptForTarget({
          identity,
          plaintext: entry.senderKeyB64u,
          messageClientId: `sk_${rId}_${keyEpoch}_${identity.deviceId}`,
          senderId: sId,
          receiverId: recipientUserId,
          targetDevice,
        }),
      }))
    );
    await axiosInstance.post(`/keys/group/${encodeURIComponent(rId)}/distribute`, {
      keyEpoch,
      senderDeviceId: identity.deviceId,
      bundles,
    });
    for (const { targetDevice } of pendingTargets) {
      entry.distributedTo.add(String(targetDevice.deviceId));
    }
  }

  let groupEnvelope;
  if (identity.mode === "native" && typeof PulseBackground?.encryptGroupEnvelope === "function") {
    groupEnvelope = await PulseBackground.encryptGroupEnvelope({
      plaintext,
      senderKeyB64u: entry.senderKeyB64u,
      messageClientId,
      roomId: rId,
      keyEpoch,
      senderId: sId,
    });
  } else {
    groupEnvelope = await encryptGroupPayload({
      plaintext,
      senderKeyB64u: entry.senderKeyB64u,
      messageClientId,
      roomId: rId,
      keyEpoch,
      senderId: sId,
      senderDeviceId: identity.deviceId,
      senderSignPrivateKey: identity.signPrivateKey,
    });
  }

  return {
    text: E2EE_GROUP_SENTINEL,
    isEncrypted: true,
    e2eeVersion: E2EE_V2_VERSION,
    keyEpoch,
    clientMsgId: messageClientId,
    senderDeviceId: identity.deviceId,
    groupEnvelope,
  };
}

async function loadLocalGroupSenderKey({ identity, rId, keyEpoch, sId, senderDeviceId }) {
  if (identity.mode === "web") {
    return getSenderKey({ roomId: rId, keyEpoch, senderId: sId, senderDeviceId });
  }
  if (typeof PulseBackground?.loadGroupSenderKey === "function") {
    const res = await PulseBackground.loadGroupSenderKey({ roomId: rId, keyEpoch, senderId: sId, senderDeviceId }).catch(() => null);
    return res?.senderKeyB64u || null;
  }
  return null;
}

async function persistLocalGroupSenderKey({ identity, rId, keyEpoch, sId, senderDeviceId, senderKeyB64u }) {
  if (identity.mode === "web") {
    await saveSenderKey({ roomId: rId, keyEpoch, senderId: sId, senderDeviceId, senderKeyB64u }).catch(() => {});
  } else if (typeof PulseBackground?.saveGroupSenderKey === "function") {
    await PulseBackground.saveGroupSenderKey({ roomId: rId, keyEpoch, senderId: sId, senderDeviceId, senderKeyB64u }).catch(() => {});
  }
}

async function fetchGroupSenderKeyBundles({ identity, myUserId, myDeviceId, rId, keyEpoch, sId, senderDeviceId }) {
  const { data } = await axiosInstance.get(
    `/keys/group/${encodeURIComponent(rId)}/me?deviceId=${encodeURIComponent(myDeviceId)}`
  );
  const bundles = Array.isArray(data?.bundles) ? data.bundles : [];
  let matched = null;
  for (const b of bundles) {
    if (!b?.envelope || !b?.senderSignPublicKeySpki) continue;
    try {
      let sk;
      if (identity.mode === "native") {
        const dec = await PulseBackground.decryptE2eeEnvelope({
          envelope: b.envelope,
          messageClientId: `sk_${rId}_${b.keyEpoch}_${b.senderDeviceId}`,
          senderId: b.senderId,
          senderDeviceId: b.senderDeviceId,
          senderSignPublicKeySpki: b.senderSignPublicKeySpki,
          receiverId: getId(myUserId),
        });
        sk = dec?.plaintext;
      } else {
        const prePriv = (await getPreKeyPrivateKey(b.envelope.preKeyId)) || identity.encPrivateKey;
        sk = await decryptEnvelopeForDevice({
          envelope: b.envelope,
          messageClientId: `sk_${rId}_${b.keyEpoch}_${b.senderDeviceId}`,
          senderId: b.senderId,
          senderDeviceId: b.senderDeviceId,
          senderSignPublicKeySpki: b.senderSignPublicKeySpki,
          receiverId: getId(myUserId),
          targetDeviceId: myDeviceId,
          preKeyPrivateKey: prePriv,
        });
      }
      if (!sk) continue;
      if (
        Number(b.keyEpoch) === keyEpoch &&
        String(b.senderId) === sId &&
        String(b.senderDeviceId) === senderDeviceId
      ) {
        matched = { senderKeyB64u: sk, senderSignKey: b.senderSignPublicKeySpki };
      } else {
        await persistLocalGroupSenderKey({
          identity,
          rId,
          keyEpoch: b.keyEpoch,
          sId: b.senderId,
          senderDeviceId: b.senderDeviceId,
          senderKeyB64u: sk,
        });
      }
    } catch {}
  }
  return matched;
}

async function resolveSenderSignKey({ identity, myUserId, myDeviceId, sId, senderDeviceId }) {
  if (sId === getId(myUserId) && senderDeviceId === myDeviceId) {
    return identity.signPublicKeySpki;
  }
  let senderDevs = await getUserDevices(sId);
  let signKey = senderDevs.find((d) => String(d.deviceId) === senderDeviceId)?.signPublicKeySpki || null;
  if (!signKey) {
    senderDevs = await getUserDevices(sId, { forceRefresh: true });
    signKey = senderDevs.find((d) => String(d.deviceId) === senderDeviceId)?.signPublicKeySpki || null;
  }
  return signKey;
}

async function decryptGroupWithIdentity({ identity, groupEnvelope, senderKeyB64u, messageClientId, rId, keyEpoch, sId, senderDeviceId, senderSignKey }) {
  if (identity.mode === "native" && typeof PulseBackground?.decryptGroupEnvelope === "function") {
    const res = await PulseBackground.decryptGroupEnvelope({
      groupEnvelope,
      senderKeyB64u,
      messageClientId,
      roomId: rId,
      keyEpoch,
      senderId: sId,
      senderDeviceId,
      senderSignPublicKeySpki: senderSignKey,
    });
    return res?.plaintext;
  }
  return decryptGroupPayload({
    groupEnvelope,
    senderKeyB64u,
    messageClientId,
    roomId: rId,
    keyEpoch,
    senderId: sId,
    senderDeviceId,
    senderSignPublicKeySpki: senderSignKey,
  });
}

export async function decryptV2GroupMessageDoc(msg, myUserId) {
  if (!isV2GroupMessage(msg)) return msg;
  if (
    typeof msg.decryptedText === "string" &&
    !msg.e2eeUnlinked &&
    !msg.e2eeFailed &&
    (!msg.encryptedMedia?.fileId || msg.decryptedMedia)
  ) {
    const { text: cleanText, media } = unpackEnvelopePayload(msg.decryptedText);
    if (media || cleanText !== msg.decryptedText) {
      return { ...msg, decryptedText: cleanText, ...(media ? { decryptedMedia: media } : {}) };
    }
    return msg;
  }
  try {
    const identity = await ensureMyE2eeIdentity();
    const myDeviceId = identity?.deviceId;
    const rId = getId(msg.roomId);
    const sId = getId(msg.senderId);
    const keyEpoch = Number(msg.keyEpoch) || 1;
    const senderDeviceId = String(msg.senderDeviceId || "");
    const messageClientId = String(msg.clientMsgId || "");
    if (!myDeviceId || !rId || !sId || !senderDeviceId || !msg.groupEnvelope) {
      return { ...msg, decryptedText: UNLINKED_DEVICE_TEXT, e2eeUnlinked: true };
    }

    let senderKeyB64u = null;
    if (sId === getId(myUserId) && senderDeviceId === myDeviceId) {
      senderKeyB64u = mySenderKeyCache.get(`${rId}:${keyEpoch}:${myDeviceId}`)?.senderKeyB64u || null;
    }
    if (!senderKeyB64u) {
      senderKeyB64u = await loadLocalGroupSenderKey({ identity, rId, keyEpoch, sId, senderDeviceId });
    }
    let senderSignKey = null;
    let fetchedFresh = false;
    if (!senderKeyB64u) {
      fetchedFresh = true;
      const hit = await fetchGroupSenderKeyBundles({ identity, myUserId, myDeviceId, rId, keyEpoch, sId, senderDeviceId });
      if (hit) {
        senderKeyB64u = hit.senderKeyB64u;
        senderSignKey = hit.senderSignKey;
      }
    }
    if (!senderKeyB64u) {
      return { ...msg, decryptedText: UNLINKED_DEVICE_TEXT, e2eeUnlinked: true };
    }
    if (!senderSignKey) {
      senderSignKey = await resolveSenderSignKey({ identity, myUserId, myDeviceId, sId, senderDeviceId });
    }
    if (!senderSignKey) {
      return { ...msg, decryptedText: V2_DECRYPT_ERROR_TEXT, e2eeFailed: true };
    }

    let plaintext;
    try {
      plaintext = await decryptGroupWithIdentity({
        identity,
        groupEnvelope: msg.groupEnvelope,
        senderKeyB64u,
        messageClientId,
        rId,
        keyEpoch,
        sId,
        senderDeviceId,
        senderSignKey,
      });
    } catch (firstErr) {
      // Self-heal stale cached Sender Keys (e.g. sender rotated/reinstalled within the same epoch).
      if (fetchedFresh) throw firstErr;
      const hit = await fetchGroupSenderKeyBundles({ identity, myUserId, myDeviceId, rId, keyEpoch, sId, senderDeviceId });
      if (!hit || hit.senderKeyB64u === senderKeyB64u) throw firstErr;
      senderKeyB64u = hit.senderKeyB64u;
      senderSignKey = hit.senderSignKey || senderSignKey;
      plaintext = await decryptGroupWithIdentity({
        identity,
        groupEnvelope: msg.groupEnvelope,
        senderKeyB64u,
        messageClientId,
        rId,
        keyEpoch,
        sId,
        senderDeviceId,
        senderSignKey,
      });
    }

    await persistLocalGroupSenderKey({ identity, rId, keyEpoch, sId, senderDeviceId, senderKeyB64u });
    const { text: unpackedText, media } = unpackEnvelopePayload(plaintext);
    return { ...msg, decryptedText: unpackedText, ...(media ? { decryptedMedia: media } : {}) };
  } catch (err) {
    console.warn("[E2EE v2g] Failed decrypting group message:", getId(msg._id), err?.message || err);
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
