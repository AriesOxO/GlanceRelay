using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class ApplicationUninstaller
{
    [STAThread]
    private static int Main()
    {
        try
        {
            var metadata = new JavaScriptSerializer().Deserialize<Dictionary<string, string>>(
                File.ReadAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Uninstall.json")));
            Guid code;
            if (!Guid.TryParse(metadata["productCode"], out code)) throw new InvalidDataException("卸载登记信息无效，请使用 Windows 设置卸载程序。");
            if (MessageBox.Show("是否卸载 " + metadata["name"] + "？\n\n将移除程序文件和开始菜单入口。配对配置、共享运行时及 PawnIO 驱动将保留。",
                "卸载屏脉 GlanceRelay", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return 1602;
            string productCode = code.ToString("B").ToUpperInvariant();
            string executable = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "msiexec.exe");
            string arguments = "/x " + productCode;
            // EXE 安装使用原来的 Burn 卸载器，确保关联 MSI 和 EXE 登记一起移除。
            using (var product = Registry.LocalMachine.OpenSubKey(@"Software\AriesOxO\GlanceRelay\Products\" + productCode))
            {
                Guid bundleCode;
                if (product != null && Guid.TryParse(product.GetValue("BundleId") as string, out bundleCode))
                using (var bundle = Registry.LocalMachine.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + bundleCode.ToString("B").ToUpperInvariant()))
                {
                    if (bundle != null)
                    {
                        var match = Regex.Match(bundle.GetValue("UninstallString") as string ?? "", "^\"([^\"]+)\"");
                        string cache = Path.GetFullPath(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Package Cache")) + Path.DirectorySeparatorChar;
                        if (match.Success && Path.GetFullPath(match.Groups[1].Value).StartsWith(cache, StringComparison.OrdinalIgnoreCase)
                            && File.Exists(match.Groups[1].Value) && string.Equals(bundle.GetValue("Publisher") as string, "AriesOxO", StringComparison.Ordinal))
                        { executable = match.Groups[1].Value; arguments = "/burn.clean.room /uninstall"; }
                    }
                }
            }
            // 交给系统卸载向导并退出，使卸载程序本身不会锁住安装目录。
            Process.Start(new ProcessStartInfo(executable, arguments) { UseShellExecute = true, Verb = "runas", WindowStyle = ProcessWindowStyle.Normal });
            return 0;
        }
        catch (Exception error) { MessageBox.Show("无法启动卸载：" + error.Message + "\n可在 Windows 设置 → 应用 → 已安装的应用中卸载屏脉。",
            "屏脉 GlanceRelay", MessageBoxButtons.OK, MessageBoxIcon.Error); return 1; }
    }
}
