package com.navodita.pulse;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Log;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Arrays;
import java.util.UUID;

import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.KeyGenerator;
import javax.crypto.Mac;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * True End-to-End Encryption (v2) engine matching client/src/lib/e2eeV2.js byte-for-byte.
 * Uses ephemeral-static ECDH P-256 + HKDF-SHA256 + AES-256-GCM + ECDSA (IEEE P1363 64-byte sig).
 * Private keys stay protected inside Android Keystore (API 31+ native ECDH, API 24-30 AES-GCM wrapped).
 */
public final class E2eeCrypto {
    private static final String TAG = "PulseE2eeV2";
    private static final String PREFS_NAME = "pulse_e2ee_v2_prefs";
    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";
    private static final String SIGN_ALIAS = "pulse_e2ee_v2_sign";
    private static final String ENC_ALIAS = "pulse_e2ee_v2_enc";
    private static final String WRAP_ALIAS = "pulse_e2ee_v2_wrap";
    private static final long PREKEY_TTL_MS = 7L * 24L * 60L * 60L * 1000L;
    private static final SecureRandom RNG = new SecureRandom();

    private E2eeCrypto() {}

    // --- Pure cross-platform primitives (tested directly in JVM JUnit against WebCrypto vectors) ---

    private static final char[] B64U_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".toCharArray();
    private static final int[] B64U_INV = new int[128];
    static {
        Arrays.fill(B64U_INV, -1);
        for (int i = 0; i < B64U_CHARS.length; i++) B64U_INV[B64U_CHARS[i]] = i;
    }

    public static String toBase64Url(byte[] bytes) {
        StringBuilder sb = new StringBuilder((bytes.length * 4 + 2) / 3);
        int i = 0;
        while (i < bytes.length) {
            int b0 = bytes[i++] & 0xff;
            int b1 = i < bytes.length ? (bytes[i++] & 0xff) : -1;
            int b2 = i < bytes.length ? (bytes[i++] & 0xff) : -1;
            sb.append(B64U_CHARS[b0 >>> 2]);
            sb.append(B64U_CHARS[((b0 & 0x03) << 4) | (b1 >= 0 ? (b1 >>> 4) : 0)]);
            if (b1 >= 0) sb.append(B64U_CHARS[((b1 & 0x0f) << 2) | (b2 >= 0 ? (b2 >>> 6) : 0)]);
            if (b2 >= 0) sb.append(B64U_CHARS[b2 & 0x3f]);
        }
        return sb.toString();
    }

    public static byte[] fromBase64Url(String str) {
        if (str == null || str.isEmpty()) throw new IllegalArgumentException("Empty base64url");
        int len = str.length();
        ByteArrayOutputStream out = new ByteArrayOutputStream((len * 3) / 4);
        int i = 0;
        while (i < len) {
            int c0 = b64Val(str.charAt(i++));
            if (i >= len) throw new IllegalArgumentException("Invalid base64url length");
            int c1 = b64Val(str.charAt(i++));
            out.write((c0 << 2) | (c1 >>> 4));
            if (i < len) {
                int c2 = b64Val(str.charAt(i++));
                out.write(((c1 & 0x0f) << 4) | (c2 >>> 2));
                if (i < len) {
                    int c3 = b64Val(str.charAt(i++));
                    out.write(((c2 & 0x03) << 6) | c3);
                }
            }
        }
        return out.toByteArray();
    }

    private static int b64Val(char c) {
        int v = c < 128 ? B64U_INV[c] : -1;
        if (v < 0) throw new IllegalArgumentException("Invalid base64url char");
        return v;
    }

    public static String buildInfoString(String senderId, String receiverId, String targetDeviceId, String preKeyId) {
        return "pulse-e2ee-v2:" + senderId + ":" + receiverId + ":" + targetDeviceId + ":" + preKeyId;
    }

    public static String buildAadString(
        String messageClientId,
        String senderId,
        String senderDeviceId,
        String receiverId,
        String targetDeviceId,
        String preKeyId
    ) {
        return "v2|" + messageClientId + "|" + senderId + "|" + senderDeviceId + "|"
            + receiverId + "|" + targetDeviceId + "|" + preKeyId;
    }

