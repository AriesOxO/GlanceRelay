using System.Diagnostics;

namespace PulseDesk;

public sealed class UsbBridge
{
    private readonly Func<IReadOnlyList<string>, CancellationToken, Task<string>>? execute;
    private readonly SemaphoreSlim gate = new(1);
    private volatile bool enabled;
    private volatile bool ready;
    private bool ownsMapping;
    private string message = "连接数据线，在手机授权 USB 调试后启动直连";
    public UsbBridge(Func<IReadOnlyList<string>, CancellationToken, Task<string>>? command = null) { execute = command; }
    public bool Ready => ready;
    public object Status => new { enabled, connected = ready, message };

    public async Task ConnectAsync(CancellationToken ct)
    {
        enabled = true;
        try { await EnsureAsync(ct); }
        catch (IOException error) { ready = false; message = error.Message; throw; }
    }

    public async Task RunAsync(CancellationToken ct)
    {
        try {
            while (!ct.IsCancellationRequested) {
                if (enabled) {
                    try { await EnsureAsync(ct); }
                    catch (IOException error) { ready = false; message = error.Message; }
                }
                await Task.Delay(2000, ct);
            }
        } catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        finally {
            ready = false;
            if (ownsMapping) {
                try {
                    var mappings = await CommandAsync(["reverse", "--list"], CancellationToken.None);
                    if (HasMapping(mappings)) await CommandAsync(["reverse", "--remove", "tcp:47631"], CancellationToken.None);
                } catch (IOException) { }
            }
        }
    }

    private async Task EnsureAsync(CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try {
            if ((await CommandAsync(["get-state"], ct)).Trim() != "device") throw new IOException("USB 手机未就绪，请连接数据线并授权这台电脑的 USB 调试");
            var mappings = await CommandAsync(["reverse", "--list"], ct);
            if (!HasMapping(mappings)) {
                if (mappings.Split('\n').Any(line => line.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).ElementAtOrDefault(1) == "tcp:47631"))
                    throw new IOException("USB 数据端口已被其他调试映射占用，请关闭占用程序后重试");
                await CommandAsync(["reverse", "--no-rebind", "tcp:47631", "tcp:47631"], ct);
                ownsMapping = true;
                if (!HasMapping(await CommandAsync(["reverse", "--list"], ct))) throw new IOException("USB 数据隧道未建立，请重新连接数据线");
            }
            ready = true; message = "USB 数据线隧道已连接，可在 Android 版屏脉扫码";
        } finally { gate.Release(); }
    }

    public static bool HasMapping(string output) => output.Split('\n').Any(line => {
        var fields = line.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        return fields.Length == 3 && fields[1] == "tcp:47631" && fields[2] == "tcp:47631";
    });

    private async Task<string> CommandAsync(IReadOnlyList<string> arguments, CancellationToken ct)
    {
        var selected = new[] { "-d" }.Concat(arguments).ToArray();
        if (execute != null) return await execute(selected, ct);
        var executable = FindAdb();
        if (executable == null) throw new IOException("USB 直连工具缺失，请安装完整电脑端");
        var start = new ProcessStartInfo(executable) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        start.ArgumentList.Add("-H"); start.ArgumentList.Add("127.0.0.1"); start.ArgumentList.Add("-P"); start.ArgumentList.Add("5037");
        foreach (var argument in selected) start.ArgumentList.Add(argument);
        start.Environment.Remove("ANDROID_SERIAL"); start.Environment.Remove("ADB_SERVER_SOCKET");
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct); timeout.CancelAfter(5000);
        Process? process;
        try { process = Process.Start(start); } catch (System.ComponentModel.Win32Exception) { throw new IOException("USB 直连工具启动失败，请检查电脑端安装"); }
        using (process) {
            if (process == null) throw new IOException("USB 直连工具启动失败");
            var output = process.StandardOutput.ReadToEndAsync(); var errors = process.StandardError.ReadToEndAsync();
            try { await process.WaitForExitAsync(timeout.Token); }
            catch (OperationCanceledException) {
                if (!process.HasExited) process.Kill();
                if (ct.IsCancellationRequested) throw;
                throw new IOException("USB 手机响应超时，请重新连接数据线");
            }
            var result = await output; var error = await errors;
            if (process.ExitCode != 0) throw new IOException(error.Contains("unauthorized", StringComparison.OrdinalIgnoreCase)
                ? "请在手机允许这台电脑的 USB 调试，然后重试"
                : error.Contains("more than one", StringComparison.OrdinalIgnoreCase) ? "请只连接一台 USB 手机后重试" : "未检测到已授权的 USB 手机，请检查数据线与 USB 调试");
            return result;
        }
    }

    private static string? FindAdb()
    {
        var name = OperatingSystem.IsWindows() ? "adb.exe" : "adb";
        var bundled = Path.Combine(AppContext.BaseDirectory, "usb", name); if (File.Exists(bundled)) return bundled;
        if (OperatingSystem.IsMacOS()) foreach (var path in new[] { "/opt/homebrew/bin/adb", "/usr/local/bin/adb" }) if (File.Exists(path)) return path;
        foreach (var directory in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator)) {
            try { var path = Path.Combine(directory.Trim('"'), name); if (File.Exists(path)) return Path.GetFullPath(path); } catch (ArgumentException) { }
        }
        return null;
    }
}
