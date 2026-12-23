using System.ComponentModel;
using System.Runtime.InteropServices;

namespace PulseDesk;

// 仅订阅前台应用及其渲染子进程，统计提交帧率。
internal sealed class PresentTrace(int pid, Action<long, long> present, int[]? processes = null)
{
    private readonly int[] targets = processes ?? [pid];
    private static readonly Guid Kernel = new("802ec45a-1e99-4b83-9920-87c98277ba9d");
    private bool runtimePresent;
    // Event definitions: Microsoft-Windows-DXGI and Microsoft-Windows-D3D9
    // manifests (PresentMon/PresentData/ETW). DXGI also has an MPO variant.
    private static readonly Guid Dxgi = new("ca11c036-0102-4a2d-a6ad-f03cfed5d3c9");
    private static readonly Guid D3D9 = new("783aca0a-790e-4d7f-8451-aa850511c6b9");
    private readonly Dictionary<int, (ushort Id, long Chain, long Time)> starts = new();

    internal void Receive(in Record record)
    {
        if (record.Data == 0 || Array.IndexOf(targets, record.ProcessId) < 0) return;
        if (record.Provider == Kernel)
        {
            // 没有 DXGI/D3D9 提交的应用改用 PresentQueuePacket，避免把普通 GPU 工作算作帧。
            int size = (record.Flags & 0x20) != 0 ? 4 : 8;
            if (!runtimePresent && record.Id == 469 && record.Length >= size + 8)
                present(size == 4 ? (uint)Marshal.ReadInt32(record.Data) : Marshal.ReadInt64(record.Data), record.Timestamp);
            return;
        }
        bool dxgi = record.Provider == Dxgi;
        if (dxgi ? record.Id is not (42 or 43 or 55 or 56 or 178 or 179) :
            record.Provider != D3D9 || record.Id is not (1 or 2)) return;
        if (record.Id is 42 or 55 or 178 or 1)
        {
            runtimePresent = true;
            // The provider may be a 32-bit game on 64-bit Windows. The manifest
            // places flags after a win:Pointer. DXGI_PRESENT_TEST is only a probe.
            int pointerSize = (record.Flags & 0x20) != 0 ? 4 : 8;
            // IDXGISwapChain_Present 在指针与标志之间还包含 SyncInterval。
            int flagsOffset = pointerSize + (record.Id == 178 ? 4 : 0);
            if (record.Length < flagsOffset + 4 || (dxgi && (Marshal.ReadInt32(record.Data, flagsOffset) & 1) != 0))
            {
                starts.Remove(record.ThreadId);
                return;
            }
            if (starts.Count >= 256) starts.Clear();
            long chain = pointerSize == 4 ? (uint)Marshal.ReadInt32(record.Data) : Marshal.ReadInt64(record.Data);
            // 同一线程外层 178 包含内层 42 时，只统计内层提交一次。
            starts[record.ThreadId] = (record.Id, chain, record.Timestamp);
        }
        else if (starts.Remove(record.ThreadId, out var start) && record.Id == start.Id + 1 &&
                 record.Length >= 4 && Marshal.ReadInt32(record.Data) == 0)
        {
            present(start.Chain, start.Time);
        }
    }

    public void Run(CancellationToken cancellation)
    {
        if (!Environment.Is64BitProcess) throw new PlatformNotSupportedException();
        var name = $"GlanceRelay.Present.{Environment.ProcessId}";
        var properties = Properties.Create();
        Check(StartTraceW(out var trace, name, ref properties));
        ulong consumer = ulong.MaxValue;
        EventCallback callback = Receive;
        nint loggerName = 0;
        try
        {
            Enable(trace, Dxgi);
            Enable(trace, D3D9);
            try { Enable(trace, Kernel); }
            catch (Win32Exception ex) { Log.Write("内核帧率补充采集不可用：" + ex.NativeErrorCode); }
            loggerName = Marshal.StringToHGlobalUni(name);
            var file = new LogFile {
                LoggerName = loggerName,
                Mode = 0x10000100 | 0x1000, // EVENT_RECORD | REAL_TIME | RAW_TIMESTAMP (QPC)
                Callback = Marshal.GetFunctionPointerForDelegate(callback)
            };
            consumer = OpenTraceW(ref file);
            if (consumer == ulong.MaxValue) throw new Win32Exception(Marshal.GetLastWin32Error());
            // CloseTrace wakes the blocking ProcessTrace call on cancellation.
            using var registration = cancellation.Register(CloseConsumer);
            if (!cancellation.IsCancellationRequested)
            {
                var handle = consumer;
                var result = ProcessTrace(ref handle, 1, 0, 0);
                if (!cancellation.IsCancellationRequested) throw new Win32Exception((int)result);
            }
        }
        finally
        {
            CloseConsumer();
            properties = Properties.Create();
            ControlTraceW(trace, null, ref properties, 1); // EVENT_TRACE_CONTROL_STOP
            Marshal.FreeHGlobal(loggerName);
            GC.KeepAlive(callback);
        }

        void CloseConsumer()
        {
            var handle = Interlocked.Exchange(ref consumer, ulong.MaxValue);
            if (handle != ulong.MaxValue) CloseTrace(handle);
        }
    }

