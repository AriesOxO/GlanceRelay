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
        catch (Exception ex) { Environment.ExitCode = 1; Log.Write("采集端启动失败：" + ex); MessageBox.Show("采集端启动失败，请查看本地日志。\n" + ex.Message, "屏脉", MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }
    public static void OpenPanel() => Process.Start(new ProcessStartInfo($"http://127.0.0.1:{Configuration.LocalPort}") { UseShellExecute = true });
    private static async Task OpenPanelWhenReady(CancellationToken ct, Action unavailable)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct); timeout.CancelAfter(TimeSpan.FromSeconds(12));
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(1) };
        while (!timeout.IsCancellationRequested) {
            try { using var reply = await http.GetAsync($"http://127.0.0.1:{Configuration.LocalPort}/api/health", timeout.Token);
                if (reply.IsSuccessStatusCode) { if (!ct.IsCancellationRequested) OpenPanel(); return; } }
            catch (Exception error) when (error is HttpRequestException or TaskCanceledException) { }
            try { await Task.Delay(200, timeout.Token); } catch (OperationCanceledException) { break; }
        }
        if (!ct.IsCancellationRequested) unavailable();
    }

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
            var miniServer = new MiniServer(config, () => collector.Latest, pairingRequests: server.PairingRequests);
            services = [Task.Run(() => collector.RunAsync(stop.Token)), Task.Run(() => bluetooth.RunAsync(stop.Token)), Task.Run(() => server.RunAsync(stop.Token)), Task.Run(() => server.DiscoverAsync(stop.Token)), Task.Run(() => miniServer.RunAsync(stop.Token)), Task.Run(() => MiniBluetoothHost.RunAsync(stop.Token))];
            foreach (var task in services) _ = task.ContinueWith(t => { Log.Write("后台服务异常：" + t.Exception?.GetBaseException().Message); }, TaskContinuationOptions.OnlyOnFaulted);
            var menu = new ContextMenuStrip { AccessibleName = "屏脉服务端", ShowImageMargin = false, ShowCheckMargin = true };
            var defaultFont = new Font(menu.Font, FontStyle.Bold);
            var open = menu.Items.Add("打开监控面板(&O)", null, (_, _) => OpenPanel());
            open.Font = defaultFont;
            menu.Items.Add("配对手机(&P)…", null, (_, _) => Process.Start(new ProcessStartInfo($"http://127.0.0.1:{Configuration.LocalPort}/#connect") { UseShellExecute = true }));
            menu.Items.Add(new ToolStripSeparator());
            var startup = new ToolStripMenuItem("登录 Windows 时自动启动") { Checked = IsStartupEnabled(), CheckOnClick = true };
            startup.CheckedChanged += (_, _) => { try { using var key = Registry.CurrentUser.CreateSubKey(RunKey); if (startup.Checked) key.SetValue("PulseDesk", $"\"{Environment.ProcessPath}\" --background"); else key.DeleteValue("PulseDesk", false); } catch { startup.Checked = false; } };
            var options = new ToolStripMenuItem("服务选项(&S)");
            options.DropDownItems.Add(startup);
            options.DropDownItems.Add(collector.Frames.CreateMenu());
            options.DropDownItems.Add(GameNetwork.CreateMenu());
            var check = new ToolStripMenuItem("检查更新");
            var automatic = new ToolStripMenuItem("每天自动检查更新") { Checked = ReleaseCheck.Enabled, CheckOnClick = true };
            menu.Items.Add(check);
            options.DropDownItems.Add(automatic);
            menu.Items.Add(options);
            var download = menu.Items.Add("查看正式版本", null, (_, _) => Process.Start(new ProcessStartInfo("https://github.com/AriesOxO/GlanceRelay/releases") { UseShellExecute = true }));
            options.DropDownItems.Add(new ToolStripSeparator());
            options.DropDownItems.Add("打开日志目录(&L)", null, (_, _) => Process.Start(new ProcessStartInfo(Configuration.StateDirectory) { UseShellExecute = true }));
            menu.Items.Remove(download);
            options.DropDownItems.Add(download);
            menu.Items.Add("关于屏脉(&A)…", null, (_, _) => Process.Start(new ProcessStartInfo($"http://127.0.0.1:{Configuration.LocalPort}/#about") { UseShellExecute = true }));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出屏脉(&X)", null, (_, _) => ExitThread());
            foreach (ToolStripItem item in menu.Items)
                if (item is ToolStripMenuItem) item.Padding = new Padding(5, 5, 9, 5);
            menu.Disposed += (_, _) => defaultFont.Dispose();
            using (var stream = typeof(Program).Assembly.GetManifestResourceStream("GlanceRelay.ico")!)
                trayIcon = new Icon(stream, SystemInformation.SmallIconSize);
            tray = new NotifyIcon { Icon = trayIcon, Text = "屏脉 · 电脑性能监控", Visible = true, ContextMenuStrip = menu };
            tray.MouseDoubleClick += (_, e) => { if (e.Button == MouseButtons.Left) OpenPanel(); };
            tray.Disposed += (_, _) => menu.Dispose();
            server.PairingRequests.Changed = () => menu.BeginInvoke(new Action(() => {
                tray.ShowBalloonTip(6000, "屏脉 · 手机申请连接", "请在电脑面板核对申请并选择同意或拒绝。", ToolTipIcon.Info);
                Process.Start(new ProcessStartInfo($"http://127.0.0.1:{Configuration.LocalPort}/#connect") { UseShellExecute = true });
            }));
            async Task CheckVersion(bool manual)
            {
                if (!check.Enabled || (!manual && !ReleaseCheck.Due)) return;
                check.Enabled = false;
                check.Text = "正在检查更新…";
                var result = await ReleaseCheck.Query();
                if (stop.IsCancellationRequested) return;
                try {
                    check.Text = "检查更新(&U) · " + result.Message;
                    check.AccessibleDescription = result.Message;
                    if (!manual && !automatic.Checked) return;
                    if (!result.Newer) {
                        if (manual) MessageBox.Show(result.Message, "屏脉更新");
                        return;
                    }
                    if (!ConfirmUpdate(result) || stop.IsCancellationRequested) return;
                    check.Text = "正在下载并校验…";
                    tray.ShowBalloonTip(4000, "屏脉更新", check.Text, ToolTipIcon.Info);
                    var path = await ReleaseCheck.Download(result, stop.Token);
                    if (stop.IsCancellationRequested) return;
                    var msi = path.EndsWith(".msi", StringComparison.OrdinalIgnoreCase);
                    var info = new ProcessStartInfo(msi ? Path.Combine(Environment.SystemDirectory, "msiexec.exe") : path)
                        { UseShellExecute = true };
                    if (msi) { info.ArgumentList.Add("/i"); info.ArgumentList.Add(path); }
                    var folder = Directory.GetParent(AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar))?.FullName;
                    if (folder != null && File.Exists(Path.Combine(folder, "Uninstall.json")))
                        info.ArgumentList.Add((msi ? "APPDIR=" : "InstallFolder=") + folder);
                    if (Process.Start(info) == null) throw new IOException();
                    ExitThread();
                } catch (Exception) {
                    if (stop.IsCancellationRequested) return;
                    check.Text = "检查更新(&U) · 更新未完成";
                    if (MessageBox.Show("下载、校验或启动安装失败。是否打开 GitHub 正式版本页手动下载？",
                        "屏脉更新", MessageBoxButtons.YesNo) == DialogResult.Yes) download.PerformClick();
                }
                finally { if (!stop.IsCancellationRequested) check.Enabled = true; }
            }
            check.Click += async (_, _) => await CheckVersion(true);
            _ = menu.Handle;
            server.RequestUpdate = () => menu.BeginInvoke(new Action(() => check.PerformClick()));
            automatic.Click += async (_, _) => {
                try { ReleaseCheck.Enabled = automatic.Checked; }
                catch { automatic.Checked = ReleaseCheck.Enabled; MessageBox.Show("更新偏好保存失败。", "屏脉"); }
                if (automatic.Checked) await CheckVersion(false);
            };
            var updates = new System.Windows.Forms.Timer { Interval = 3600000 };
            updates.Tick += async (_, _) => await CheckVersion(false);
            updates.Start();
            tray.Disposed += (_, _) => updates.Dispose();
            var firstCheck = new System.Windows.Forms.Timer { Interval = 1800 };
            firstCheck.Tick += async (_, _) => { firstCheck.Stop(); await CheckVersion(false); };
            firstCheck.Start();
            tray.Disposed += (_, _) => firstCheck.Dispose();
            timer = new System.Windows.Forms.Timer { Interval = 3000 };
            timer.Tick += (_, _) => {
                var s = collector.Latest;
                var state = s == null ? "正在采集" : DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - s.Timestamp > 6500
                    ? "采集数据已过期" : $"CPU {s.Cpu.Usage:0}% · 内存 {s.Memory.Usage:0}%";
                tray.Text = $"屏脉 · {state}\n{(bluetooth.Available ? "蓝牙可用" : "蓝牙不可用")} · 双击打开监控";
            };
            timer.Start();
            if (!background) _ = OpenPanelWhenReady(stop.Token, () => menu.BeginInvoke(new Action(() => {
                if (!stop.IsCancellationRequested) MessageBox.Show("监控面板尚未就绪，请从托盘重新打开；仍失败时可在服务选项中查看日志。", "屏脉", MessageBoxButtons.OK, MessageBoxIcon.Information);
            })));
        }
        private static bool ConfirmUpdate(ReleaseCheck.Result result)
        {
            using var dialog = new Form {
                Text = "屏脉更新", StartPosition = FormStartPosition.CenterScreen,
                ClientSize = new Size(480, 344), Padding = new Padding(16),
                MinimizeBox = false, MaximizeBox = false, FormBorderStyle = FormBorderStyle.FixedDialog,
                AutoScaleMode = AutoScaleMode.Dpi, AutoScaleDimensions = new SizeF(96, 96)
            };
            var title = new Label { Dock = DockStyle.Top, Height = 32, Text = $"{result.Message}    当前版本 {ReleaseCheck.Current}" };
            var notes = new TextBox {
                AccessibleName = "更新内容", Dock = DockStyle.Fill, Multiline = true, ReadOnly = true,
                ScrollBars = ScrollBars.Vertical, WordWrap = true, BackColor = SystemColors.Window,
                Text = (result.Notes ?? "暂未获取到更新说明。").ReplaceLineEndings()
            };
            var footer = new Label {
                Dock = DockStyle.Bottom, Height = 42, TextAlign = ContentAlignment.MiddleLeft,
                Text = "校验成功后将退出采集端并打开安装向导。"
            };
            var actions = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 40, FlowDirection = FlowDirection.RightToLeft };
            var install = new Button { Text = "下载安装", DialogResult = DialogResult.Yes, Size = new Size(104, 32) };
            var later = new Button { Text = "稍后", DialogResult = DialogResult.Cancel, Size = new Size(84, 32) };
            actions.Controls.AddRange([install, later]);
            dialog.Controls.AddRange([notes, title, footer, actions]);
            dialog.CancelButton = later;
            dialog.ActiveControl = later;
            return dialog.ShowDialog() == DialogResult.Yes;
        }

        private static bool IsStartupEnabled() { using var key = Registry.CurrentUser.OpenSubKey(RunKey); return key?.GetValue("PulseDesk") != null; }
        protected override void ExitThreadCore()
        {
            GameNetwork.Stop();
            timer.Stop(); timer.Dispose(); stop.Cancel(); bluetooth.Dispose();
            try { Task.WaitAll(services, TimeSpan.FromSeconds(5)); } catch { }
            collector.Dispose(); certificate.Dispose(); tray.Visible = false; tray.Dispose(); trayIcon.Dispose(); stop.Dispose(); base.ExitThreadCore();
        }
    }
}
