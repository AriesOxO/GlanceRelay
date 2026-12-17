using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace PulseDesk;

internal static class ReleaseCheck
{
    private static readonly HttpClient Client = new() { Timeout = TimeSpan.FromSeconds(15), MaxResponseContentBufferSize = 2097152 };
    internal static readonly Version Current = Version.Parse(typeof(ReleaseCheck).Assembly.GetName().Version!.ToString(3));
    private static string Disabled => Path.Combine(Configuration.StateDirectory, "updates-disabled");
    private static string Stamp => Path.Combine(Configuration.StateDirectory, "updates-checked");
    internal static bool Enabled {
        get => !File.Exists(Disabled);
        set { if (value) File.Delete(Disabled); else File.WriteAllText(Disabled, "关闭"); }
    }
    internal static bool Due => Enabled && DateTime.UtcNow - File.GetLastWriteTimeUtc(Stamp) >= TimeSpan.FromDays(1);

    internal static (string Message, bool Newer) Compare(JsonElement data, Version current)
    {
        var tag = data.GetProperty("tag_name").GetString() ?? "";
        if (data.GetProperty("draft").GetBoolean() || data.GetProperty("prerelease").GetBoolean()
            || !Regex.IsMatch(tag, @"^v[0-9]+\.[0-9]+\.[0-9]+\z") || !Version.TryParse(tag[1..], out var next))
            return ("暂无正式版本", false);
        if (next <= current) return ("已是最新版本", false);
        string file = $"GlanceRelay-{next}-windows-x64.zip";
        return data.GetProperty("assets").EnumerateArray().Any(asset => asset.GetProperty("name").GetString() == file)
            ? ($"发现新版本 {next}", true) : ("新版暂无 Windows 安装包", false);
    }

    internal static async Task<(string Message, bool Newer)> Query()
    {
        try {
            using var request = new HttpRequestMessage(HttpMethod.Get, "https://api.github.com/repos/AriesOxO/GlanceRelay/releases/latest");
            request.Headers.UserAgent.ParseAdd("GlanceRelay/" + Current);
            using var response = await Client.SendAsync(request);
            (string Message, bool Newer) result = ("暂无正式版本", false);
            if (response.StatusCode == HttpStatusCode.TooManyRequests ||
                response.StatusCode == HttpStatusCode.Forbidden &&
                response.Headers.TryGetValues("X-RateLimit-Remaining", out var limits) && limits.Contains("0"))
                return ("请求受限，请稍后重试", false);
            if (response.StatusCode != HttpStatusCode.NotFound) {
                response.EnsureSuccessStatusCode();
                using var doc = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync());
                result = Compare(doc.RootElement, Current);
            }
            File.WriteAllText(Stamp, result.Message);
            return result;
        } catch { return ("检查失败，请稍后重试", false); }
    }
}
