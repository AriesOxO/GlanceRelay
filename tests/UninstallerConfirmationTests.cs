using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

internal static class UninstallerConfirmationTests
{
    [DllImport("user32.dll")]
    private static extern IntPtr GetDlgItem(IntPtr window, int id);
    [DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr value, IntPtr flags);
    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
    private static int Main(string[] args)
    {
        using (var process = Process.Start(new ProcessStartInfo(args[0]) { UseShellExecute = false }))
        {
            IntPtr window = IntPtr.Zero;
            for (int attempt = 0; attempt < 100; attempt++)
            {
                process.Refresh();
                if (process.HasExited) throw new Exception("卸载程序未显示确认窗口就退出。");
                window = process.MainWindowHandle;
                if (window != IntPtr.Zero && process.MainWindowTitle == "卸载屏脉 GlanceRelay") break;
                Thread.Sleep(100);
            }
            if (window == IntPtr.Zero) throw new Exception("卸载确认窗口未出现。");
            // 仅移动本测试启动的窗口，避免占用用户桌面；明确选择“否”。
            SetWindowPos(window, IntPtr.Zero, -2000, -2000, 0, 0, 0x0001 | 0x0004 | 0x0010);
            IntPtr no = GetDlgItem(window, 7);
            if (no == IntPtr.Zero) throw new Exception("卸载确认缺少拒绝按钮。");
            SendMessage(no, 0x00F5, IntPtr.Zero, IntPtr.Zero);
            if (!process.WaitForExit(10000) || process.ExitCode != 1602) throw new Exception("拒绝卸载后没有安全退出。");
        }
        Console.WriteLine("通过：已安装的独立卸载程序先显示确认，选择否后安全退出。");
        return 0;
    }
}
