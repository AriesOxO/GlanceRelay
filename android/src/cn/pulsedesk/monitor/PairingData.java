package cn.pulsedesk.monitor;

import android.util.Base64;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

final class PairingData {
    static JSONObject parse(String input) throws Exception {
        if (input == null || input.length() > 8192) throw new IllegalArgumentException("配对信息为空或过长");
        input = input.trim();
        if (input.startsWith("https://") && input.contains("#pair="))
            input = decode(input.substring(input.indexOf("#pair=") + 6));
        else if (input.startsWith("pulsedesk://pair?data=")) input = decode(input.substring(22));
        JSONObject parsed = new JSONObject(input);
        if (parsed.optInt("protocol") != 1 || Base64.decode(parsed.getString("token"), Base64.NO_WRAP).length != 32
                || !parsed.getString("certificate").matches("[a-fA-F0-9]{64}")
                || !parsed.getString("serverId").matches("[a-fA-F0-9]{32}"))
            throw new IllegalArgumentException("配对信息无效，请从电脑重新扫码");
        if (!parsed.getString("host").matches("[a-zA-Z0-9.\\-]{1,253}")
                || parsed.getInt("port") < 1 || parsed.getInt("port") > 65535)
            throw new IllegalArgumentException("电脑地址或端口无效");
        String mode = parsed.optString("mode", "auto");
        if (!"auto".equals(mode) && !"wifi".equals(mode) && !"bluetooth".equals(mode) && !"usb".equals(mode))
            throw new IllegalArgumentException("连接模式无效");
        parsed.put("mode", mode);
        return parsed;
    }

    private static String decode(String encoded) {
        return new String(Base64.decode(encoded, Base64.URL_SAFE | Base64.NO_WRAP), StandardCharsets.UTF_8);
    }
}
