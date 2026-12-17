using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace GlanceRelay.Installation
{
    internal sealed class RuntimePreparationWindow : Form
    {
        private readonly RuntimePreparation preparation;
        private readonly Label status = new Label { AutoSize = false, Dock = DockStyle.Top, Height = 115 };
        private readonly TextBox addresses = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Dock = DockStyle.Fill };
        private readonly Button retry = new Button { Text = "下载并安装依赖", AutoSize = true };
        private readonly Button check = new Button { Text = "重新检查", AutoSize = true };
        private readonly Button next = new Button { Text = "继续安装", AutoSize = true, Enabled = false };
        private readonly Button cancel = new Button { Text = "取消安装", AutoSize = true };
        private CancellationTokenSource cancellation;
        private bool busy, completed;
        public int Result = 1602;
        public RuntimePreparationWindow(RuntimePreparation preparation)
        {
            this.preparation = preparation;
            Text = "屏脉 GlanceRelay · 安装环境准备";
            Font = new Font("Microsoft YaHei UI", 10);
            ClientSize = new Size(760, 430); MinimumSize = new Size(710, 450);
            StartPosition = FormStartPosition.CenterScreen; Padding = new Padding(18);
            var buttons = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 70, FlowDirection = FlowDirection.LeftToRight };
            var copy = new Button { Text = "复制下载地址", AutoSize = true };
            var open = new Button { Text = "打开微软页面", AutoSize = true };
            buttons.Controls.AddRange(new Control[] { retry, check, next, copy, open, cancel });
            Controls.Add(addresses); Controls.Add(status); Controls.Add(buttons);
            addresses.Text = "微软官方安装页面：\r\n" + RuntimePreparation.DownloadPage;
            retry.Click += async (s, e) => await Run(preparation.Downloads.Count != 0);
            check.Click += async (s, e) => await Run(false);
            next.Click += async (s, e) =>
            {
                if (busy) return;
                if (!await Task.Run(() => preparation.Ready)) { await Run(false); return; }
                completed = true; Result = 0; Close();
            };
            copy.Click += (s, e) => { try { Clipboard.SetText(addresses.Text); } catch (System.Runtime.InteropServices.ExternalException) { status.Text = "剪贴板暂不可用，请选择地址后复制。"; } };
            open.Click += (s, e) => { try { System.Diagnostics.Process.Start(RuntimePreparation.DownloadPage); } catch (Exception error) { status.Text = "无法打开浏览器：" + error.Message; } };
            cancel.Click += (s, e) => { if (busy) { cancellation.Cancel(); status.Text = "正在取消；已开始的系统安装将等待其结束。"; } else Close(); };
            FormClosing += (s, e) => { if (busy && !completed) { e.Cancel = true; cancellation.Cancel(); status.Text = "正在取消；请等待当前操作结束。"; } };
            // 打开窗口只检查环境和读取版本清单，下载安装必须由用户点击确认。
            Shown += async (s, e) => await Run(false);
        }
        private void Progress(string message)
        {
            if (IsDisposed) return;
            if (InvokeRequired) { BeginInvoke(new Action<string>(Progress), message); return; }
            status.Text = message;
        }
        private async Task Run(bool automatic)
        {
            if (busy) return;
            busy = true; retry.Enabled = check.Enabled = next.Enabled = false;
            cancellation = new CancellationTokenSource();
            try
            {
                if (automatic) await Task.Run(() => preparation.Prepare(Progress, cancellation.Token));
                else await Task.Run(() => preparation.Inspect(Progress, cancellation.Token));
                bool ready = await Task.Run(() => preparation.Ready);
                next.Enabled = ready;
                if (ready) { Progress("全部依赖已齐全。点击“继续安装”返回应用安装向导。"); }
                else Progress("缺少：" + preparation.Missing + "。\r\n点击“下载并安装依赖”表示同意从微软下载安装所列运行时（需要管理员授权）。\r\n也可手动安装后点击“重新检查”；未确认前不会下载安装。");
            }
            catch (OperationCanceledException) { Progress("自动操作已取消或网络超时。可重试，或手动安装后点击“重新检查”。"); }
            catch (Exception error) { Progress("自动准备失败：" + error.Message + "\r\n仍缺少：" + preparation.Missing + "。请从下方地址下载安装，完成后点击“重新检查”。"); }
            finally
            {
                busy = false;
                cancellation.Dispose();
                if (!IsDisposed)
                {
                    retry.Enabled = !next.Enabled;
                    retry.Text = preparation.Downloads.Count == 0 ? "获取下载地址" : "下载并安装依赖";
                    check.Enabled = true;
                    addresses.Text = "微软官方安装页面：\r\n" + RuntimePreparation.DownloadPage + "\r\n\r\n" +
                        string.Join("\r\n\r\n", preparation.Downloads.Select(d => d.Name + " " + d.Version + "\r\n" + d.Url));
                }
            }
        }
        [STAThread]
        public static int Main(string[] args)
        {
            var environment = new WindowsRuntimeEnvironment();
            var preparation = new RuntimePreparation(environment);
            if (args.Contains("--probe"))
            {
                try
                {
                    var downloads = RuntimePreparation.Parse(environment.ReadManifest(CancellationToken.None).GetAwaiter().GetResult());
                    var serializer = new System.Web.Script.Serialization.JavaScriptSerializer();
                    string json = serializer.Serialize(new { ready = preparation.Ready, missing = preparation.Missing, downloads = downloads });
                    if (args.Length == 3 && args[1] == "--output") File.WriteAllText(args[2], json, System.Text.Encoding.UTF8);
                    return 0;
                }
                catch { return 1; }
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var window = new RuntimePreparationWindow(preparation)) { Application.Run(window); return window.Result; }
        }
    }
}
