"""从本次完整包生成可单独下载的组件，并检查架构与资源一致性。"""
import hashlib
from copy import copy
from pathlib import Path
import struct
import sys
import zipfile


def require(condition, message):
    if not condition:
        raise ValueError(message)


def build(version):
    root = Path(__file__).resolve().parents[1]
    output = root / "artifacts"
    prefix = "GlanceRelay-" + version
    bundle = output / (prefix + "-bundle.zip")
    apk = output / (prefix + ".apk")
    artifacts = [bundle]
    with zipfile.ZipFile(bundle) as source:
        names = source.namelist()
        require(source.testzip() is None and len(names) == len(set(names)), "完整包损坏或存在重名条目")
        for name in names:
            path = Path(name)
            require(not path.is_absolute() and ".." not in path.parts, "归档路径异常")
            require(path.name.lower() not in {"config.json", "signing-password", "local.properties", ".env"} and
                    path.suffix.lower() not in {".keystore", ".jks", ".pfx", ".pem", ".key", ".pyc"} and
                    not set(path.parts).intersection({".tools", "__pycache__", ".git"}), "发现本地文件 " + name)
        for name in ["电脑端/PulseDesk.exe", "电脑端/coreclr.dll"]:
            data = source.read(name)
            offset = struct.unpack_from("<I", data, 60)[0]
            require(data[offset:offset+4] == b"PE\0\0" and struct.unpack_from("<H", data, offset+4)[0] == 0x8664,
                    "Windows 文件不属于 x64 架构")
        require(source.read(apk.name) == apk.read_bytes(), "完整包与正式 APK 不一致")
        with zipfile.ZipFile(apk) as app:
            require(app.testzip() is None and {"AndroidManifest.xml", "classes.dex"} <= set(app.namelist()), "APK 不完整")
            require(not any(n.startswith("lib/") or n.endswith(".so") for n in app.namelist()), "发现原生库，需要重新核对安卓架构")
            for name in ["index.html", "style.css", "app.js", "core.js", "features.js", "protection.js",
                         "manifest.webmanifest", "sw.js", "icon.svg"]:
                expected = (root / "web" / name).read_bytes()
                require(source.read("电脑端/web/"+name) == app.read("assets/"+name) == expected,
                        "客户端资源不同步 " + name)
        require(not any(n.startswith(("web/", "mac/", "server/")) or n.endswith(".command") for n in names), "存在已停用的分发组件")
        for name in ["安装并启动电脑端.cmd", "drivers/PawnIO_setup.exe", "scripts/Install-Desktop.ps1"]:
            require(name in names, "缺少 " + name)
        common = ("ROADMAP.md", "licenses/", "docs/", "README.md", "CONTRIBUTING.md", "LICENSE.md", "THIRD_PARTY_NOTICES.md")
        groups = {
            "windows-x64": (("电脑端/", "drivers/", "scripts/", "安装并启动电脑端.cmd"), "解压整个目录，运行安装并启动电脑端.cmd。仅适用于 Windows x64。"),
        }
        for target, (paths, guide) in groups.items():
            dest = output / (prefix + "-" + target + ".zip")
            with zipfile.ZipFile(dest, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                archive.writestr("使用说明.txt", guide + "\n")
                for name in names:
                    if name.startswith(paths + common):
                        archive.writestr(copy(source.getinfo(name)), source.read(name))
            with zipfile.ZipFile(dest) as check:
                require(check.testzip() is None, "Windows 分包损坏")
            artifacts.append(dest)
    android = output / (prefix + "-android-universal.apk")
    android.write_bytes(apk.read_bytes())
    artifacts.append(android)
    with (output / (prefix + "-SHA256SUMS.txt")).open("w", encoding="utf8", newline="\n") as hashes:
        for path in artifacts:
            hashes.write(hashlib.sha256(path.read_bytes()).hexdigest() + "  " + path.name + "\n")
            print("已验证", path.name, path.stat().st_size, "字节")


if __name__ == "__main__":
    build(sys.argv[1])
