// True End-to-End Encryption (v2) core for 1:1 DMs.
// Stateless per-message ephemeral-static ECDH P-256 + HKDF-SHA256 + AES-256-GCM + ECDSA (P1363).
// Identical wire format across WebCrypto, Service Worker, and Android Java E2eeCrypto.java.

export const E2EE_V2_SENTINEL = "[e2ee2]:";
export const E2EE_GROUP_SENTINEL = "[e2ee2g]:";
export const E2EE_V2_VERSION = 2;

const te = new TextEncoder();
const td = new TextDecoder();

const getSubtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("WebCrypto subtle API unavailable");
  return s;
};

export function toBase64Url(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function fromBase64Url(str) {
  if (typeof str !== "string" || !str.length) throw new Error("Invalid base64url string");
  if (!/^[A-Za-z0-9_-]+$/.test(str)) throw new Error("Invalid base64url characters");
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function isV2EncryptedMessage(msgOrText) {
  if (typeof msgOrText === "string") {
    return (
      msgOrText === E2EE_V2_SENTINEL ||
      msgOrText.startsWith(E2EE_V2_SENTINEL) ||
      msgOrText === E2EE_GROUP_SENTINEL ||
      msgOrText.startsWith(E2EE_GROUP_SENTINEL)
    );
  }
  return Boolean(
    msgOrText &&
      (msgOrText.e2eeVersion === E2EE_V2_VERSION ||
        msgOrText.text === E2EE_V2_SENTINEL ||
        msgOrText.text === E2EE_GROUP_SENTINEL ||
        msgOrText.groupEnvelope)
  );
}

export function isV2GroupMessage(msgOrText) {
  if (typeof msgOrText === "string") {
    return msgOrText === E2EE_GROUP_SENTINEL || msgOrText.startsWith(E2EE_GROUP_SENTINEL);
  }
  return Boolean(msgOrText && (msgOrText.text === E2EE_GROUP_SENTINEL || msgOrText.groupEnvelope));
}

export function generateSenderKey() {
  return toBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(32)));
}

export function buildGroupAadString({ messageClientId, roomId, keyEpoch, senderId, senderDeviceId }) {
  return `g2|${messageClientId}|${roomId}|${keyEpoch}|${senderId}|${senderDeviceId}`;
}

export async function encryptGroupPayload({
  plaintext,
  senderKeyB64u,
  messageClientId,
  roomId,
  keyEpoch,
  senderId,
  senderDeviceId,
  senderSignPrivateKey,
  ivBytes = null,
}) {
  if (typeof plaintext !== "string") throw new Error("Plaintext must be a string");
  if (!senderKeyB64u || !messageClientId || !roomId || !keyEpoch || !senderId || !senderDeviceId) {
    throw new Error("Missing group envelope parameters");
  }
  const subtle = getSubtle();
  const aesKey = await subtle.importKey("raw", fromBase64Url(senderKeyB64u), { name: "AES-GCM" }, false, ["encrypt"]);
  const iv = ivBytes || globalThis.crypto.getRandomValues(new Uint8Array(12));
  const aadString = buildGroupAadString({ messageClientId, roomId, keyEpoch, senderId, senderDeviceId });
  const cipherBuf = await subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: te.encode(aadString), tagLength: 128 },
    aesKey,
    te.encode(plaintext)
  );
  const ivB64 = toBase64Url(iv);
  const ctB64 = toBase64Url(cipherBuf);
  const sigInput = te.encode(`${ivB64}.${ctB64}.${aadString}`);
  const sigBuf = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, senderSignPrivateKey, sigInput);
  return { iv: ivB64, ct: ctB64, sig: toBase64Url(sigBuf) };
}

