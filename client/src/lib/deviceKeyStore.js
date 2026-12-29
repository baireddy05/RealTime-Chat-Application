// IndexedDB storage for non-extractable WebCrypto P-256 device keys.
// Accessible to BOTH the main browser tab AND the Service Worker (sw.js).
import {
  generateDeviceIdentity,
  generateP256EcdhKeyPair,
  exportPublicKeySpki,
} from "./e2eeV2.js";

export const E2EE_IDB_NAME = "pulse-e2ee-v2";
export const E2EE_IDB_VERSION = 2;
const STORE_META = "meta";
const STORE_KEYS = "keys";
const STORE_SENDER_KEYS = "senderKeys";
const PREKEY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(E2EE_IDB_NAME, E2EE_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META);
      if (!db.objectStoreNames.contains(STORE_KEYS)) db.createObjectStore(STORE_KEYS);
      if (!db.objectStoreNames.contains(STORE_SENDER_KEYS)) db.createObjectStore(STORE_SENDER_KEYS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
  });
}

function idbGet(db, store, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readonly");
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

function idbPut(db, store, key, val) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).put(val, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getOrCreateWebDeviceIdentity() {
  const db = await openDb();
  try {
    let meta = await idbGet(db, STORE_META, "identity");
    if (meta?.deviceId && meta?.signPublicKeySpki && meta?.encPublicKeySpki && meta?.preKeyId && meta?.preKeySpki) {
      const [signPrivateKey, encPrivateKey, preKeyPrivateKey] = await Promise.all([
        idbGet(db, STORE_KEYS, "signPrivate"),
        idbGet(db, STORE_KEYS, "encPrivate"),
        idbGet(db, STORE_KEYS, `preKey:${meta.preKeyId}`),
      ]);
      if (signPrivateKey && encPrivateKey && preKeyPrivateKey) {
        // Rotate pre-key seamlessly if expired (keep old pre-key stored for late messages!)
        if (!meta.preKeyExpiresAt || Date.now() >= meta.preKeyExpiresAt) {
          const newPreKeyId = `pk_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
          const newPrePair = await generateP256EcdhKeyPair({ extractable: false });
          const newPreSpki = await exportPublicKeySpki(newPrePair.publicKey);
          meta = {
            ...meta,
            preKeyId: newPreKeyId,
            preKeySpki: newPreSpki,
            preKeyExpiresAt: Date.now() + PREKEY_TTL_MS,
          };
          await idbPut(db, STORE_KEYS, `preKey:${newPreKeyId}`, newPrePair.privateKey);
          await idbPut(db, STORE_META, "identity", meta);
          return { ...meta, signPrivateKey, encPrivateKey, preKeyPrivateKey: newPrePair.privateKey, rotated: true };
        }
        return { ...meta, signPrivateKey, encPrivateKey, preKeyPrivateKey, rotated: false };
      }
    }

    const gen = await generateDeviceIdentity();
    const nextMeta = {
      deviceId: gen.deviceId,
      preKeyId: gen.preKeyId,
      signPublicKeySpki: gen.signPublicKeySpki,
      encPublicKeySpki: gen.encPublicKeySpki,
      preKeySpki: gen.preKeySpki,
      preKeyExpiresAt: Date.now() + PREKEY_TTL_MS,
    };
    await Promise.all([
      idbPut(db, STORE_KEYS, "signPrivate", gen.signKeyPair.privateKey),
      idbPut(db, STORE_KEYS, "encPrivate", gen.encKeyPair.privateKey),
      idbPut(db, STORE_KEYS, `preKey:${gen.preKeyId}`, gen.preKeyPair.privateKey),
      idbPut(db, STORE_META, "identity", nextMeta),
    ]);
    return {
      ...nextMeta,
      signPrivateKey: gen.signKeyPair.privateKey,
      encPrivateKey: gen.encKeyPair.privateKey,
      preKeyPrivateKey: gen.preKeyPair.privateKey,
      rotated: true,
    };
  } finally {
    db.close();
  }
}

export async function getPreKeyPrivateKey(preKeyId) {
  if (!preKeyId) return null;
  const db = await openDb();
  try {
    return (await idbGet(db, STORE_KEYS, `preKey:${preKeyId}`)) || (await idbGet(db, STORE_KEYS, "encPrivate"));
  } finally {
    db.close();
  }
}

const senderKeyStorageId = ({ roomId, keyEpoch, senderId, senderDeviceId }) =>
  `${roomId}:${keyEpoch}:${senderId}:${senderDeviceId}`;

export async function saveSenderKey({ roomId, keyEpoch, senderId, senderDeviceId, senderKeyB64u }) {
  if (!roomId || !keyEpoch || !senderId || !senderDeviceId || !senderKeyB64u) return;
  const db = await openDb();
  try {
    await idbPut(
      db,
      STORE_SENDER_KEYS,
      senderKeyStorageId({ roomId, keyEpoch, senderId, senderDeviceId }),
      { senderKeyB64u, createdAt: Date.now() }
    );
  } finally {
    db.close();
  }
}

export async function getSenderKey({ roomId, keyEpoch, senderId, senderDeviceId }) {
  if (!roomId || !keyEpoch || !senderId || !senderDeviceId) return null;
  const db = await openDb();
  try {
    const rec = await idbGet(db, STORE_SENDER_KEYS, senderKeyStorageId({ roomId, keyEpoch, senderId, senderDeviceId }));
    return rec?.senderKeyB64u || null;
  } finally {
    db.close();
  }
}

export async function readAndClearStoredWebDeviceId() {
  if (typeof indexedDB === "undefined") return null;
  const db = await openDb();
  try {
    const meta = await idbGet(db, STORE_META, "identity");
    const oldDeviceId = meta?.deviceId || null;
    if (!oldDeviceId) return null;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_META, "readwrite");
      tx.objectStore(STORE_META).delete("identity");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return oldDeviceId;
  } catch {
    return null;
  } finally {
    db.close();
  }
}
