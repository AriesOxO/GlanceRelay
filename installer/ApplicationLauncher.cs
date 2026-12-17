using System;
using System.Diagnostics;
using System.IO;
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
            using (var process = Process.Start(new ProcessStartInfo(shell, "-NoProfile -File \"" + script + "\"")
                { UseShellExecute = false, CreateNoWindow = true }))
            {
                process.WaitForExit();
                if (process.ExitCode != 0) throw new InvalidOperationException("驱动检查与启动未完成，请查看系统授权提示或修复安装。");
            }
            return 0;
        }
        catch (Exception error) { MessageBox.Show(error.Message, "屏脉 GlanceRelay", MessageBoxButtons.OK, MessageBoxIcon.Error); return 1; }
    }
}
