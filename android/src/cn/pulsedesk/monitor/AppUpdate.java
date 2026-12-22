package cn.pulsedesk.monitor;

import android.content.SharedPreferences;
import android.app.DownloadManager;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONArray;
import org.json.JSONObject;

final class AppUpdate {
    private static final String ROOT = "https://github.com/AriesOxO/GlanceRelay/releases/";
    private final MainActivity activity;
    private volatile String available;
    private boolean active, waiting;
    private String pending;
    private volatile long generation;

    AppUpdate(MainActivity activity) { this.activity = activity; }

    private static String file(String version) { return "GlanceRelay-" + version + "-android-universal.apk"; }

    String accept(JSONObject item) throws Exception {
        available = null;
        String tag = item.getString("tag_name");
        if (item.getBoolean("draft") || item.getBoolean("prerelease") || !tag.matches("v[0-9]+\\.[0-9]+\\.[0-9]+")) return item.toString();
        JSONArray assets = item.getJSONArray("assets");
        for (int i = 0; i < assets.length(); i++)
            if (file(tag.substring(1)).equals(assets.getJSONObject(i).getString("name"))) available = tag.substring(1);
        if (available != null && (item.isNull("body") || item.optString("body").trim().isEmpty()))
            addTaggedNotes(item, tag);
        return item.toString();
    }

    // The release redirect has no body. Use only the validated tag and keep installation
    // available even when the matching notes cannot be reached.
    private void addTaggedNotes(JSONObject item, String tag) {
        HttpURLConnection request = null;
        try {
            request = (HttpURLConnection)new URL("https://raw.githubusercontent.com/AriesOxO/GlanceRelay/"
                + tag + "/.github/" + tag + ".md").openConnection();
            request.setConnectTimeout(1500);
            request.setReadTimeout(1500);
            if (request.getResponseCode() != 200) return;
            try (java.io.InputStreamReader reader = new java.io.InputStreamReader(request.getInputStream(), "UTF-8")) {
                char[] buffer = new char[8193];
                int size = 0, count;
                while (size < buffer.length && (count = reader.read(buffer, size, buffer.length - size)) > 0) size += count;
                item.put("body", new String(buffer, 0, size));
            }
        } catch (Exception ignored) {
            // Notes are optional.
        } finally { if (request != null) request.disconnect(); }
    }

    String latest() throws Exception {
        HttpURLConnection page = (HttpURLConnection)new URL(ROOT + "latest").openConnection();
        try {
            page.setConnectTimeout(5000);
            page.setReadTimeout(5000);
            page.setInstanceFollowRedirects(false);
            int code = page.getResponseCode();
            if (code < 300 || code >= 400) throw new java.io.IOException();
            String location = page.getHeaderField("Location");
            if (location == null || !location.startsWith(ROOT + "tag/v")) throw new java.io.IOException();
            String version = location.substring((ROOT + "tag/v").length());
            if (!version.matches("[0-9]+\\.[0-9]+\\.[0-9]+")) throw new java.io.IOException();
            JSONObject item = new JSONObject().put("tag_name", "v" + version).put("draft", false)
                .put("prerelease", false).put("assets", new JSONArray().put(new JSONObject().put("name", file(version))));
            return accept(item);
        } finally { page.disconnect(); }
    }

    private SharedPreferences store() {
        return activity.getSharedPreferences("updates", 0);
    }

    void pause() { active = false; }
    void resume() {
        active = true;
        if (waiting) {
            waiting = false;
            if (activity.getPackageManager().canRequestPackageInstalls()) run(pending, true);
            else report("ready", "下载完成，请允许安装应用后重试");
        } else if (pending != null) run(pending, false);
    }

    private void report(String state, String message) {
        activity.updateStatus(state, message);
    }

    void run(String version, boolean confirmed) {
        if (version == null || !version.equals(available) || activity.isFinishing()) return;
        pending = version;
        final long ticket = ++generation;
        new Thread(() -> {
            try {
                DownloadManager manager = activity.getSystemService(DownloadManager.class);
                long id = store().getLong(version, -1);
                boolean started = false;
                while (!activity.isDestroyed() && ticket == generation) {
                    int state = DownloadManager.STATUS_FAILED;
                    int percent = -1;
                    if (id >= 0) {
                        try (android.database.Cursor c = manager.query(new DownloadManager.Query().setFilterById(id))) {
                            if (c != null && c.moveToFirst()) {
                                state = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                                long total = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                                if (total > 0) percent = (int)(100 * c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)) / total);
                            }
                        }
                    }
                    if (ticket != generation) return;
                    if (state == DownloadManager.STATUS_SUCCESSFUL) {
                        Uri apk = manager.getUriForDownloadedFile(id);
                        if (apk != null) {
                            try (java.io.InputStream input = activity.getContentResolver().openInputStream(apk)) {
                                if (input == null || input.read() == -1) throw new java.io.IOException();
                            } catch (java.io.IOException missing) {
                                store().edit().putLong(version, -2).apply();
                                report("retry", "安装包已失效，请重试");
                                return;
                            }
                            activity.runOnUiThread(() -> {
                                if (ticket != generation || activity.isDestroyed()) return;
                                report("ready", "下载完成，请安装");
                                if (confirmed && active) install(apk);
                            });
                            return;
                        }
                        state = DownloadManager.STATUS_FAILED;
                    }
                    if (state == DownloadManager.STATUS_FAILED || state == DownloadManager.STATUS_PAUSED) {
                        if (!confirmed || started) {
                            if (id == -1) report("new", "发现新版本 " + version);
                            else report("retry", "下载未完成，请重试");
                            return;
                        }
                        if (id >= 0) manager.remove(id);
                        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(ROOT + "download/v" + version + "/" + file(version)))
                            .setTitle("屏脉 " + version).setMimeType("application/vnd.android.package-archive")
                            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                        id = manager.enqueue(request);
                        store().edit().putLong(version, id).apply();
                        started = true;
                    }
                    report("busy", percent < 0 ? "正在下载…" : "正在下载 " + percent + "%");
                    Thread.sleep(1000);
                }
            } catch (Exception e) {
                if (ticket == generation) report("retry", "下载未完成，请重试");
            }
        }, "检查屏脉安装包").start();
    }

    private void install(Uri apk) {
        try {
            if (!activity.getPackageManager().canRequestPackageInstalls()) {
                waiting = true;
                activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + activity.getPackageName())));
                return;
            }
            activity.startActivity(new Intent(Intent.ACTION_VIEW)
                .setDataAndType(apk, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
        } catch (RuntimeException e) {
            waiting = false;
            report("ready", "下载完成，请从下载通知安装");
        }
    }
}
