using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using InTheHand.Net.Bluetooth;
using InTheHand.Net.Sockets;

namespace PulseDesk;

public sealed class BluetoothServer : IDisposable
{
    private readonly Configuration config;
    private readonly Collector collector;
    private BluetoothListener? listener;
    private int clients;
    public PairingRequests? PairingRequests { get; set; }
    public bool Available { get; private set; }
    public string? Address { get; private set; }
    public string Status { get; private set; } = "蓝牙初始化中";

    public BluetoothServer(Configuration configuration, Collector telemetry) { config = configuration; collector = telemetry; }

    public async Task RunAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var radio = BluetoothRadio.Default;
                if (radio == null) throw new InvalidOperationException("没有可用蓝牙适配器");
                var raw = radio.LocalAddress.ToString();
                Address = raw.Length == 12 ? string.Join(":", Enumerable.Range(0, 6).Select(i => raw.Substring(i * 2, 2))) : raw;
                listener = new BluetoothListener(Configuration.BluetoothService) { ServiceName = "屏脉性能监控" };
                listener.Start(); Available = true; Status = "蓝牙可连接";
                Log.Write("蓝牙监控服务已启动");
                using var registration = ct.Register(() => listener?.Stop());
                while (!ct.IsCancellationRequested)
                {
                    var client = await listener.AcceptBluetoothClientAsync();
                    if (Interlocked.Increment(ref clients) > 4) { Interlocked.Decrement(ref clients); client.Dispose(); continue; }
                    _ = HandleAsync(client, ct);
                }
            }
            catch (Exception ex)
            {
                Available = false; Status = "蓝牙暂不可用，可使用 Wi-Fi";
                if (!ct.IsCancellationRequested) Log.Write("蓝牙服务暂不可用：" + ex);
            }
            finally { try { listener?.Stop(); listener?.Dispose(); } catch { } listener = null; }
            if (!ct.IsCancellationRequested) { try { await Task.Delay(15000, ct); } catch (OperationCanceledException) { } }
        }
    }

    private async Task HandleAsync(BluetoothClient client, CancellationToken ct)
    {
        using (client)
        {
            try
            {
                using var stream = client.GetStream();
                using var writer = new StreamWriter(stream, new UTF8Encoding(false), 4096, true) { AutoFlush = true };
                var serverNonce = RandomNumberGenerator.GetBytes(32);
                await writer.WriteLineAsync(JsonSerializer.Serialize(new { type = "challenge", protocol = 1, serverId = config.ServerId, nonce = Convert.ToBase64String(serverNonce), pairingRequestProtocol = PairingRequests != null ? 1 : 0 }, Configuration.JsonOptions));
                using var authTimeout = CancellationTokenSource.CreateLinkedTokenSource(ct); authTimeout.CancelAfter(10000);
                var line = await ReadLineAsync(stream, 2048, authTimeout.Token);
                using var auth = JsonDocument.Parse(line);
                if (auth.RootElement.GetProperty("type").GetString() == "pairRequest" && PairingRequests != null) {
                    await PairingRequests.HandleStreamAsync(auth.RootElement, "bluetooth", message => writer.WriteLineAsync(JsonSerializer.Serialize(message, Configuration.JsonOptions)), ct, stream);
                    return;
                }
                var clientNonce = Convert.FromBase64String(auth.RootElement.GetProperty("nonce").GetString()!);
                var proof = Convert.FromBase64String(auth.RootElement.GetProperty("proof").GetString()!);
                var key = Convert.FromBase64String(config.Token);
                if (clientNonce.Length != 32 || auth.RootElement.GetProperty("type").GetString() != "auth" || !CryptographicOperations.FixedTimeEquals(proof, Protocol.Proof(key, "PD1-client", serverNonce, clientNonce))) return;
                await writer.WriteLineAsync(JsonSerializer.Serialize(new { type = "welcome", protocol = 1, serverId = config.ServerId, proof = Convert.ToBase64String(Protocol.Proof(key, "PD1-server", clientNonce, serverNonce)) }, Configuration.JsonOptions));
                var sessionKey = Protocol.Proof(key, "PD1-session", serverNonce, clientNonce);
                var prefix = RandomNumberGenerator.GetBytes(4); ulong counter = 0; long last = -1;
                Log.Write("蓝牙客户端认证成功");
                using var viewer = auth.RootElement.TryGetProperty("game", out var game) && game.ValueKind == JsonValueKind.True
                    ? collector.FrameViewers.Subscribe() : null;
                while (!ct.IsCancellationRequested)
                {
                    var sample = collector.Latest;
                    if (sample != null && sample.Sequence != last)
                    {
                        var encrypted = Protocol.Encrypt(sessionKey, prefix, counter++, JsonSerializer.Serialize(sample, Configuration.JsonOptions));
                        await writer.WriteLineAsync(JsonSerializer.Serialize(encrypted, Configuration.JsonOptions).AsMemory(), ct).WaitAsync(TimeSpan.FromSeconds(8), ct);
                        last = sample.Sequence;
                    }
                    await Task.Delay(200, ct);
                }
            }
            catch (Exception ex) { if (!ct.IsCancellationRequested) Log.Write("蓝牙客户端已断开：" + ex.GetType().Name); }
            finally { Interlocked.Decrement(ref clients); }
        }
    }

    private static async Task<string> ReadLineAsync(Stream stream, int limit, CancellationToken ct)
    {
        var buffer = new byte[1]; using var output = new MemoryStream();
        while (output.Length < limit)
        {
            if (await stream.ReadAsync(buffer.AsMemory(), ct) == 0) throw new IOException("连接已关闭");
            if (buffer[0] == '\n') return Encoding.UTF8.GetString(output.ToArray()).TrimEnd('\r');
            output.WriteByte(buffer[0]);
        }
        throw new InvalidDataException("认证消息过长");
    }

    public void Dispose() { try { listener?.Stop(); } catch { } }
}
