package cn.pulsedesk.monitor;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import java.util.LinkedHashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

@SuppressWarnings("deprecation")
final class BluetoothDiscovery {
    private final MainActivity activity;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<String, JSONObject> devices = new LinkedHashMap<>();
    private BluetoothAdapter adapter;
    private boolean registered;
    private boolean scanning;

    BluetoothDiscovery(MainActivity owner) { activity = owner; }

    private final BroadcastReceiver receiver = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (BluetoothDevice.ACTION_FOUND.equals(intent.getAction())) {
                BluetoothDevice device = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
                if (device != null) add(device, intent.getShortExtra(BluetoothDevice.EXTRA_RSSI, Short.MIN_VALUE), true);
                report("正在扫描附近蓝牙设备…");
            } else if (BluetoothAdapter.ACTION_DISCOVERY_FINISHED.equals(intent.getAction())) finish();
        }
    };

    void start(JSONObject configuration) {
        stop(); devices.clear();
        adapter = BluetoothAdapter.getDefaultAdapter();
        try {
            if (adapter == null || !adapter.isEnabled()) { report("请先开启手机蓝牙，再扫描附近设备。"); return; }
            for (BluetoothDevice device : adapter.getBondedDevices()) add(device, Short.MIN_VALUE, false);
            if (configuration != null) {
                String address = configuration.optString("bluetoothAddress").toUpperCase(java.util.Locale.ROOT);
                if (BluetoothAdapter.checkBluetoothAddress(address)) {
                    add(adapter.getRemoteDevice(address), Short.MIN_VALUE, false);
                    JSONObject target = devices.get(address);
                    if (target != null) { target.put("configured", true); target.put("name", configuration.optString("name", "已配对电脑")); }
                }
            }
            IntentFilter filter = new IntentFilter(BluetoothDevice.ACTION_FOUND);
            filter.addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED);
            if (Build.VERSION.SDK_INT >= 33) activity.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED);
            else activity.registerReceiver(receiver, filter);
            registered = true;
            scanning = adapter.startDiscovery();
            if (!scanning) { stop(); report("无法开始扫描，请确认蓝牙和附近设备权限已开启。"); return; }
            report("正在扫描附近蓝牙设备…Mac 请打开系统蓝牙设置，保持电脑可被发现。");
            main.postDelayed(this::finish, 15000);
        } catch (Exception error) { stop(); report("蓝牙扫描失败，请检查附近设备权限；Android 11 及以下还需开启定位。"); }
    }

    private void add(BluetoothDevice device, short signal, boolean nearby) {
        try {
            String address = device.getAddress();
            JSONObject value = devices.get(address);
            if (value == null) value = new JSONObject();
            String name = device.getName();
            if (!value.optBoolean("configured")) value.put("name", name == null || name.trim().isEmpty() ? "未命名蓝牙设备" : name);
            value.put("address", address); value.put("paired", device.getBondState() == BluetoothDevice.BOND_BONDED);
            if (nearby) value.put("nearby", true);
            if (signal != Short.MIN_VALUE) value.put("rssi", signal);
            devices.put(address, value);
        } catch (RuntimeException | org.json.JSONException ignored) { }
    }

    private void finish() { stop(); report("扫描完成，发现 " + devices.size() + " 个设备。选择运行屏脉服务端的电脑连接。"); }
    void stop() {
        boolean wasScanning = scanning;
        main.removeCallbacksAndMessages(null);
        if (registered) { try { activity.unregisterReceiver(receiver); } catch (IllegalArgumentException ignored) { } registered = false; }
        if (scanning && adapter != null) { try { adapter.cancelDiscovery(); } catch (RuntimeException ignored) { } }
        scanning = false;
        if (wasScanning) report("蓝牙扫描已停止，可重新扫描或选择已发现的电脑。");
    }
    private void report(String message) {
        try { JSONObject result = new JSONObject(); result.put("devices", new JSONArray(devices.values())); result.put("scanning", scanning); result.put("message", message); activity.emit("onBluetoothDiscovery", result); }
        catch (org.json.JSONException ignored) { }
    }
}
