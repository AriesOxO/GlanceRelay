using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace GlanceRelay.Installation
{
    internal sealed class RuntimeDownload
    {
        public string Framework, Name, Version, Url, Hash;
    }

    internal interface IRuntimeEnvironment
    {
        bool Has(string framework);
        Task<string> ReadManifest(CancellationToken token);
        Task Install(RuntimeDownload download, Action<string> progress, CancellationToken token);
    }

    internal sealed class RuntimePreparation
    {
        public const string DownloadPage = "https://dotnet.microsoft.com/zh-cn/download/dotnet/8.0";
        public const string ManifestUrl = "https://builds.dotnet.microsoft.com/dotnet/release-metadata/8.0/releases.json";
        public static readonly string[] Frameworks = { "Microsoft.WindowsDesktop.App", "Microsoft.AspNetCore.App", "Microsoft.NETCore.App" };
        private readonly IRuntimeEnvironment environment;
        public readonly List<RuntimeDownload> Downloads = new List<RuntimeDownload>();
        public RuntimePreparation(IRuntimeEnvironment environment) { this.environment = environment; }
        public bool Ready { get { return Frameworks.All(environment.Has); } }
        public string Missing { get { return string.Join("、", Frameworks.Where(f => !environment.Has(f)).Select(Name)); } }
        public static string Name(string framework)
        {
            return framework == Frameworks[0] ? ".NET 8 桌面运行时（x64）" : framework == Frameworks[1] ? "ASP.NET Core 8 运行时（x64）" : ".NET 8 基础运行时（x64）";
        }
        public async Task Inspect(Action<string> progress, CancellationToken token)
        {
            Downloads.Clear();
            if (Ready) { progress("依赖已齐全，可以继续安装应用。"); return; }
            progress("正在获取微软最新 .NET 8 稳定版本安装地址…");
            Downloads.AddRange(Parse(await environment.ReadManifest(token)));
            progress("请确认是否下载并安装所列依赖，或先手动安装后重新检查。");
        }
        public async Task Prepare(Action<string> progress, CancellationToken token)
        {
            if (Ready) { progress("依赖已齐全，可以继续安装应用。"); return; }
            if (Downloads.Count == 0) await Inspect(progress, token);
            foreach (RuntimeDownload download in Downloads)
            {
                token.ThrowIfCancellationRequested();
                // 桌面运行时同时补齐基础运行时；基础运行时损坏时也重新安装桌面包。
                bool needed = !environment.Has(download.Framework) ||
                    (download.Framework == Frameworks[0] && !environment.Has(Frameworks[2]));
                if (!needed) continue;
                await environment.Install(download, progress, token);
                if (!environment.Has(download.Framework)) throw new InvalidOperationException(download.Name + " 安装后仍未检测到。");
            }
            if (!Ready) throw new InvalidOperationException("依赖复检未通过：" + Missing);
            progress("全部依赖复检通过，请点击“继续安装”。");
        }
        public static List<RuntimeDownload> Parse(string json)
        {
            var serializer = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024 };
            var root = (Dictionary<string, object>)serializer.DeserializeObject(json);
            string latest = (string)root["latest-runtime"];
            Version version;
            if (!Version.TryParse(latest, out version) || version.Major != 8 || version.Minor != 0)
                throw new InvalidDataException("微软清单未提供兼容的 .NET 8 稳定版本。");
            var releases = (object[])root["releases"];
            var release = releases.Cast<Dictionary<string, object>>().FirstOrDefault(r => (string)r["release-version"] == latest);
            if (release == null) throw new InvalidDataException("微软最新运行时版本未出现在发布清单中。");
            var result = new List<RuntimeDownload>();
            foreach (string section in new[] { "windowsdesktop", "aspnetcore-runtime" })
            {
                var runtime = (Dictionary<string, object>)release[section];
                if ((string)runtime["version"] != latest) throw new InvalidDataException("运行时版本不一致。");
                var file = ((object[])runtime["files"]).Cast<Dictionary<string, object>>()
                    .Single(f => (string)f["rid"] == "win-x64" && ((string)f["name"]).EndsWith(".exe", StringComparison.OrdinalIgnoreCase));
                string url = (string)file["url"], hash = (string)file["hash"];
                ValidateUrl(url);
                if (!Regex.IsMatch(hash, "\\A[0-9a-fA-F]{128}\\z")) throw new InvalidDataException("微软清单缺少有效 SHA-512。");
                string framework = section == "windowsdesktop" ? Frameworks[0] : Frameworks[1];
                result.Add(new RuntimeDownload { Framework = framework, Name = Name(framework), Version = latest, Url = url, Hash = hash });
            }
            return result;
        }
        public static void ValidateUrl(string value)
        {
            Uri uri;
            if (!Uri.TryCreate(value, UriKind.Absolute, out uri) || uri.Scheme != "https" || !uri.IsDefaultPort ||
                uri.UserInfo.Length != 0 || !new[] { "builds.dotnet.microsoft.com", "dotnetcli.blob.core.windows.net", "download.visualstudio.microsoft.com", "ci.dot.net" }.Contains(uri.Host))
                throw new InvalidDataException("运行时下载地址不是允许的微软 HTTPS 地址。");
        }
        public static void VerifyHash(string path, string expected)
        {
            using (var algorithm = SHA512.Create())
            using (var stream = File.OpenRead(path))
                if (!string.Equals(BitConverter.ToString(algorithm.ComputeHash(stream)).Replace("-", ""), expected, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("运行时 SHA-512 校验失败，未执行安装。");
        }
    }

    internal sealed class WindowsRuntimeEnvironment : IRuntimeEnvironment
    {
        public bool Has(string framework)
        {
            // 使用系统 x64 dotnet 主机确认实际可加载版本，排除 x86 和开发工具私有运行时。
            string programFiles = Environment.GetEnvironmentVariable("ProgramW6432") ?? Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string dotnet = Path.Combine(programFiles, "dotnet", "dotnet.exe");
            if (!File.Exists(dotnet)) return false;
            var info = new ProcessStartInfo(dotnet, "--list-runtimes") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true };
            using (var process = Process.Start(info))
            {
                Task<string> output = process.StandardOutput.ReadToEndAsync();
                if (!process.WaitForExit(10000)) { process.Kill(); return false; }
                return process.ExitCode == 0 && Regex.IsMatch(output.GetAwaiter().GetResult(), "(?m)^" + Regex.Escape(framework) + " 8\\.0\\.\\d+ ");
            }
        }
        private static async Task Fetch(string url, Stream target, long limit, CancellationToken token)
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            using (var handler = new HttpClientHandler { AllowAutoRedirect = false })
            using (var client = new HttpClient(handler) { Timeout = TimeSpan.FromMinutes(3) })
            {
                client.DefaultRequestHeaders.UserAgent.ParseAdd("GlanceRelay-Installer/1.1");
                for (int redirect = 0; redirect < 5; redirect++)
                {
                    RuntimePreparation.ValidateUrl(url);
                    using (var response = await client.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, token))
                    {
                        if ((int)response.StatusCode >= 300 && (int)response.StatusCode <= 399 && response.Headers.Location != null)
                        { url = new Uri(new Uri(url), response.Headers.Location).AbsoluteUri; continue; }
                        response.EnsureSuccessStatusCode();
                        using (var source = await response.Content.ReadAsStreamAsync())
                        {
                            byte[] buffer = new byte[65536]; long total = 0;
                            // 读取响应体也设期限，避免网络断流使准备窗口无限等待。
                            using (var deadline = CancellationTokenSource.CreateLinkedTokenSource(token))
                            {
                                deadline.CancelAfter(TimeSpan.FromMinutes(5));
                                int count;
                                while ((count = await source.ReadAsync(buffer, 0, buffer.Length, deadline.Token)) != 0)
                                {
                                    total += count;
                                    if (total > limit) throw new InvalidDataException("微软下载文件超过预期大小限制。");
                                    await target.WriteAsync(buffer, 0, count, deadline.Token);
                                }
                            }
                        }
                        return;
                    }
                }
                throw new InvalidDataException("微软下载地址重定向次数过多。");
            }
        }
        public async Task<string> ReadManifest(CancellationToken token)
        {
            using (var data = new MemoryStream())
            { await Fetch(RuntimePreparation.ManifestUrl, data, 4 * 1024 * 1024, token); return System.Text.Encoding.UTF8.GetString(data.ToArray()); }
        }
        public async Task Install(RuntimeDownload download, Action<string> progress, CancellationToken token)
        {
            string folder = Path.Combine(Path.GetTempPath(), "GlanceRelay-runtime-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(folder);
            string path = Path.Combine(folder, "runtime.exe");
            try
            {
                await DownloadVerified(download, path, progress, token);
                token.ThrowIfCancellationRequested();
                progress("正在安装 " + download.Name + "，请完成 Windows 管理员授权…");
                var info = new ProcessStartInfo(path, "/install /passive /norestart") { UseShellExecute = true, Verb = "runas", WindowStyle = ProcessWindowStyle.Hidden };
                using (var process = Process.Start(info))
                {
                    // 正在运行的系统安装器必须自行结束，取消操作不强杀安装进程。
                    await Task.Run(() => process.WaitForExit());
                    if (process.ExitCode != 0 && process.ExitCode != 3010)
                        throw new InvalidOperationException(download.Name + " 安装失败，退出码：" + process.ExitCode);
                }
                token.ThrowIfCancellationRequested();
            }
            finally
            {
                // 只清理本次随机创建的临时目录。
                try { Directory.Delete(folder, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            }
        }
        internal static async Task DownloadVerified(RuntimeDownload download, string path, Action<string> progress, CancellationToken token)
        {
            progress("正在下载 " + download.Name + " " + download.Version + "…");
            using (var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                await Fetch(download.Url, file, 200 * 1024 * 1024, token);
            RuntimePreparation.VerifyHash(path, download.Hash);
        }
    }
}
