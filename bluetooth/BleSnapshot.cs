using System.Text.Json;
using PulseDesk;

// 低 MTU 下只传小程序当前视图所需的真实指标，避免诊断明细挤占通知带宽。
internal static class BleSnapshot
{
    public static string Serialize(Snapshot snapshot, bool game = false) => JsonSerializer.Serialize(new {
        snapshot.Type, snapshot.Protocol, snapshot.ServerId, snapshot.Name, snapshot.Sequence, snapshot.Timestamp,
        snapshot.Uptime, snapshot.Cpu, snapshot.Gpu, snapshot.Memory, snapshot.Network,
        snapshot.Disks, snapshot.Processes, snapshot.Notices, snapshot.Platform,
        details = snapshot.Details?.Where(pair => pair.Key == "cpuNeedsAdmin" ||
            (game && pair.Key is "game" or "gameNetwork" or "gpuHotspot" or "cpuCoreLoads"
                or "logicalProcessors" or "memorySharedWithGpu"))
            .ToDictionary(pair => pair.Key, pair => pair.Value)
    }, Configuration.JsonOptions);
}
