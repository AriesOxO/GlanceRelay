using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Web.Script.Serialization;

internal static class ShortcutShellProperties
{
    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLink { }
    [StructLayout(LayoutKind.Sequential)]
    private struct PropertyKey { public Guid Format; public uint Id; }
    [StructLayout(LayoutKind.Explicit, Size = 24)]
    private struct PropVariant
    {
        [FieldOffset(0)] public ushort Type;
        [FieldOffset(8)] public IntPtr Value;
    }
    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface PropertyStore
    {
        void GetCount(out uint count);
        void GetAt(uint index, out PropertyKey key);
        void GetValue(ref PropertyKey key, out PropVariant value);
        void SetValue(ref PropertyKey key, ref PropVariant value);
        void Commit();
    }
    [DllImport("ole32.dll")]
    private static extern int PropVariantClear(ref PropVariant value);
    private static string Read(PropertyStore store, uint id)
    {
        var key = new PropertyKey { Format = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), Id = id };
        PropVariant value; store.GetValue(ref key, out value);
        try { return value.Type == 31 ? Marshal.PtrToStringUni(value.Value) : value.Type == 8 ? Marshal.PtrToStringBSTR(value.Value) : null; }
        finally { PropVariantClear(ref value); }
    }
    [STAThread]
    private static int Main(string[] args)
    {
        object link = new ShellLink();
        try
        {
            ((IPersistFile)link).Load(args[0], 0);
            var store = (PropertyStore)link;
            string command = Read(store, 37);
            string appId = Read(store, 5);
            File.WriteAllText(args[1], new JavaScriptSerializer().Serialize(new { appId = appId, uninstallCommand = command }));
            if (args.Length > 2 && command != args[2]) throw new InvalidDataException("实际快捷方式未写入正确的 Windows 卸载命令。");
            if (appId != "AriesOxO.GlanceRelay") throw new InvalidDataException("实际快捷方式缺少稳定的 Windows 应用标识。");
            return 0;
        }
        catch (Exception error) { Console.Error.WriteLine("快捷方式验证失败：" + error.Message); return 1; }
        finally { Marshal.FinalReleaseComObject(link); }
    }
}
