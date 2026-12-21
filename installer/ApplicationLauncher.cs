using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

internal static class ApplicationLauncher
{
    [STAThread]
    private static int Main()
    {
        try
        {
            string script = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "scripts", "Install-Desktop.ps1");
            if (!File.Exists(script)) throw new FileNotFoundException("程序启动文件缺失，请修复安装。", script);
            string shell = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "WindowsPowerShell", "v1.0", "powershell.exe");
            using (var process = Process.Start(new ProcessStartInfo(shell, "-NoProfile -ExecutionPolicy Bypass -File \"" + script + "\"")
                { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
                  StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 }))
            {
                Task<string> output = process.StandardOutput.ReadToEndAsync();
                Task<string> errors = process.StandardError.ReadToEndAsync();
                process.WaitForExit();
                string detail = errors.Result.Trim();
                string directory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PulseDesk");
                string log = Path.Combine(directory, "launcher.log");
                string logMessage = "日志：" + log;
                try {
                    Directory.CreateDirectory(directory);
                    File.WriteAllText(log, DateTime.Now.ToString("s") + "\n退出码：" + process.ExitCode + "\n" + output.Result + "\n" + detail, Encoding.UTF8);
                }
                catch (IOException error)
                { logMessage = "日志写入失败：" + error.Message; }
                catch (UnauthorizedAccessException error)
                { logMessage = "日志写入失败：" + error.Message; }
                if (process.ExitCode != 0) throw new InvalidOperationException("电脑端启动失败（退出码 " + process.ExitCode + "）。\n" + detail +
                    "\n" + output.Result.Trim() + "\n" + logMessage + "\n若系统策略禁止脚本，请联系管理员授权运行。");
            }
            return 0;
        }
        catch (Exception error) { MessageBox.Show(error.Message, "屏脉 GlanceRelay", MessageBoxButtons.OK, MessageBoxIcon.Error); return 1; }
    }
}
