package cn.pulsedesk.monitor;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothSocket;
import android.net.wifi.WifiManager;
import android.os.SystemClock;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Arrays;
import java.util.HashSet;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

@SuppressWarnings("deprecation")
public final class ConnectionManager {
    private final MainActivity activity;
    private final AtomicInteger generation = new AtomicInteger();
    private final ScheduledExecutorService watchdog = Executors.newSingleThreadScheduledExecutor();
    private final Object resourceLock = new Object();
    private Closeable active;
    private volatile String transport = "";
    private volatile long lastPacket;
    private volatile long lastProbe;
    private volatile JSONObject current;
    private volatile boolean connected;
    private volatile boolean gameView;

    synchronized void setGameView(boolean enabled) {
        if (gameView == enabled) return;
        gameView = enabled;
        // 仅重建当前连接，让服务端按连接生命周期登记和释放订阅。
        if (current != null) start(current);
    }

    ConnectionManager(MainActivity owner) {
        activity = owner;
        watchdog.scheduleAtFixedRate(() -> {
            if (connected && SystemClock.elapsedRealtime() - lastPacket > 6500) closeActive();
            JSONObject config = current;
            if (connected && "bluetooth".equals(transport) && config != null && "auto".equals(config.optString("mode")) && SystemClock.elapsedRealtime() - lastProbe > 30000) {
                lastProbe = SystemClock.elapsedRealtime();
                try {
                    HttpsURLConnection probe = openHttps(config, "/api/snapshot");
                    try { if (probe.getResponseCode() == 200) closeActive(); } finally { probe.disconnect(); }
                } catch (Exception ignored) { }
            }
        }, 1, 1, TimeUnit.SECONDS);
    }

    synchronized void start(JSONObject configuration) {
        stop();
        try { current = new JSONObject(configuration.toString()); } catch (Exception e) { return; }
        int id = generation.get();
        JSONObject config = current;
        Thread worker = new Thread(() -> connectLoop(config, id), "屏脉连接"); worker.setDaemon(true); worker.start();
    }
    synchronized void stop() { generation.incrementAndGet(); current = null; connected = false; closeActive(); }
    void destroy() { stop(); watchdog.shutdownNow(); }
    private void closeActive() { synchronized (resourceLock) { if (active != null) try { active.close(); } catch (Exception ignored) { } active = null; } }
    private boolean install(Closeable resource, int id) {
        synchronized (resourceLock) {
            if (generation.get() != id) { try { resource.close(); } catch (Exception ignored) { } return false; }
            active = resource; return true;
        }
    }
    private void announce(int id, String state, String mode, String message, int attempt) { if (generation.get() == id) activity.state(state, mode, message, attempt); }

    private void connectLoop(JSONObject config, int id) {
        int attempts = 0;
        String mode = config.optString("mode", "auto");
        while (generation.get() == id) {
            boolean bluetooth = "bluetooth".equals(mode) || ("auto".equals(mode) && attempts % 3 == 2 && config.optString("bluetoothAddress").length() == 17);
            transport = bluetooth ? "bluetooth" : "usb".equals(mode) ? "usb" : "wifi";
            announce(id, "connecting", transport, attempts == 0 ? "正在连接电脑" : "连接中断，正在自动重连", attempts);
            try {
                if (bluetooth) bluetooth(config, id); else wifi(config, id);
                attempts = 0;
            } catch (AuthenticationFailure e) {
                announce(id, "error", transport, e.getMessage(), attempts); return;
            } catch (Exception e) {
                if (generation.get() != id) return;
                String message = e instanceof javax.net.ssl.SSLException ? "电脑证书校验失败，请重新扫码配对" : bluetooth ? "蓝牙连接失败，正在重试；请确认电脑蓝牙已开启" : "usb".equals(mode) ? "USB 连接中断，请检查数据线并在电脑端启动 USB 直连" : "电脑暂不可达，正在重试";
                announce(id, "reconnecting", transport, message, ++attempts);
                android.util.Log.d("PulseDesk", "连接暂时中断：" + e.getClass().getSimpleName());
            } finally {
                if (generation.get() == id) { connected = false; closeActive(); }
            }
            long until = SystemClock.elapsedRealtime() + Math.min(5000, Math.max(1000, attempts * 800));
            while (generation.get() == id && SystemClock.elapsedRealtime() < until) try { Thread.sleep(100); } catch (InterruptedException e) { return; }
        }
    }

