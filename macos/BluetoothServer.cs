using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace PulseDesk;

public sealed class BluetoothServer : IDisposable
{
    private readonly Configuration config;
    private readonly Collector collector;
    private readonly TcpListener listener = new(IPAddress.Loopback, 0);
    private Process? helper;
    private int clients;
    public PairingRequests? PairingRequests { get; set; }
    public string? Address { get; private set; }
    public bool Available { get; private set; }
    public string Status { get; private set; } = "蓝牙初始化中";
    public BluetoothServer(Configuration configuration, Collector telemetry) { config = configuration; collector = telemetry; }

    public async Task RunAsync(CancellationToken ct)
    {
        listener.Start();
        var nativeTask = NativeAsync(((IPEndPoint)listener.LocalEndpoint).Port, ct);
        using var registration = ct.Register(Dispose);
        try
        {
            while (!ct.IsCancellationRequested)
            {
                var client = await listener.AcceptTcpClientAsync(ct);
                if (Interlocked.Increment(ref clients) > 4) { Interlocked.Decrement(ref clients); client.Dispose(); continue; }
                _ = HandleAsync(client, ct);
            }
        }
        catch (Exception) when (ct.IsCancellationRequested) { }
        finally { Dispose(); try { await nativeTask; } catch (OperationCanceledException) { } }
    }

    public Task RunMiniAsync(int port, CancellationToken ct) => NativeAsync(port, ct, mini: true);

    private async Task NativeAsync(int port, CancellationToken ct, bool mini = false)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var path = Environment.GetEnvironmentVariable("GLANCERELAY_BLUETOOTH")
                    ?? Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../MacOS/GlanceRelay.Bluetooth"));
                using var process = new Process { StartInfo = new ProcessStartInfo(path) { UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true } };
                process.StartInfo.ArgumentList.Add(port.ToString());
                if (mini)
                {
                    process.StartInfo.ArgumentList.Add(config.MiniBleService.ToString());
                    process.StartInfo.ArgumentList.Add(Configuration.BleWrite.ToString());
                    process.StartInfo.ArgumentList.Add(Configuration.BleNotify.ToString());
                }
                process.Start();
                if (!mini) helper = process;
                using var cancellation = ct.Register(() => { try { if (!process.HasExited) process.Kill(); } catch { } });
                try
                {
                    var errors = process.StandardError.ReadToEndAsync(ct);
                    while (await process.StandardOutput.ReadLineAsync(ct) is { } line)
                    {
                        if (line.Length > 8192) throw new InvalidDataException("蓝牙状态消息过长");
                        using var value = JsonDocument.Parse(line);
                        if (mini)
                        {
                            Log.Write(value.RootElement.GetProperty("status").GetString() ?? "微信蓝牙状态未知");
                            continue;
                        }
                        var available = value.RootElement.GetProperty("available").GetBoolean();
                        var address = value.RootElement.GetProperty("address").GetString();
                        Address = string.IsNullOrEmpty(address) ? null : address;
                        Status = value.RootElement.GetProperty("status").GetString() ?? "蓝牙暂不可用";
                        Available = available && Address != null;
                    }
                    await process.WaitForExitAsync(ct); await errors;
                }
                finally { try { if (!process.HasExited) process.Kill(); } catch { } }
            }
            catch (Exception error) when (!ct.IsCancellationRequested)
            {
                if (!mini) Status = "蓝牙暂不可用，请检查 Mac 蓝牙权限或使用 Wi-Fi";
                Log.Write("Mac 蓝牙服务暂不可用：" + error.GetType().Name);
            }
            finally { if (!mini) { Available = false; helper = null; } }
            if (!ct.IsCancellationRequested) await Task.Delay(15000, ct);
        }
    }

    private async Task HandleAsync(TcpClient client, CancellationToken ct)
    {
        using (client)
        {
            try
            {
                using var stream = client.GetStream();
                using var writer = new StreamWriter(stream, new UTF8Encoding(false), 4096, true) { AutoFlush = true };
                var serverNonce = RandomNumberGenerator.GetBytes(32);
                await writer.WriteLineAsync(JsonSerializer.Serialize(new { type = "challenge", protocol = 1, serverId = config.ServerId, nonce = Convert.ToBase64String(serverNonce), pairingRequestProtocol = PairingRequests != null ? 1 : 0 }, Configuration.JsonOptions));
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct); timeout.CancelAfter(10000);
                using var auth = JsonDocument.Parse(await ReadLineAsync(stream, 2048, timeout.Token));
                if (auth.RootElement.GetProperty("type").GetString() == "pairRequest" && PairingRequests != null) {
                    await PairingRequests.HandleStreamAsync(auth.RootElement, "bluetooth", message => writer.WriteLineAsync(JsonSerializer.Serialize(message, Configuration.JsonOptions)), ct, stream);
                    return;
                }
                var clientNonce = Convert.FromBase64String(auth.RootElement.GetProperty("nonce").GetString()!);
                var proof = Convert.FromBase64String(auth.RootElement.GetProperty("proof").GetString()!);
                var key = Convert.FromBase64String(config.Token);
                if (clientNonce.Length != 32 || auth.RootElement.GetProperty("type").GetString() != "auth"
                    || !CryptographicOperations.FixedTimeEquals(proof, Protocol.Proof(key, "PD1-client", serverNonce, clientNonce))) return;
                await writer.WriteLineAsync(JsonSerializer.Serialize(new { type = "welcome", protocol = 1, serverId = config.ServerId, proof = Convert.ToBase64String(Protocol.Proof(key, "PD1-server", clientNonce, serverNonce)) }, Configuration.JsonOptions));
                var sessionKey = Protocol.Proof(key, "PD1-session", serverNonce, clientNonce);
                using var viewer = auth.RootElement.TryGetProperty("game", out var game) && game.ValueKind == JsonValueKind.True
                    ? collector.FrameViewers.Subscribe() : null;
                var prefix = RandomNumberGenerator.GetBytes(4); ulong counter = 0; long last = -1;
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
            catch (Exception error) { if (!ct.IsCancellationRequested) Log.Write("Mac 蓝牙连接已断开：" + error.GetType().Name); }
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
    public void Dispose() { listener.Stop(); try { if (helper is { HasExited: false }) helper.Kill(); } catch { } }
}
