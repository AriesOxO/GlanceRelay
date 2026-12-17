using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace PulseDesk;

public static class BrowserSession
{
    public const string CookieName = "pulsedesk-session";
    private static string Encode(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    public static string Create(string token, long now)
    {
        var payload = (now + 28 * 86400).ToString(CultureInfo.InvariantCulture) + "." + Encode(RandomNumberGenerator.GetBytes(16));
        return payload + "." + Signature(token, payload);
    }
    public static bool Validate(string? cookie, string token, long now)
    {
        if (string.IsNullOrEmpty(cookie) || cookie.Length > 180) return false;
        var parts = cookie.Split('.');
        if (parts.Length != 3 || parts[1].Length != 22 || !long.TryParse(parts[0], NumberStyles.None, CultureInfo.InvariantCulture, out var expiry) || expiry <= now || expiry > now + 29 * 86400) return false;
        return Configuration.IsAuthorized(parts[2], Signature(token, parts[0] + "." + parts[1]));
    }
    private static string Signature(string token, string payload) => Encode(HMACSHA256.HashData(Convert.FromBase64String(token), Encoding.UTF8.GetBytes("PD1-browser:" + payload)));
}