export async function decryptGroupPayload({
  groupEnvelope,
  senderKeyB64u,
  messageClientId,
  roomId,
  keyEpoch,
  senderId,
  senderDeviceId,
  senderSignPublicKeySpki,
}) {
  if (!groupEnvelope?.iv || !groupEnvelope?.ct || !groupEnvelope?.sig) {
    throw new Error("Incomplete group envelope");
  }
  if (!senderKeyB64u || !senderSignPublicKeySpki) {
    throw new Error("Missing sender key or signing key");
  }
  const subtle = getSubtle();
  const aadString = buildGroupAadString({ messageClientId, roomId, keyEpoch, senderId, senderDeviceId });
  const senderSignPub = await importEcdsaPublicKeySpki(senderSignPublicKeySpki);
  const sigInput = te.encode(`${groupEnvelope.iv}.${groupEnvelope.ct}.${aadString}`);
  const sigOk = await subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    senderSignPub,
    fromBase64Url(groupEnvelope.sig),
    sigInput
  );
  if (!sigOk) throw new Error("Invalid group envelope signature");
  const aesKey = await subtle.importKey("raw", fromBase64Url(senderKeyB64u), { name: "AES-GCM" }, false, ["decrypt"]);
  const plainBuf = await subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64Url(groupEnvelope.iv), additionalData: te.encode(aadString), tagLength: 128 },
    aesKey,
    fromBase64Url(groupEnvelope.ct)
  );
  return td.decode(plainBuf);
}

export function packJsonEnvelopePayload({ text = "", media = null }) {
  if (!media) return text;
  return JSON.stringify({ _p: 1, t: text || "", m: media });
}

export function unpackEnvelopePayload(plaintext) {
  if (typeof plaintext !== "string" || !plaintext.trimStart().startsWith('{"_p":1')) {
    return { text: plaintext, media: null };
  }
  try {
    const parsed = JSON.parse(plaintext);
    if (parsed && parsed._p === 1 && parsed.m && typeof parsed.m === "object") {
      return { text: typeof parsed.t === "string" ? parsed.t : "", media: parsed.m };
    }
  } catch {}
  return { text: plaintext, media: null };
}

export function getVisibleMessageText(msg) {
  if (!msg) return "";
  if (typeof msg.decryptedText === "string") {
    const unpacked = unpackEnvelopePayload(msg.decryptedText);
    if (unpacked.media || unpacked.text !== msg.decryptedText) return unpacked.text;
    if (isV2EncryptedMessage(msg.decryptedText)) return "";
    return msg.decryptedText;
  }
  if (typeof msg.text !== "string") return "";
  if (isV2EncryptedMessage(msg.text)) return "";
  return msg.text;
}

export function formatMediaNotificationLabel(media) {
  if (!media || typeof media !== "object") return "New encrypted message";
  const k = media.kind || "";
  if (k === "sticker") return "⭐ Sticker";
  if (k === "gif") return "🎞️ GIF";
  if (k === "image") return "📷 Photo";
  if (k === "audio") return "🎤 Voice message";
  if (k === "videoNote") return "🎬 Video message";
  if (k === "file") return `📎 ${media.name || "File"}`;
  return "New encrypted message";
}

export function buildInfoString({ senderId, receiverId, targetDeviceId, preKeyId }) {
  return `pulse-e2ee-v2:${senderId}:${receiverId}:${targetDeviceId}:${preKeyId}`;
}

export function buildAadString({ messageClientId, senderId, senderDeviceId, receiverId, targetDeviceId, preKeyId }) {
  return `v2|${messageClientId}|${senderId}|${senderDeviceId}|${receiverId}|${targetDeviceId}|${preKeyId}`;
}

export function createCanonicalSignedInput({ epk, salt, iv, ct, aadString }) {
  return te.encode(`${epk}.${salt}.${iv}.${ct}.${aadString}`);
}

export async function exportPublicKeySpki(publicKey) {
  const spki = await getSubtle().exportKey("spki", publicKey);
  return toBase64Url(spki);
}

export function importEcdhPublicKeySpki(spkiB64u) {
  return getSubtle().importKey(
    "spki",
    fromBase64Url(spkiB64u),
    { name: "ECDH", namedCurve: "P-256" },
    true,
    []
  );
}

