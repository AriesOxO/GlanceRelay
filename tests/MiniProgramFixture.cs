using System.Text.Json;
using PulseDesk;

internal static class MiniProgramFixture
{
    public static async Task RunAsync(bool live)
    {
        // 固定测试身份与密钥，不读取用户的配对配置。
        var config = new Configuration { ServerId = "mini-test-server", Name = "小程序验收电脑",
            Token = Convert.ToBase64String(Enumerable.Range(0, 32).Select(value => (byte)value).ToArray()) };
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        using var collector = live ? new Collector(config) : null;
        var started = DateTimeOffset.UtcNow;
        var collecting = collector == null ? Task.CompletedTask : Task.Run(() => collector.RunAsync(stop.Token));
        var demand = collector?.FrameViewers ?? new FrameDemand();
        Snapshot Sample() => new("snapshot", 1, config.ServerId, config.Name,
            (long)(DateTimeOffset.UtcNow - started).TotalSeconds, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), 1,
            new Metric("验收 CPU", 0, null, 3200, null), null, new Metric("内存", 40, Used: 8, Total: 20),
            new NetworkMetric(1024, 0), [new DiskMetric("C:", 40, 100)], [], [new ProcessMetric("测试进程", 0, 32)], [],
            Details: new() { ["game"] = new { state = demand.Active ? "live" : "disabled" } });
        var server = new MiniServer(config, () => live ? collector!.Latest : Sample(), 0, subscribeFrames: demand.Subscribe);
        var serving = server.RunAsync(stop.Token);
        Console.WriteLine(JsonSerializer.Serialize(new { fixture = true, port = server.Port, serverId = config.ServerId,
            live }, Configuration.JsonOptions));
        try { await Console.In.ReadLineAsync(stop.Token); }
        catch (OperationCanceledException) { }
        finally { stop.Cancel(); await serving; await collecting; }
    }
}
