using System;
using System.Diagnostics;
using System.IO;

// 仅供验收：在父 MSI 的界面阶段启动只含前置检查的子 MSI，核对安装互斥锁。
internal static class MsiPreparationProbe
{
    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            var info = new ProcessStartInfo("msiexec.exe", "/i \"" + args[0] + "\" /qn /norestart")
            { UseShellExecute = false, CreateNoWindow = true };
            using (var process = Process.Start(info))
            {
                if (!process.WaitForExit(30000)) { File.WriteAllText(args[1], "超时"); return 1602; }
                File.WriteAllText(args[1], process.ExitCode.ToString());
            }
            return 1602;
        }
        catch (Exception error) { File.WriteAllText(args[1], error.Message); return 1602; }
    }
}
