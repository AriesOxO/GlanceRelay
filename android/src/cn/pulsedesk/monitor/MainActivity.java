package cn.pulsedesk.monitor;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.json.JSONArray;
import org.json.JSONObject;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@SuppressWarnings("deprecation")
public class MainActivity extends Activity {
    private WebView web;
    private ConnectionManager connection;
    private final PairingClient pairingClient = new PairingClient(this);
    private SharedPreferences preferences;
    private JSONObject configuration;
    private final AppUpdate updates = new AppUpdate(this);
    private final BluetoothDiscovery bluetoothDiscovery = new BluetoothDiscovery(this);
    private boolean pageReady;
    void updateStatus(String state, String message) {
        runOnUiThread(() -> {
            if (!isDestroyed() && pageReady)
                web.evaluateJavascript("window.updateStatus && window.updateStatus(" + JSONObject.quote(state) + "," + JSONObject.quote(message) + ")", null);
        });
    }
    private boolean foreground;
    private boolean connectionWanted = true;
    private boolean debug;
    private boolean bluetoothPermissionPending;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        debug = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        preferences = getSharedPreferences("pulsedesk", MODE_PRIVATE);
        configuration = loadConfiguration();
        connection = new ConnectionManager(this);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON, WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        web.setBackgroundColor(0xff0b111b);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(true);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setAllowFileAccessFromFileURLs(false);
        web.getSettings().setAllowUniversalAccessFromFileURLs(false);
        web.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        WebView.setWebContentsDebuggingEnabled(debug);
        web.addJavascriptInterface(new Bridge(), "Android");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
            @Override public void onPageFinished(WebView view, String url) {
                if (!"file:///android_asset/index.html".equals(url)) return;
                pageReady = true;
                web.evaluateJavascript("window.applyEdges && window.applyEdges(" + safeEdges + ")", null);
                if (configuration != null && foreground && connectionWanted) connection.start(configuration);
                acceptDebugIntent(getIntent());
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(android.webkit.ConsoleMessage message) {
                if (debug) android.util.Log.d("PulseDesk", "页面日志：" + message.message());
                return true;
            }
        });
        ScreenInsets.install(this, web);
        if (debug) web.addOnLayoutChangeListener((view, l, t, r, b, oldL, oldT, oldR, oldB) -> {
            int[] point = new int[2];
            web.getLocationOnScreen(point);
            android.util.Log.d("PulseDesk", "视口偏移=" + point[0] + "," + point[1]);
        });
        setBrightness(preferences.getFloat("brightness", .55f));
        immerse();
        web.loadUrl("file:///android_asset/index.html");
    }

    private String safeEdges = "[0,0,0,0]";
    void setSafeEdges(String next) {
        if (next.equals(safeEdges)) return;
        safeEdges = next;
        if (pageReady) web.evaluateJavascript("window.applyEdges && window.applyEdges(" + safeEdges + ")", null);
    }

    private void immerse() {
        if (Build.VERSION.SDK_INT >= 30 && getWindow().getInsetsController() != null) {
            android.view.WindowInsetsController bars = getWindow().getInsetsController();
            bars.setSystemBarsBehavior(android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            bars.hide(android.view.WindowInsets.Type.systemBars());
            return;
        }
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }
    @Override public void onWindowFocusChanged(boolean focus) { super.onWindowFocusChanged(focus); if (focus) immerse(); }
    @Override protected void onResume() { super.onResume(); foreground = true; updates.resume(); immerse(); if (web != null) { web.onResume(); if (pageReady) web.evaluateJavascript("window.PulseProtection && PulseProtection.resume()", null); } if (pageReady && configuration != null && connectionWanted) connection.start(configuration); }
    @Override protected void onPause() { foreground = false; updates.pause(); pairingClient.cancel(); bluetoothDiscovery.stop(); connection.stop(); if (web != null) web.onPause(); super.onPause(); }
    @Override protected void onDestroy() { connection.destroy(); web.removeJavascriptInterface("Android"); web.destroy(); super.onDestroy(); }
    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); setIntent(intent); if (pageReady) acceptDebugIntent(intent); }
    @Override public void onBackPressed() { web.evaluateJavascript("window.Pulse ? Pulse.back() : false", value -> { if ("false".equals(value)) MainActivity.super.onBackPressed(); }); }

    private void acceptDebugIntent(Intent intent) {
        if (!debug || intent == null) return;
        String pairing = intent.getStringExtra("pairing");
        if (pairing != null) { saveConfiguration(pairing); intent.removeExtra("pairing"); }
        String action = intent.getStringExtra("testAction");
        if (action != null) {
            if ("disconnect".equals(action)) { connection.stop(); state("offline", "", "已断开连接", 0); }
            else if ("reconnect".equals(action) && configuration != null) connection.start(configuration);
            else if ("settings".equals(action)) web.evaluateJavascript("Pulse.openSettings()", null);
            else if ("closeSettings".equals(action)) web.evaluateJavascript("Pulse.back()", null);
            else if (("wifi".equals(action) || "bluetooth".equals(action) || "auto".equals(action) || "usb".equals(action)) && configuration != null) {
                try { configuration.put("mode", action); saveConfiguration(configuration.toString()); } catch (Exception ignored) { }
            }
            intent.removeExtra("testAction");
        }
    }

    public void state(String state, String transport, String message, int attempt) {
        try { JSONObject value = new JSONObject(); value.put("state", state); value.put("transport", transport); value.put("message", message); value.put("attempt", attempt); emit("onState", value); }
        catch (Exception ignored) { }
    }
    public void sample(JSONObject sample) {
        runOnUiThread(() -> {
            if (configuration != null && configuration.optString("serverId").equals(sample.optString("serverId"))) {
                String name = sample.optString("name");
                if (!name.trim().isEmpty() && !name.equals(configuration.optString("name"))) {
                    try {
                        configuration.put("name", name);
                        persistConfiguration(configuration);
                        emit("onConfiguration", configuration);
                    } catch (Exception ignored) { }
                }
            }
            emit("onSample", sample);
        });
    }
    public void emit(String event, Object value) {
        runOnUiThread(() -> { if (pageReady && web != null) web.evaluateJavascript("window.Pulse && Pulse." + event + "(" + value.toString() + ")", null); });
    }
    private JSONObject loadConfiguration() {
        try {
            String encrypted = preferences.getString("configuration", null);
            if (encrypted == null) return null;
            byte[] data = Base64.decode(encrypted, Base64.NO_WRAP);
            byte[] iv = java.util.Arrays.copyOfRange(data, 0, 12);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, storageKey(), new GCMParameterSpec(128, iv));
            return new JSONObject(new String(cipher.doFinal(data, 12, data.length - 12), StandardCharsets.UTF_8));
        } catch (Exception e) { preferences.edit().remove("configuration").apply(); return null; }
    }
    private SecretKey storageKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore"); store.load(null);
        if (store.containsAlias("pulsedesk-pairing")) return (SecretKey) store.getKey("pulsedesk-pairing", null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder("pulsedesk-pairing", KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }
    private void saveConfiguration(String input) {
        try {
            JSONObject parsed = PairingData.parse(input);
            persistConfiguration(parsed);
            configuration = parsed;
            connectionWanted = true;
            emit("onConfiguration", parsed);
            if (foreground) connection.start(parsed);
        } catch (Exception e) { state("error", "", e instanceof IllegalArgumentException ? e.getMessage() : "配对信息解析失败，请重新扫码或粘贴完整内容", 0); }
    }
    void saveApprovedPairing(String input) { saveConfiguration(input); }
    private void persistConfiguration(JSONObject value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.ENCRYPT_MODE, storageKey());
        byte[] encrypted = cipher.doFinal(value.toString().getBytes(StandardCharsets.UTF_8));
        byte[] combined = new byte[12 + encrypted.length]; System.arraycopy(cipher.getIV(), 0, combined, 0, 12);
        System.arraycopy(encrypted, 0, combined, 12, encrypted.length);
        preferences.edit().putString("configuration", Base64.encodeToString(combined, Base64.NO_WRAP)).apply();
    }
    private void setBrightness(float value) {
        float brightness = Math.max(.08f, Math.min(1f, value));
        WindowManager.LayoutParams attributes = getWindow().getAttributes(); attributes.screenBrightness = brightness; getWindow().setAttributes(attributes);
        preferences.edit().putFloat("brightness", brightness).apply();
    }
    private void temporaryBrightness(float value) {
        WindowManager.LayoutParams attributes = getWindow().getAttributes();
        attributes.screenBrightness = Math.max(.03f, Math.min(1f, value)); getWindow().setAttributes(attributes);
    }
    private void scan() {
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) { requestPermissions(new String[]{Manifest.permission.CAMERA}, 41); return; }
        startActivityForResult(new Intent(this, ScanActivity.class), 42);
    }
    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == 41) {
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) scan();
            else { try { JSONObject value = new JSONObject(); value.put("message", "相机权限未允许，可改用粘贴配对信息"); emit("onPermissionMessage", value); } catch (Exception ignored) { } }
        } else if (code == 43) {
            bluetoothPermissionPending = false;
            boolean granted = results.length > 0;
            for (int result : results) granted &= result == PackageManager.PERMISSION_GRANTED;
            if (granted && configuration != null) connection.start(configuration);
            else { connection.stop(); state("error", "", "附近设备权限未允许，可在系统设置中开启或改用 Wi-Fi", 0); }
        } else if (code == 44) {
            boolean granted = results.length > 0;
            for (int result : results) granted &= result == PackageManager.PERMISSION_GRANTED;
            if (granted) bluetoothDiscovery.start(configuration);
            else emitBluetoothMessage("蓝牙扫描权限未允许，请在应用权限中开启附近设备；旧版 Android 需要定位权限。");
        }
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == 42 && result == RESULT_OK && data != null) {
            android.widget.Toast.makeText(this, "扫码成功，正在连接电脑", android.widget.Toast.LENGTH_SHORT).show();
            saveConfiguration(data.getStringExtra("pairing"));
        }
    }
    public synchronized boolean ensureBluetoothPermission() {
        if (Build.VERSION.SDK_INT >= 31 && (checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED || checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED)) {
            if (!bluetoothPermissionPending) { bluetoothPermissionPending = true; runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN}, 43)); }
            return false;
        }
        return true;
    }
    private void discoverBluetooth() {
        String[] permissions = Build.VERSION.SDK_INT >= 31
            ? new String[]{Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN}
            : new String[]{Manifest.permission.ACCESS_FINE_LOCATION};
        for (String permission : permissions) {
            if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) { requestPermissions(permissions, 44); return; }
        }
        bluetoothDiscovery.start(configuration);
    }
    private void emitBluetoothMessage(String message) {
        try { JSONObject result = new JSONObject(); result.put("devices", new JSONArray()); result.put("scanning", false); result.put("message", message); emit("onBluetoothDiscovery", result); }
        catch (Exception ignored) { }
    }

    public final class Bridge {
        // 只读取当前连接，不扫描附近热点，不持久化名称。
        @JavascriptInterface public String connectionName(String transport) {
            try {
                if ("bluetooth".equals(transport)) {
                    if (configuration == null) return "";
                    String address = configuration.optString("bluetoothAddress", "");
                    if (address.matches("[0-9A-Fa-f]{12}"))
                        address = address.replaceAll("(..)(?!$)", "$1:");
                    BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                    if (adapter == null || !BluetoothAdapter.checkBluetoothAddress(address.toUpperCase(java.util.Locale.ROOT))) return "";
                    String name = adapter.getRemoteDevice(address.toUpperCase(java.util.Locale.ROOT)).getName();
                    return name == null ? "" : name;
                }
                if (!"wifi".equals(transport)) return "";
                android.net.wifi.WifiManager manager = (android.net.wifi.WifiManager)getApplicationContext().getSystemService(WIFI_SERVICE);
                if (manager == null || !manager.isWifiEnabled()) return "";
                android.net.wifi.WifiInfo info = manager.getConnectionInfo();
                String ssid = info == null ? null : info.getSSID();
                if (ssid == null || android.net.wifi.WifiManager.UNKNOWN_SSID.equalsIgnoreCase(ssid)) return "";
                if (ssid.length() >= 2 && ssid.startsWith("\"") && ssid.endsWith("\""))
                    ssid = ssid.substring(1, ssid.length() - 1);
                return ssid;
            } catch (RuntimeException ignored) { return ""; }
        }
        @JavascriptInterface public void requestWifiName() {
            runOnUiThread(() -> {
                if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED)
                    requestPermissions(new String[] { Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION }, 83);
                else startActivity(new Intent(android.provider.Settings.ACTION_LOCATION_SOURCE_SETTINGS));
            });
        }

        @JavascriptInterface public void openRepository() {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, android.net.Uri.parse("https://github.com/AriesOxO/GlanceRelay")));
                } catch (android.content.ActivityNotFoundException ex) {
                    android.widget.Toast.makeText(MainActivity.this, "未找到可用浏览器", android.widget.Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface public void offerUpdate(String version, boolean confirmed) {
            runOnUiThread(() -> updates.run(version, confirmed));
        }

        @JavascriptInterface public void queryRelease() {
            new Thread(() -> {
                java.net.HttpURLConnection request = null;
                String result = "";
                try {
                    request = (java.net.HttpURLConnection) new java.net.URL("https://api.github.com/repos/AriesOxO/GlanceRelay/releases/latest").openConnection();
                    request.setConnectTimeout(8000);
                    request.setReadTimeout(10000);
                    request.setRequestProperty("User-Agent", "GlanceRelay-Android");
                    int status = request.getResponseCode();
                    if (status == 403 || status == 429) result = updates.latest();
                    if (status == 404) result = "null";
                    if (status == 200) {
                        try (java.io.InputStream input = request.getInputStream();
                             java.io.ByteArrayOutputStream buffer = new java.io.ByteArrayOutputStream()) {
                            byte[] chunk = new byte[8192];
                            int count;
                            while ((count = input.read(chunk)) != -1) {
                                if (buffer.size() + count > 2097152) throw new java.io.IOException();
                                buffer.write(chunk, 0, count);
                            }
                            result = buffer.toString("UTF-8");
                            result = updates.accept(new JSONObject(result));
                        }
                    }
                } catch (Exception ignored) {
                    result = "";
                } finally { if (request != null) request.disconnect(); }
                final String json = JSONObject.quote(result);
                runOnUiThread(() -> {
                    if (!isDestroyed() && pageReady) web.evaluateJavascript("window.onRelease && window.onRelease(" + json + ")", null);
                });
            }, "查询正式版本").start();
        }
        @JavascriptInterface public String clientInfo() {
            try { JSONObject value = new JSONObject(); value.put("platform", "android"); value.put("native", true); value.put("version", Build.VERSION.RELEASE); value.put("appVersion", getPackageManager().getPackageInfo(getPackageName(), 0).versionName); value.put("model", Build.MODEL); value.put("debug", debug); return value.toString(); } catch (Exception ignored) { return "{}"; }
        }
        @JavascriptInterface public String getConfiguration() { return configuration == null ? "null" : configuration.toString(); }
        @JavascriptInterface public void saveConfiguration(String value) { runOnUiThread(() -> MainActivity.this.saveConfiguration(value)); }
        @JavascriptInterface public void scanQr() { runOnUiThread(() -> scan()); }
        @JavascriptInterface public void discover() { connection.discover(); }
        @JavascriptInterface public void discoverBluetooth() { runOnUiThread(() -> MainActivity.this.discoverBluetooth()); }
        @JavascriptInterface public void reconnect() { connectionWanted = true; if (configuration != null) connection.start(configuration); }
        @JavascriptInterface public void disconnect() { connectionWanted = false; connection.stop(); state("offline", "", "已断开连接", 0); }
        @JavascriptInterface public void requestPairing(String device) { pairingClient.request(device); }
        @JavascriptInterface public void cancelPairing() { pairingClient.cancel(); }
        @JavascriptInterface public void brightness(float value) { runOnUiThread(() -> setBrightness(value)); }
        @JavascriptInterface public void temporaryBrightness(float value) { runOnUiThread(() -> MainActivity.this.temporaryBrightness(value)); }
        @JavascriptInterface public void openPermissions() { runOnUiThread(() -> startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:" + getPackageName())))); }
        @JavascriptInterface public void fullscreen() { runOnUiThread(() -> immerse()); }
        @JavascriptInterface public String getBrightness() { return String.valueOf(preferences.getFloat("brightness", .55f)); }
        @JavascriptInterface public String pairedDevices() {
            JSONArray devices = new JSONArray();
            try {
                if (!ensureBluetoothPermission()) return "[]";
                BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                if (adapter != null) for (BluetoothDevice device : adapter.getBondedDevices()) { JSONObject d = new JSONObject(); d.put("name", device.getName()); d.put("address", device.getAddress()); devices.put(d); }
            } catch (Exception ignored) { }
            return devices.toString();
        }
    }
}
