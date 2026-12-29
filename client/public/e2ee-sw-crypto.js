// Classic Service Worker helper for local on-device E2EE v2 push decryption.
// Loaded via importScripts("/e2ee-sw-crypto.js") from sw.js.
// Mirrors client/src/lib/e2eeV2.js wire format byte-for-byte with zero dependencies.
(function (root) {
  "use strict";

  var IDB_NAME = "pulse-e2ee-v2";
  var IDB_VERSION = 2;
  var STORE_META = "meta";
  var STORE_KEYS = "keys";
  var STORE_SENDER_KEYS = "senderKeys";
  var FALLBACK_TEXT = "New encrypted message";
  var te = new TextEncoder();
  var td = new TextDecoder();

  function fromBase64Url(str) {
    if (typeof str !== "string" || !str.length) throw new Error("Invalid base64url string");
    if (!/^[A-Za-z0-9_-]+$/.test(str)) throw new Error("Invalid base64url characters");
    var padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
    var bin = atob(padded);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function buildInfoString(senderId, receiverId, targetDeviceId, preKeyId) {
    return "pulse-e2ee-v2:" + senderId + ":" + receiverId + ":" + targetDeviceId + ":" + preKeyId;
  }

  function buildAadString(messageClientId, senderId, senderDeviceId, receiverId, targetDeviceId, preKeyId) {
    return "v2|" + messageClientId + "|" + senderId + "|" + senderDeviceId + "|" + receiverId + "|" + targetDeviceId + "|" + preKeyId;
  }

  function createCanonicalSignedInput(epk, salt, iv, ct, aadString) {
    return te.encode(epk + "." + salt + "." + iv + "." + ct + "." + aadString);
  }

  function openIdentityDb() {
    return new Promise(function (resolve, reject) {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB unavailable"));
        return;
      }
      var req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META);
        if (!db.objectStoreNames.contains(STORE_KEYS)) db.createObjectStore(STORE_KEYS);
        if (!db.objectStoreNames.contains(STORE_SENDER_KEYS)) db.createObjectStore(STORE_SENDER_KEYS);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error("IndexedDB open failed")); };
    });
  }

  function idbGet(db, store, key) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(store, "readonly");
      var req = tx.objectStore(store).get(key);
      req.onsuccess = function () { resolve(req.result != null ? req.result : null); };
      req.onerror = function () { reject(req.error); };
    });
  }

  async function decryptEnvelopeForDevice(params) {
    var envelope = params && params.envelope;
    if (!envelope || typeof envelope !== "object") throw new Error("Missing envelope");
    var deviceId = envelope.deviceId;
    var preKeyId = envelope.preKeyId;
    var epk = envelope.epk;
    var salt = envelope.salt;
    var iv = envelope.iv;
    var ct = envelope.ct;
    var sig = envelope.sig;
    if (!deviceId || !preKeyId || !epk || !salt || !iv || !ct || !sig) {
      throw new Error("Incomplete envelope");
    }
    if (String(deviceId) !== String(params.targetDeviceId)) {
      throw new Error("Envelope target device mismatch");
    }
    if (!params.senderSignPublicKeySpki) throw new Error("Missing sender identity signing key");

    var subtle = root.crypto && root.crypto.subtle;
    if (!subtle) throw new Error("WebCrypto unavailable");

    var aadString = buildAadString(
      params.messageClientId,
      params.senderId,
      params.senderDeviceId,
      params.receiverId,
      params.targetDeviceId,
      preKeyId
    );

    // Authenticate-then-decrypt: verify sender ECDSA signature before ECDH/AES-GCM
    var senderSignPub = await subtle.importKey(
      "spki",
      fromBase64Url(params.senderSignPublicKeySpki),
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["verify"]
    );
    var sigInput = createCanonicalSignedInput(epk, salt, iv, ct, aadString);
    var sigOk = await subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      senderSignPub,
      fromBase64Url(sig),
      sigInput
    );
    if (!sigOk) throw new Error("Invalid envelope signature");

    var epkPub = await subtle.importKey(
      "spki",
      fromBase64Url(epk),
      { name: "ECDH", namedCurve: "P-256" },
      true,
      []
    );
    var sharedBits = await subtle.deriveBits({ name: "ECDH", public: epkPub }, params.preKeyPrivateKey, 256);
    var hkdfKey = await subtle.importKey("raw", sharedBits, "HKDF", false, ["deriveKey"]);
    var infoString = buildInfoString(params.senderId, params.receiverId, params.targetDeviceId, preKeyId);
    var aesKey = await subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: fromBase64Url(salt), info: te.encode(infoString) },
      hkdfKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );
    var plainBuf = await subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64Url(iv), additionalData: te.encode(aadString), tagLength: 128 },
      aesKey,
      fromBase64Url(ct)
    );
    return td.decode(plainBuf);
  }

  function formatDecryptedPreview(plaintext) {
    if (typeof plaintext !== "string") return FALLBACK_TEXT;
    if (plaintext.startsWith('{"_p":1,')) {
      try {
        var parsed = JSON.parse(plaintext);
        if (parsed && parsed._p === 1 && parsed.m) {
          var k = parsed.m.kind;
          if (k === "sticker") return "⭐ Sticker";
          if (k === "gif") return "🎞️ GIF";
          if (k === "image") return "📷 Photo";
          if (k === "audio") return "🎤 Voice message";
          if (k === "videoNote") return "🎬 Video message";
          if (k === "file") return "📎 " + (parsed.m.name || "File");
        }
      } catch {}
    }
    var trimmed = plaintext.trim();
    if (!trimmed) return FALLBACK_TEXT;
    return trimmed.length > 120 ? trimmed.slice(0, 120) + "…" : trimmed;
  }

  async function resolveV2PushBody(pushPayload, options) {
    var d = pushPayload && pushPayload.data;
    var ver = d ? String(d.e2eeV) : "";
    if (!d || (ver !== "2" && ver !== "2g")) {
      return (pushPayload && pushPayload.body) || "New activity in Pulse Messenger";
    }
    if (ver === "2g") {
      if (!d.gEnv || !d.senderSignKey || !d.senderId || !d.senderDeviceId || !d.chatId || !d.clientMsgId) {
        return FALLBACK_TEXT;
      }
      var gdb = null;
      try {
        var gEnv = typeof d.gEnv === "string" ? JSON.parse(d.gEnv) : d.gEnv;
        var sk;
        if (options && typeof options.loadSenderKey === "function") {
          sk = await options.loadSenderKey(d);
        } else {
          gdb = await openIdentityDb();
          var rec = await idbGet(gdb, STORE_SENDER_KEYS, d.chatId + ":" + (d.keyEpoch || 1) + ":" + d.senderId + ":" + d.senderDeviceId);
          sk = rec && rec.senderKeyB64u;
        }
        if (!sk) return FALLBACK_TEXT;
        var subtle = root.crypto && root.crypto.subtle;
        var aad = "g2|" + d.clientMsgId + "|" + d.chatId + "|" + (d.keyEpoch || 1) + "|" + d.senderId + "|" + d.senderDeviceId;
        var signPub = await subtle.importKey("spki", fromBase64Url(d.senderSignKey), { name: "ECDSA", namedCurve: "P-256" }, true, ["verify"]);
        var sigOk = await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, signPub, fromBase64Url(gEnv.sig), te.encode(gEnv.iv + "." + gEnv.ct + "." + aad));
        if (!sigOk) return FALLBACK_TEXT;
        var aesKey = await subtle.importKey("raw", fromBase64Url(sk), { name: "AES-GCM" }, false, ["decrypt"]);
        var plainBuf = await subtle.decrypt({ name: "AES-GCM", iv: fromBase64Url(gEnv.iv), additionalData: te.encode(aad), tagLength: 128 }, aesKey, fromBase64Url(gEnv.ct));
        return formatDecryptedPreview(td.decode(plainBuf));
      } catch {
        return FALLBACK_TEXT;
      } finally {
        if (gdb && typeof gdb.close === "function") gdb.close();
      }
    }
    if (!d.env || !d.senderSignKey || !d.senderId || !d.senderDeviceId || !d.receiverId || !d.clientMsgId) {
      return FALLBACK_TEXT;
    }
    var db = null;
    try {
      var envelope = typeof d.env === "string" ? JSON.parse(d.env) : d.env;
      var loadIdentity = options && options.loadIdentity;
      var local;
      if (typeof loadIdentity === "function") {
        local = await loadIdentity(envelope.preKeyId);
      } else {
        db = await openIdentityDb();
        var meta = await idbGet(db, STORE_META, "identity");
        if (!meta || !meta.deviceId) return FALLBACK_TEXT;
        var preKeyPriv =
          (await idbGet(db, STORE_KEYS, "preKey:" + envelope.preKeyId)) ||
          (await idbGet(db, STORE_KEYS, "encPrivate"));
        local = { deviceId: meta.deviceId, preKeyPrivateKey: preKeyPriv };
      }
      if (!local || !local.deviceId || !local.preKeyPrivateKey) return FALLBACK_TEXT;
      if (d.targetDeviceId && String(d.targetDeviceId) !== String(local.deviceId)) {
        return FALLBACK_TEXT;
      }
      var plaintext = await decryptEnvelopeForDevice({
        envelope: envelope,
        messageClientId: d.clientMsgId,
        senderId: d.senderId,
        senderDeviceId: d.senderDeviceId,
        senderSignPublicKeySpki: d.senderSignKey,
        receiverId: d.receiverId,
        targetDeviceId: local.deviceId,
        preKeyPrivateKey: local.preKeyPrivateKey,
      });
      return formatDecryptedPreview(plaintext);
    } catch {
      return FALLBACK_TEXT;
    } finally {
      if (db && typeof db.close === "function") db.close();
    }
  }

  var api = {
    FALLBACK_TEXT: FALLBACK_TEXT,
    fromBase64Url: fromBase64Url,
    decryptEnvelopeForDevice: decryptEnvelopeForDevice,
    resolveV2PushBody: resolveV2PushBody,
  };

  root.PulseE2eeSw = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof self !== "undefined" ? self : globalThis);
