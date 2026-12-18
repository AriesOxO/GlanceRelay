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
import android.os.ParcelUuid;
import android.os.Parcelable;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

@SuppressWarnings("deprecation")
final class BluetoothDiscovery {
    private static final UUID SERVICE = UUID.fromString("4f903ce3-e2d0-4e3e-9b4b-f79be9027731");
    private final MainActivity activity;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<String, JSONObject> devices = new LinkedHashMap<>();
    private final Map<String, BluetoothDevice> candidates = new LinkedHashMap<>();
    private final Set<String> servers = new LinkedHashSet<>();
    private final Set<String> pending = new LinkedHashSet<>();
    private final Runnable inquiryTimeout = this::verifyServices;
    private BluetoothAdapter adapter;
    private boolean registered;
    private boolean scanning;
    private boolean inquiry;
    private boolean verifying;

    BluetoothDiscovery(MainActivity owner) { activity = owner; }

    private final BroadcastReceiver receiver = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (!scanning) return;
            if (BluetoothDevice.ACTION_FOUND.equals(intent.getAction()) && inquiry) {
                BluetoothDevice device = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
                if (device != null) add(device, intent.getShortExtra(BluetoothDevice.EXTRA_RSSI, Short.MIN_VALUE), true);
                report("正在查找附近屏脉服务端…");
            } else if (BluetoothAdapter.ACTION_DISCOVERY_FINISHED.equals(intent.getAction())) verifyServices();
            else if (BluetoothDevice.ACTION_UUID.equals(intent.getAction()) && verifying) {
                BluetoothDevice device = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
                if (device == null) return;
                String address;
                try { address = device.getAddress(); } catch (RuntimeException ignored) { return; }
                if (!pending.remove(address)) return;
                if (hasService(intent.getParcelableArrayExtra(BluetoothDevice.EXTRA_UUID))) servers.add(address);
                else servers.remove(address);
                if (pending.isEmpty()) finish();
                else report("正在识别屏脉服务端，已发现 " + servers.size() + " 台电脑…");
            }
        }
    };

    void start(JSONObject configuration) {
        stop(); devices.clear(); candidates.clear(); servers.clear(); pending.clear();
        adapter = BluetoothAdapter.getDefaultAdapter();
        try {
            if (adapter == null || !adapter.isEnabled()) { report("请先开启手机蓝牙，再查找附近服务端。"); return; }
            for (BluetoothDevice device : adapter.getBondedDevices()) add(device, Short.MIN_VALUE, false);
            if (configuration != null) {
                String address = configuration.optString("bluetoothAddress").toUpperCase(java.util.Locale.ROOT);
                if (BluetoothAdapter.checkBluetoothAddress(address)) {
                    add(adapter.getRemoteDevice(address), Short.MIN_VALUE, false);
                    JSONObject target = devices.get(address);
                    if (target != null) { target.put("configured", true); target.put("name", configuration.optString("name", "已配对电脑")); servers.add(address); }
                }
            }
            IntentFilter filter = new IntentFilter(BluetoothDevice.ACTION_FOUND);
            filter.addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED);
            filter.addAction(BluetoothDevice.ACTION_UUID);
            if (Build.VERSION.SDK_INT >= 33) activity.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED);
            else activity.registerReceiver(receiver, filter);
            registered = true;
            inquiry = adapter.startDiscovery(); scanning = inquiry;
            if (!inquiry) { stop(); report(servers.isEmpty() ? "无法开始扫描，请在应用前台确认蓝牙权限；Android 11 及以下还需开启系统定位。" : "附近扫描暂不可用，已保存的电脑仍可连接；可在前台开启系统定位后重试扫描。"); return; }
            report("正在查找附近屏脉服务端…Mac 请打开系统蓝牙设置，保持电脑可被发现。");
            main.postDelayed(inquiryTimeout, 15000);
        } catch (Exception error) { stop(); report("蓝牙扫描失败，请检查附近设备权限；Android 11 及以下还需开启定位。"); }
    }

    private void add(BluetoothDevice device, short signal, boolean nearby) {
        try {
            if (device.getType() == BluetoothDevice.DEVICE_TYPE_LE) return;
            String address = device.getAddress();
            if (!candidates.containsKey(address) && candidates.size() >= 32) return;
            candidates.put(address, device);
            JSONObject value = devices.get(address);
            if (value == null) value = new JSONObject();
            String name = device.getName();
            if (!value.optBoolean("configured")) value.put("name", name == null || name.trim().isEmpty() ? "未命名服务端" : name);
            value.put("address", address); value.put("paired", device.getBondState() == BluetoothDevice.BOND_BONDED);
            if (nearby) value.put("nearby", true);
            if (signal != Short.MIN_VALUE) value.put("rssi", signal);
            devices.put(address, value);
            if (hasService(device.getUuids())) servers.add(address);
        } catch (RuntimeException | org.json.JSONException ignored) { }
    }

    private static boolean hasService(Parcelable[] uuids) {
        if (uuids != null) for (Parcelable value : uuids)
            if (value instanceof ParcelUuid && SERVICE.equals(((ParcelUuid)value).getUuid())) return true;
        return false;
    }

    private void verifyServices() {
        if (!scanning || verifying) return;
        verifying = true;
        main.removeCallbacks(inquiryTimeout);
        if (inquiry) { inquiry = false; try { adapter.cancelDiscovery(); } catch (RuntimeException ignored) { } }
        for (Map.Entry<String, BluetoothDevice> entry : candidates.entrySet()) {
            pending.add(entry.getKey());
            try { if (!entry.getValue().fetchUuidsWithSdp()) pending.remove(entry.getKey()); }
            catch (RuntimeException ignored) { pending.remove(entry.getKey()); }
        }
        if (pending.isEmpty()) finish();
        else {
            report("正在识别屏脉服务端，耳机、音箱等其他设备会自动隐藏…");
            main.postDelayed(this::finish, 12000);
        }
    }

    private void finish() {
        stopInternal();
        report("扫描完成，发现 " + servers.size() + " 个屏脉服务端。未显示的电脑请启动服务并开启蓝牙；也可直接扫码配对。");
    }
    void stop() {
        boolean wasScanning = scanning;
        stopInternal();
        if (wasScanning) report("扫描已停止，可重新查找附近屏脉服务端。");
    }
    private void stopInternal() {
        main.removeCallbacksAndMessages(null);
        if (registered) { try { activity.unregisterReceiver(receiver); } catch (IllegalArgumentException ignored) { } registered = false; }
        if (inquiry && adapter != null) { try { adapter.cancelDiscovery(); } catch (RuntimeException ignored) { } }
        scanning = false; inquiry = false; verifying = false; pending.clear();
    }
    private void report(String message) {
        try {
            JSONArray visible = new JSONArray();
            for (String address : servers) {
                JSONObject value = devices.get(address);
                if (value != null) { value.put("server", true); visible.put(value); }
            }
            JSONObject result = new JSONObject(); result.put("devices", visible); result.put("scanning", scanning); result.put("message", message);
            activity.emit("onBluetoothDiscovery", result);
        } catch (org.json.JSONException ignored) { }
    }
}
