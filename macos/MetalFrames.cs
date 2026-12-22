using System.Diagnostics;
using System.Text.Json;

namespace PulseDesk;

internal static class MetalFrames
{
    private const string Tool = "/usr/bin/metalperftrace";
    private static readonly bool Available = File.Exists(Tool);
    private static readonly object Disabled = Status(Available ? "disabled" : "unsupported");
    private static volatile object latest = Disabled;
    private static object Status(string state, string name = "") => new { source = "metal", state, name };
    private sealed record Reading(long Received, object Value, object Waiting);

    internal static object Latest => latest is Reading sample
        ? Environment.TickCount64 - sample.Received < 3000 ? sample.Value : sample.Waiting
        : latest;

    // Only the local launcher writes commands. Serialize changes so listeners never overlap.
    internal static async Task RunMenuAsync(CancellationToken ct)
    {
        CancellationTokenSource? active = null;
        Task listener = Task.CompletedTask;
        async Task StopAsync()
        {
            active?.Cancel();
            await listener;
            active?.Dispose();
            active = null;
            latest = Disabled;
        }
        try
        {
            using var input = new StreamReader(Console.OpenStandardInput());
            while (await Task.Run(input.ReadLine, ct).WaitAsync(ct) is string line)
            {
                using var command = JsonDocument.Parse(line);
                var root = command.RootElement;
                if (root.GetProperty("kind").GetString() == "network")
                {
                    var address = root.GetProperty("address").GetString();
                    if (string.IsNullOrEmpty(address)) GameNetwork.Stop();
                    else GameNetwork.Start(address, restart: true);
                    continue;
                }
                if (!Available) continue;
                await StopAsync();
                var pid = root.GetProperty("pid").GetInt32();
                var name = root.GetProperty("name").GetString() ?? "";
                var automatic = root.TryGetProperty("automatic", out var auto) && auto.GetBoolean();
                if (pid <= 0)
                {
                    if (automatic) latest = Status("waiting");
                    continue;
                }
                if (!root.GetProperty("active").GetBoolean())
                {
                    latest = Status("paused", name);
                    continue;
                }
                active = CancellationTokenSource.CreateLinkedTokenSource(ct);
                listener = ListenAsync(pid, name, automatic, active.Token);
            }
        }
        finally
        {
            GameNetwork.Stop();
            await StopAsync();
        }
    }

    private static async Task ListenAsync(int pid, string name, bool automatic, CancellationToken ct)
    {
        var waiting = Status("waiting", automatic ? "" : name);
        latest = waiting;
        var info = new ProcessStartInfo(Tool) {
            UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardInput = true,
            ArgumentList = { "listen", "--json", "--pid", pid.ToString() }
        };
        // Avoid batches of several seconds when stdout is a pipe.
        info.Environment["NSUnbufferedIO"] = "YES";
        try
        {
            using var process = Process.Start(info) ?? throw new IOException();
            try
            {
                process.StandardInput.Close();
                var window = new Window(pid, name, waiting, automatic);
                var stream = process.StandardOutput.BaseStream;
                var buffer = new byte[16384];
                int used = 0;
                while (!ct.IsCancellationRequested)
                {
                    if (used == buffer.Length)
                    {
                        if (used >= 262144) throw new InvalidDataException();
                        Array.Resize(ref buffer, used * 2);
                    }
                    var count = await stream.ReadAsync(buffer.AsMemory(used), ct);
                    if (count == 0) break;
                    used = window.Consume(buffer.AsSpan(0, used + count));
                }
            }
            finally
            {
                if (!process.HasExited) process.Kill();
                await process.WaitForExitAsync();
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        catch (Exception error) { Log.Write("Metal 帧率采集失败：" + error.GetType().Name); }
        if (!ct.IsCancellationRequested) latest = Status("error", automatic ? "" : name);
    }

    private sealed class Window(int pid, string name, object waiting, bool automatic)
    {
        private readonly Queue<(double End, double Frames, double Seconds)> segments = new();
        private double last, start, frames, seconds;
        private string session = "";

        // metalperftrace emits consecutive multi-line objects, sometimes split across reads.
        public int Consume(Span<byte> data)
        {
            var remaining = data;
            while (!remaining.IsEmpty)
            {
                var reader = new Utf8JsonReader(remaining, isFinalBlock: false, state: default);
                if (!JsonDocument.TryParseValue(ref reader, out var document)) break;
                using (document) Add(document.RootElement);
                remaining = remaining[(int)reader.BytesConsumed..];
            }
            remaining.CopyTo(data);
            return remaining.Length;
        }

        private static double? Number(JsonElement item, string key) =>
            item.ValueKind == JsonValueKind.Object && item.TryGetProperty(key, out var field) &&
            field.ValueKind == JsonValueKind.Number && field.TryGetDouble(out var value) && double.IsFinite(value) && value >= 0 ? value : null;

        private void Add(JsonElement root)
        {
            if (Number(root, "PID") != pid || Number(root, "Timestamp") is not double end || end <= last ||
                Math.Abs(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - end * 1000) > 3000 ||
                !root.TryGetProperty("Layers", out var layers) || layers.ValueKind != JsonValueKind.Array) return;
            JsonElement stats = default;
            double count = 0, fps = 0, duration = 0;
            foreach (var layer in layers.EnumerateArray())
            {
                if (!layer.TryGetProperty("Performance Stats", out var candidate) ||
                    !candidate.TryGetProperty("Presented Frame Stats", out var presented) ||
                    Number(presented, "Frame Count") is not double n || n <= count ||
                    Number(presented, "FPS") is not double rate ||
                    Number(candidate, "Total Duration (sec)") is not double span || span <= 0) continue;
                (stats, count, fps, duration) = (candidate, n, rate, span);
            }
            if (count == 0) return;
            if (end - last >= 3)
            {
                segments.Clear();
                frames = seconds = 0;
                start = end - duration;
                session = Guid.NewGuid().ToString("N");
            }
            last = end;
            segments.Enqueue((end, count, duration));
            frames += count;
            seconds += duration;
            while (end - segments.Peek().End >= 30)
            {
                var old = segments.Dequeue();
                frames -= old.Frames;
                seconds -= old.Seconds;
            }
            stats.TryGetProperty("Frame-On-Glass Interval Stats", out var interval);
            stats.TryGetProperty("Skipped Frame Stats", out var skipped);
            latest = new Reading(Environment.TickCount64, new {
                source = "metal", state = "live", automatic, name, session, endTimestamp = (long)(end * 1000),
                elapsedSeconds = (int)(end - start), fps = Math.Round(fps, 1), averageFps = Math.Round(frames / seconds, 1),
                skippedFrames = Number(skipped, "Frame Count"), frameMs = Number(interval, "Average (ms)"),
                peaks = new[] { Number(interval, "Max (ms)") }
            }, waiting);
        }
    }
}
