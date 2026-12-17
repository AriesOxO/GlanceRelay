namespace PulseDesk;

public sealed record Metric(string Name, double? Usage = null, double? Temperature = null, double? Clock = null, double? Power = null, double? Used = null, double? Total = null);
public sealed record NetworkMetric(double Download, double Upload);
public sealed record DiskMetric(string Name, double Used, double Total);
public sealed record FanMetric(string Name, double Rpm);
public sealed record ProcessMetric(string Name, double Cpu, double Memory);
public sealed record PlatformMetric(string Os, string Architecture, string CpuVendor, string[] Capabilities);
public sealed record Snapshot(
    string Type, int Protocol, string ServerId, string Name, long Sequence, long Timestamp,
    double Uptime, Metric Cpu, Metric? Gpu, Metric Memory, NetworkMetric Network,
    DiskMetric[] Disks, FanMetric[] Fans, ProcessMetric[] Processes, string[] Notices,
    PlatformMetric? Platform = null, Dictionary<string, object?>? Details = null);
