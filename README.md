# 屏脉 GlanceRelay

[![双端构建](https://github.com/AriesOxO/GlanceRelay/actions/workflows/build.yml/badge.svg)](https://github.com/AriesOxO/GlanceRelay/actions/workflows/build.yml)

主分支推送、版本标签、拉取请求及手动运行会触发自动构建。进入成功的工作流运行页面，在产物区下载测试包，保留 14 天。每次云端构建使用独立的临时安卓签名，不能覆盖其他签名的安装版本。日常使用请保留原签名，避免卸载丢失配对。

用闲置手机实时查看电脑温度、负载和功耗。Windows 与 Android 已实机验证。后续平台计划见[路线图](ROADMAP.md)。局域网 Wi-Fi 和蓝牙均可传输真实数据，支持自动重连、过期数据提示、横屏常亮、实时曲线、主题和应用内亮度调整。

## 从源码开始

在 Windows x64 上准备 PowerShell 7、JDK 21（设置 `JAVA_HOME`）和 Python 3.10+。在仓库根目录依次运行以下命令。

```powershell
./scripts/Prepare-Tools.ps1
./scripts/Build-All.ps1
```

生成的 `artifacts/GlanceRelay-1.1.0-bundle.zip` 包含电脑端和安卓安装包。只调试 Windows 端时，完成电脑端构建即可运行 `./scripts/Start-Desktop.ps1`。详见[构建与运行](docs/development/构建与运行.md)。

## 按平台下载

完整包和以下分包都生成在 artifacts 目录，文件名以 GlanceRelay 和版本号开头。用同目录 SHA256SUMS.txt 核对下载内容。

| 文件后缀 | 运行方式 | 已验证范围 |
| --- | --- | --- |
| windows-x64.zip | Windows x64 自包含服务端，支持局域网和蓝牙 | Intel 实机，AMD x64 使用同一包，传感器待实测。无 Windows ARM64 或 x86 原生包 |
| android-universal.apk | Android 8+，无按 ABI 分发的原生库 | 小米 8 实机。其他 ARM 和 x86 设备还取决于系统、WebView 与硬件能力 |

电脑与手机无需相同的处理器架构。不同平台使用同一数据协议，支持的指标由实际采集能力决定。Windows 本机面板只允许本机访问。

## 直接使用

1. 解压发行包，双击 `安装并启动电脑端.cmd`。流程会检测并安装官方签名 PawnIO，以管理员身份启动采集端；已安装驱动时跳过。电脑无需安装 .NET。
2. 在 Android 8.0 及以上手机安装 `GlanceRelay-1.1.0.apk`。
3. 从电脑托盘菜单打开监控与配对面板，用手机应用扫描面板上的二维码。也可复制完整配对信息，在手机设置中粘贴。
4. 默认自动模式优先连接局域网 Wi-Fi。Wi-Fi 不可达时尝试蓝牙；Wi-Fi 恢复后定期回切。可选择仅 Wi-Fi 或仅蓝牙。



## 功能

- CPU 使用率、温度、频率、功耗；GPU 使用率、温度、频率、功耗、显存；物理内存使用情况。
- 网络上传与下载速率、磁盘容量、按 CPU 排序的前五个进程、可用风扇转速。
- 每秒采集，保留五分钟内存历史，仪表盘展示最近一分钟曲线；重复和乱序数据不会混入历史。
- 手机前台全屏常亮，切到后台停止连接；深色、纯黑、浅色主题，三种强调色和轻微画面移动。
- 点击卡片翻转查看硬件与进程详情；六个位置可以切换卡片，显示状态与每张卡片的字体大小独立保存。
- OLED 保护包括整个界面的像素移动、空闲变暗和纯黑屏保，轻触恢复。锁屏不显示应用；软件保护不能消除硬件烧屏风险。
- 自动识别服务端系统、Intel / AMD 处理器和 Android / Windows 本机面板；指标按实际服务端能力呈现。
- 电脑托盘、可选登录自启动、本地日志；无账户、无云端服务、无性能数据上传。
- Wi-Fi 使用 HTTPS 和证书固定；蓝牙使用随机挑战、双向密钥认证和 AES-GCM 加密。配对信息在手机 Android Keystore 中加密保存。

硬件不支持或权限不足的指标显示「—」。CPU 温度可能需要以管理员身份运行采集端及可用的硬件访问驱动。Windows 性能计数器提供的备用 CPU 频率是有效频率估算，不能代表每个核心的瞬时频率。

## 更新与兼容

为保留现有配对，沿用 Android 包名 `cn.pulsedesk.monitor`、电脑端程序名 `PulseDesk.exe`、配置目录和连接协议。自行构建时请妥善备份本地签名材料，使用同一签名才能覆盖安装。

## 连接问题

- Wi-Fi：设备须在可互通的局域网；电脑 HTTPS 端口为 TCP 47631，自动发现为 UDP 47632。本机面板仅监听 `127.0.0.1:47630`。
- 如防火墙阻止访问，可在管理员 PowerShell 中运行 `scripts/Allow-Lan.ps1`，只允许专用网络的本地子网。
- 蓝牙：电脑与手机的蓝牙须开启。配对二维码包含电脑蓝牙地址；蓝牙开启后重新扫码可更新地址。应用级认证不依赖手动系统配对。
- 更换电脑网卡或 IP 后，在手机连接设置中修改地址；更换电脑身份或证书后重新扫码。
- 配对二维码和复制的信息包含私密密钥，只在自己的设备之间传递，不提交到仓库或公开分享。

电脑配置、证书和日志位于 `%LOCALAPPDATA%/PulseDesk/`。关闭应用不会删除配对信息。

## 验证

```powershell
node tests/core.test.cjs
node tests/platform.test.cjs
./.tools/dotnet/dotnet.exe run --project tests/SelfTests.csproj -c Release
```

实际设备、断线恢复和运行限制见 [测试报告](docs/testing/验证报告.md)。架构与协议见 [文档索引](docs/README.md)，依赖许可证见 [第三方组件说明](THIRD_PARTY_NOTICES.md)。

## 参与开发

见[贡献指南](CONTRIBUTING.md)和[许可说明](LICENSE.md)。
