using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace PulseDesk;

internal static class RenderProcesses
{
    // Chromium 和 Electron 的 GPU 进程通常是同名子进程。只跟随前台进程的子进程，
    // 不把其他浏览器实例、启动器拉起的游戏或整个桌面的帧算到当前窗口。
    internal static int[] Find(int pid, string name)
    {
        using var snapshot = CreateToolhelp32Snapshot(2, 0);
        var entry = new Entry { Size = (uint)Marshal.SizeOf<Entry>() };
        var ids = new List<int> { pid };
        if (!snapshot.IsInvalid && Process32FirstW(snapshot, ref entry))
        {
            do
            {
                if (entry.Parent == pid && string.Equals(entry.Image, name + ".exe", StringComparison.OrdinalIgnoreCase))
                    ids.Add(entry.Id);
            } while (ids.Count < 8 && Process32NextW(snapshot, ref entry));
        }
        return ids.ToArray();
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Entry
    {
        public uint Size, Usage;
        public int Id;
        public nuint Heap;
        public uint Module, Threads;
        public int Parent, Priority;
        public uint Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Image;
    }

    [DllImport("kernel32.dll")] private static extern SafeFileHandle CreateToolhelp32Snapshot(uint flags, uint pid);
    [DllImport("kernel32.dll", ExactSpelling = true)] private static extern bool Process32FirstW(SafeFileHandle snapshot, ref Entry entry);
    [DllImport("kernel32.dll", ExactSpelling = true)] private static extern bool Process32NextW(SafeFileHandle snapshot, ref Entry entry);
}
