using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using PulseDesk;

internal static class PairingFixture
{
    internal static async Task RunAsync()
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
        var server = new Server(config, collector, bluetooth, certificate, local, lan, broker);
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
                if(command.TryGetProperty("advance",out var seconds)) Interlocked.Add(ref offset,seconds.GetInt64());
                else if(command.TryGetProperty("id",out var id)) broker.Decide(id.GetString()!,command.GetProperty("approve").GetBoolean());
                Console.WriteLine("{\"control\":true}");
            }
        } finally {
            stop.Cancel(); try { await Task.WhenAll(httpTask,miniTask); } catch(OperationCanceledException) { }
        }
    }
    private static int Port() { var listener=new TcpListener(IPAddress.Loopback,0); listener.Start();var port=((IPEndPoint)listener.LocalEndpoint).Port;listener.Stop();return port; }
}
