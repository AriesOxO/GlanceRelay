package cn.pulsedesk.monitor;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothSocket;
import android.os.Build;
import android.os.SystemClock;
import android.util.Base64;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.security.spec.ECGenParameterSpec;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

// 未配对通道只处理公开申请和密文；真正的电脑身份由电脑端核对双方临时公钥后确认。
@SuppressWarnings("deprecation")
final class PairingClient {
    private final MainActivity activity;
    private final AtomicInteger generation = new AtomicInteger();
    private final Object lock = new Object();
    private Closeable active;
    private volatile String cancelUrl;
    PairingClient(MainActivity owner) { activity = owner; }
    void cancel() {
        generation.incrementAndGet();
        synchronized (lock) { if (active != null) try { active.close(); } catch (Exception ignored) { } active = null; }
        final String url = cancelUrl; cancelUrl = null;
        if (url != null) new Thread(() -> { try { http(url + "/cancel", "POST", new JSONObject(), -1); } catch (Exception ignored) { } }, "取消连接申请").start();
    }
    void request(String input) {
        cancel(); final int attempt = generation.get();
        new Thread(() -> {
            try {
                JSONObject device = new JSONObject(input); String transport = device.optString("transport", "wifi");
                String host = device.optString("host"), address = device.optString("address");
                if ("wifi".equals(transport) && (!host.matches("(?:[0-9]{1,3}\\.){3}[0-9]{1,3}") || device.optInt("pairingRequestProtocol") != 1))
                    throw new IllegalArgumentException("电脑端尚不支持连接申请，请更新电脑端或使用扫码");
                if ("bluetooth".equals(transport) && !address.matches("(?i)[0-9a-f]{2}(?::[0-9a-f]{2}){5}")) throw new IllegalArgumentException("蓝牙设备地址无效");
                KeyPairGenerator generator = KeyPairGenerator.getInstance("EC"); generator.initialize(new ECGenParameterSpec("secp256r1"));
                KeyPair keys = generator.generateKeyPair(); byte[] nonce = new byte[32]; new SecureRandom().nextBytes(nonce);
                byte[] clientPublic = keys.getPublic().getEncoded();
                JSONObject request = new JSONObject().put("type", "pairRequest").put("name", (Build.MANUFACTURER + " " + Build.MODEL).substring(0, Math.min(64, (Build.MANUFACTURER + " " + Build.MODEL).length())))
                    .put("publicKey", Base64.encodeToString(clientPublic, Base64.NO_WRAP)).put("nonce", Base64.encodeToString(nonce, Base64.NO_WRAP));
                state(attempt, "requesting", "正在向电脑发出连接申请…", "");
                JSONObject pending, result;
                if ("bluetooth".equals(transport)) {
                    BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter(); if (adapter == null || !adapter.isEnabled()) throw new IllegalArgumentException("请先开启手机蓝牙");
                    BluetoothSocket socket = adapter.getRemoteDevice(address).createInsecureRfcommSocketToServiceRecord(UUID.fromString("4f903ce3-e2d0-4e3e-9b4b-f79be9027731"));
                    attach(socket, attempt); socket.connect(); InputStream stream = socket.getInputStream(); OutputStream output = socket.getOutputStream();
                    JSONObject challenge = new JSONObject(line(stream));
                    if (challenge.optInt("pairingRequestProtocol") != 1) throw new IllegalArgumentException("电脑蓝牙服务尚不支持连接申请，请更新电脑端或扫码");
                    output.write((request.toString() + "\n").getBytes(StandardCharsets.UTF_8)); output.flush();
                    JSONObject response = new JSONObject(line(stream)); pending = response.getJSONObject("request");
                    String code = verifyPending(pending, clientPublic, nonce); state(attempt, "pending", "请在电脑端核对申请码并同意连接", code);
                    final Thread timeout = new Thread(() -> { SystemClock.sleep(90000); if (attempt == generation.get()) synchronized (lock) { if (active != null) try { active.close(); } catch (Exception ignored) { } } }, "蓝牙申请超时");
                    timeout.setDaemon(true); timeout.start(); result = new JSONObject(line(stream)).getJSONObject("request");
                } else {
                    int port = device.optInt("port", 47631); if (port < 1024 || port > 65535) throw new IllegalArgumentException("电脑端口无效");
                    String base = "https://" + host + ":" + port + "/api/pairing/requests";
                    pending = http(base, "POST", request, attempt);
                    String code = verifyPending(pending, clientPublic, nonce); state(attempt, "pending", "请在电脑端核对申请码并同意连接", code);
                    String url = base + "/" + pending.getString("id"); cancelUrl = url; long deadline = SystemClock.elapsedRealtime() + 90000;
                    result = pending;
                    while (attempt == generation.get() && "pending".equals(result.optString("state")) && SystemClock.elapsedRealtime() < deadline) {
                        SystemClock.sleep(500); result = http(url, "GET", null, attempt);
                    }
                }
                if (attempt != generation.get()) return;
                String status = result.optString("state");
                if (!"approved".equals(status)) throw new IllegalArgumentException("rejected".equals(status) ? "电脑已拒绝连接申请，可重新申请" : "连接申请已过期，请重新申请");
                JSONObject approved = decrypt(keys, clientPublic, nonce, pending, result);
                if (!device.optString("serverId").isEmpty() && !device.optString("serverId").equals(approved.optString("serverId"))) throw new IllegalArgumentException("电脑身份与发现结果不一致，请重新发现");
                approved.put("mode", transport); if ("wifi".equals(transport)) approved.put("host", host); else approved.put("bluetoothAddress", address);
                final String saved = approved.toString();
                activity.runOnUiThread(() -> { if (attempt == generation.get()) { activity.saveApprovedPairing(saved); state(attempt, "approved", "电脑已同意，正在建立加密连接", ""); } });
            } catch (Exception error) { if (attempt == generation.get()) state(attempt, "error", error instanceof IllegalArgumentException ? error.getMessage() : "连接申请未完成，请检查电脑服务与网络后重试", ""); }
            finally { synchronized (lock) { if (attempt == generation.get()) { cancelUrl = null; if (active != null) try { active.close(); } catch (Exception ignored) { } active = null; } } }
        }, "发起连接申请").start();
    }
    private void state(int attempt, String state, String message, String code) {
        if (attempt != generation.get()) return;
        try { activity.emit("onPairingRequest", new JSONObject().put("state", state).put("message", message).put("code", code)); } catch (Exception ignored) { }
    }
    private void attach(Closeable resource, int attempt) throws Exception {
        synchronized (lock) { if (attempt != generation.get()) { resource.close(); throw new IllegalStateException(); } active = resource; }
    }
    private JSONObject http(String url, String method, JSONObject body, int attempt) throws Exception {
        HttpsURLConnection connection = (HttpsURLConnection) new URL(url).openConnection();
        SSLContext context = SSLContext.getInstance("TLS"); context.init(null, new TrustManager[]{new X509TrustManager() {
            public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
            public void checkClientTrusted(X509Certificate[] chain, String authType) { }
            public void checkServerTrusted(X509Certificate[] chain, String authType) { }
        }}, new SecureRandom());
        connection.setSSLSocketFactory(context.getSocketFactory()); connection.setHostnameVerifier((name, session) -> true);
        connection.setConnectTimeout(5000); connection.setReadTimeout(8000); connection.setRequestMethod(method); connection.setInstanceFollowRedirects(false);
        if (attempt >= 0) attach(connection::disconnect, attempt);
        try {
            if (body != null) { connection.setDoOutput(true); connection.setRequestProperty("Content-Type", "application/json"); try (OutputStream output = connection.getOutputStream()) { output.write(body.toString().getBytes(StandardCharsets.UTF_8)); } }
            int code = connection.getResponseCode(); if (code < 200 || code >= 300) throw new IllegalArgumentException(code == 429 ? "电脑正在处理其他申请，请稍后重试" : "电脑未能处理申请，请更新电脑端后重试");
            if (url.endsWith("/cancel")) return new JSONObject();
            try (InputStream input = connection.getInputStream()) { ByteArrayOutputStream output = new ByteArrayOutputStream(); byte[] buffer = new byte[1024]; int count;
                while ((count = input.read(buffer)) >= 0) { if (output.size() + count > 32768) throw new IllegalArgumentException("电脑响应过长"); output.write(buffer, 0, count); }
                return new JSONObject(new String(output.toByteArray(), StandardCharsets.UTF_8)); }
        } finally { connection.disconnect(); }
    }
    private static String verifyPending(JSONObject pending, byte[] clientPublic, byte[] nonce) throws Exception {
        byte[] serverPublic = Base64.decode(pending.getString("serverPublicKey"), Base64.NO_WRAP);
        if (serverPublic.length != 91 || !pending.getString("id").matches("[a-f0-9]{40}")) throw new IllegalArgumentException("电脑申请响应无效");
        String code = PairingCrypto.code(clientPublic, nonce, serverPublic); if (!code.equals(pending.getString("code"))) throw new IllegalArgumentException("申请码校验失败，请重新发起"); return code;
    }
    private static JSONObject decrypt(KeyPair keys, byte[] clientPublic, byte[] nonce, JSONObject pending, JSONObject result) throws Exception {
        JSONObject envelope = result.getJSONObject("envelope"); byte[] serverPublic = Base64.decode(envelope.getString("serverPublicKey"), Base64.NO_WRAP);
        if (!MessageDigest.isEqual(serverPublic, Base64.decode(pending.getString("serverPublicKey"), Base64.NO_WRAP)) || !pending.getString("id").equals(result.getString("id"))) throw new IllegalArgumentException("电脑申请身份已变化，请重新申请");
        return PairingData.parse(PairingCrypto.decrypt(keys, nonce, pending.getString("id"), pending.getString("code"), Base64.decode(pending.getString("serverPublicKey"), Base64.NO_WRAP), serverPublic,
            Base64.decode(envelope.getString("nonce"), Base64.NO_WRAP), Base64.decode(envelope.getString("ciphertext"), Base64.NO_WRAP)));
    }
    private static String line(InputStream input) throws Exception { ByteArrayOutputStream output = new ByteArrayOutputStream(); int value;
        while ((value = input.read()) >= 0) { if (value == 10) return new String(output.toByteArray(), StandardCharsets.UTF_8); if (output.size() >= 32768) throw new IllegalArgumentException("蓝牙申请消息过长"); output.write(value); } throw new IllegalStateException("蓝牙已断开"); }
}
