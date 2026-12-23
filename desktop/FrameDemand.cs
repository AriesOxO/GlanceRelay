namespace PulseDesk;

// 订阅随已认证的连接释放。旧浏览器逐秒轮询时，仅续期一个短暂的采集窗口。
internal sealed class FrameDemand
{
    private int viewers;
    private long pollUntil;
    public bool Active => Volatile.Read(ref viewers) > 0 || Environment.TickCount64 < Volatile.Read(ref pollUntil);
    public void Poll() => Volatile.Write(ref pollUntil, Environment.TickCount64 + 3000);
    public IDisposable Subscribe()
    {
        Interlocked.Increment(ref viewers);
        return new Subscription(this);
    }

    private sealed class Subscription(FrameDemand owner) : IDisposable
    {
        private int closed;
        public void Dispose()
        {
            if (Interlocked.Exchange(ref closed, 1) == 0) Interlocked.Decrement(ref owner.viewers);
        }
    }
}
