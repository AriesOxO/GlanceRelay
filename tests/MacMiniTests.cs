using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using PulseDesk;

// 使用 Mac 服务程序集和临时身份，模拟原生采集结果，不访问用户配置。
var config = new Configuration { Name = "Mac 验收电脑" };
using var key = ECDsa.Create();
var request = new CertificateRequest("CN=localhost", key, HashAlgorithmName.SHA256);
using var cert = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-1), DateTimeOffset.UtcNow.AddHours(1));
var demand = new FrameDemand();
var broker = new PairingRequests(() => config.Pairing(cert, null));
long sequence = 0;
Snapshot Sample() => new("snapshot", 1, config.ServerId, config.Name, Interlocked.Increment(ref sequence),
    DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), 1, new Metric("Apple", 0), new Metric("GPU", 7),
    new Metric("内存", 40, Used: 8, Total: 20), new NetworkMetric(1024, 0), [], [], [], [],
    new PlatformMetric("macos", "arm64", "apple", ["cpu", "gpu"]),
    new() { ["logicalProcessors"] = 10, ["memorySharedWithGpu"] = true,
        ["game"] = new { source = "metal", state = demand.Active ? "live" : "disabled", fps = 60, skippedFrames = 2 } });
using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(30));
var tcp = new MiniServer(config, Sample, 0, broker, demand.Subscribe);
var ble = new MiniServer(config, Sample, 0, broker, demand.Subscribe, BleSnapshot.Serialize);
var running = Task.WhenAll(tcp.RunAsync(stop.Token), ble.RunAsync(stop.Token));
Console.WriteLine(JsonSerializer.Serialize(new { tcp = tcp.Port, ble = ble.Port, pairing = config.Pairing(cert, null) }, Configuration.JsonOptions));
try
{
    while (await Console.In.ReadLineAsync(stop.Token) is string line && line != "stop")
        if (line.StartsWith("approve ")) broker.Decide(line[8..], true);
}
finally { stop.Cancel(); await running; }
