using System.Diagnostics;

namespace PulseDesk;

internal static class MiniBluetoothHost
{
    public static async Task RunAsync(CancellationToken ct)
    {
        var file = Path.Combine(AppContext.BaseDirectory, "ble", "GlanceRelay.Ble.exe");
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 17763) || !File.Exists(file))
        { Log.Write("小程序 BLE 组件不可用，可使用 Wi-Fi"); return; }
        while (!ct.IsCancellationRequested)
        {
            var info = new ProcessStartInfo(file) { UseShellExecute = false, CreateNoWindow = true };
            info.ArgumentList.Add("--parent"); info.ArgumentList.Add(Environment.ProcessId.ToString());
            using var process = Process.Start(info);
            if (process == null) return;
            try { await process.WaitForExitAsync(ct); await Task.Delay(15000, ct); }
            catch (OperationCanceledException)
            { try { if (!process.HasExited) process.Kill(); } catch (InvalidOperationException) { } return; }
        }
    }
}
