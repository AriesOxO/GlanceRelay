using System.Diagnostics;

namespace PulseDesk;

internal static class MiniBluetoothHost
{
    public static async Task RunAsync(CancellationToken ct)
    {
        // 离线发行包优先使用同目录组件，避免覆盖解压时误用旧版 ble 子目录。
        var file = Path.Combine(AppContext.BaseDirectory, "GlanceRelay.Ble.exe");
        if (!File.Exists(file)) file = Path.Combine(AppContext.BaseDirectory, "ble", "GlanceRelay.Ble.exe");
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 17763) || !File.Exists(file))
        { Log.Write("小程序 BLE 组件不可用，可使用 Wi-Fi"); return; }
        while (!ct.IsCancellationRequested)
        {
            var info = new ProcessStartInfo(file) { UseShellExecute = false, CreateNoWindow = true };
            info.ArgumentList.Add("--parent"); info.ArgumentList.Add(Environment.ProcessId.ToString());
            try {
                using var process = Process.Start(info);
                if (process == null) { Log.Write("小程序 BLE 组件未创建进程"); return; }
                try { await process.WaitForExitAsync(ct); }
                catch (OperationCanceledException)
                { try { if (!process.HasExited) process.Kill(); } catch (InvalidOperationException) { } return; }
                Log.Write("小程序 BLE 组件已退出，退出码：" + process.ExitCode + "；15 秒后重试");
            }
            catch (Exception error) when (error is System.ComponentModel.Win32Exception or IOException or UnauthorizedAccessException)
            { Log.Write("小程序 BLE 组件启动失败：" + error.Message + "；15 秒后重试"); }
            try { await Task.Delay(15000, ct); }
            catch (OperationCanceledException)
            { return; }
        }
    }
}
