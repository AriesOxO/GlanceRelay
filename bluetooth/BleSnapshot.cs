using System.Text.Json;
using PulseDesk;

// 低 MTU 下只传小程序六张卡片所需的真实指标，避免诊断明细挤占通知带宽。
internal static class BleSnapshot
{
    public static string Serialize(Snapshot snapshot) => JsonSerializer.Serialize(new {
        snapshot.Type, snapshot.Protocol, snapshot.ServerId, snapshot.Name, snapshot.Sequence, snapshot.Timestamp,
        snapshot.Uptime, snapshot.Cpu, snapshot.Gpu, snapshot.Memory, snapshot.Network,
        snapshot.Disks, snapshot.Processes, snapshot.Notices
    }, Configuration.JsonOptions);
}