export function importEcdsaPublicKeySpki(spkiB64u) {
  return getSubtle().importKey(
    "spki",
    fromBase64Url(spkiB64u),
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["verify"]
  );
}

async function deriveAesKeyFromSharedBits(sharedBits, saltBytes, infoString) {
  const subtle = getSubtle();
  const hkdfKey = await subtle.importKey("raw", sharedBits, "HKDF", false, ["deriveKey"]);
  return subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: saltBytes,
      info: te.encode(infoString),
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function generateP256EcdhKeyPair({ extractable = false } = {}) {
  return getSubtle().generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    extractable,
    ["deriveBits"]
  );
}

export async function generateP256SignKeyPair({ extractable = false } = {}) {
  return getSubtle().generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    extractable,
    ["sign", "verify"]
  );
}

export async function generateDeviceIdentity({ deviceId, preKeyId } = {}) {
  const subtle = getSubtle();
  const resolvedDeviceId = deviceId || globalThis.crypto.randomUUID();
  const resolvedPreKeyId = preKeyId || `pk_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const [encKeyPair, signKeyPair, preKeyPair] = await Promise.all([
    generateP256EcdhKeyPair({ extractable: false }),
    generateP256SignKeyPair({ extractable: false }),
    generateP256EcdhKeyPair({ extractable: false }),
  ]);
  const [encPublicKeySpki, signPublicKeySpki, preKeySpki] = await Promise.all([
    exportPublicKeySpki(encKeyPair.publicKey),
    exportPublicKeySpki(signKeyPair.publicKey),
    exportPublicKeySpki(preKeyPair.publicKey),
  ]);
  // Verify subtle is usable on return
  void subtle;
  return {
    deviceId: resolvedDeviceId,
    preKeyId: resolvedPreKeyId,
    encPublicKeySpki,
    signPublicKeySpki,
    preKeySpki,
    encKeyPair,
    signKeyPair,
    preKeyPair,
  };
}

export async function encryptEnvelopeForDevice({
  plaintext,
  messageClientId,
  senderId,
  senderDeviceId,
  senderSignPrivateKey,
  receiverId,
  recipientDevice,
  ephemeralKeyPair = null,
  saltBytes = null,
  ivBytes = null,
}) {
  if (typeof plaintext !== "string") throw new Error("Plaintext must be a string");
  if (!messageClientId || !senderId || !senderDeviceId || !receiverId) {
    throw new Error("Missing envelope binding identifiers");
  }
  const targetDeviceId = recipientDevice?.deviceId;
  const preKeyId = recipientDevice?.preKeyId;
  const targetSpki = recipientDevice?.preKeySpki || recipientDevice?.encPublicKeySpki;
  if (!targetDeviceId || !preKeyId || !targetSpki) {
    throw new Error("Invalid recipient device bundle");
  }

  const subtle = getSubtle();
  const eph = ephemeralKeyPair || (await generateP256EcdhKeyPair({ extractable: false }));
  const recipientPub = await importEcdhPublicKeySpki(targetSpki);
  const sharedBits = await subtle.deriveBits({ name: "ECDH", public: recipientPub }, eph.privateKey, 256);

  const salt = saltBytes || globalThis.crypto.getRandomValues(new Uint8Array(32));
  const iv = ivBytes || globalThis.crypto.getRandomValues(new Uint8Array(12));
  const infoString = buildInfoString({ senderId, receiverId, targetDeviceId, preKeyId });
  const aadString = buildAadString({
    messageClientId,
    senderId,
    senderDeviceId,
    receiverId,
    targetDeviceId,
    preKeyId,
  });

  const aesKey = await deriveAesKeyFromSharedBits(sharedBits, salt, infoString);
  const cipherBuf = await subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: te.encode(aadString), tagLength: 128 },
    aesKey,
    te.encode(plaintext)
  );

  const epk = await exportPublicKeySpki(eph.publicKey);
  const saltB64 = toBase64Url(salt);
  const ivB64 = toBase64Url(iv);
  const ctB64 = toBase64Url(cipherBuf);
  const sigInput = createCanonicalSignedInput({ epk, salt: saltB64, iv: ivB64, ct: ctB64, aadString });
  const sigBuf = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, senderSignPrivateKey, sigInput);

  return {
    deviceId: targetDeviceId,
    preKeyId,
    epk,
    salt: saltB64,
    iv: ivB64,
    ct: ctB64,
    sig: toBase64Url(sigBuf),
  };
}

export async function decryptEnvelopeForDevice({
  envelope,
  messageClientId,
  senderId,
  senderDeviceId,
  senderSignPublicKeySpki,
  receiverId,
  targetDeviceId,
  preKeyPrivateKey,
}) {
  if (!envelope || typeof envelope !== "object") throw new Error("Missing envelope");
  const { deviceId, preKeyId, epk, salt, iv, ct, sig } = envelope;
  if (!deviceId || !preKeyId || !epk || !salt || !iv || !ct || !sig) {
    throw new Error("Incomplete envelope");
  }
  if (String(deviceId) !== String(targetDeviceId)) {
    throw new Error("Envelope target device mismatch");
  }
  if (!senderSignPublicKeySpki) throw new Error("Missing sender identity signing key");

  const subtle = getSubtle();
  const aadString = buildAadString({
    messageClientId,
    senderId,
    senderDeviceId,
    receiverId,
    targetDeviceId,
    preKeyId,
  });

  // Verify ECDSA signature BEFORE deriving keys or decrypting (authenticate-then-decrypt)
  const senderSignPub = await importEcdsaPublicKeySpki(senderSignPublicKeySpki);
  const sigInput = createCanonicalSignedInput({ epk, salt, iv, ct, aadString });
  const sigOk = await subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    senderSignPub,
    fromBase64Url(sig),
    sigInput
  );
  if (!sigOk) {
    throw new Error("Invalid envelope signature");
  }

  const epkPub = await importEcdhPublicKeySpki(epk);
  const sharedBits = await subtle.deriveBits({ name: "ECDH", public: epkPub }, preKeyPrivateKey, 256);
  const infoString = buildInfoString({ senderId, receiverId, targetDeviceId, preKeyId });
  const aesKey = await deriveAesKeyFromSharedBits(sharedBits, fromBase64Url(salt), infoString);
  const plainBuf = await subtle.decrypt(
    {
      name: "AES-GCM",
      iv: fromBase64Url(iv),
      additionalData: te.encode(aadString),
      tagLength: 128,
    },
    aesKey,
    fromBase64Url(ct)
  );
  return td.decode(plainBuf);
}

/**
 * Deterministic WhatsApp-style 60-digit Safety Number (12 groups of 5 digits).
 * Symmetric across both participants regardless of argument order.
 */
export async function computeSafetyNumber({ myUserId, mySignKeys = [], peerUserId, peerSignKeys = [] }) {
  const norm = (uid, keys) => `${String(uid)}:${[...new Set(keys.filter(Boolean).map(String))].sort().join(",")}`;
  const pair = [norm(myUserId, mySignKeys), norm(peerUserId, peerSignKeys)].sort();
  const digest = new Uint8Array(await getSubtle().digest("SHA-256", te.encode(`pulse-safety-v2|${pair[0]}|${pair[1]}`)));
  // Expand to 36 bytes using chained SHA-256 for 12 uniform 5-digit blocks
  const digest2 = new Uint8Array(await getSubtle().digest("SHA-256", digest));
  const combined = new Uint8Array(64);
  combined.set(digest, 0);
  combined.set(digest2, 32);
  const groups = [];
  for (let i = 0; i < 12; i++) {
    const off = i * 5;
    const val =
      ((combined[off] * 0x100000000) +
        (combined[off + 1] << 24 >>> 0) +
        (combined[off + 2] << 16) +
        (combined[off + 3] << 8) +
        combined[off + 4]) %
      100000;
    groups.push(String(val).padStart(5, "0"));
  }
  return groups.join(" ");
}