    public static byte[] createCanonicalSignedInput(String epk, String salt, String iv, String ct, String aadString) {
        return (epk + "." + salt + "." + iv + "." + ct + "." + aadString).getBytes(StandardCharsets.UTF_8);
    }

    public static byte[] hkdfSha256(byte[] ikm, byte[] salt, byte[] info, int outLen) throws Exception {
        Mac hmac = Mac.getInstance("HmacSHA256");
        byte[] effectiveSalt = (salt != null && salt.length > 0) ? salt : new byte[32];
        hmac.init(new SecretKeySpec(effectiveSalt, "HmacSHA256"));
        byte[] prk = hmac.doFinal(ikm);

        ByteArrayOutputStream okm = new ByteArrayOutputStream(outLen);
        byte[] prev = new byte[0];
        int counter = 1;
        while (okm.size() < outLen) {
            hmac.init(new SecretKeySpec(prk, "HmacSHA256"));
            hmac.update(prev);
            if (info != null) hmac.update(info);
            hmac.update((byte) counter++);
            prev = hmac.doFinal();
            okm.write(prev, 0, Math.min(prev.length, outLen - okm.size()));
        }
        return okm.toByteArray();
    }

    public static PublicKey importEcPublicKeySpki(String spkiB64u) throws Exception {
        return KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(fromBase64Url(spkiB64u)));
    }

    public static PrivateKey importEcPrivateKeyPkcs8(String pkcs8B64u) throws Exception {
        return KeyFactory.getInstance("EC").generatePrivate(new PKCS8EncodedKeySpec(fromBase64Url(pkcs8B64u)));
    }

    public static byte[] derToP1363(byte[] der, int partSize) {
        if (der == null || der.length < 8 || der[0] != 0x30) {
            throw new IllegalArgumentException("Invalid DER ECDSA signature");
        }
        int idx = 2;
        if ((der[1] & 0x80) != 0) idx = 2 + (der[1] & 0x7f);
        if (der[idx++] != 0x02) throw new IllegalArgumentException("Invalid DER r marker");
        int rLen = der[idx++] & 0xff;
        byte[] r = Arrays.copyOfRange(der, idx, idx + rLen);
        idx += rLen;
        if (der[idx++] != 0x02) throw new IllegalArgumentException("Invalid DER s marker");
        int sLen = der[idx++] & 0xff;
        byte[] s = Arrays.copyOfRange(der, idx, idx + sLen);

        byte[] out = new byte[partSize * 2];
        copyIntToFixed(r, out, 0, partSize);
        copyIntToFixed(s, out, partSize, partSize);
        return out;
    }

    private static void copyIntToFixed(byte[] src, byte[] dst, int dstOffset, int size) {
        int srcStart = 0;
        while (srcStart < src.length && src[srcStart] == 0 && (src.length - srcStart) > size) {
            srcStart++;
        }
        int len = Math.min(src.length - srcStart, size);
        System.arraycopy(src, src.length - len, dst, dstOffset + (size - len), len);
    }

    public static byte[] p1363ToDer(byte[] sig, int partSize) {
        if (sig == null || sig.length != partSize * 2) {
            throw new IllegalArgumentException("Invalid P1363 ECDSA signature length");
        }
        byte[] r = toDerUnsignedInt(Arrays.copyOfRange(sig, 0, partSize));
        byte[] s = toDerUnsignedInt(Arrays.copyOfRange(sig, partSize, partSize * 2));
        int totalLen = 2 + r.length + 2 + s.length;
        ByteArrayOutputStream out = new ByteArrayOutputStream(totalLen + 4);
        out.write(0x30);
        if (totalLen >= 128) out.write(0x81);
        out.write(totalLen);
        out.write(0x02);
        out.write(r.length);
        out.write(r, 0, r.length);
        out.write(0x02);
        out.write(s.length);
        out.write(s, 0, s.length);
        return out.toByteArray();
    }

    private static byte[] toDerUnsignedInt(byte[] raw) {
        int start = 0;
        while (start < raw.length - 1 && raw[start] == 0) start++;
        int len = raw.length - start;
        boolean padZero = (raw[start] & 0x80) != 0;
        byte[] out = new byte[len + (padZero ? 1 : 0)];
        System.arraycopy(raw, start, out, padZero ? 1 : 0, len);
        return out;
    }

    public static JSONObject encryptEnvelope(
        String plaintext,
        String messageClientId,
        String senderId,
        String senderDeviceId,
        PrivateKey senderSignPrivateKey,
        String receiverId,
        String targetDeviceId,
        String preKeyId,
        String recipientPreKeySpki
    ) throws Exception {
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("EC");
        kpg.initialize(new ECGenParameterSpec("secp256r1"), RNG);
        KeyPair eph = kpg.generateKeyPair();

        PublicKey recipientPub = importEcPublicKeySpki(recipientPreKeySpki);
        KeyAgreement ka = KeyAgreement.getInstance("ECDH");
        ka.init(eph.getPrivate());
        ka.doPhase(recipientPub, true);
        byte[] sharedSecret = ka.generateSecret();

        byte[] salt = new byte[32];
        byte[] iv = new byte[12];
        RNG.nextBytes(salt);
        RNG.nextBytes(iv);

        String infoStr = buildInfoString(senderId, receiverId, targetDeviceId, preKeyId);
        String aadStr = buildAadString(messageClientId, senderId, senderDeviceId, receiverId, targetDeviceId, preKeyId);
        byte[] aesKeyBytes = hkdfSha256(sharedSecret, salt, infoStr.getBytes(StandardCharsets.UTF_8), 32);

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(aesKeyBytes, "AES"), new GCMParameterSpec(128, iv));
        cipher.updateAAD(aadStr.getBytes(StandardCharsets.UTF_8));
        byte[] ctBytes = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));

        String epkB64 = toBase64Url(eph.getPublic().getEncoded());
        String saltB64 = toBase64Url(salt);
        String ivB64 = toBase64Url(iv);
        String ctB64 = toBase64Url(ctBytes);

        Signature signer = Signature.getInstance("SHA256withECDSA");
        signer.initSign(senderSignPrivateKey, RNG);
        signer.update(createCanonicalSignedInput(epkB64, saltB64, ivB64, ctB64, aadStr));
        String sigB64 = toBase64Url(derToP1363(signer.sign(), 32));

        JSONObject env = new JSONObject();
        env.put("deviceId", targetDeviceId);
        env.put("preKeyId", preKeyId);
        env.put("epk", epkB64);
        env.put("salt", saltB64);
        env.put("iv", ivB64);
        env.put("ct", ctB64);
        env.put("sig", sigB64);
        return env;
    }

    public static String decryptEnvelope(
        JSONObject envelope,
        String messageClientId,
        String senderId,
        String senderDeviceId,
        String senderSignPublicKeySpki,
        String receiverId,
        String targetDeviceId,
        PrivateKey preKeyPrivateKey
    ) throws Exception {
        String envDeviceId = envelope.getString("deviceId");
        String preKeyId = envelope.getString("preKeyId");
        String epk = envelope.getString("epk");
        String salt = envelope.getString("salt");
        String iv = envelope.getString("iv");
        String ct = envelope.getString("ct");
        String sig = envelope.getString("sig");

        if (!targetDeviceId.equals(envDeviceId)) {
            throw new SecurityException("Envelope target device mismatch");
        }
        String aadStr = buildAadString(messageClientId, senderId, senderDeviceId, receiverId, targetDeviceId, preKeyId);

        // Authenticate-then-decrypt: verify sender ECDSA signature before ECDH / AES-GCM
        PublicKey senderSignPub = importEcPublicKeySpki(senderSignPublicKeySpki);
        Signature verifier = Signature.getInstance("SHA256withECDSA");
        verifier.initVerify(senderSignPub);
        verifier.update(createCanonicalSignedInput(epk, salt, iv, ct, aadStr));
        if (!verifier.verify(p1363ToDer(fromBase64Url(sig), 32))) {
            throw new SecurityException("Invalid envelope signature");
        }

        PublicKey epkPub = importEcPublicKeySpki(epk);
        KeyAgreement ka = KeyAgreement.getInstance("ECDH");
        ka.init(preKeyPrivateKey);
        ka.doPhase(epkPub, true);
        byte[] sharedSecret = ka.generateSecret();

        String infoStr = buildInfoString(senderId, receiverId, targetDeviceId, preKeyId);
        byte[] aesKeyBytes = hkdfSha256(sharedSecret, fromBase64Url(salt), infoStr.getBytes(StandardCharsets.UTF_8), 32);

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(aesKeyBytes, "AES"), new GCMParameterSpec(128, fromBase64Url(iv)));
        cipher.updateAAD(aadStr.getBytes(StandardCharsets.UTF_8));
        byte[] plainBytes = cipher.doFinal(fromBase64Url(ct));
        return new String(plainBytes, StandardCharsets.UTF_8);
    }

    // --- Android Keystore Device Identity Management (API 24+ safe) ---

    public static synchronized JSONObject ensureDeviceIdentity(Context ctx) throws Exception {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String deviceId = prefs.getString("device_id", null);
        if (deviceId == null || deviceId.isEmpty()) {
            deviceId = UUID.randomUUID().toString();
            prefs.edit().putString("device_id", deviceId).apply();
        }

        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);

        if (!ks.containsAlias(SIGN_ALIAS)) {
            KeyPairGenerator kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, ANDROID_KEYSTORE);
            KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                SIGN_ALIAS,
                KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY
            )
                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .build();
            kpg.initialize(spec);
            kpg.generateKeyPair();
        }
        String signPubSpki = toBase64Url(ks.getCertificate(SIGN_ALIAS).getPublicKey().getEncoded());

        String encPubSpki = ensureEcdhKeySpki(prefs, ks, ENC_ALIAS);
        String preKeyId = prefs.getString("pre_key_id", null);
        long preKeyExp = prefs.getLong("pre_key_exp", 0L);
        boolean rotated = false;
        String preKeySpki;
        if (preKeyId == null || System.currentTimeMillis() >= preKeyExp) {
            JSONObject rot = rotatePreKeyLocked(prefs, ks);
            preKeyId = rot.getString("preKeyId");
            preKeySpki = rot.getString("preKeySpki");
            preKeyExp = rot.getLong("preKeyExpiresAt");
            rotated = true;
        } else {
            preKeySpki = ensureEcdhKeySpki(prefs, ks, "pulse_e2ee_v2_pk_" + preKeyId);
        }

        JSONObject res = new JSONObject();
        res.put("deviceId", deviceId);
        res.put("signPublicKeySpki", signPubSpki);
        res.put("encPublicKeySpki", encPubSpki);
        res.put("preKeyId", preKeyId);
        res.put("preKeySpki", preKeySpki);
        res.put("preKeyExpiresAt", preKeyExp);
        res.put("rotated", rotated);
        return res;
    }

    public static synchronized JSONObject rotatePreKey(Context ctx) throws Exception {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        return rotatePreKeyLocked(prefs, ks);
    }

    private static JSONObject rotatePreKeyLocked(SharedPreferences prefs, KeyStore ks) throws Exception {
        String preKeyId = "pk_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
        String preKeySpki = ensureEcdhKeySpki(prefs, ks, "pulse_e2ee_v2_pk_" + preKeyId);
        long exp = System.currentTimeMillis() + PREKEY_TTL_MS;
        prefs.edit().putString("pre_key_id", preKeyId).putLong("pre_key_exp", exp).apply();
        JSONObject out = new JSONObject();
        out.put("preKeyId", preKeyId);
        out.put("preKeySpki", preKeySpki);
        out.put("preKeyExpiresAt", exp);
        return out;
    }

    private static String ensureEcdhKeySpki(SharedPreferences prefs, KeyStore ks, String alias) throws Exception {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (!ks.containsAlias(alias)) {
                KeyPairGenerator kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, ANDROID_KEYSTORE);
                KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_AGREE_KEY)
                    .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                    .build();
                kpg.initialize(spec);
                kpg.generateKeyPair();
            }
            return toBase64Url(ks.getCertificate(alias).getPublicKey().getEncoded());
        }
        // API 24-30 fallback: wrap PKCS8 ECDH private key with Android Keystore AES-256-GCM key
        String existingPub = prefs.getString("pub_" + alias, null);
        String existingWrapped = prefs.getString("wrapped_" + alias, null);
        if (existingPub != null && existingWrapped != null) {
            return existingPub;
        }
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("EC");
        kpg.initialize(new ECGenParameterSpec("secp256r1"), RNG);
        KeyPair kp = kpg.generateKeyPair();
        SecretKey wrapKey = getOrCreateWrapKey(ks);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, wrapKey);
        byte[] iv = c.getIV();
        byte[] enc = c.doFinal(kp.getPrivate().getEncoded());
        String pubB64 = toBase64Url(kp.getPublic().getEncoded());
        String wrappedB64 = toBase64Url(iv) + "." + toBase64Url(enc);
        prefs.edit().putString("pub_" + alias, pubB64).putString("wrapped_" + alias, wrappedB64).apply();
        return pubB64;
    }

    private static SecretKey getOrCreateWrapKey(KeyStore ks) throws Exception {
        if (!ks.containsAlias(WRAP_ALIAS)) {
            KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE);
            kg.init(new KeyGenParameterSpec.Builder(
                WRAP_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
            kg.generateKey();
        }
        return ((KeyStore.SecretKeyEntry) ks.getEntry(WRAP_ALIAS, null)).getSecretKey();
    }

    private static PrivateKey loadEcdhPrivateKey(SharedPreferences prefs, KeyStore ks, String alias) throws Exception {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (!ks.containsAlias(alias)) return null;
            return (PrivateKey) ks.getKey(alias, null);
        }
        String wrapped = prefs.getString("wrapped_" + alias, null);
        if (wrapped == null) return null;
        String[] parts = wrapped.split("\\.");
        if (parts.length != 2) return null;
        SecretKey wrapKey = getOrCreateWrapKey(ks);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, wrapKey, new GCMParameterSpec(128, fromBase64Url(parts[0])));
        byte[] pkcs8 = c.doFinal(fromBase64Url(parts[1]));
        return KeyFactory.getInstance("EC").generatePrivate(new PKCS8EncodedKeySpec(pkcs8));
    }

    public static String getDeviceId(Context ctx) {
        return ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString("device_id", null);
    }

    public static JSONObject encryptWithDeviceKey(
        Context ctx,
        String plaintext,
        String messageClientId,
        String senderId,
        String receiverId,
        String targetDeviceId,
        String preKeyId,
        String recipientPreKeySpki
    ) throws Exception {
        JSONObject id = ensureDeviceIdentity(ctx);
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        PrivateKey signPriv = (PrivateKey) ks.getKey(SIGN_ALIAS, null);
        return encryptEnvelope(
            plaintext,
            messageClientId,
            senderId,
            id.getString("deviceId"),
            signPriv,
            receiverId,
            targetDeviceId,
            preKeyId,
            recipientPreKeySpki
        );
    }

    public static String decryptWithDeviceKey(
        Context ctx,
        JSONObject envelope,
        String messageClientId,
        String senderId,
        String senderDeviceId,
        String senderSignPublicKeySpki,
        String receiverId
    ) throws Exception {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String myDeviceId = prefs.getString("device_id", null);
        if (myDeviceId == null) throw new IllegalStateException("No local E2EE device identity");
        String preKeyId = envelope.getString("preKeyId");
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        PrivateKey prePriv = loadEcdhPrivateKey(prefs, ks, "pulse_e2ee_v2_pk_" + preKeyId);
        if (prePriv == null) {
            prePriv = loadEcdhPrivateKey(prefs, ks, ENC_ALIAS);
        }
        if (prePriv == null) {
            throw new IllegalStateException("Missing local pre-key for envelope");
        }
        return decryptEnvelope(
            envelope,
            messageClientId,
            senderId,
            senderDeviceId,
            senderSignPublicKeySpki,
            receiverId,
            myDeviceId,
            prePriv
        );
    }

    // --- Group Sender Keys (v2g) & JSON Media Preview Formatting ---

    public static String buildGroupAadString(
        String messageClientId,
        String roomId,
        int keyEpoch,
        String senderId,
        String senderDeviceId
    ) {
        return "g2|" + messageClientId + "|" + roomId + "|" + keyEpoch + "|" + senderId + "|" + senderDeviceId;
    }

    public static JSONObject encryptGroupEnvelope(
        String plaintext,
        String senderKeyB64u,
        String messageClientId,
        String roomId,
        int keyEpoch,
        String senderId,
        String senderDeviceId,
        PrivateKey senderSignPrivateKey
    ) throws Exception {
        byte[] keyBytes = fromBase64Url(senderKeyB64u);
        byte[] iv = new byte[12];
        RNG.nextBytes(iv);
        String aadStr = buildGroupAadString(messageClientId, roomId, keyEpoch, senderId, senderDeviceId);

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(keyBytes, "AES"), new GCMParameterSpec(128, iv));
        cipher.updateAAD(aadStr.getBytes(StandardCharsets.UTF_8));
        byte[] ctBytes = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));

        String ivB64 = toBase64Url(iv);
        String ctB64 = toBase64Url(ctBytes);
        Signature signer = Signature.getInstance("SHA256withECDSA");
        signer.initSign(senderSignPrivateKey, RNG);
        signer.update((ivB64 + "." + ctB64 + "." + aadStr).getBytes(StandardCharsets.UTF_8));
        String sigB64 = toBase64Url(derToP1363(signer.sign(), 32));

        JSONObject out = new JSONObject();
        out.put("iv", ivB64);
        out.put("ct", ctB64);
        out.put("sig", sigB64);
        return out;
    }

    public static String decryptGroupEnvelope(
        JSONObject groupEnvelope,
        String senderKeyB64u,
        String messageClientId,
        String roomId,
        int keyEpoch,
        String senderId,
        String senderDeviceId,
        String senderSignPublicKeySpki
    ) throws Exception {
        String iv = groupEnvelope.getString("iv");
        String ct = groupEnvelope.getString("ct");
        String sig = groupEnvelope.getString("sig");
        String aadStr = buildGroupAadString(messageClientId, roomId, keyEpoch, senderId, senderDeviceId);

        PublicKey senderSignPub = importEcPublicKeySpki(senderSignPublicKeySpki);
        Signature verifier = Signature.getInstance("SHA256withECDSA");
        verifier.initVerify(senderSignPub);
        verifier.update((iv + "." + ct + "." + aadStr).getBytes(StandardCharsets.UTF_8));
        if (!verifier.verify(p1363ToDer(fromBase64Url(sig), 32))) {
            throw new SecurityException("Invalid group envelope signature");
        }

        byte[] keyBytes = fromBase64Url(senderKeyB64u);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(keyBytes, "AES"), new GCMParameterSpec(128, fromBase64Url(iv)));
        cipher.updateAAD(aadStr.getBytes(StandardCharsets.UTF_8));
        byte[] plainBytes = cipher.doFinal(fromBase64Url(ct));
        return new String(plainBytes, StandardCharsets.UTF_8);
    }

    public static synchronized void saveGroupSenderKey(
        Context ctx,
        String roomId,
        int keyEpoch,
        String senderId,
        String senderDeviceId,
        String senderKeyB64u
    ) throws Exception {
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        SecretKey wrapKey = getOrCreateWrapKey(ks);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, wrapKey);
        String wrapped = toBase64Url(c.getIV()) + "." + toBase64Url(c.doFinal(senderKeyB64u.getBytes(StandardCharsets.UTF_8)));
        String key = "gsk_" + roomId + "_" + keyEpoch + "_" + senderId + "_" + senderDeviceId;
        ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().putString(key, wrapped).apply();
    }

    public static String loadGroupSenderKey(
        Context ctx,
        String roomId,
        int keyEpoch,
        String senderId,
        String senderDeviceId
    ) throws Exception {
        String key = "gsk_" + roomId + "_" + keyEpoch + "_" + senderId + "_" + senderDeviceId;
        String wrapped = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString(key, null);
        if (wrapped == null) return null;
        String[] parts = wrapped.split("\\.");
        if (parts.length != 2) return null;
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        SecretKey wrapKey = getOrCreateWrapKey(ks);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, wrapKey, new GCMParameterSpec(128, fromBase64Url(parts[0])));
        return new String(c.doFinal(fromBase64Url(parts[1])), StandardCharsets.UTF_8);
    }

    public static JSONObject encryptGroupWithDeviceKey(
        Context ctx,
        String plaintext,
        String senderKeyB64u,
        String messageClientId,
        String roomId,
        int keyEpoch,
        String senderId
    ) throws Exception {
        JSONObject id = ensureDeviceIdentity(ctx);
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        PrivateKey signPriv = (PrivateKey) ks.getKey(SIGN_ALIAS, null);
        return encryptGroupEnvelope(
            plaintext,
            senderKeyB64u,
            messageClientId,
            roomId,
            keyEpoch,
            senderId,
            id.getString("deviceId"),
            signPriv
        );
    }

    public static String formatDecryptedPreview(String plaintext) {
        if (plaintext == null) return "New encrypted message";
        if (plaintext.startsWith("{\"_p\":1,")) {
            try {
                JSONObject obj = new JSONObject(plaintext);
                if (obj.optInt("_p", 0) == 1 && obj.has("m")) {
                    JSONObject m = obj.getJSONObject("m");
                    String k = m.optString("kind", "");
                    if ("sticker".equals(k)) return "⭐ Sticker";
                    if ("gif".equals(k)) return "🎞️ GIF";
                    if ("image".equals(k)) return "📷 Photo";
                    if ("audio".equals(k)) return "🎤 Voice message";
                    if ("videoNote".equals(k)) return "🎬 Video message";
                    if ("file".equals(k)) return "📎 " + m.optString("name", "File");
                }
            } catch (Exception ignored) {}
        }
        String trimmed = plaintext.trim();
        if (trimmed.isEmpty()) return "New encrypted message";
        return trimmed.length() > 120 ? trimmed.substring(0, 120) + "…" : trimmed;
    }

    /**
     * Resolves a push notification body locally without booting the WebView.
     * Supports both 1:1 envelopes (e2eeV=2) and group Sender Keys (e2eeV=2g).
     * Returns fallback text if the payload is oversized, unlinked, or fails verification.
     */
    public static String resolveNotificationBody(Context ctx, java.util.Map<String, String> data) {
        if (data == null) return "New message";
        String ver = data.get("e2eeV");
        if ("2g".equals(ver)) {
            String gEnvJson = data.get("gEnv");
            if (gEnvJson == null || gEnvJson.isEmpty()) return "New encrypted message";
            try {
                int epoch = Integer.parseInt(data.get("keyEpoch") != null ? data.get("keyEpoch") : "1");
                String sk = loadGroupSenderKey(
                    ctx,
                    data.get("chatId"),
                    epoch,
                    data.get("senderId"),
                    data.get("senderDeviceId")
                );
                if (sk == null || sk.isEmpty()) return "New encrypted message";
                String plaintext = decryptGroupEnvelope(
                    new JSONObject(gEnvJson),
                    sk,
                    data.get("clientMsgId"),
                    data.get("chatId"),
                    epoch,
                    data.get("senderId"),
                    data.get("senderDeviceId"),
                    data.get("senderSignKey")
                );
                return formatDecryptedPreview(plaintext);
            } catch (Throwable t) {
                Log.w(TAG, "Local E2EE v2g push decrypt failed: " + t.getClass().getSimpleName());
                return "New encrypted message";
            }
        }
        if (!"2".equals(ver)) {
            String plain = data.get("body");
            return (plain != null && !plain.isEmpty()) ? plain : "New message";
        }
        String envJson = data.get("env");
        if (envJson == null || envJson.isEmpty()) {
            return "New encrypted message";
        }
        try {
            String myDeviceId = getDeviceId(ctx);
            JSONObject env = new JSONObject(envJson);
            String targetDeviceId = data.get("targetDeviceId");
            if (myDeviceId == null || (targetDeviceId != null && !targetDeviceId.isEmpty() && !myDeviceId.equals(targetDeviceId))) {
                return "New encrypted message";
            }
            String plaintext = decryptWithDeviceKey(
                ctx,
                env,
                data.get("clientMsgId"),
                data.get("senderId"),
                data.get("senderDeviceId"),
                data.get("senderSignKey"),
                data.get("receiverId")
            );
            return formatDecryptedPreview(plaintext);
        } catch (Throwable t) {
            Log.w(TAG, "Local E2EE v2 push decrypt failed: " + t.getClass().getSimpleName());
            return "New encrypted message";
        }
    }
}
