using System.Diagnostics;
using System.Runtime.InteropServices;

namespace PulseDesk;

internal sealed class GameFrames : IDisposable
{
    private readonly object gate = new();
    private Session? active;
    private bool followFront;
    private (int Pid, long Start) candidate;
    private static readonly object Waiting = new { state = "waiting", automatic = true };
    private Task worker = Task.CompletedTask;
    private static readonly object Disabled = new { state = "disabled" };

    public ToolStripMenuItem CreateMenu()
    {
        var menu = new ToolStripMenuItem("游戏帧率");
        menu.DropDownItems.Add("选择窗口");
        menu.DropDownOpening += (_, _) =>
        {
            while (menu.DropDownItems.Count != 0) menu.DropDownItems[0].Dispose();
            Session? selected;
            bool follow;
            lock (gate) { selected = active; follow = followFront; }
            var auto = new ToolStripMenuItem("自动跟随前台应用") { Checked = follow };
            auto.Click += (_, _) => Select(null, true);
            menu.DropDownItems.Add(auto);
            var off = new ToolStripMenuItem("关闭采集") { Checked = !follow && selected == null };
            off.Click += (_, _) => Select(null);
            menu.DropDownItems.Add(off);
            menu.DropDownItems.Add(new ToolStripSeparator());
            menu.DropDownItems.Add("选择正在运行的游戏窗口").Enabled = false;
            var windows = new HashSet<int>();
            EnumWindows((hwnd, _) => {
                if (IsWindowVisible(hwnd) && GetWindowTextLengthW(hwnd) > 0)
                {
                    GetWindowThreadProcessId(hwnd, out var id);
                    if (id > 0 && id != Environment.ProcessId) windows.Add(id);
                }
                return true;
            }, 0);
            foreach (var id in windows)
            {
                try
                {
                    using var process = Process.GetProcessById(id);
                    var name = process.ProcessName;
                    var started = process.StartTime.Ticks;
                    var item = new ToolStripMenuItem($"{name.Replace("&", "&&")}  ·  {id}") { Checked = !follow && selected?.Pid == id };
                    item.Click += (_, _) => Select(new Session(id, name, started));
                    menu.DropDownItems.Add(item);
                }
                catch (Exception e) when (e is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception) { }
            }
        };
        return menu;
    }

    private void Select(Session? next, bool automatic = false)
    {
        lock (gate)
        {
            followFront = automatic;
            candidate = default;
            ReplaceSession(next);
        }
    }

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

    public object Sample(Dictionary<int, (double Cpu, long Start)> processes)
    {
        lock (gate)
        {
            if (active == null && !followFront) return Disabled;
            GetWindowThreadProcessId(GetForegroundWindow(), out var foreground);
            if (followFront)
            {
                bool valid = foreground > 0 && foreground != Environment.ProcessId && processes.ContainsKey(foreground);
                var next = valid ? (foreground, processes[foreground].Start) : default;
                if (next != candidate)
                {
                    ReplaceSession(null);
                    candidate = next;
                    return Waiting;
                }
                if (!valid) return Waiting;
                if (active == null)
                {
                    try
                    {
                        using var process = Process.GetProcessById(foreground);
                        if (process.StartTime.Ticks != candidate.Start) return Waiting;
                        ReplaceSession(new Session(foreground, process.ProcessName, candidate.Start, true));
                    }
                    catch (Exception e) when (e is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception)
                    {
                        return Waiting;
                    }
                }
            }
            if (active == null) return Disabled;
            // Never follow a reused PID. Reuse the collector's process table.
            if (!processes.TryGetValue(active.Pid, out var target) || target.Start != active.Started)
            {
                active.Cancel();
                active = null;
                return Disabled;
            }
            return active.Sample(foreground == active.Pid);
        }
    }

    public void Dispose()
    {
        Select(null);
        worker.Wait(TimeSpan.FromSeconds(3));
    }

    private sealed class Session(int pid, string name, long started, bool automatic = false)
    {
        public int Pid => pid;
        public long Started => started;
        private readonly CancellationTokenSource stop = new();
        private readonly FrameWindow window = new();
        private volatile bool failed;
        public void Cancel() => stop.Cancel();

        public void Run()
        {
            try
            {
                if (!stop.IsCancellationRequested)
                    new PresentTrace(pid, window.Add).Run(stop.Token);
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

        public object Sample(bool foreground) => failed
            ? new { state = "error", name = automatic ? "" : name }
            : window.Read(name, foreground, Stopwatch.GetTimestamp(), automatic);
    }

    private delegate bool WindowCallback(nint window, nint state);
    [DllImport("user32.dll")] private static extern bool EnumWindows(WindowCallback callback, nint state);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(nint window);
    [DllImport("user32.dll", ExactSpelling = true)] private static extern int GetWindowTextLengthW(nint window);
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
