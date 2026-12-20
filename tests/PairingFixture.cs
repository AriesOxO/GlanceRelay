using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using PulseDesk;

internal static class PairingFixture
{
    internal static async Task RunAsync(bool usb = false)
    {
        var config = new Configuration { ServerId = "pairing-fixture", Name = "配对验收电脑", Token = Convert.ToBase64String(Enumerable.Range(0,32).Select(value => (byte)value).ToArray()) };
        using var rsa = RSA.Create(2048);
        var certificateRequest = new CertificateRequest("CN=localhost", rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        certificateRequest.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature | X509KeyUsageFlags.KeyEncipherment, true));
        using var createdCertificate = certificateRequest.CreateSelfSigned(DateTimeOffset.UtcNow.AddHours(-1), DateTimeOffset.UtcNow.AddHours(1));
        using var certificate = new X509Certificate2(createdCertificate.Export(X509ContentType.Pfx), "", X509KeyStorageFlags.Exportable);
        using var collector = new Collector(config); using var bluetooth = new BluetoothServer(config, collector);
        using var stop = new CancellationTokenSource(); long offset = 0;
        var broker = new PairingRequests(() => config.Pairing(certificate, null), () => DateTimeOffset.UtcNow.AddSeconds(Interlocked.Read(ref offset)));
        var local = Port(); var lan = Port(); while (local == lan) lan = Port();
        // USB 夹具仅模拟 ADB 命令响应，HTTP 与配对代码真实执行，不操作宿主机 USB。
        var usbConnected = 1; var mapped = 0;
        var bridge = new UsbBridge((command, ct) => {
            if (command[1] == "get-state") return Task.FromResult(Volatile.Read(ref usbConnected) == 1 ? "device\n" : "offline\n");
            if (command[2] == "--list") return Task.FromResult(Volatile.Read(ref mapped) == 1 ? "host tcp:47631 tcp:47631\n" : "");
            if (command[2] == "--no-rebind") Interlocked.Exchange(ref mapped, 1);
            else if (command[2] == "--remove") Interlocked.Exchange(ref mapped, 0);
            return Task.FromResult("");
        });
        var server = new Server(config, collector, bluetooth, certificate, local, lan, broker, usb ? bridge : null);
        var mini = new MiniServer(config, () => null, 0, broker);
        var httpTask = server.RunAsync(stop.Token); var miniTask = mini.RunAsync(stop.Token);
        using var http = new HttpClient();
        for (var attempt=0;attempt<100;attempt++) {
            try { using var result=await http.GetAsync($"http://127.0.0.1:{local}/api/health"); if(result.IsSuccessStatusCode) break; } catch(HttpRequestException) { }
            await Task.Delay(20);
        }
        Console.WriteLine(JsonSerializer.Serialize(new { fixture=true, localPort=local, lanPort=lan, miniPort=mini.Port, token=config.Token }, Configuration.JsonOptions));
        try {
            while (await Console.In.ReadLineAsync() is { Length: > 0 } line) {
                using var json=JsonDocument.Parse(line); var command=json.RootElement;
                if(command.TryGetProperty("usbConnected",out var connected) && usb) { Interlocked.Exchange(ref usbConnected, connected.GetBoolean() ? 1 : 0); if (!connected.GetBoolean()) Interlocked.Exchange(ref mapped, 0); }
                else if(command.TryGetProperty("advance",out var seconds)) Interlocked.Add(ref offset,seconds.GetInt64());
                else if(command.TryGetProperty("id",out var id)) broker.Decide(id.GetString()!,command.GetProperty("approve").GetBoolean());
                Console.WriteLine("{\"control\":true}");
            }
        } finally {
            stop.Cancel(); try { await Task.WhenAll(httpTask,miniTask); } catch(OperationCanceledException) { }
        }
    }
    private static int Port() { var listener=new TcpListener(IPAddress.Loopback,0); listener.Start();var port=((IPEndPoint)listener.LocalEndpoint).Port;listener.Stop();return port; }
}
