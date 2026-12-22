# 屏脉 GlanceRelay · 用闲置安卓手机监控电脑

[English](README.en.md)

把旧手机横放在显示器旁，游戏、渲染或编译时，随时查看电脑性能及网络速率。Windows 采集硬件数据，Android 更新仪表盘，支持局域网、蓝牙和 USB 数据线直连。macOS 提供 Intel 与 Apple Silicon 服务端。无需注册账号。

**[下载最新版本](https://github.com/AriesOxO/GlanceRelay/releases/latest)** · [首次配对](#首次配对) · [连接排查](#连接问题) · [从源码开始](#从源码开始) · [路线图](ROADMAP.md)

![屏脉 Android 横屏仪表盘，显示处理器、显卡、内存、网络吞吐、磁盘容量和活跃进程](dashboard.png)

[![全平台构建](https://github.com/AriesOxO/GlanceRelay/actions/workflows/build.yml/badge.svg)](https://github.com/AriesOxO/GlanceRelay/actions/workflows/build.yml) [![许可](https://img.shields.io/badge/license-MIT-blue)](LICENSE.md) [![LINUX DO 社区](https://img.shields.io/badge/社区-LINUX%20DO-orange)](https://linux.do/)

## 首次配对

1. **电脑端**　下载 [Windows x64 轻量安装包](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-windows-x64-lite.exe)，选择安装位置。缺少 .NET 8 时，确认下载并安装依赖，复检通过后点击“继续安装”。从开始菜单打开屏脉，按提示完成 PawnIO 驱动检查。
2. **手机端**　在 Android 8.0 或更高版本安装 [手机 APK](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-android-universal.apk)。让手机和电脑接入同一局域网，电脑可以使用网线。
3. **申请连接或扫码**　在手机点“发现附近电脑”，选择电脑并申请连接；电脑收到提示后，核对两端申请码并点击“同意连接”。也可以在电脑托盘选择“配对手机”，放大二维码后用手机扫码快速连接。无法扫码时，可通过可信渠道传递“复制配对信息”，在手机“设置 → 连接电脑 → 连接其他电脑与高级设置”粘贴并保存。请勿公开二维码或配对信息。
4. **确认连接**　看到已连接状态和持续刷新的曲线后，横放手机。在“设置 → 卡片”选择关注的指标，在“护屏”中调整长时间显示选项。个别传感器显示“—”时，先检查硬件支持和采集端权限。
5. **切换蓝牙**　自动模式优先使用 Wi-Fi，局域网不可达时尝试蓝牙，网络恢复后定期尝试切回。只想用蓝牙时，打开两端蓝牙，允许手机访问附近设备，在“设置 → 连接”选择“仅蓝牙”，点击“查找蓝牙服务端”，列表只显示提供屏脉专用蓝牙服务的电脑，选择目标电脑并保存。Mac 首次扫描需保持系统蓝牙设置打开。

## USB 数据线直连

1. 在 Android 手机开启 USB 调试，用支持数据传输的数据线连接电脑，并在手机授权这台电脑。
2. 打开电脑端“配对手机”，点击“USB 数据线直连”。Windows 安装包已包含所需工具；电脑会检查 USB 手机并建立隧道。
3. 用 Android 版屏脉扫描 USB 专用二维码。手机自动切换 USB 模式，显示“USB 数据线 · 已连接”，数据直接经过数据线传输，不需要网络共享。
4. 拔线后会提示中断，接回已授权手机后自动恢复。需要切换连接方式时，在手机设置中选择自动、Wi-Fi 或蓝牙。

USB 模式保留配对密钥、电脑身份和证书校验。未授权、连接多台 USB 手机或数据端口被其他工具占用时，电脑会提示原因。首次连接需要 Windows 已安装手机对应的 USB 驱动。macOS 使用此通道需提供自己的 ADB 工具。

## 按平台下载

v1.5.1 起，Windows、macOS 和 Android 的更新提示会显示目标版本的更新说明。

v1.5.0 新增[游戏模式](docs/discuss/游戏模式.md)，可查看实时帧率、帧间隔峰值和网络质量。Mac 默认跟随前台应用，Windows 可在托盘「服务选项 → 游戏帧率」中启用。支持手动切换，保留系统卡片布局。

微信小程序正在开发中。

所有端统一版本 **v1.5.1**。macOS：[Apple Silicon / M 系列安装包](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-macos-arm64.pkg) · [Intel x64 安装包](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-macos-x64.pkg) · [SHA-256](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-SHA256SUMS.txt)。安装后打开应用，通过菜单栏配对现有 Android 客户端。

以下链接对应 v1.5.1。只需选择一种对应平台的电脑端安装包和一个 APK，也可以下载[Windows 与 Android 组合包](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-bundle.zip)。下载后可用 PowerShell 的 `Get-FileHash` 对照 [SHA-256 清单](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-SHA256SUMS.txt)。

| 格式 | 联网轻量版 | 离线完整版 | 适用场景 |
| --- | --- | --- | --- |
| EXE | [windows-x64-lite.exe](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-windows-x64-lite.exe) | [windows-x64.exe](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-windows-x64.exe) | 点击“安装位置”选择程序目录，再开始安装；缺少依赖时先请求下载安装确认 |
| MSI | [windows-x64-lite.msi](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-windows-x64-lite.msi) | [windows-x64.msi](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-windows-x64.msi) | 提供目录选择和最终确认页；轻量版先展示缺失依赖，由用户确认后补装 |
| ZIP | [windows-x64-lite.zip](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-windows-x64-lite.zip) | [windows-x64.zip](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-windows-x64.zip) | 解压运行，轻量版的一键脚本使用 WinGet 交互补装并复检 |
| APK | [android-universal.apk](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-android-universal.apk) | 同一文件 | Android 8.0 及以上 |

ZIP 用户请完整解压后双击 `安装并启动电脑端.cmd`。缺少 WinGet 时建议选择离线版。

Windows 目前仅发行 x64。轻量版依赖 .NET 8 桌面运行时和 ASP.NET Core 8 运行时，已具备时跳过。EXE 和 MSI 安装后从开始菜单打开「屏脉 GlanceRelay」，首次启动时检测 PawnIO。更换安装形式或同版本切换轻量与离线版前，请先退出托盘并卸载原安装版。卸载应用不会移除共享运行时和驱动。

轻量 EXE 和 MSI 共用环境准备窗口。首次进入只检查环境和读取微软最新兼容 .NET 8 稳定版本清单，展示缺失项、版本和 Windows x64 下载地址，不会直接下载安装。点击“下载并安装依赖”确认后才下载、校验 SHA-512 并请求 Windows 管理员授权。失败时保留原因、下载地址和[微软官方页面](https://dotnet.microsoft.com/zh-cn/download/dotnet/8.0)，可重试或手动补齐后点击“重新检查”；复检通过后仍由用户点击“继续安装”。离线版自带运行时，无需联网补装。

安装位置是屏脉程序自身的目录，默认 `C:\Program Files\GlanceRelay`，不会改变共享运行时的位置。EXE 的“安装位置”页支持输入或浏览目录、确认或返回；MSI 的目录选择页支持修改目录、上一步、取消和最终安装确认。

在开始菜单中右键单击“屏脉 GlanceRelay”，选择“卸载”。也可以打开开始菜单中的“卸载屏脉 GlanceRelay”、运行安装目录中的 `Uninstall.exe`，或从 Windows 设置的“已安装的应用”卸载。独立卸载程序会先询问是否卸载，确认后再启动系统卸载向导。卸载保留配对配置、共享运行时和 PawnIO 驱动。绿色 ZIP 无系统安装登记，退出程序后删除解压目录即可。

MSI 需使用完整或精简界面（双击、`/qf` 或 `/qr`）执行自动准备。`/qn`、`/qb` 跳过该界面，管理员部署时需提前准备运行时；缺少时仍会在应用安装前停止。共享运行时安装成功后不会随应用取消或卸载而移除。

电脑与手机无需相同的处理器架构。不同平台使用同一数据协议，支持的指标由实际采集能力决定。Windows 本机面板只允许本机访问。

## 功能

作者及版权归属为 © 2026 AriesOxO。在设置的「关于」中查看设备、版本和第三方许可。Windows 服务端从托盘右键菜单检查更新，安卓在关于页检查更新。默认每天自动检查，可分别关闭。查询只读取公开版本，不上传监控数据。手动或自动检查发现新版时可选择立即下载安装或稍后处理。Windows 校验下载文件后打开向导，绿色版更新会进入安装版向导。安卓可从“关于”重新发起安装，需系统确认并使用相同签名。

- CPU 使用率、温度、频率、功耗；GPU 使用率、温度、频率、功耗、显存；物理内存使用情况。
- 网络上传与下载速率、磁盘容量、按 CPU 排序的前五个进程、可用风扇转速。
- 每秒采集，保留五分钟内存历史，仪表盘展示最近一分钟曲线；重复和乱序数据不会混入历史。
- 手机前台全屏常亮，切到后台停止连接；深色、纯黑、浅色主题，三种强调色和轻微画面移动。
- 点击卡片翻转查看硬件与进程详情；六个位置可以切换卡片，显示状态与每张卡片的字体大小独立保存。
- OLED 保护包括整个界面的像素移动、空闲变暗和纯黑屏保，轻触恢复。锁屏不显示应用；软件保护不能消除硬件烧屏风险。
- 自动识别服务端系统、Intel / AMD 处理器和 Android / Windows 本机面板；指标按实际服务端能力呈现。
- 电脑托盘、可选登录自启动、本地日志；无账户、无云端服务、无性能数据上传。
- Wi-Fi 使用 HTTPS 和证书固定；蓝牙使用随机挑战、双向密钥认证和 AES-GCM 加密。配对信息在手机 Android Keystore 中加密保存。
- USB 数据线通过已授权的 ADB USB 隧道直连，保留 HTTPS、证书固定和配对身份校验，支持断线恢复。

硬件不支持或权限不足的指标显示「—」。CPU 温度可能需要以管理员身份运行采集端及可用的硬件访问驱动。Windows 性能计数器提供的备用 CPU 频率是有效频率估算，不能代表每个核心的瞬时频率。

## 从源码开始

微信小程序正在开发中。

在 Windows x64 上准备 PowerShell 7、JDK 21（设置 `JAVA_HOME`）和 Python 3.10+。在仓库根目录依次运行以下命令。

```powershell
./scripts/Prepare-Tools.ps1
./scripts/Build-All.ps1
```

生成的 `artifacts/GlanceRelay-1.5.1-bundle.zip` 包含电脑端和安卓安装包。只调试 Windows 端时，完成电脑端构建即可运行 `./scripts/Start-Desktop.ps1`。详见[构建与运行](docs/development/构建与运行.md)。

主分支推送、版本标签、拉取请求及手动运行会触发自动构建。进入成功的工作流运行页面，在产物区下载测试包，保留 14 天。正式版本由 GitHub Actions 在推送匹配版本的标签后统一构建 Windows、Mac 双架构和 Android，核验各端版本、固定 Android 签名和文件哈希后，在同一个 Release 自动发布全部文件和统一 SHA-256 清单。通信协议独立保持为 `1`。普通测试构建使用临时安卓签名，不能覆盖其他签名的安装版本。日常使用请保留原签名，避免卸载丢失配对。

### 仅构建 macOS 服务端

在 macOS 13 或更高版本安装 Apple Command Line Tools，准备 Python 3，然后运行：

```bash
./scripts/Build-Mac.sh          # Intel x64 与 Apple Silicon arm64
./scripts/Start-Mac.sh         # 启动当前架构的菜单栏应用
python3 tests/macos.test.py     # 先退出服务端，再执行隔离验证
```

脚本校验并准备仓库固定版本的 .NET SDK，生成 `artifacts/GlanceRelay-1.5.1-macos-{x64,arm64}.pkg` 安装包与 SHA-256 清单。仅构建单一架构可传入 `arm64` 或 `x64`。双击对应架构的安装包，按系统提示安装到 `/Applications/GlanceRelay.app`，打开应用后从菜单栏选择“配对 Android 手机”，两端接入同一局域网，手机使用自动或 Wi-Fi 模式。Mac 包包含运行时，不需要另装 .NET，也不会构建 Windows 或 Android。

Mac 版读取真实 CPU 使用率、内存、网络、磁盘和进程信息，并通过 SMC、IOHID、IOReport 和 IORegistry 采集可用的 CPU/GPU 温度、功耗、频率、GPU 负载及风扇转速。频率按活动状态驻留时间加权，Apple Silicon 共享内存不冒充独立显存；硬件或系统未提供有效读数时返回 `null`，无风扇的机型返回空列表。支持经典蓝牙 RFCOMM，首次扫描请打开 Mac 系统蓝牙设置并允许应用访问蓝牙。暂不支持自动安装更新。配置与证书位于 `~/Library/Application Support/GlanceRelay/`。本地包使用临时签名，尚未经过 Apple 公证；Intel 包仍需实机运行验收。详见 [Mac 构建指南](docs/development/macOS-构建与运行.md)。暂不开发 iPhone 客户端。

## 更新与兼容

为保留现有配对，沿用 Android 包名 `cn.pulsedesk.monitor`、电脑端程序名 `PulseDesk.exe`、配置目录和连接协议。自行构建时请妥善备份本地签名材料，使用同一签名才能覆盖安装。

## 连接问题

- Wi-Fi：设备须在可互通的局域网；电脑 HTTPS 端口为 TCP 47631，自动发现为 UDP 47632。本机面板仅监听 `127.0.0.1:47630`。
- 如防火墙阻止访问，可在管理员 PowerShell 中运行 `scripts/Allow-Lan.ps1`，只允许专用网络的本地子网。
- 扫码：成功与失败均有文字和提示音，声音遵循系统通知音量。点击画面或“重新对焦”可辅助对焦；识别超时请放大电脑二维码、避免反光。
- 蓝牙：电脑与手机的蓝牙须开启。配对二维码包含电脑蓝牙地址；蓝牙开启后重新扫码可更新地址。应用级认证不依赖手动系统配对。
- USB：确认手机已授权 USB 调试、使用的是数据线，并在电脑端启动直连；多个 USB 手机或其他调试工具占用端口时会显示原因。
- 更换电脑网卡或 IP 后，在手机连接设置中修改地址；更换电脑身份或证书后重新扫码。
- 配对二维码和复制的信息包含私密密钥，只在自己的设备之间传递，不提交到仓库或公开分享。

电脑配置、证书和日志位于 `%LOCALAPPDATA%/PulseDesk/`。关闭应用不会删除配对信息。

## 验证

```powershell
node tests/core.test.cjs
node tests/platform.test.cjs
./.tools/dotnet/dotnet.exe run --project tests/SelfTests.csproj -c Release
./scripts/Verify-Release.ps1
python -X utf8 tests/installer.test.py --check-runtime
python -X utf8 tests/runtime-preparation.test.py --live-download
python -X utf8 tests/installer-installed.test.py
python -X utf8 tests/installer-installed.test.py --exe
```

安装包验证在双端打包完成后执行。运行时检查使用只保留检测和前置条件的临时 MSI 副本，不安装应用；额外验证 MSI 界面阶段的内嵌 EXE 调用与子安装互斥情况。环境准备测试使用隔离环境核对失败和恢复界面，`--live-download` 额外下载微软最新 ASP.NET Core x64 安装器并校验，不执行系统安装。

实装测试会先执行 `scripts/Uninstall-Desktop.ps1` 移除之前的屏脉安装，确认清理后安装到 `artifacts` 内的独立目录，验证快捷方式关联、安装目录和卸载确认，最后再次卸载。此项需要 Windows 管理员授权，不纳入云端静态验证；不会删除配对配置和共享组件。

实际设备、断线恢复和运行限制见 [测试报告](docs/testing/验证报告.md)。架构与协议见 [文档索引](docs/README.md)，依赖许可证见 [第三方组件说明](THIRD_PARTY_NOTICES.md)。

## 参与开发

© 2026 AriesOxO。屏脉 GlanceRelay 的自有代码按 [MIT 许可证](LICENSE.md)授权。允许使用、修改、商业使用和再分发，须保留版权声明和许可声明；在适用法律允许的范围内不提供担保。第三方组件保留各自的版权及许可。

本项目认可并支持 [LINUX DO 社区](https://linux.do/)，感谢社区的交流与分享。

[项目源码](https://github.com/AriesOxO/GlanceRelay) · [贡献指南](CONTRIBUTING.md) · [第三方组件及其独立许可](THIRD_PARTY_NOTICES.md)
