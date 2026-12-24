"""复用离线 ZIP 生成组合包，检查架构与资源一致性。"""
import hashlib
import shutil
from pathlib import Path
import struct
import sys
import zipfile

from archive import write_windows


def require(condition, message):
    if not condition:
        raise ValueError(message)


def build(version):
    root = Path(__file__).resolve().parents[1]
    output = root / "artifacts"
    prefix = "GlanceRelay-" + version
    bundle = output / (prefix + "-bundle.zip")
    apk = output / (prefix + ".apk")
    offline = output / (prefix + "-windows-x64.zip")
    lite = output / (prefix + "-windows-x64-lite.zip")
    runtime = output / "desktop-lite"
    require((runtime / "PulseDesk.exe").is_file() and not (runtime / "coreclr.dll").exists(), "轻量版发布目录有误")
    guide = (f"屏脉 GlanceRelay {version} · Windows x64。完整解压后运行安装并启动电脑端.cmd。\n"
             "Android 请安装通用 APK，组合包内已附带。首次配对可用局域网发现、电脑确认或扫码。\n"
             "游戏模式：点「游戏」跟随前台应用，全部设备离开游戏页后停止采集。查看 CPU 温度和功率请允许管理员授权。\n"
             "USB 直连：手机开启 USB 调试并授权可信电脑，在电脑配对页点击 USB 数据线直连，手机扫描专用二维码。"
             "无需网络共享，拔线后接回可恢复。完整步骤见 README.md 和 docs/development/使用说明.md。\n")
    write_windows(offline, root, output / "desktop", version, guide)
    with zipfile.ZipFile(offline) as source:
        names = source.namelist()
        require(all(not Path(name).is_absolute() and ".." not in Path(name).parts for name in names), "归档路径异常")
        require(source.testzip() is None and len(names) == len(set(names)), "离线包损坏或存在重名条目")
        for name in ["电脑端/PulseDesk.exe", "电脑端/coreclr.dll"]:
            data = source.read(name)
            offset = struct.unpack_from("<I", data, 60)[0]
            require(data[offset:offset+4] == b"PE\0\0" and struct.unpack_from("<H", data, offset+4)[0] == 0x8664,
                    "Windows 文件不属于 x64 架构")
        require(source.read("LICENSE.md").splitlines() == (root / "web/licenses/MIT.txt").read_bytes().splitlines(),
                "发行包和客户端 MIT 原文不一致")
        with zipfile.ZipFile(apk) as app:
            require(app.testzip() is None and {"AndroidManifest.xml", "classes.dex"} <= set(app.namelist()), "APK 不完整")
            require(not any(n.startswith("lib/") or n.endswith(".so") for n in app.namelist()), "发现原生库，需要重新核对安卓架构")
            for name in ["index.html", "style.css", "app.js", "game.js", "core.js", "features.js", "protection.js", "pairing.js",
                         "manifest.webmanifest", "sw.js", "icon.svg", "licenses/MIT.txt"]:
                expected = (root / "web" / name).read_bytes()
                require(source.read("电脑端/web/"+name) == app.read("assets/"+name) == expected,
                        "客户端资源不同步 " + name)
        require(not any(n.startswith(("web/", "mac/", "server/")) or n.endswith(".command") for n in names), "存在已停用的分发组件")
        for name in ["安装并启动电脑端.cmd", "drivers/PawnIO_setup.exe", "scripts/Install-Desktop.ps1"]:
            require(name in names, "缺少 " + name)
        require("电脑端/PresentationFramework.dll" not in names, "离线版意外包含 WPF")
        lite_guide = ("轻量版需要 x64 的 .NET 8 桌面运行时与 ASP.NET Core 8 运行时。"
                      "脚本使用 WinGet 补装缺少的运行时，也可选择轻量 EXE 或离线版。\n")
        write_windows(lite, root, runtime, version, lite_guide + guide)
        with zipfile.ZipFile(lite) as check:
            require(check.testzip() is None, "轻量版归档损坏")
            for name in ["电脑端/PulseDesk.exe", "电脑端/PulseDesk.runtimeconfig.json", "电脑端/LibreHardwareMonitorLib.dll",
                         "电脑端/InTheHand.Net.Bluetooth.dll", "电脑端/web/index.html", "电脑端/usb/adb.exe", "电脑端/usb/AdbWinApi.dll",
                         "电脑端/usb/AdbWinUsbApi.dll", "电脑端/usb/NOTICE.txt", "drivers/PawnIO_setup.exe", "安装并启动电脑端.cmd"]:
                require(name in check.namelist(), "轻量版缺少 " + name)
            for name in check.namelist():
                if name.startswith("电脑端/web/"):
                    require(check.read(name) == source.read(name), "轻量版资源不一致 " + name)
            runtime_files = {"coreclr.dll", "clrjit.dll", "system.private.corelib.dll", "mscordaccore.dll"}
            require(not any(Path(name).name.lower() in runtime_files for name in check.namelist()),
                    "轻量版意外包含 .NET 运行时")
            # BLE 的 Windows SDK 投影是应用依赖，独立检查预算，保留原主程序限制。
            ble_size = sum(item.compress_size for item in check.infolist() if item.filename.startswith("电脑端/ble/"))
            usb_size = sum(item.compress_size for item in check.infolist() if item.filename.startswith("电脑端/usb/"))
            main_size = lite.stat().st_size - ble_size - usb_size
            require(main_size < 10 * 1024 * 1024, "轻量版主程序与公共资源超过 10 MiB")
            require(ble_size < 8 * 1024 * 1024, "轻量版 BLE 依赖超过 8 MiB")
            require(usb_size < 4 * 1024 * 1024, "USB 工具与原始许可超过 4 MiB")
    # 复用已校验的压缩数据，组合包只追加已签名 APK。
    shutil.copyfile(offline, bundle)
    with zipfile.ZipFile(bundle, "a") as combined:
        combined.write(apk, apk.name)
    with zipfile.ZipFile(bundle) as combined:
        require(combined.namelist() == names + [apk.name] and combined.testzip() is None, "组合包内容异常")
        require(combined.read(apk.name) == apk.read_bytes(), "完整包与正式 APK 不一致")
    artifacts = [bundle, offline, lite]
    android = output / (prefix + "-android-universal.apk")
    android.write_bytes(apk.read_bytes())
    artifacts.append(android)
    with (output / (prefix + "-SHA256SUMS.txt")).open("w", encoding="utf8", newline="\n") as hashes:
        for path in artifacts:
            hashes.write(hashlib.sha256(path.read_bytes()).hexdigest() + "  " + path.name + "\n")
            print("已验证", path.name, path.stat().st_size, "字节")


if __name__ == "__main__":
    build(sys.argv[1])
