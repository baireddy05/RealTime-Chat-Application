package com.navodita.pulse;

import org.json.JSONObject;
import org.junit.Test;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.spec.ECGenParameterSpec;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

public class E2eeCryptoTest {

    @Test
    public void decryptsGoldenVectorGeneratedByWebCrypto() throws Exception {
        try (InputStream is = getClass().getClassLoader().getResourceAsStream("e2ee-v2-vector.json")) {
            if (is == null) throw new AssertionError("Missing e2ee-v2-vector.json test resource");
            String raw = new String(is.readAllBytes(), StandardCharsets.UTF_8);
            JSONObject vec = new JSONObject(raw);

            PrivateKey recipientPriv = E2eeCrypto.importEcPrivateKeyPkcs8(
                vec.getString("recipientPreKeyPrivatePkcs8")
            );
            String actual = E2eeCrypto.decryptEnvelope(
                vec.getJSONObject("envelope"),
                vec.getString("messageClientId"),
                vec.getString("senderId"),
                vec.getString("senderDeviceId"),
                vec.getString("senderSignPublicKeySpki"),
                vec.getString("receiverId"),
                vec.getString("targetDeviceId"),
                recipientPriv
            );
            assertEquals(vec.getString("plaintext"), actual);
        }
    }

    @Test
    public void javaRoundtripAndTamperRejectionMatchSpec() throws Exception {
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("EC");
        kpg.initialize(new ECGenParameterSpec("secp256r1"));
        KeyPair aliceSign = kpg.generateKeyPair();
        KeyPair bobPre = kpg.generateKeyPair();

        JSONObject env = E2eeCrypto.encryptEnvelope(
            "Hello from Android Keystore! 🚀",
            "android-msg-1",
            "u_alice",
            "android_a",
            aliceSign.getPrivate(),
            "u_bob",
            "web_b",
            "pk_b1",
            E2eeCrypto.toBase64Url(bobPre.getPublic().getEncoded())
        );

        String aliceSignSpki = E2eeCrypto.toBase64Url(aliceSign.getPublic().getEncoded());
        String plain = E2eeCrypto.decryptEnvelope(
            env,
            "android-msg-1",
            "u_alice",
            "android_a",
            aliceSignSpki,
            "u_bob",
            "web_b",
            bobPre.getPrivate()
        );
        assertEquals("Hello from Android Keystore! 🚀", plain);

        JSONObject tampered = new JSONObject(env.toString());
        tampered.put("ct", env.getString("ct").substring(0, env.getString("ct").length() - 2) + "AA");
        assertThrows(SecurityException.class, () -> E2eeCrypto.decryptEnvelope(
            tampered,
            "android-msg-1",
            "u_alice",
            "android_a",
            aliceSignSpki,
            "u_bob",
            "web_b",
            bobPre.getPrivate()
        ));
    }

    @Test
    public void decryptsGroupGoldenVectorGeneratedByWebCryptoAndFormatsMediaLabels() throws Exception {
        try (InputStream is = getClass().getClassLoader().getResourceAsStream("e2ee-group-vector.json")) {
            if (is == null) throw new AssertionError("Missing e2ee-group-vector.json test resource");
            String raw = new String(is.readAllBytes(), StandardCharsets.UTF_8);
            JSONObject vec = new JSONObject(raw);
            String actual = E2eeCrypto.decryptGroupEnvelope(
                vec.getJSONObject("groupEnvelope"),
                vec.getString("senderKeyB64u"),
                vec.getString("messageClientId"),
                vec.getString("roomId"),
                vec.getInt("keyEpoch"),
                vec.getString("senderId"),
                vec.getString("senderDeviceId"),
                vec.getString("senderSignPublicKeySpki")
            );
            assertEquals(vec.getString("plaintext"), actual);
            assertThrows(SecurityException.class, () -> E2eeCrypto.decryptGroupEnvelope(
                vec.getJSONObject("groupEnvelope"),
                vec.getString("senderKeyB64u"),
                vec.getString("messageClientId"),
                vec.getString("roomId"),
                vec.getInt("keyEpoch") + 1,
                vec.getString("senderId"),
                vec.getString("senderDeviceId"),
                vec.getString("senderSignPublicKeySpki")
            ));
        }
        assertEquals("🎞️ GIF", E2eeCrypto.formatDecryptedPreview("{\"_p\":1,\"t\":\"\",\"m\":{\"kind\":\"gif\"}}"));
        assertEquals("📎 doc.pdf", E2eeCrypto.formatDecryptedPreview("{\"_p\":1,\"t\":\"\",\"m\":{\"kind\":\"file\",\"name\":\"doc.pdf\"}}"));
    }
}
