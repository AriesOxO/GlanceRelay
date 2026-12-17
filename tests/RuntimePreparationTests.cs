using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using GlanceRelay.Installation;

internal static class RuntimePreparationTests
{
    private static int passed;
    private static void Assert(bool value, string message)
    { if (!value) throw new Exception(message); passed++; Console.WriteLine("通过：" + message); }
    private static string Manifest(string version)
    {
        var release = new Dictionary<string, object> { { "release-version", version } };
        foreach (string section in new[] { "windowsdesktop", "aspnetcore-runtime" })
            release[section] = new { version = version, files = new[] {
                new { name = "runtime.exe", rid = "win-x64", url = "https://builds.dotnet.microsoft.com/dotnet/" + section + "/" + version + "/runtime.exe", hash = new string('a', 128) },
                new { name = "runtime.exe", rid = "win-x86", url = "https://builds.dotnet.microsoft.com/other.exe", hash = new string('b', 128) } } };
        return new JavaScriptSerializer().Serialize(new Dictionary<string, object> {
            { "latest-runtime", version }, { "releases", new[] { release } } });
    }
    private sealed class FakeEnvironment : IRuntimeEnvironment
    {
        public readonly HashSet<string> Present = new HashSet<string>();
        public readonly List<string> Installed = new List<string>();
        public string Json = Manifest("8.0.55");
        public bool FailDownload, FailRead, NoChange;
        public int Reads;
        public bool Has(string framework) { return Present.Contains(framework); }
        public Task<string> ReadManifest(CancellationToken token)
        {
            Reads++;
            if (FailRead) throw new IOException("模拟断网");
            return Task.FromResult(Json);
        }
        public Task Install(RuntimeDownload download, Action<string> progress, CancellationToken token)
        {
            if (FailDownload) throw new IOException("模拟下载失败");
            Installed.Add(download.Framework);
            if (!NoChange)
            {
                Present.Add(download.Framework);
                Present.Add(RuntimePreparation.Frameworks[2]);
            }
            return Task.FromResult(0);
        }
    }
    private static bool Throws(Action action) { try { action(); return false; } catch { return true; } }
    private static void Prepare(RuntimePreparation preparation)
    { preparation.Prepare(s => { }, CancellationToken.None).GetAwaiter().GetResult(); }
    [STAThread]
    public static int Main(string[] args)
    {
        try
        {
            var downloads = RuntimePreparation.Parse(Manifest("8.0.55"));
            Assert(downloads.Count == 2 && downloads.All(d => d.Version == "8.0.55" && d.Url.Contains("/8.0.55/")), "安装时选择最新 .NET 8 x64 稳定版本，版本未写死");
            Assert(Throws(() => RuntimePreparation.Parse(Manifest("9.0.0"))), "拒绝不兼容的主版本");
            Assert(Throws(() => RuntimePreparation.Parse(Manifest("8.0.55-preview.1"))), "拒绝预览版本");
            Assert(Throws(() => RuntimePreparation.Parse(Manifest("8.0.55").Replace("builds.dotnet.microsoft.com", "example.com"))), "拒绝第三方下载地址");
            Assert(Throws(() => RuntimePreparation.ValidateUrl("http://builds.dotnet.microsoft.com/runtime.exe")), "拒绝明文下载地址");
            Assert(Throws(() => RuntimePreparation.Parse(Manifest("8.0.55").Replace(new string('a', 128), "bad"))), "拒绝缺少完整校验值的发布清单");
            var environment = new FakeEnvironment();
            foreach (string framework in RuntimePreparation.Frameworks) environment.Present.Add(framework);
            Prepare(new RuntimePreparation(environment));
            Assert(environment.Reads == 0 && environment.Installed.Count == 0, "依赖齐全时直接继续且无需联网");
            environment = new FakeEnvironment();
            environment.Present.Add(RuntimePreparation.Frameworks[0]); environment.Present.Add(RuntimePreparation.Frameworks[2]);
            Prepare(new RuntimePreparation(environment));
            Assert(environment.Installed.SequenceEqual(new[] { RuntimePreparation.Frameworks[1] }), "仅下载和安装缺失的 ASP.NET Core 运行时");
            environment = new FakeEnvironment();
            var preparation = new RuntimePreparation(environment);
            preparation.Inspect(s => { }, CancellationToken.None).GetAwaiter().GetResult();
            Assert(environment.Reads == 1 && environment.Installed.Count == 0 && preparation.Downloads.Count == 2,
                "展示检查结果和版本时只读取清单，不下载或安装运行时");
            environment = new FakeEnvironment();
            preparation = new RuntimePreparation(environment); Prepare(preparation);
            Assert(preparation.Ready && environment.Installed.SequenceEqual(RuntimePreparation.Frameworks.Take(2)), "两项缺少时顺序安装且复检通过");
            environment = new FakeEnvironment { NoChange = true };
            Assert(Throws(() => Prepare(new RuntimePreparation(environment))), "安装器返回成功但实际仍缺依赖时阻止继续");
            environment = new FakeEnvironment { FailDownload = true };
            preparation = new RuntimePreparation(environment);
            Assert(Throws(() => Prepare(preparation)) && preparation.Downloads.Count == 2 && !preparation.Ready, "下载失败时保留最新安装地址且阻止应用安装");
            environment.FailDownload = false; Prepare(preparation);
            Assert(preparation.Ready, "失败后重新尝试可完成依赖准备");
            environment = new FakeEnvironment { FailRead = true };
            Assert(Throws(() => Prepare(new RuntimePreparation(environment))), "断网时停止自动准备并保留官方页面作为回退");
            string path = Path.GetTempFileName();
            try { File.WriteAllText(path, "损坏的下载文件"); Assert(Throws(() => RuntimePreparation.VerifyHash(path, new string('a', 128))), "校验失败的文件不会进入安装步骤"); }
            finally { File.Delete(path); }
            Application.EnableVisualStyles();
            environment = new FakeEnvironment { FailDownload = true };
            preparation = new RuntimePreparation(environment);
            using (var window = new RuntimePreparationWindow(preparation))
            using (var timer = new System.Windows.Forms.Timer { Interval = 200 })
            {
                window.StartPosition = FormStartPosition.Manual; window.Location = new Point(-2000, -2000);
                int ticks = 0; bool captured = false; int stage = 0;
                timer.Tick += (s, e) =>
                {
                    if (++ticks > 100) { timer.Stop(); window.Close(); return; }
                    var address = window.Controls.OfType<TextBox>().Single();
                    var status = window.Controls.OfType<Label>().Single();
                    var buttons = window.Controls.OfType<FlowLayoutPanel>().Single().Controls.OfType<Button>().ToArray();
                    if (stage == 0 && status.Text.Contains("未确认前不会下载安装") && address.Text.Contains("8.0.55"))
                    {
                        Assert(environment.Installed.Count == 0 && !buttons.Single(b => b.Text == "继续安装").Enabled,
                            "首次进入只展示依赖，未经用户确认不会下载安装或继续应用安装");
                        using (var bitmap = new Bitmap(window.Width, window.Height))
                        { window.DrawToBitmap(bitmap, new Rectangle(Point.Empty, bitmap.Size)); bitmap.Save(Path.Combine(args[0], "installer-runtime-confirmation.png")); }
                        stage = 1;
                        buttons.Single(b => b.Text == "下载并安装依赖").PerformClick();
                    }
                    else if (stage == 1 && status.Text.Contains("自动准备失败") && address.Text.Contains("8.0.55"))
                    {
                        captured = true;
                        Assert(address.Text.Contains(RuntimePreparation.DownloadPage), "失败界面同时提供最新直链和微软官方页面");
                        using (var bitmap = new Bitmap(window.Width, window.Height))
                        { window.DrawToBitmap(bitmap, new Rectangle(Point.Empty, bitmap.Size)); bitmap.Save(Path.Combine(args[0], "installer-runtime-failure.png")); }
                        foreach (string framework in RuntimePreparation.Frameworks) environment.Present.Add(framework);
                        stage = 2;
                        buttons.Single(b => b.Text == "重新检查").PerformClick();
                    }
                    else if (stage == 2 && buttons.Single(b => b.Text == "继续安装").Enabled)
                    {
                        Assert(window.Result == 1602, "手动补齐复检通过后仍等待用户点击继续，不自动关闭窗口");
                        stage = 3;
                        buttons.Single(b => b.Text == "继续安装").PerformClick();
                    }
                };
                timer.Start(); Application.Run(window); timer.Stop();
                Assert(captured && stage == 3 && window.Result == 0, "手动补齐复检并确认继续后，在原窗口返回成功");
            }
            environment = new FakeEnvironment();
            using (var window = new RuntimePreparationWindow(new RuntimePreparation(environment)))
            using (var timer = new System.Windows.Forms.Timer { Interval = 200 })
            {
                window.StartPosition = FormStartPosition.Manual; window.Location = new Point(-2000, -2000);
                int ticks = 0;
                timer.Tick += (s, e) => {
                    if (++ticks > 100) { timer.Stop(); window.Close(); return; }
                    if (window.Controls.OfType<Label>().Single().Text.Contains("未确认前不会下载安装"))
                        window.Controls.OfType<FlowLayoutPanel>().Single().Controls.OfType<Button>().Single(b => b.Text == "取消安装").PerformClick();
                };
                timer.Start(); Application.Run(window); timer.Stop();
                Assert(window.Result == 1602 && environment.Installed.Count == 0, "用户拒绝下载安装并取消时不安装任何依赖");
            }
            Console.WriteLine("完成 " + passed + " 项依赖准备验证（使用隔离环境，不安装系统运行时）。");
            if (args.Contains("--live-download"))
            {
                var live = new WindowsRuntimeEnvironment();
                var download = RuntimePreparation.Parse(live.ReadManifest(CancellationToken.None).GetAwaiter().GetResult()).Single(d => d.Framework == RuntimePreparation.Frameworks[1]);
                string target = Path.Combine(args[0], "runtime-download-" + Guid.NewGuid().ToString("N") + ".exe");
                try
                {
                    WindowsRuntimeEnvironment.DownloadVerified(download, target, Console.WriteLine, CancellationToken.None).GetAwaiter().GetResult();
                    Assert(new FileInfo(target).Length > 0, "微软最新 ASP.NET Core x64 安装器实际下载并通过 SHA-512；未执行系统安装");
                }
                finally { if (File.Exists(target)) File.Delete(target); }
            }
            return 0;
        }
        catch (Exception error) { Console.Error.WriteLine("验证失败：" + error.Message); return 1; }
    }
}
