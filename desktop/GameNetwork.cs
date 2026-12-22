using System.Net;
using System.Net.NetworkInformation;

namespace PulseDesk;

// The local menu owns the measurement. Only the immutable result reaches the collector.
internal sealed partial class GameNetwork
{
    private static readonly object Gate = new();
    private static Task worker = Task.CompletedTask;
    private static volatile GameNetwork? current;
    private readonly IPAddress address;
    private volatile object latest = new { state = "measuring" };
    private PeriodicTimer? timer;
    private readonly Queue<long?> samples = new(30);

    private GameNetwork(IPAddress address) => this.address = address;

    internal static object? Latest => current?.latest;

    internal static bool Start(string input, bool restart = false)
    {
        var text = input.Trim();
        if (!IPAddress.TryParse(text, out var target) || !IsUnicast(target, text)) return false;
        lock (Gate)
        {
            if (!restart && current?.address.Equals(target) == true) return true;
            current?.timer?.Dispose();
            var next = new GameNetwork(target);
            current = next;
            // A pending reply must finish before the next target sends its first request.
            var previous = worker;
            worker = Task.Run(async () => {
                await previous.ConfigureAwait(false);
                await next.MeasureAsync().ConfigureAwait(false);
            });
        }
        return true;
    }

    private static bool IsUnicast(IPAddress address, string input)
    {
        if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
        if (address.GetAddressBytes() is [var first, _, _, _])
            return first is > 0 and < 224 && input.Count(c => c == '.') == 3;
        return !address.Equals(IPAddress.IPv6Any) && !address.IsIPv6Multicast;
    }

    internal static void Stop()
    {
        lock (Gate)
        {
            var previous = current;
            current = null;
            previous?.timer?.Dispose();
        }
    }

    private async Task MeasureAsync()
    {
        lock (Gate)
        {
            if (current != this) return;
            timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
        }
        try
        {
            using var ping = new Ping();
            do
            {
                var reply = await ping.SendPingAsync(address, 900).ConfigureAwait(false);
                if (samples.Count == 30) samples.Dequeue();
                long? rttMs = reply.Status == IPStatus.Success ? reply.RoundtripTime : null;
                samples.Enqueue(rttMs);
                int lost = 0, pairs = 0;
                long changes = 0;
                long? previous = null;
                foreach (var sample in samples)
                {
                    if (sample == null) lost++;
                    else if (previous.HasValue)
                    {
                        changes += Math.Abs(sample.Value - previous.Value);
                        pairs++;
                    }
                    previous = sample;
                }
                latest = new {
                    state = "live", rttMs, samples = samples.Count,
                    jitterMs = pairs == 0 ? (double?)null : Math.Round((double)changes / pairs, 1),
                    lossPercent = Math.Round(100.0 * lost / samples.Count, 1)
                };
            } while (await timer.WaitForNextTickAsync().ConfigureAwait(false));
        }
        catch (Exception ex)
        {
            latest = new { state = "error" };
            Log.Write("网络测量失败：" + ex.GetType().Name);
        }
        finally { timer.Dispose(); }
    }
}
