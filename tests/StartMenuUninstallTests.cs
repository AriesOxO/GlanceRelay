using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading;
using System.Runtime.InteropServices;
using System.Windows.Automation;
using System.Windows.Forms;

internal static class StartMenuUninstallTests
{
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint id);
    [DllImport("user32.dll")] private static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] private static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
    [DllImport("user32.dll")] private static extern bool GetCursorPos(out Point point);
    [StructLayout(LayoutKind.Sequential)]
    private struct WindowBounds { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out WindowBounds bounds);
    private static WindowBounds NativeBounds;
    private static void CaptureNative(string path)
    {
        int width = NativeBounds.Right - NativeBounds.Left, height = NativeBounds.Bottom - NativeBounds.Top;
        if (width <= 0 || height <= 0) throw new Exception("开始菜单窗口尺寸不可用。");
        using (var bitmap = new Bitmap(width, height))
        using (var graphics = Graphics.FromImage(bitmap))
        { graphics.CopyFromScreen(NativeBounds.Left, NativeBounds.Top, 0, 0, bitmap.Size); bitmap.Save(path); }
    }
    private static AutomationElement[] ShellWindows()
    {
        int[] ids = Process.GetProcesses().Where(p => p.ProcessName == "SearchHost" || p.ProcessName == "StartMenuExperienceHost")
            .Select(p => p.Id).ToArray();
        var windows = AutomationElement.RootElement.FindAll(TreeScope.Children, Condition.TrueCondition).Cast<AutomationElement>()
            .Where(e => ids.Contains(e.Current.ProcessId)).ToList();
        IntPtr foreground = GetForegroundWindow(); uint id; GetWindowThreadProcessId(foreground, out id);
        if (foreground != IntPtr.Zero && ids.Contains((int)id)) windows.Add(AutomationElement.FromHandle(foreground));
        return windows.ToArray();
    }
    private static AutomationElement[] Controls()
    {
        return ShellWindows().SelectMany(w => w.FindAll(TreeScope.Descendants, Condition.TrueCondition).Cast<AutomationElement>()).ToArray();
    }
    [STAThread]
    private static int Main(string[] args)
    {
        Point previous; GetCursorPos(out previous);
        try
        {
            SendKeys.SendWait("^{ESC}"); Thread.Sleep(900);
            uint foregroundId; GetWindowThreadProcessId(GetForegroundWindow(), out foregroundId);
            string foregroundName = Process.GetProcessById((int)foregroundId).ProcessName;
            Console.WriteLine("开始菜单前台进程：" + foregroundName);
            if (foregroundName != "StartMenuExperienceHost" && foregroundName != "SearchHost" && foregroundName != "explorer")
                throw new Exception("开始菜单未获得前台焦点，已停止键盘输入。");
            SendKeys.SendWait("屏脉 GlanceRelay"); Thread.Sleep(1800);
            IntPtr searchWindow = GetForegroundWindow(); uint searchId; GetWindowThreadProcessId(searchWindow, out searchId);
            if (Process.GetProcessById((int)searchId).ProcessName != "SearchHost" || !GetWindowRect(searchWindow, out NativeBounds))
                throw new Exception("搜索界面不在前台，已停止菜单操作。");
            CaptureNative(Path.Combine(args[0], "start-menu-search.png"));
            Console.WriteLine("可检查的系统窗口数：" + ShellWindows().Length);
            var initial = ShellWindows().FirstOrDefault(w => !w.Current.IsOffscreen);
            if (initial != null)
            {
                var initialBounds = initial.Current.BoundingRectangle;
                if (initialBounds.Width > 0 && initialBounds.Height > 0)
                using (var bitmap = new Bitmap((int)initialBounds.Width, (int)initialBounds.Height))
                using (var graphics = Graphics.FromImage(bitmap))
                { graphics.CopyFromScreen((int)initialBounds.Left, (int)initialBounds.Top, 0, 0, bitmap.Size); bitmap.Save(Path.Combine(args[0], "start-menu-search.png")); }
            }
            AutomationElement application = null;
            for (int attempt = 0; attempt < 3; attempt++)
            {
                application = Controls().FirstOrDefault(e => e.Current.Name.Replace(" ", "").Contains("屏脉GlanceRelay") && !e.Current.IsOffscreen);
                if (application != null) break;
                Thread.Sleep(300);
            }
            if (application != null)
            {
                Console.WriteLine("实际系统应用项：" + application.Current.Name);
                var rectangle = application.Current.BoundingRectangle;
                SetCursorPos((int)(rectangle.Left + rectangle.Width / 2), (int)(rectangle.Top + rectangle.Height / 2));
            }
            else
            {
                // 搜索准确的应用名后，在最佳匹配首项打开菜单；截图供视觉核对。
                SetCursorPos(NativeBounds.Left + (int)((NativeBounds.Right - NativeBounds.Left) * 0.18),
                    NativeBounds.Top + (int)((NativeBounds.Bottom - NativeBounds.Top) * 0.215));
                Console.WriteLine("开始菜单搜索使用网页呈现，改为保存最佳匹配首项的右键菜单截图。");
            }
            mouse_event(0x0008, 0, 0, 0, UIntPtr.Zero); mouse_event(0x0010, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(900);
            var controls = Controls();
            var uninstall = controls.FirstOrDefault(e => !e.Current.IsOffscreen && e.Current.IsEnabled &&
                (e.Current.Name.Contains("卸载") || e.Current.Name.IndexOf("uninstall", StringComparison.OrdinalIgnoreCase) >= 0));
            foreach (var item in controls.Where(e => !e.Current.IsOffscreen && (e.Current.ControlType == ControlType.MenuItem || e.Current.Name.Contains("卸载"))))
                Console.WriteLine("系统菜单项：" + item.Current.Name);
            CaptureNative(Path.Combine(args[0], "start-menu-uninstall.png"));
            Console.WriteLine(uninstall != null ? "通过：Windows 实际开始菜单界面提供可用的卸载项；未执行卸载或启动服务端。" :
                "已保存实际菜单截图，UI Automation 无法读取菜单文字，需进行视觉核对；未执行卸载或启动服务端。");
            return 0;
        }
        catch (Exception error) { Console.Error.WriteLine("系统菜单验证失败：" + error.Message); return 1; }
        finally { SendKeys.SendWait("{ESC}{ESC}"); SetCursorPos(previous.X, previous.Y); }
    }
}
