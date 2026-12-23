using System.Diagnostics;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using LibreHardwareMonitor.Hardware;

namespace PulseDesk;

public sealed class Collector : IDisposable
{
    private readonly Configuration config;
    private readonly bool elevated = IsElevated();
    private static bool IsElevated()
    {
        using var identity = System.Security.Principal.WindowsIdentity.GetCurrent();
        return new System.Security.Principal.WindowsPrincipal(identity)
            .IsInRole(System.Security.Principal.WindowsBuiltInRole.Administrator);
    }
    private readonly Computer computer = new() { IsCpuEnabled = true, IsGpuEnabled = true, IsMemoryEnabled = true, IsStorageEnabled = true, IsMotherboardEnabled = true, IsNetworkEnabled = false };
    private readonly Dictionary<int, (double Cpu, long Start)> previousProcesses = new();
    private readonly Queue<Snapshot> history = new();
    private readonly object historyLock = new();
    private readonly Stopwatch clock = Stopwatch.StartNew();
    private ulong previousIdle, previousKernel, previousUser;
    private long previousReceived, previousSent;
    private double previousTime;
    private long sequence;
    private string? sensorError;
    private string cpuName = "处理器";
    private PerformanceCounter? cpuPerformance;
    private double baseClock;
    private volatile Snapshot? latest;
    public Snapshot? Latest => latest;
    private GameFrames Frames { get; } = new();
    internal FrameDemand FrameViewers { get; } = new();

    public Collector(Configuration configuration) { config = configuration; }

    public async Task RunAsync(CancellationToken cancellationToken)
    {
        try { computer.Open(); } catch (Exception ex) { sensorError = "部分硬件传感器不可用，管理员权限或驱动可能缺失"; Log.Write("硬件传感器初始化受限：" + ex.GetType().Name); }
        try
        {
            using var key = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0");
            cpuName = key?.GetValue("ProcessorNameString")?.ToString()?.Trim() ?? cpuName;
            baseClock = Convert.ToDouble(key?.GetValue("~MHz") ?? 0);
            cpuPerformance = new PerformanceCounter("Processor Information", "% Processor Performance", "_Total", true);
            cpuPerformance.NextValue();
        }
        catch { }
        while (!cancellationToken.IsCancellationRequested)
        {
            var before = Stopwatch.GetTimestamp();
            try
            {
                var sample = Sample();
                latest = sample;
                lock (historyLock) { history.Enqueue(sample); while (history.Count > 300) history.Dequeue(); }
            }
            catch (Exception ex) { Log.Write("采集暂时失败：" + ex.GetType().Name); }
            var remaining = Math.Max(20, 1000 - Stopwatch.GetElapsedTime(before).TotalMilliseconds);
            try { await Task.Delay(TimeSpan.FromMilliseconds(remaining), cancellationToken); } catch (OperationCanceledException) { break; }
        }
    }

    public Snapshot[] History() { lock (historyLock) return history.ToArray(); }

