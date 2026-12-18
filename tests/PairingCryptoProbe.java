package cn.pulsedesk.monitor;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.SecureRandom;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;

public final class PairingCryptoProbe {
    public static void main(String[] args) throws Exception {
        KeyPairGenerator generator=KeyPairGenerator.getInstance("EC"); generator.initialize(new ECGenParameterSpec("secp256r1")); KeyPair keys=generator.generateKeyPair();
        byte[] nonce=new byte[32]; new SecureRandom().nextBytes(nonce); Base64.Encoder encoder=Base64.getEncoder(); Base64.Decoder decoder=Base64.getDecoder();
        System.out.println(encoder.encodeToString(keys.getPublic().getEncoded())); System.out.println(encoder.encodeToString(nonce));
        BufferedReader input=new BufferedReader(new InputStreamReader(System.in,StandardCharsets.UTF_8));
        String id=input.readLine(), code=input.readLine(); byte[] expected=decoder.decode(input.readLine()), server=decoder.decode(input.readLine()), iv=decoder.decode(input.readLine()), encrypted=decoder.decode(input.readLine());
        System.out.println(encoder.encodeToString(PairingCrypto.decrypt(keys,nonce,id,code,expected,server,iv,encrypted).getBytes(StandardCharsets.UTF_8)));
    }
}