    private HttpsURLConnection openHttps(JSONObject config, String path) throws Exception {
        String host = "usb".equals(config.optString("mode")) ? "127.0.0.1" : config.getString("host");
        final byte[] expected = hex(config.getString("certificate"));
        TrustManager[] trust = new TrustManager[]{new X509TrustManager() {
            @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
            @Override public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException { throw new CertificateException("不接受客户端证书"); }
            @Override public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                if (chain == null || chain.length == 0) throw new CertificateException("没有服务器证书");
                chain[0].checkValidity();
                try { if (!MessageDigest.isEqual(expected, MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded()))) throw new CertificateException("电脑证书与配对信息不一致"); }
                catch (CertificateException e) { throw e; } catch (Exception e) { throw new CertificateException(e); }
            }
        }};
        SSLContext ssl = SSLContext.getInstance("TLS"); ssl.init(null, trust, new SecureRandom());
        HttpsURLConnection request = (HttpsURLConnection) new URL("https://" + host + ":" + config.getInt("port") + path).openConnection();
        request.setSSLSocketFactory(ssl.getSocketFactory()); request.setHostnameVerifier((hostname, session) -> host.equals(hostname));
        request.setConnectTimeout(3500); request.setReadTimeout(6500); request.setUseCaches(false);
        request.setRequestProperty("Authorization", "Bearer " + config.getString("token"));
        request.setRequestProperty("Accept", "application/x-ndjson");
        return request;
    }

    private void wifi(JSONObject config, int id) throws Exception {
        HttpsURLConnection request = openHttps(config, gameView ? "/api/stream?game=1" : "/api/stream");
        if (!install(() -> request.disconnect(), id)) return;
        try {
            int status = request.getResponseCode();
            if (status == 401) throw new AuthenticationFailure("配对密钥无效，请重新扫描电脑二维码");
            if (status != 200) throw new IOException("电脑服务暂不可用");
            connected = true; lastPacket = SystemClock.elapsedRealtime();
            boolean usb = "usb".equals(config.optString("mode"));
            announce(id, "connected", usb ? "usb" : "wifi", usb ? "USB 数据线已连接 · 加密传输" : "Wi-Fi 已连接 · 加密传输", 0);
            InputStream input = new BufferedInputStream(request.getInputStream());
            long sequence = -1;
            while (generation.get() == id) {
                JSONObject value = new JSONObject(readLine(input, 65536));
                sequence = acceptSample(value, config, id, sequence);
            }
        } finally { request.disconnect(); }
    }

    private void bluetooth(JSONObject config, int id) throws Exception {
        if (!activity.ensureBluetoothPermission()) throw new AuthenticationFailure("请允许附近设备权限，以便使用蓝牙连接");
        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        if (adapter == null || !adapter.isEnabled()) throw new IOException("蓝牙未开启");
        String address = config.optString("bluetoothAddress");
        if (!BluetoothAdapter.checkBluetoothAddress(address.toUpperCase())) throw new AuthenticationFailure("配对信息没有电脑蓝牙地址，请开启电脑蓝牙后重新扫码");
        adapter.cancelDiscovery();
        UUID service = UUID.fromString(config.optString("bluetoothService", "4f903ce3-e2d0-4e3e-9b4b-f79be9027731"));
        BluetoothSocket socket = adapter.getRemoteDevice(address).createInsecureRfcommSocketToServiceRecord(service);
        if (!install(socket, id)) return;
        try {
            lastPacket = SystemClock.elapsedRealtime(); connected = true;
            socket.connect();
            InputStream input = new BufferedInputStream(socket.getInputStream());
            JSONObject challenge = new JSONObject(readLine(input, 4096));
            if (!"challenge".equals(challenge.optString("type")) || challenge.optInt("protocol") != 1 || !config.getString("serverId").equals(challenge.optString("serverId"))) throw new AuthenticationFailure("蓝牙电脑身份不匹配，请重新配对");
            byte[] serverNonce = decode(challenge.getString("nonce"));
            if (serverNonce.length != 32) throw new IOException("认证挑战无效");
            byte[] clientNonce = new byte[32]; new SecureRandom().nextBytes(clientNonce);
            byte[] key = decode(config.getString("token"));
            JSONObject auth = new JSONObject(); auth.put("type", "auth"); auth.put("nonce", encode(clientNonce)); auth.put("proof", encode(proof(key, "PD1-client", serverNonce, clientNonce)));
            if (gameView) auth.put("game", true);
            socket.getOutputStream().write((auth.toString() + "\n").getBytes(StandardCharsets.UTF_8)); socket.getOutputStream().flush();
            JSONObject welcome = new JSONObject(readLine(input, 4096));
            if (!"welcome".equals(welcome.optString("type")) || !config.getString("serverId").equals(welcome.optString("serverId")) || !MessageDigest.isEqual(decode(welcome.getString("proof")), proof(key, "PD1-server", clientNonce, serverNonce))) throw new AuthenticationFailure("蓝牙认证失败，请重新配对");
            byte[] sessionKey = proof(key, "PD1-session", serverNonce, clientNonce);
            long counter = -1, sequence = -1; byte[] prefix = null;
            announce(id, "connected", "bluetooth", "蓝牙已连接 · 加密传输", 0);
            lastPacket = SystemClock.elapsedRealtime(); lastProbe = lastPacket;
            while (generation.get() == id) {
                JSONObject encrypted = new JSONObject(readLine(input, 65536));
                if (!"encrypted".equals(encrypted.optString("type"))) throw new IOException("加密消息无效");
                byte[] nonce = decode(encrypted.getString("nonce"));
                if (nonce.length != 12) throw new IOException("消息随机数无效");
                byte[] nextPrefix = Arrays.copyOf(nonce, 4);
                long nextCounter = ByteBuffer.wrap(nonce, 4, 8).getLong();
                if (nextCounter != counter + 1 || (prefix != null && !Arrays.equals(prefix, nextPrefix))) throw new IOException("检测到重复或乱序消息");
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(sessionKey, "AES"), new GCMParameterSpec(128, nonce)); cipher.updateAAD("PD1".getBytes(StandardCharsets.UTF_8));
                JSONObject value = new JSONObject(new String(cipher.doFinal(decode(encrypted.getString("ciphertext"))), StandardCharsets.UTF_8));
                sequence = acceptSample(value, config, id, sequence);
                counter = nextCounter; prefix = nextPrefix;
            }
        } finally { socket.close(); }
    }

    private long acceptSample(JSONObject value, JSONObject config, int id, long lastSequence) throws Exception {
        if (value.optInt("protocol") != 1 || !"snapshot".equals(value.optString("type")) || !config.getString("serverId").equals(value.optString("serverId"))) throw new AuthenticationFailure("数据来源与配对电脑不一致");
        long sequence = value.getLong("sequence");
        if (sequence <= lastSequence) throw new IOException("检测到过期性能数据");
        lastPacket = SystemClock.elapsedRealtime();
        if (generation.get() == id) activity.sample(value);
        return sequence;
    }

    private static String readLine(InputStream input, int maximum) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        while (bytes.size() < maximum) {
            int value = input.read(); if (value < 0) throw new IOException("连接已断开");
            if (value == '\n') return new String(bytes.toByteArray(), StandardCharsets.UTF_8).trim();
            bytes.write(value);
        }
        throw new IOException("消息长度超出限制");
    }
    static byte[] proof(byte[] key, String label, byte[] first, byte[] second) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256"); mac.init(new SecretKeySpec(key, "HmacSHA256"));
        mac.update(label.getBytes(StandardCharsets.UTF_8)); mac.update(first); mac.update(second); return mac.doFinal();
    }
    private static String encode(byte[] value) { return Base64.encodeToString(value, Base64.NO_WRAP); }
    private static byte[] decode(String value) { return Base64.decode(value, Base64.NO_WRAP); }
    private static byte[] hex(String value) { byte[] result = new byte[value.length() / 2]; for (int i = 0; i < result.length; i++) result[i] = (byte) Integer.parseInt(value.substring(i * 2, i * 2 + 2), 16); return result; }
    private static class AuthenticationFailure extends IOException { AuthenticationFailure(String message) { super(message); } }

    void discover() {
        new Thread(() -> {
            JSONArray devices = new JSONArray(); HashSet<String> seen = new HashSet<>();
            try (DatagramSocket socket = new DatagramSocket()) {
                socket.setBroadcast(true); socket.setSoTimeout(600);
                byte[] query = "PULSEDESK_DISCOVER_V1".getBytes(StandardCharsets.UTF_8);
                socket.send(new DatagramPacket(query, query.length, InetAddress.getByName("255.255.255.255"), 47632));
                WifiManager wifi = (WifiManager) activity.getApplicationContext().getSystemService(android.content.Context.WIFI_SERVICE);
                if (wifi != null && wifi.getDhcpInfo() != null) {
                    android.net.DhcpInfo dhcp = wifi.getDhcpInfo(); int broadcast = (dhcp.ipAddress & dhcp.netmask) | ~dhcp.netmask;
                    byte[] address = new byte[4]; for (int i = 0; i < 4; i++) address[i] = (byte) ((broadcast >> i * 8) & 255);
                    socket.send(new DatagramPacket(query, query.length, InetAddress.getByAddress(address), 47632));
                }
                long deadline = SystemClock.elapsedRealtime() + 3000;
                while (SystemClock.elapsedRealtime() < deadline) {
                    try {
                        byte[] data = new byte[8192]; DatagramPacket packet = new DatagramPacket(data, data.length); socket.receive(packet);
                        JSONObject device = new JSONObject(new String(data, 0, packet.getLength(), StandardCharsets.UTF_8));
                        if (device.optInt("protocol") != 1 || !seen.add(device.optString("serverId"))) continue;
                        device.put("host", packet.getAddress().getHostAddress()); devices.put(device);
                    } catch (java.net.SocketTimeoutException ignored) { }
                }
            } catch (Exception ignored) { }
            activity.emit("onDiscovery", devices);
        }, "局域网发现").start();
    }
}
