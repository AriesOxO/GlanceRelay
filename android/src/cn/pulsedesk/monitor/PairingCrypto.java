package cn.pulsedesk.monitor;

import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.MessageDigest;
import java.security.spec.X509EncodedKeySpec;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

final class PairingCrypto {
    static String code(byte[] clientPublic, byte[] nonce, byte[] serverPublic) throws Exception {
        if (clientPublic.length != 91 || nonce.length != 32 || serverPublic.length != 91) throw new IllegalArgumentException("申请公钥格式无效");
        MessageDigest hash = MessageDigest.getInstance("SHA-256"); hash.update("GR-PAIR-1".getBytes(StandardCharsets.UTF_8)); hash.update(clientPublic); hash.update(nonce); hash.update(serverPublic);
        StringBuilder text = new StringBuilder(); for (byte value : hash.digest()) text.append(String.format(java.util.Locale.ROOT, "%02X", value & 255)); return text.substring(0, 12);
    }
    static String decrypt(KeyPair keys, byte[] nonce, String id, String code, byte[] expectedServer, byte[] serverPublic, byte[] iv, byte[] ciphertext) throws Exception {
        if (!id.matches("[a-f0-9]{40}") || !MessageDigest.isEqual(expectedServer, serverPublic) || !code(keys.getPublic().getEncoded(), nonce, serverPublic).equals(code)
            || iv.length != 12 || ciphertext.length < 16) throw new IllegalArgumentException("电脑申请身份已变化，请重新申请");
        KeyAgreement agreement = KeyAgreement.getInstance("ECDH"); agreement.init(keys.getPrivate()); agreement.doPhase(KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(serverPublic)), true);
        byte[] shared = agreement.generateSecret(); MessageDigest hash = MessageDigest.getInstance("SHA-256"); hash.update("GR-PAIR-1".getBytes(StandardCharsets.UTF_8)); hash.update(nonce); hash.update(shared); hash.update(keys.getPublic().getEncoded()); hash.update(serverPublic); byte[] key = hash.digest();
        try { Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
            cipher.updateAAD(("GR-PAIR-1:" + id + ":" + code).getBytes(StandardCharsets.UTF_8)); return new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8);
        } finally { Arrays.fill(shared, (byte)0); Arrays.fill(key, (byte)0); }
    }
}
