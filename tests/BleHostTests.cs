using System.Diagnostics;
using PulseDesk;

var directory = Path.Combine(AppContext.BaseDirectory, "ble");
Directory.CreateDirectory(directory);
var executable = Path.Combine(directory, "GlanceRelay.Ble.exe");
var source = Path.Combine(directory, "Failure.cs");
File.WriteAllText(source, "internal static class Failure { private static int Main() { return 7; } }");
var compiler = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
var info = new ProcessStartInfo(compiler) { UseShellExecute = false, CreateNoWindow = true };
foreach (var argument in new[] { "/nologo", "/target:winexe", "/out:" + executable, source }) info.ArgumentList.Add(argument);
using (var process = Process.Start(info)!) { await process.WaitForExitAsync(); if (process.ExitCode != 0) throw new Exception("模拟组件编译失败"); }
using (var cancel = new CancellationTokenSource(TimeSpan.FromSeconds(2))) await MiniBluetoothHost.RunAsync(cancel.Token);
if (!Log.Messages.Any(message => message.Contains("退出码：7"))) throw new Exception("未记录 BLE 退出码");
Console.WriteLine("通过：BLE 非零退出、重试提示与取消等待");
Log.Messages.Clear();
using (var lockedFile = File.Open(executable, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
using (var cancel = new CancellationTokenSource(TimeSpan.FromSeconds(2))) await MiniBluetoothHost.RunAsync(cancel.Token);
if (!Log.Messages.Any(message => message.Contains("组件启动失败"))) throw new Exception("未记录 BLE 启动失败");
Console.WriteLine("通过：BLE 启动异常记录与取消等待");
File.Delete(executable);
Log.Messages.Clear();
await MiniBluetoothHost.RunAsync(CancellationToken.None);
if (!Log.Messages.Any(message => message.Contains("组件不可用"))) throw new Exception("未记录缺失组件");
Console.WriteLine("通过：BLE 缺失组件降级");

namespace PulseDesk
{
    public static class Log
    {
        public static readonly List<string> Messages = [];
        public static void Write(string message) => Messages.Add(message);
    }
}
