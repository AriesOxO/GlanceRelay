using System.ComponentModel;
using System.Runtime.InteropServices;

namespace PulseDesk;

// Windows x64 ETW consumer. Only the selected PID is enabled. A successful
// Present measures application submissions, not frames scanned out by the GPU.
internal sealed class PresentTrace(int pid, Action<long, long> present)
{
    // Event definitions: Microsoft-Windows-DXGI and Microsoft-Windows-D3D9
    // manifests (PresentMon/PresentData/ETW). DXGI also has an MPO variant.
    private static readonly Guid Dxgi = new("ca11c036-0102-4a2d-a6ad-f03cfed5d3c9");
    private static readonly Guid D3D9 = new("783aca0a-790e-4d7f-8451-aa850511c6b9");
    private readonly Dictionary<int, (ushort Id, long Chain, long Time)> starts = new();

    private void Receive(in Record record)
    {
        if (record.ProcessId != pid || record.Data == 0) return;
        bool dxgi = record.Provider == Dxgi;
        if (dxgi ? record.Id is not (42 or 43 or 55 or 56) :
            record.Provider != D3D9 || record.Id is not (1 or 2)) return;
        if (record.Id is 42 or 55 or 1)
        {
            // The provider may be a 32-bit game on 64-bit Windows. The manifest
            // places flags after a win:Pointer. DXGI_PRESENT_TEST is only a probe.
            int pointerSize = (record.Flags & 0x20) != 0 ? 4 : 8;
            if (record.Length < pointerSize + 4 || (dxgi && (Marshal.ReadInt32(record.Data, pointerSize) & 1) != 0))
            {
                starts.Remove(record.ThreadId);
                return;
            }
            if (starts.Count >= 256) starts.Clear();
            long chain = pointerSize == 4 ? (uint)Marshal.ReadInt32(record.Data) : Marshal.ReadInt64(record.Data);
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
        var process = Marshal.AllocHGlobal(sizeof(int));
        var descriptor = Marshal.AllocHGlobal(Marshal.SizeOf<Filter>());
        try
        {
            Marshal.WriteInt32(process, pid);
            Marshal.StructureToPtr(new Filter { Data = process, Size = sizeof(int), Type = 0x80000004 }, descriptor, false);
            var parameters = new Parameters { Version = 2, Filters = descriptor, Count = 1 };
            Check(EnableTraceEx2(trace, ref provider, 1, 5, 2, 0, 1000, ref parameters));
        }
        finally { Marshal.FreeHGlobal(descriptor); Marshal.FreeHGlobal(process); }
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
    private struct Record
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
