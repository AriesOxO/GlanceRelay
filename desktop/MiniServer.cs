using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;

namespace PulseDesk;

public sealed class MiniServer
{
    private readonly Configuration config;
    private readonly Func<Snapshot?> latest;
    private readonly TcpListener listener;
    private readonly HashSet<Task> handlers = new();
    private int clients;
    private readonly PairingRequests? pairingRequests;
    public int Port => ((IPEndPoint)listener.LocalEndpoint).Port;

    public MiniServer(Configuration configuration, Func<Snapshot?> getLatest, int port = Configuration.MiniProgramPort, PairingRequests? pairingRequests = null)
    { config = configuration; latest = getLatest; listener = new TcpListener(IPAddress.Any, port); this.pairingRequests = pairingRequests; }

    public async Task RunAsync(CancellationToken ct)
    {
        listener.Start();
        Log.Write("小程序加密 TCP 服务已启动");
        try
        {
            while (!ct.IsCancellationRequested)
            {
                var client = await listener.AcceptTcpClientAsync(ct);
                if (Interlocked.Increment(ref clients) > 8)
                { Interlocked.Decrement(ref clients); client.Dispose(); continue; }
                var task = HandleAsync(client, ct);
                lock (handlers) handlers.Add(task);
                _ = task.ContinueWith(completed => { lock (handlers) handlers.Remove(completed); }, TaskScheduler.Default);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        finally
        {
            listener.Stop();
            Task[] pending; lock (handlers) pending = handlers.ToArray();
            await Task.WhenAll(pending);
        }
    }

    private async Task HandleAsync(TcpClient client, CancellationToken ct)
    {
        using (client)
        {
            try
            {
                client.NoDelay = true;
                using var stream = client.GetStream();
                using var writer = new StreamWriter(stream, new UTF8Encoding(false), 4096, true) { AutoFlush = true };
                var session = new MiniSession(config, pairingRequests != null);
                async Task Send(object message) => await writer.WriteLineAsync(
                    JsonSerializer.Serialize(message, Configuration.JsonOptions).AsMemory(), ct)
                    .WaitAsync(TimeSpan.FromSeconds(8), ct);
                await Send(session.Challenge);
                using var authTimeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                authTimeout.CancelAfter(10000);
                var line = await ReadLineAsync(stream, 4096, authTimeout.Token);
                using (var request = JsonDocument.Parse(line)) {
                    if (request.RootElement.GetProperty("type").GetString() == "pairRequest" && pairingRequests != null) {
                        await pairingRequests.HandleStreamAsync(request.RootElement, (client.Client.RemoteEndPoint as IPEndPoint)?.Address.ToString() ?? "mini", Send, ct, stream);
                        return;
                    }
                }
                await Send(session.Authenticate(line));
                long sequence = -1;
                while (!ct.IsCancellationRequested)
                {
                    var snapshot = latest();
                    if (snapshot != null && snapshot.Sequence != sequence)
                    {
                        await Send(session.Encrypt(JsonSerializer.Serialize(snapshot, Configuration.JsonOptions)));
                        sequence = snapshot.Sequence;
                    }
                    await Task.Delay(100, ct);
                }
            }
            catch (Exception exception) when (exception is not OutOfMemoryException)
            { if (!ct.IsCancellationRequested) Log.Write("小程序 TCP 连接结束：" + exception.GetType().Name); }
            finally { Interlocked.Decrement(ref clients); }
        }
    }

    internal static async Task<string> ReadLineAsync(Stream stream, int limit, CancellationToken ct)
    {
        var input = new byte[1]; using var output = new MemoryStream();
        while (output.Length < limit)
        {
            if (await stream.ReadAsync(input, ct) == 0) throw new IOException("连接已关闭");
            if (input[0] == '\n') return new UTF8Encoding(false, true).GetString(output.ToArray()).TrimEnd('\r');
            output.WriteByte(input[0]);
        }
        throw new InvalidDataException("认证消息过长");
    }
}