    private void Enable(ulong trace, Guid provider)
    {
        // 部分游戏仅产生 Logging 通道的 178/179。按事件编号过滤，避免订阅其他接口调用。
        const ulong events = 2, logging = 0x4000000000000000;
        short[] ids = provider == Dxgi ? [42, 43, 55, 56, 178, 179] : provider == Kernel ? [469] : [1, 2];
        int filterSize = Marshal.SizeOf<Filter>();
        int idSize = 4 + ids.Length * sizeof(short);
        int processSize = targets.Length * sizeof(int);
        var descriptor = Marshal.AllocHGlobal(2 * filterSize + processSize + idSize);
        var process = descriptor + 2 * filterSize;
        var eventIds = process + processSize;
        try
        {
            Marshal.Copy(targets, 0, process, targets.Length);
            Marshal.StructureToPtr(new Filter { Data = process, Size = (uint)processSize, Type = 0x80000004 }, descriptor, false);
            // EVENT_FILTER_EVENT_ID 的头部依次为 FilterIn、Reserved 和 Count。
            Marshal.WriteInt16(eventIds, 1);
            Marshal.WriteInt16(eventIds, 2, (short)ids.Length);
            Marshal.Copy(ids, 0, eventIds + 4, ids.Length);
            Marshal.StructureToPtr(new Filter { Data = eventIds, Size = (uint)idSize, Type = 0x80000200 }, descriptor + filterSize, false);
            var parameters = new Parameters { Version = 2, Filters = descriptor, Count = 2 };
            var keywords = provider == Dxgi ? events | logging : provider == Kernel ? 0x8000000UL : events;
            Check(EnableTraceEx2(trace, ref provider, 1, 5, keywords, 0, 1000, ref parameters));
        }
        finally { Marshal.FreeHGlobal(descriptor); }
    }

    private static void Check(uint error) { if (error != 0) throw new Win32Exception((int)error); }

    // Only fields used by this consumer, at Windows SDK x64 offsets.
    // evntrace.h: EVENT_TRACE_PROPERTIES followed by storage for LoggerName.
    [StructLayout(LayoutKind.Explicit, Size = 120 + 256)]
    private struct Properties
    {
        [FieldOffset(0)] public int Size;
        [FieldOffset(40)] public uint Clock;
        [FieldOffset(44)] public uint Flags;
        [FieldOffset(48)] public uint BufferKb;
        [FieldOffset(64)] public uint Mode;
        [FieldOffset(68)] public uint FlushSeconds;
        [FieldOffset(116)] public uint LoggerOffset;
        public static Properties Create() => new() {
            Size = Marshal.SizeOf<Properties>(), Clock = 1, Flags = 0x20000, LoggerOffset = 120,
            BufferKb = 16, FlushSeconds = 1, Mode = 0x10000100 // REAL_TIME | NO_PER_PROCESSOR_BUFFERING
        };
    }

    // EVENT_TRACE_LOGFILEW: prefix (32), EVENT_TRACE (88), TRACE_LOGFILE_HEADER
    // (280), buffer callback and counters (8 + 12), then 8-byte alignment.
    [StructLayout(LayoutKind.Explicit, Size = 448)]
    private struct LogFile
    {
        [FieldOffset(8)] public nint LoggerName;
        [FieldOffset(28)] public uint Mode;
        [FieldOffset(424)] public nint Callback;
    }

    // EVENT_RECORD (evntcons.h).
    [StructLayout(LayoutKind.Explicit, Size = 112)]
    internal struct Record
    {
        [FieldOffset(4)] public ushort Flags;
        [FieldOffset(8)] public int ThreadId;
        [FieldOffset(12)] public int ProcessId;
        [FieldOffset(16)] public long Timestamp;
        [FieldOffset(24)] public Guid Provider;
        [FieldOffset(40)] public ushort Id;
        [FieldOffset(86)] public ushort Length;
        [FieldOffset(96)] public nint Data;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Filter { public nint Data; public uint Size, Type; }
    [StructLayout(LayoutKind.Sequential)]
    private struct Parameters { public uint Version, Property, Flags; public Guid Source; public nint Filters; public uint Count; }
    private delegate void EventCallback(in Record record);

    [DllImport("advapi32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
    private static extern uint StartTraceW(out ulong trace, string name, ref Properties properties);
    [DllImport("advapi32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
    private static extern uint ControlTraceW(ulong trace, string? name, ref Properties properties, uint control);
    [DllImport("advapi32.dll")]
    private static extern uint EnableTraceEx2(ulong trace, ref Guid provider, uint control, byte level,
        ulong any, ulong all, uint timeout, ref Parameters parameters);
    [DllImport("advapi32.dll", ExactSpelling = true, SetLastError = true)]
    private static extern ulong OpenTraceW(ref LogFile file);
    [DllImport("advapi32.dll")]
    private static extern uint ProcessTrace(ref ulong trace, uint count, nint start, nint end);
    [DllImport("advapi32.dll")]
    private static extern uint CloseTrace(ulong trace);
}