    private Snapshot Sample()
    {
        var notices = new List<string>();
        var sensors = new List<(IHardware Hardware, ISensor Sensor)>();
        foreach (var hardware in computer.Hardware)
        {
            try { ReadHardware(hardware, sensors); }
            catch { if (sensorError == null) sensorError = "部分硬件传感器不可用"; }
        }
        double? Pick(HardwareType type, SensorType sensorType, Func<ISensor, bool>? filter = null)
        {
            var values = sensors.Where(s => s.Hardware.HardwareType == type && s.Sensor.SensorType == sensorType && (filter == null || filter(s.Sensor)))
                .Select(s => s.Sensor.Value).Where(v => v.HasValue && float.IsFinite(v.Value)).Select(v => (double)v!.Value).ToArray();
            return values.Length == 0 ? null : values.Max();
        }
        var cpuTemp = Pick(HardwareType.Cpu, SensorType.Temperature, s => s.Name.Contains("Package") || s.Name.Contains("Tctl") || s.Name.Contains("Tdie")) ?? Pick(HardwareType.Cpu, SensorType.Temperature);
        double? cpuClock = Pick(HardwareType.Cpu, SensorType.Clock, s => s.Name.Contains("Core"));
        if (cpuClock == null && cpuPerformance != null && baseClock > 0) { try { var performance = cpuPerformance.NextValue(); if (float.IsFinite(performance) && performance > 0) cpuClock = baseClock * performance / 100.0; } catch { } }
        var cpuPower = Pick(HardwareType.Cpu, SensorType.Power, s => s.Name.Contains("Package"));
        if (cpuPower <= 0 && cpuTemp == null) cpuPower = null;
        var cpu = new Metric(cpuName, CpuUsage(), cpuTemp, cpuClock, cpuPower);
        var gpuHardware = computer.Hardware.Where(h => h.HardwareType is HardwareType.GpuNvidia or HardwareType.GpuAmd or HardwareType.GpuIntel).OrderBy(h => h.HardwareType == HardwareType.GpuIntel ? 1 : 0).FirstOrDefault();
        double? PickGpu(SensorType sensorType, Func<ISensor, bool>? filter = null) {
            var values = gpuHardware?.Sensors.Where(s => s.SensorType == sensorType && (filter == null || filter(s)) && s.Value.HasValue && float.IsFinite(s.Value.Value)).Select(s => (double)s.Value!.Value).ToArray();
            return values == null || values.Length == 0 ? null : values.Max();
        }
        Metric? gpu = null;
        if (gpuHardware != null)
        {
            var type = gpuHardware.HardwareType;
            gpu = new Metric(gpuHardware.Name, PickGpu(SensorType.Load, s => s.Name.Contains("Core") || s.Name.Contains("D3D 3D")), PickGpu(SensorType.Temperature, s => s.Name.Contains("Core")) ?? PickGpu(SensorType.Temperature), PickGpu(SensorType.Clock, s => s.Name.Contains("Core")), PickGpu(SensorType.Power, s => s.Name.Contains("Package") || s.Name.Contains("Total")), PickGpu(SensorType.SmallData, s => s.Name.Contains("Memory Used")), PickGpu(SensorType.SmallData, s => s.Name.Contains("Memory Total")));
        }
        if (cpuTemp == null || cpuPower == null)
        {
            var missing = cpuTemp == null ? cpuPower == null ? "温度和功率" : "温度" : "功率";
            notices.Add($"CPU {missing}不可用，" + (elevated
                ? "请检查 PawnIO 驱动及处理器传感器支持情况"
                : "请先退出托盘中的屏脉，再右键屏脉选择“以管理员身份运行”"));
        }
        if (sensorError != null) notices.Add(sensorError);
        if (gpu == null) notices.Add("未检测到可读取的 GPU 传感器");
        var memoryStatus = new MemoryStatus { Length = (uint)Marshal.SizeOf<MemoryStatus>() };
        GlobalMemoryStatusEx(ref memoryStatus);
        var totalMemory = memoryStatus.TotalPhysical / 1073741824.0;
        var usedMemory = (memoryStatus.TotalPhysical - memoryStatus.AvailablePhysical) / 1073741824.0;
        var now = clock.Elapsed.TotalSeconds;
        var elapsed = Math.Max(.1, now - previousTime);
        long received = 0, sent = 0;
        foreach (var nic in NetworkInterface.GetAllNetworkInterfaces().Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType is NetworkInterfaceType.Ethernet or NetworkInterfaceType.Wireless80211))
        {
            if (nic.Description.Contains("Virtual", StringComparison.OrdinalIgnoreCase) || nic.Description.Contains("VPN", StringComparison.OrdinalIgnoreCase) || nic.Name.StartsWith("utun", StringComparison.OrdinalIgnoreCase)) continue;
            try { var stats = nic.GetIPv4Statistics(); received += stats.BytesReceived; sent += stats.BytesSent; } catch { }
        }
        var network = new NetworkMetric(previousTime == 0 ? 0 : Math.Max(0, received - previousReceived) / elapsed, previousTime == 0 ? 0 : Math.Max(0, sent - previousSent) / elapsed);
        previousReceived = received; previousSent = sent;
        var disks = new List<DiskMetric>();
        foreach (var drive in DriveInfo.GetDrives().Where(d => d.DriveType == DriveType.Fixed))
        {
            try { if (drive.IsReady && drive.TotalSize > 0) disks.Add(new DiskMetric(drive.Name.TrimEnd('\\'), (drive.TotalSize - drive.TotalFreeSpace) / 1073741824.0, drive.TotalSize / 1073741824.0)); } catch { }
        }
        var processes = Processes(elapsed);
        previousTime = now;
        var fans = sensors.Where(s => s.Sensor.SensorType == SensorType.Fan && s.Sensor.Value.HasValue).Select(s => new FanMetric(s.Sensor.Name, s.Sensor.Value!.Value)).Take(12).ToArray();
        return new Snapshot("snapshot", 1, config.ServerId, config.Name, ++sequence, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), Environment.TickCount64 / 1000.0, cpu, gpu,
            new Metric("物理内存", totalMemory > 0 ? usedMemory / totalMemory * 100 : null, Used: usedMemory, Total: totalMemory), network, disks.ToArray(), fans, processes, notices.Distinct().ToArray(),
            new PlatformMetric("windows", System.Runtime.InteropServices.RuntimeInformation.OSArchitecture.ToString().ToLowerInvariant(), Configuration.CpuVendor(cpuName), ["cpu", "memory", "network", "disks", "processes", "bluetooth", "https"]),
            new Dictionary<string, object?> {
                ["game"] = Frames.Sample(previousProcesses, FrameViewers.Active),
                ["gameNetwork"] = GameNetwork.Latest,
                ["logicalProcessors"] = Environment.ProcessorCount,
                ["cpuNeedsAdmin"] = !elevated && (cpuTemp == null || cpuPower == null),
                ["gpuHotspot"] = PickGpu(SensorType.Temperature, s => s.Name.Contains("Hot Spot") || s.Name.Contains("Hotspot")),
                ["gpuMemoryClock"] = PickGpu(SensorType.Clock, s => s.Name.Contains("Memory")),
                ["cpuCoreLoads"] = sensors.Where(s => s.Hardware.HardwareType == HardwareType.Cpu && s.Sensor.SensorType == SensorType.Load && s.Sensor.Name.Contains("Core")).Select(s => new { name = s.Sensor.Name, value = s.Sensor.Value }).ToArray(),
                ["cpuCoreTemperatures"] = sensors.Where(s => s.Hardware.HardwareType == HardwareType.Cpu && s.Sensor.SensorType == SensorType.Temperature).Select(s => new { name = s.Sensor.Name, value = s.Sensor.Value }).ToArray()
            });
    }

    private static void ReadHardware(IHardware hardware, List<(IHardware, ISensor)> sensors)
    {
        hardware.Update();
        sensors.AddRange(hardware.Sensors.Select(s => (hardware, s)));
        foreach (var sub in hardware.SubHardware) ReadHardware(sub, sensors);
    }

    private double? CpuUsage()
    {
        if (!GetSystemTimes(out var idle, out var kernel, out var user)) return null;
        var i = idle.Value; var k = kernel.Value; var u = user.Value;
        var total = (k - previousKernel) + (u - previousUser);
        double? usage = previousKernel == 0 || total == 0 ? null : Math.Clamp(100.0 * (total - Math.Min(total, i - previousIdle)) / total, 0, 100);
        previousIdle = i; previousKernel = k; previousUser = u;
        return usage;
    }

    private ProcessMetric[] Processes(double elapsed)
    {
        var values = new List<ProcessMetric>();
        var alive = new HashSet<int>();
        foreach (var process in Process.GetProcesses())
        {
            using (process)
            {
                try
                {
                    var pid = process.Id; alive.Add(pid);
                    var total = process.TotalProcessorTime.TotalSeconds;
                    var start = process.StartTime.Ticks;
                    var usage = previousProcesses.TryGetValue(pid, out var last) && last.Start == start ? Math.Clamp((total - last.Cpu) / elapsed / Environment.ProcessorCount * 100, 0, 100) : 0;
                    previousProcesses[pid] = (total, start);
                    if (pid != 0) values.Add(new ProcessMetric(process.ProcessName, Math.Round(usage, 1), Math.Round(process.WorkingSet64 / 1048576.0, 1)));
                }
                catch { }
            }
        }
        foreach (var pid in previousProcesses.Keys.Where(p => !alive.Contains(p)).ToArray()) previousProcesses.Remove(pid);
        return values.OrderByDescending(p => p.Cpu).ThenByDescending(p => p.Memory).Take(5).ToArray();
    }

    public void Dispose() { Frames.Dispose(); try { computer.Close(); cpuPerformance?.Dispose(); } catch { } }
    [StructLayout(LayoutKind.Sequential)] private struct FileTime { public uint Low, High; public readonly ulong Value => ((ulong)High << 32) | Low; }
    [StructLayout(LayoutKind.Sequential)] private struct MemoryStatus { public uint Length, Load; public ulong TotalPhysical, AvailablePhysical, TotalPageFile, AvailablePageFile, TotalVirtual, AvailableVirtual, AvailableExtendedVirtual; }
    [DllImport("kernel32.dll")] private static extern bool GetSystemTimes(out FileTime idle, out FileTime kernel, out FileTime user);
    [DllImport("kernel32.dll", CharSet = CharSet.Auto)] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);
}
