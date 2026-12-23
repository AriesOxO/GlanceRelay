using System.Diagnostics;
using System.Runtime.InteropServices;

namespace PulseDesk;

internal sealed class GameFrames : IDisposable
{
    private Session? active;
    private (int Pid, long Start) candidate;
    private static readonly object Waiting = new { state = "waiting", automatic = true };
    private Task worker = Task.CompletedTask;
    private static readonly object Disabled = new { state = "disabled" };

    private void ReplaceSession(Session? next)
    {
        // Keep provider startup/shutdown off the UI thread. Serialize choices
        // so a rapid switch cannot leave two sessions collecting in parallel.
        active?.Cancel();
        active = next;
        if (next != null)
            worker = worker.ContinueWith(_ => next.Run(), CancellationToken.None,
                TaskContinuationOptions.LongRunning, TaskScheduler.Default);
    }

    public object Sample(Dictionary<int, (double Cpu, long Start)> processes, bool watching)
    {
        int foreground = 0;
        if (watching) GetWindowThreadProcessId(GetForegroundWindow(), out foreground);
        var next = foreground > 0 && foreground != Environment.ProcessId && processes.TryGetValue(foreground, out var info)
            ? (foreground, info.Start) : default;
        if (next != candidate)
        {
            ReplaceSession(null);
            candidate = next;
            return watching ? Waiting : Disabled;
        }
        if (!watching) return Disabled;
        if (candidate == default) return Waiting;
        if (active == null)
        {
            try
            {
                using var process = Process.GetProcessById(foreground);
                if (process.StartTime.Ticks != candidate.Start) return Waiting;
                ReplaceSession(new Session(foreground, process.ProcessName));
            }
            catch (Exception e) when (e is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception)
            {
                return Waiting;
            }
        }
        return active!.Sample();
    }

    public void Dispose()
    {
        ReplaceSession(null);
        worker.Wait(TimeSpan.FromSeconds(3));
    }

    private sealed class Session(int pid, string name)
    {
        private readonly CancellationTokenSource stop = new();
        private readonly FrameWindow window = new();
        private volatile bool failed;
        public void Cancel() => stop.Cancel();

        public void Run()
        {
            try
            {
                if (!stop.IsCancellationRequested)
                    new PresentTrace(pid, window.Add, RenderProcesses.Find(pid, name)).Run(stop.Token);
            }
            catch (Exception ex)
            {
                if (!stop.IsCancellationRequested)
                {
                    Log.Write("游戏帧率采集失败：" + ex.GetType().Name);
                    failed = true;
                }
            }
        }

        public object Sample() => failed
            ? new { state = "error", name = "" }
            : window.Read(name, true, Stopwatch.GetTimestamp(), true);
    }

    [DllImport("user32.dll")] private static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(nint window, out int processId);
}

// ETW delivers batches. Use event timestamps, never callback arrival times.
// A dedicated session owns all buffers. No per-frame allocations after warm-up.
internal sealed class FrameWindow
{
    private static readonly long Second = Stopwatch.Frequency;
    private readonly Queue<(long Chain, long Time)> pending = new();
    private readonly List<(long Chain, long Time)> frames = new();
    private readonly Dictionary<long, int> counts = new();
    private readonly Queue<(long Time, double Ms)> history = new();
    private double[] scratch = [];
    private long chain, first, last, cutoff, previousEnd;
    private string session = "";

    public void Add(long swapChain, long timestamp)
    {
        lock (pending)
        {
            if (pending.Count == 8192) pending.Dequeue();
            pending.Enqueue((swapChain, timestamp));
        }
    }

    public object Read(string name, bool foreground, long now, bool automatic = false)
    {
        // Use a completed second behind the ETW one-second flush interval.
        const int lagMs = 1200;
        var end = now - Second * lagMs / 1000;
        var endTimestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - lagMs;
        if (!foreground)
        {
            cutoff = now;
            history.Clear();
            first = last = previousEnd = 0;
            lock (pending) pending.Clear();
            return new { state = "paused", name, session };
        }
        frames.Clear();
        counts.Clear();
        lock (pending)
        {
            // Collector ticks can jitter around 1s. Keep overlap for exact FPS
            // counts and include gaps between adjacent windows in history once.
            var begin = Math.Max(cutoff, end - previousEnd > 2 * Second ? end - Second : Math.Min(previousEnd, end - Second));
            while (pending.TryPeek(out var oldest) && oldest.Time <= begin) pending.Dequeue();
            foreach (var item in pending)
            {
                if (item.Time > end || item.Time <= begin) continue;
                frames.Add(item);
                if (item.Time > end - Second)
                    counts[item.Chain] = counts.GetValueOrDefault(item.Chain) + 1;
            }
        }
        if (counts.Count == 0)
        {
            history.Clear();
            first = last = previousEnd = 0;
            return new { state = "waiting", name = automatic ? "" : name, session };
        }
        // Do not combine presentation from separate swap chains (e.g. overlays).
        long primary = chain;
        foreach (var pair in counts)
            if (pair.Value > counts.GetValueOrDefault(primary)) primary = pair.Key;
        if (primary != chain || previousEnd == 0 || end - previousEnd > Second * 2)
        {
            first = last = 0;
            history.Clear();
            chain = primary;
            session = Guid.NewGuid().ToString("N");
        }
        previousEnd = end;
        var peaks = new double?[10];
        double? frameMs = null;
        foreach (var (source, time) in frames)
        {
            if (source != chain || time <= last) continue;
            if (first == 0) first = time;
            if (last != 0)
            {
                var ms = (time - last) * 1000.0 / Second;
                history.Enqueue((time, ms));
                if (time > end - Second)
                {
                    int bucket = (int)((time - (end - Second) - 1) * 10 / Second);
                    frameMs = Math.Round(ms, 2);
                    if (peaks[bucket] == null || frameMs > peaks[bucket]) peaks[bucket] = frameMs;
                }
            }
            last = time;
        }
        while (history.TryPeek(out var sample) && (sample.Time <= end - 30 * Second || history.Count > 65536))
            history.Dequeue();
        if (scratch.Length < history.Count) scratch = new double[history.Count * 2];
        int n = 0;
        double total = 0;
        foreach (var sample in history)
        {
            scratch[n++] = sample.Ms;
            total += sample.Ms;
        }
        double? lowFps = null;
        if (n >= 100)
        {
            Array.Sort(scratch, 0, n);
            int slow = (n + 99) / 100;
            double tail = 0;
            for (int i = n - slow; i < n; i++) tail += scratch[i];
            lowFps = Math.Round(1000 * slow / tail, 1);
        }
        return new {
            state = "live", automatic, name, session, endTimestamp, elapsedSeconds = (last - first) / Second, fps = counts[chain],
            averageFps = total > 0 ? Math.Round(1000 * n / total, 1) : (double?)null, lowFps, frameMs, peaks
        };
    }
}
