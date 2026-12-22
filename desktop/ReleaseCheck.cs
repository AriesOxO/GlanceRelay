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

    private const string Releases = "https://github.com/AriesOxO/GlanceRelay/releases/";
    private const string Api = "https://api.github.com/repos/AriesOxO/GlanceRelay/releases/latest";
    private static readonly HttpClient Downloads = new() { Timeout = TimeSpan.FromMinutes(5), MaxResponseContentBufferSize = 150 * 1024 * 1024 };
    internal record Result(string Message, Version? Next = null, string? FileName = null, string? Notes = null)
    {
        public bool Newer => Next != null;
    }

    internal static string PackageSuffix()
    {
        if (OperatingSystem.IsMacOS()) return System.Runtime.InteropServices.RuntimeInformation.ProcessArchitecture switch {
            System.Runtime.InteropServices.Architecture.Arm64 => "macos-arm64.pkg",
            System.Runtime.InteropServices.Architecture.X64 => "macos-x64.pkg",
            _ => throw new PlatformNotSupportedException("不支持此 Mac 架构")
        };
        var root = Directory.GetParent(AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar));
        var lite = !File.Exists(Path.Combine(AppContext.BaseDirectory, "coreclr.dll"));
        var extension = ".exe";
        if (OperatingSystem.IsWindows() && root != null && File.Exists(Path.Combine(root.FullName, "Uninstall.json"))) {
            using var metadata = JsonDocument.Parse(File.ReadAllText(Path.Combine(root.FullName, "Uninstall.json")));
            var code = Guid.Parse(metadata.RootElement.GetProperty("productCode").GetString()!);
            using var key = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(
                @"Software\AriesOxO\GlanceRelay\Products\" + code.ToString("B"));
            if (!Guid.TryParse(key?.GetValue("BundleId") as string, out _)) extension = ".msi";
        }
        return "windows-x64" + (lite ? "-lite" : "") + extension;
    }

    // Render release text only. Never load images or follow links in the Markdown.
    private static string? PlainNotes(string? body)
    {
        if (string.IsNullOrWhiteSpace(body)) return null;
        var shortened = body.Length > 8192;
        var text = shortened ? body[..8192] : body;
        text = Regex.Replace(text.ReplaceLineEndings("\n"), @"\A# [^\n]*\n+", "");
        text = Regex.Replace(text, @"(?m)^#{1,6} +", "");
        text = Regex.Replace(text, @"(?m)^[-*+] +", "• ");
        text = Regex.Replace(text, @"!?\[([^\]\n]+)\]\([^)\n]*\)", "$1", RegexOptions.NonBacktracking);
        text = text.Replace("**", "").Replace("`", "").Trim();
        return text.Length == 0 ? null : shortened ? text + "\n…（内容已截取）" : text;
    }

    private static async Task<string?> TaggedNotes(HttpClient client, string tag)
    {
        try {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3));
            var url = $"https://raw.githubusercontent.com/AriesOxO/GlanceRelay/{tag}/.github/{tag}.md";
            return PlainNotes(await client.GetStringAsync(url, timeout.Token).ConfigureAwait(false));
        } catch (Exception e) when (e is HttpRequestException or OperationCanceledException or IOException) {
            return null;
        }
    }

    internal static Result Compare(JsonElement data, Version current, string? suffix = null)
    {
        var tag = data.GetProperty("tag_name").GetString() ?? "";
        if (data.GetProperty("draft").GetBoolean() || data.GetProperty("prerelease").GetBoolean()
            || !Regex.IsMatch(tag, @"^v[0-9]+\.[0-9]+\.[0-9]+\z") || !Version.TryParse(tag[1..], out var next))
            return new("暂无正式版本");
        if (next <= current) return new("已是最新版本");
        var name = $"GlanceRelay-{next}-{suffix ?? PackageSuffix()}";
        var files = data.GetProperty("assets").EnumerateArray().Select(a => a.GetProperty("name").GetString()).ToArray();
        var body = data.TryGetProperty("body", out var notes) && notes.ValueKind == JsonValueKind.String ? notes.GetString() : null;
        return files.Contains(name) && files.Contains($"GlanceRelay-{next}-SHA256SUMS.txt")
            ? new($"发现新版本 {next}", next, name, PlainNotes(body)) : new("新版安装包或校验文件尚未就绪");
    }

    internal static async Task<Result> CheckAsync(HttpClient client, string suffix)
    {
        try {
            using var request = new HttpRequestMessage(HttpMethod.Get, Api);
            request.Headers.UserAgent.ParseAdd("GlanceRelay/" + Current);
            using var response = await client.SendAsync(request).ConfigureAwait(false);
            if (response.StatusCode == HttpStatusCode.NotFound) return new("暂无正式版本");
            response.EnsureSuccessStatusCode();
            using var doc = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync().ConfigureAwait(false));
            var result = Compare(doc.RootElement, Current, suffix);
            return result.Newer && result.Notes == null
                ? result with { Notes = await TaggedNotes(client, "v" + result.Next).ConfigureAwait(false) }
                : result;
        } catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException) {
            // 匿名接口限流或不可用时，从 GitHub 正式版页面的最终地址取得版本。
            using var page = await client.GetAsync(Releases + "latest", HttpCompletionOption.ResponseHeadersRead).ConfigureAwait(false);
            page.EnsureSuccessStatusCode();
            var url = page.RequestMessage!.RequestUri!.AbsoluteUri;
            if (!url.StartsWith(Releases + "tag/", StringComparison.Ordinal)) throw new InvalidDataException();
            var tag = url[(Releases.Length + 4)..];
            if (!Regex.IsMatch(tag, @"^v[0-9]+\.[0-9]+\.[0-9]+\z")) throw new InvalidDataException();
            var next = Version.Parse(tag[1..]);
            if (next <= Current) return new("已是最新版本");
            var name = $"GlanceRelay-{next}-{suffix}";
            var manifest = await client.GetStringAsync($"{Releases}download/{tag}/GlanceRelay-{next}-SHA256SUMS.txt").ConfigureAwait(false);
            return Digest(manifest, name) != null ? new($"发现新版本 {next}", next, name, await TaggedNotes(client, tag).ConfigureAwait(false)) : new("新版安装包尚未就绪");
        }
    }

    internal static string? Digest(string manifest, string name)
    {
        foreach (var line in manifest.Split('\n')) {
            var pair = line.Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (pair.Length == 2 && pair[1] == name && Regex.IsMatch(pair[0], "^[a-fA-F0-9]{64}$")) return pair[0];
        }
        return null;
    }

    internal static async Task<Result> Query()
    {
        try {
            var result = await CheckAsync(Client, PackageSuffix());
            if (result.Newer || result.Message == "已是最新版本") File.WriteAllText(Stamp, result.Message);
            return result;
        } catch { return new("检查失败，请重试或查看正式版本"); }
    }

    internal static async Task<string> Download(Result result, CancellationToken ct)
    {
        var prefix = $"{Releases}download/v{result.Next}/";
        var name = result.FileName!;
        var hash = Digest(await Client.GetStringAsync(prefix + $"GlanceRelay-{result.Next}-SHA256SUMS.txt", ct), name);
        if (hash == null) throw new InvalidDataException();
        var data = await Downloads.GetByteArrayAsync(prefix + name, ct);
        if (!Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(data)).Equals(hash, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException();
        var path = Path.Combine(Directory.CreateTempSubdirectory("GlanceRelay-").FullName, name);
        await File.WriteAllBytesAsync(path, data, ct);
        return path;
    }
}
