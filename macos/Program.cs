using System.Runtime.InteropServices;
using PulseDesk;

if (!OperatingSystem.IsMacOS())
{
    Console.Error.WriteLine("此服务端仅支持 macOS。");
    return 1;
}

if (args.Length > 0 && args[0] is "--check-update" or "--download-update")
    return await MacUpdates.RunAsync(args);

var config = Configuration.Load();
using var singleton = new FileStream(Path.Combine(Configuration.StateDirectory, "collector.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.ReadWrite);
if (Native.flock(singleton.SafeFileHandle.DangerousGetHandle().ToInt32(), 2 | 4) != 0)
{
    Console.Error.WriteLine("屏脉 macOS 服务端已在运行。");
    return 1;
}

using var stop = new CancellationTokenSource();
Console.CancelKeyPress += (_, e) => { e.Cancel = true; stop.Cancel(); };
using var terminate = PosixSignalRegistration.Create(PosixSignal.SIGTERM, context => { context.Cancel = true; stop.Cancel(); });
using var hangup = PosixSignalRegistration.Create(PosixSignal.SIGHUP, context => { context.Cancel = true; stop.Cancel(); });
using var certificate = Configuration.LoadCertificate();
using var collector = new Collector(config);
using var bluetooth = new BluetoothServer(config, collector);
var server = new Server(config, collector, bluetooth, certificate);
server.RequestUpdate = MacUpdates.Request;
server.PairingRequests.Changed = () => {
    var path = Path.Combine(Configuration.StateDirectory, "pairing-request");
    File.WriteAllText(path, "pending"); if (OperatingSystem.IsMacOS()) File.SetUnixFileMode(path, UnixFileMode.UserRead | UnixFileMode.UserWrite);
};
var services = new List<Task> { collector.RunAsync(stop.Token), server.RunAsync(stop.Token), server.DiscoverAsync(stop.Token), bluetooth.RunAsync(stop.Token) };
var mini = new MiniServer(config, () => collector.Latest, pairingRequests: server.PairingRequests,
    subscribeFrames: collector.FrameViewers.Subscribe);
var ble = new MiniServer(config, () => collector.Latest, 0, server.PairingRequests,
    collector.FrameViewers.Subscribe, BleSnapshot.Serialize);
services.Add(mini.RunAsync(stop.Token));
services.Add(ble.RunAsync(stop.Token));
services.Add(bluetooth.RunMiniAsync(ble.Port, stop.Token));
if (args.Contains("--menu")) services.Add(MetalFrames.RunMenuAsync(collector.FrameViewers, stop.Token));
var exitCode = 0;
try { await await Task.WhenAny(services); }
catch (OperationCanceledException) when (stop.IsCancellationRequested) { }
catch (Exception error)
{
    Log.Write("macOS 服务启动失败：" + error.GetType().Name);
    Console.Error.WriteLine("屏脉服务启动失败，请检查端口和本地日志。");
    exitCode = 1;
}
finally
{
    stop.Cancel();
    try { await Task.WhenAll(services); } catch (OperationCanceledException) { } catch { }
}
return exitCode;

internal static class Native
{
    [DllImport("libSystem.B.dylib", SetLastError = true)]
    internal static extern int flock(int fd, int operation);
}
