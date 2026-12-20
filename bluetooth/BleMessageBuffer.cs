using System.Text;

// 认证消息保持有界，持续推进的分片不按五秒总时长误判。
internal sealed class BleMessageBuffer
{
    private readonly Func<DateTimeOffset> now;
    private readonly List<byte> input = new();
    private int id = -1, next, total;
    private DateTimeOffset started, lastReceived;
    public BleMessageBuffer(Func<DateTimeOffset>? clock = null) { now = clock ?? (() => DateTimeOffset.UtcNow); }
    private void Reset() { input.Clear(); id = -1; next = 0; total = 0; }
    public string? Accept(byte[] bytes)
    {
        try
        {
            if (bytes.Length < 7) throw new InvalidDataException("BLE 分片无效");
            var messageId = (bytes[0] << 8) | bytes[1]; var index = (bytes[2] << 8) | bytes[3]; var count = (bytes[4] << 8) | bytes[5];
            if (count == 0 || count > 512 || index >= count) throw new InvalidDataException("BLE 分片数无效");
            var time = now();
            if (id == -1) { if (index != 0) throw new InvalidDataException("BLE 分片乱序"); id = messageId; total = count; started = time; }
            else if (time - lastReceived > TimeSpan.FromSeconds(5) || time - started > TimeSpan.FromSeconds(10))
                throw new InvalidDataException("BLE 消息不完整");
            if (messageId != id || index != next || count != total) throw new InvalidDataException("BLE 分片乱序");
            input.AddRange(bytes.AsSpan(6).ToArray()); if (input.Count > 4096) throw new InvalidDataException("BLE 认证消息过长");
            lastReceived = time; next++; if (next != total) return null;
            var message = new UTF8Encoding(false, true).GetString(input.ToArray()); Reset();
            if (!message.EndsWith('\n')) throw new InvalidDataException("BLE 认证消息未结束");
            return message.TrimEnd('\n', '\r');
        }
        catch { Reset(); throw; }
    }
}
