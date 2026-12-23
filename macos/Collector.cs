using System.Diagnostics;
using System.Text.Json;

namespace PulseDesk;

public sealed class Collector : IDisposable
{
    private readonly Configuration config;
    private readonly Queue<Snapshot> history = new();
    private readonly object gate = new();
    private volatile Snapshot? latest;
    private Process? helper;
    private long sequence;
    public Snapshot? Latest => latest;
    internal FrameDemand FrameViewers { get; } = new();

    public Collector(Configuration configuration) { config = configuration; }
    public Snapshot[] History() { lock (gate) return history.ToArray(); }

    public async Task RunAsync(CancellationToken ct)
    {
        var path = Environment.GetEnvironmentVariable("GLANCERELAY_METRICS") ?? Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../MacOS/GlanceRelay.Metrics"));
        if (!File.Exists(path)) throw new FileNotFoundException("macOS 原生采集程序缺失", path);
        while (!ct.IsCancellationRequested)
        {
            helper = new Process { StartInfo = new ProcessStartInfo(path) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false } };
            helper.Start();
            var errors = helper.StandardError.ReadToEndAsync(ct);
            try
            {
                while (!ct.IsCancellationRequested)
                {
                    using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    deadline.CancelAfter(6000);
                    var line = await helper.StandardOutput.ReadLineAsync(deadline.Token);
                    if (line == null) throw new IOException("原生采集进程已退出");
                    var value = JsonSerializer.Deserialize<NativeSample>(line, Configuration.JsonOptions) ?? throw new InvalidDataException("原生采集数据为空");
                    value.Details["game"] = MetalFrames.Latest;
                    value.Details["gameNetwork"] = GameNetwork.Latest;
                    var sample = new Snapshot("snapshot", 1, config.ServerId, config.Name, ++sequence, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                        value.Uptime, value.Cpu, value.Gpu, value.Memory, value.Network, value.Disks, value.Fans, value.Processes, value.Notices, value.Platform, value.Details);
                    latest = sample;
                    lock (gate) { history.Enqueue(sample); while (history.Count > 300) history.Dequeue(); }
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { break; }
            catch (Exception error) { Log.Write("macOS 采集重试：" + error.GetType().Name); }
            finally
            {
                if (!helper.HasExited) helper.Kill(entireProcessTree: true);
                await helper.WaitForExitAsync(CancellationToken.None);
                try { await errors; } catch (OperationCanceledException) { }
                helper.Dispose(); helper = null;
            }
            await Task.Delay(1000, ct);
        }
    }

    public void Dispose() { if (helper != null && !helper.HasExited) helper.Kill(entireProcessTree: true); }
    private sealed record NativeSample(double Uptime, Metric Cpu, Metric? Gpu, Metric Memory, NetworkMetric Network, DiskMetric[] Disks,
        ProcessMetric[] Processes, FanMetric[] Fans, string[] Notices, PlatformMetric Platform, Dictionary<string, object?> Details);
}
