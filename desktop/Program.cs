using System.Diagnostics;
using Microsoft.Win32;

namespace PulseDesk;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        using var singleton = new Mutex(true, @"Local\PulseDesk.Collector", out var first);
        if (!first) { if (!args.Contains("--background")) OpenPanel(); return; }
        Application.ThreadException += (_, e) => Log.Write("界面异常：" + e.Exception.GetType().Name);
        try { Application.Run(new TrayContext(args.Contains("--background"))); }
        catch (Exception ex) { Log.Write("采集端启动失败：" + ex); MessageBox.Show("采集端启动失败，请查看本地日志。\n" + ex.Message, "屏脉", MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }
    public static void OpenPanel() => Process.Start(new ProcessStartInfo($"http://127.0.0.1:{Configuration.LocalPort}") { UseShellExecute = true });

    private sealed class TrayContext : ApplicationContext
    {
        private readonly NotifyIcon tray;
        private readonly Icon trayIcon;
        private readonly CancellationTokenSource stop = new();
        private readonly Collector collector;
        private readonly BluetoothServer bluetooth;
        private readonly System.Security.Cryptography.X509Certificates.X509Certificate2 certificate;
        private readonly System.Windows.Forms.Timer timer;
        private readonly Task[] services;
        private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";

        public TrayContext(bool background)
        {
            var config = Configuration.Load(); certificate = Configuration.LoadCertificate();
            collector = new Collector(config); bluetooth = new BluetoothServer(config, collector);
            var server = new Server(config, collector, bluetooth, certificate);
            services = [Task.Run(() => collector.RunAsync(stop.Token)), Task.Run(() => bluetooth.RunAsync(stop.Token)), Task.Run(() => server.RunAsync(stop.Token)), Task.Run(() => server.DiscoverAsync(stop.Token))];
            foreach (var task in services) _ = task.ContinueWith(t => { Log.Write("后台服务异常：" + t.Exception?.GetBaseException().Message); }, TaskContinuationOptions.OnlyOnFaulted);
            var menu = new ContextMenuStrip();
            menu.Items.Add("打开监控与配对面板", null, (_, _) => OpenPanel());
            menu.Items.Add("复制手机配对信息", null, (_, _) => Clipboard.SetText(server.PairingText));
            var startup = new ToolStripMenuItem("登录 Windows 时自动启动") { Checked = IsStartupEnabled(), CheckOnClick = true };
            startup.CheckedChanged += (_, _) => { try { using var key = Registry.CurrentUser.CreateSubKey(RunKey); if (startup.Checked) key.SetValue("PulseDesk", $"\"{Environment.ProcessPath}\" --background"); else key.DeleteValue("PulseDesk", false); } catch { startup.Checked = false; } };
            menu.Items.Add(startup);
            menu.Items.Add("打开日志目录", null, (_, _) => Process.Start(new ProcessStartInfo(Configuration.StateDirectory) { UseShellExecute = true }));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出屏脉", null, (_, _) => ExitThread());
            using (var stream = typeof(Program).Assembly.GetManifestResourceStream("GlanceRelay.ico")!)
                trayIcon = new Icon(stream, SystemInformation.SmallIconSize);
            tray = new NotifyIcon { Icon = trayIcon, Text = "屏脉 · 电脑性能监控", Visible = true, ContextMenuStrip = menu };
            tray.DoubleClick += (_, _) => OpenPanel();
            timer = new System.Windows.Forms.Timer { Interval = 3000 };
            timer.Tick += (_, _) => { var s = collector.Latest; if (s != null) tray.Text = $"屏脉 · CPU {s.Cpu.Usage:0}% · 内存 {s.Memory.Usage:0}%"; };
            timer.Start();
            if (!background) _ = Task.Delay(1800).ContinueWith(_ => OpenPanel());
        }
        private static bool IsStartupEnabled() { using var key = Registry.CurrentUser.OpenSubKey(RunKey); return key?.GetValue("PulseDesk") != null; }
        protected override void ExitThreadCore()
        {
            timer.Stop(); timer.Dispose(); stop.Cancel(); bluetooth.Dispose();
            try { Task.WaitAll(services, TimeSpan.FromSeconds(5)); } catch { }
            collector.Dispose(); certificate.Dispose(); tray.Visible = false; tray.Dispose(); trayIcon.Dispose(); stop.Dispose(); base.ExitThreadCore();
        }
    }
}
