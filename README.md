<p align="center"><img src="web/icon.svg" width="76" alt="GlanceRelay"></p>
<h1 align="center">屏脉 GlanceRelay</h1>
<p align="center"><strong>把闲置安卓手机变成 Windows 或 macOS 的实时硬件监控副屏。</strong><br>Turn your Android phone into a real-time hardware monitor for your PC or Mac.</p>

<div align="center">

![Windows x64](https://img.shields.io/badge/Windows-x64-1769aa) ![macOS 13+](https://img.shields.io/badge/macOS-13%2B-444444) ![Android 8.0+](https://img.shields.io/badge/Android-8.0%2B-087f72) ![Local connection](https://img.shields.io/badge/Local-No_cloud-087f72)

[![Release](https://img.shields.io/github/v/release/AriesOxO/GlanceRelay?color=087f72)](https://github.com/AriesOxO/GlanceRelay/releases/latest) [![Downloads](https://img.shields.io/github/downloads/AriesOxO/GlanceRelay/total?color=167a97)](https://github.com/AriesOxO/GlanceRelay/releases) [![Build](https://img.shields.io/github/actions/workflow/status/AriesOxO/GlanceRelay/build.yml?branch=main&label=build)](https://github.com/AriesOxO/GlanceRelay/actions/workflows/build.yml) [![MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE.md) [![LINUX DO](https://img.shields.io/badge/community-LINUX%20DO-orange)](https://linux.do/)

[下载安装](#按平台下载) · [首次配对](#首次配对) · [使用说明](docs/development/使用说明.md) · [常见问题](#常见问题) · [连接排查](#连接问题) · [项目主页](https://ariesoxo.github.io/projects/glancerelay/) · [English](README.en.md)

</div>

玩游戏时看帧率，渲染时看显卡温度，编译时看哪些进程占满了 CPU。把手机横放在显示器旁，随时看一眼，不用切出当前窗口。

电脑负责采集，手机负责显示。通过局域网或蓝牙直连，无需账号和云服务。Windows 还可用 USB 数据线直连，Mac 需自备 ADB，尚未完成 USB 实机验证。

![屏脉 Android 横屏仪表盘，显示处理器、显卡、内存、网络吞吐、磁盘容量和活跃进程](dashboard.png)

**功能速览**　[硬件与进程](#系统监控) · [游戏帧率与网络延迟](#游戏监控) · [卡片与护屏](#布局与屏幕保护) · [连接方式](#连接方式)

## 按平台下载

**v1.5.4** · 下载一个电脑端安装包和一个手机 APK。Windows 用户也可以直接下载[电脑与手机组合包][bundle]。

| 设备 | 推荐下载 |
| --- | --- |
| Android 8.0 及以上 | [通用 APK][apk] |
| Windows x64 | [轻量版 EXE][lite] · [离线版 EXE][offline] |
| macOS 13 及以上，Apple Silicon | [M 系列安装包][arm] |
| macOS 13 及以上，Intel | [Intel x64 安装包][intel] |

[全部安装包](https://github.com/AriesOxO/GlanceRelay/releases/tag/v1.5.4) · [SHA-256 校验清单][sha] · [最新版本](https://github.com/AriesOxO/GlanceRelay/releases/latest)

- **Windows** 首次安装推荐轻量版。缺少 .NET 8 时，确认下载并安装依赖，复检通过后点击「继续安装」。无法联网时选自带运行时的离线版。
- **Mac** 安装包自带运行时，尚未经过 Apple 公证。Intel 版本仍待实机验收。详见 [Mac 构建与安装说明](docs/development/macOS-构建与运行.md)。

<details>
<summary>Windows 全部安装包、绿色版与部署选项</summary>

| 格式 | 联网轻量版 | 离线完整版 | 适用场景 |
| --- | --- | --- | --- |
| EXE | [windows-x64-lite.exe](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-windows-x64-lite.exe) | [windows-x64.exe](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-windows-x64.exe) | 点击“安装位置”选择程序目录，再开始安装；缺少依赖时先请求下载安装确认 |
| MSI | [windows-x64-lite.msi](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-windows-x64-lite.msi) | [windows-x64.msi](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-windows-x64.msi) | 提供目录选择和最终确认页；轻量版先展示缺失依赖，由用户确认后补装 |
| ZIP | [windows-x64-lite.zip](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-windows-x64-lite.zip) | [windows-x64.zip](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-windows-x64.zip) | 解压运行，轻量版的一键脚本使用 WinGet 交互补装并复检 |

ZIP 用户请完整解压后双击 `安装并启动电脑端.cmd`。缺少 WinGet 时建议选择离线版。

Windows 目前仅发行 x64。轻量版依赖 .NET 8 桌面运行时和 ASP.NET Core 8 运行时，已具备时跳过。EXE 和 MSI 安装后从开始菜单打开「屏脉 GlanceRelay」，首次启动时检测 PawnIO。更换安装形式或同版本切换轻量与离线版前，请先退出托盘并卸载原安装版。卸载应用不会移除共享运行时和驱动。

轻量 EXE 和 MSI 共用环境准备窗口。首次进入只检查环境和读取微软最新兼容 .NET 8 稳定版本清单，展示缺失项、版本和 Windows x64 下载地址，不会直接下载安装。点击“下载并安装依赖”确认后才下载、校验 SHA-512 并请求 Windows 管理员授权。失败时保留原因、下载地址和[微软官方页面](https://dotnet.microsoft.com/zh-cn/download/dotnet/8.0)，可重试或手动补齐后点击“重新检查”；复检通过后仍由用户点击“继续安装”。离线版自带运行时，无需联网补装。

安装位置是屏脉程序自身的目录，默认 `C:\Program Files\GlanceRelay`，不会改变共享运行时的位置。EXE 的“安装位置”页支持输入或浏览目录、确认或返回；MSI 的目录选择页支持修改目录、上一步、取消和最终安装确认。

在开始菜单中右键单击“屏脉 GlanceRelay”，选择“卸载”。也可以打开开始菜单中的“卸载屏脉 GlanceRelay”、运行安装目录中的 `Uninstall.exe`，或从 Windows 设置的“已安装的应用”卸载。独立卸载程序会先询问是否卸载，确认后再启动系统卸载向导。卸载保留配对配置、共享运行时和 PawnIO 驱动。绿色 ZIP 无系统安装登记，退出程序后删除解压目录即可。

MSI 需使用完整或精简界面（双击、`/qf` 或 `/qr`）执行自动准备。`/qn`、`/qb` 跳过该界面，管理员部署时需提前准备运行时；缺少时仍会在应用安装前停止。共享运行时安装成功后不会随应用取消或卸载而移除。

可用 PowerShell 的 `Get-FileHash` 对照 [SHA-256 清单][sha]。

</details>

## 首次配对

1. **启动电脑端。** Windows 从开始菜单打开「屏脉 GlanceRelay」，按提示检查 PawnIO 驱动。Mac 在「应用程序」中打开屏脉，确认菜单栏出现图标。
2. **用手机扫码。** 手机和电脑接入同一局域网，电脑可以用网线。Windows 右键托盘图标，选择「配对手机」。Mac 在菜单栏选择「配对 Android 手机」。打开 Android 版屏脉，点「扫码连接」，扫描电脑上的二维码。
3. **确认数据在刷新。** 看到「已连接」和持续变化的曲线后，横放手机。在「设置 → 卡片布局」选择要看的指标。

**不方便扫码？** 在手机上点「发现附近电脑」，选择电脑并申请连接。核对两端的申请码，一致后在电脑上点「同意连接」。

配对二维码和复制的配对信息包含私密密钥，只在自己的设备之间传递。请勿分享配对截图。

## 功能

### 系统监控

| 想了解什么 | 看哪些数据 |
| --- | --- |
| 处理器或显卡是否满载 | CPU、GPU 使用率、频率、温度和功耗，显存占用 |
| 哪些程序占用 CPU | 按 CPU 占用排序的前五个进程 |
| 内存和磁盘还剩多少 | 物理内存使用情况、磁盘容量 |
| 网络是否繁忙 | 实时上传和下载速率 |
| 散热是否正常 | 温度和可用风扇转速 |

每秒采集一次，在内存中保留最近五分钟的采样记录，曲线显示最近一分钟。点击卡片可翻面查看详情。硬件或权限不支持的读数显示「—」。

### 游戏监控

在仪表盘顶栏切换「系统」和「游戏」，原来的卡片布局会保留。遇到卡顿时，点选最近 30 秒内的帧间隔峰值，查看相近时刻的显卡、处理器和内存读数。

![深色游戏页，显示实时帧率、帧间隔峰值和硬件读数](docs/assets/game-dark.png)

| 点选峰值查看当时的负载 | Mac 上的帧率与跳过帧 |
| --- | --- |
| ![峰值详情](docs/assets/game-peak.png) | ![Mac 游戏监控](docs/assets/game-mac.png) |

*游戏页截图使用示例数据，仅展示界面。*

- **Windows** 在托盘「服务选项 → 游戏帧率」开启自动跟随或选择游戏窗口。采集需要系统事件跟踪权限，可查看提交帧率和 1% Low。
- **Mac** 默认跟随前台应用，也可在菜单栏「游戏帧率」指定应用。需要系统提供 Metal 帧率工具且应用输出有效数据。可查看呈现帧率和跳过帧，不显示 1% Low。
- **网络测量** 可指定一个 IP，查看探测延迟、抖动和丢包率。结果仅反映到该地址的探测情况，可能与游戏内延迟不同。

自动跟随会将有帧数据的应用名发给已授权的客户端。最后一台设备离开游戏页后停止采集。静止画面和未提供可读帧事件的应用可能没有读数。详见[游戏模式说明](docs/development/使用说明.md#游戏模式)和[设计讨论](docs/discuss/游戏模式.md)。

### 布局与屏幕保护

在「设置」中调整六张卡片的位置、可见性和字号。「外观主题」提供深色、纯黑、浅色及三种强调色。

<details>
<summary>查看浅色主题示例</summary>

![浅色主题下的游戏监控示例](docs/assets/game-light.png)

</details>

手机在前台默认常亮，亮度跟随系统，切到后台暂停连接。「屏幕保护」默认只移动像素，空闲变暗和屏幕休息均为「从不」，可分别设定时间。长时间使用时建议降低亮度，软件保护无法消除 OLED 烧屏风险。

## 连接方式

自动模式优先使用局域网，连接失败时尝试蓝牙，网络恢复后定期尝试切回。USB 直连需要单独扫码启用。

<details>
<summary>仅使用蓝牙</summary>

打开两端蓝牙，允许手机访问附近设备。Mac 首次扫描时打开系统蓝牙设置。在手机「设置 → 连接电脑」展开「连接其他电脑与高级设置」，将连接方式设为「仅蓝牙」。点「查找蓝牙电脑」，选择提供屏脉服务的电脑并保存。蓝牙发现不能替代应用配对。

</details>

### USB 数据线直连

1. 在 Android 手机开启 USB 调试，用支持数据传输的数据线连接电脑，并在手机授权这台电脑。
2. 打开电脑端配对界面，点击「USB 数据线直连」。Windows 安装包已包含所需工具；电脑会检查 USB 手机并建立隧道。
3. 用 Android 版屏脉扫描 USB 专用二维码。手机自动切换 USB 模式，显示“USB 数据线 · 已连接”，数据直接经过数据线传输，不需要网络共享。
4. 拔线后会提示中断，接回已授权手机后自动恢复。需要切换连接方式时，在手机设置中选择自动、Wi-Fi 或蓝牙。

USB 模式保留配对密钥、电脑身份和证书校验。未授权、连接多台 USB 手机或数据端口被其他工具占用时，电脑会提示原因。首次连接需要 Windows 已安装手机对应的 USB 驱动。macOS 使用此通道需提供自己的 ADB 工具。

已实测 Windows 与 Android 组合。只向可信电脑授予 USB 调试权限。

## 平台支持

Windows x64 和 macOS 提供采集端，Android 8.0 及以上提供手机仪表盘。电脑与手机无需使用相同的处理器架构。微信小程序仍在开发中，暂无 iPhone 客户端计划。

- Windows 托盘菜单可开启「登录 Windows 时自动启动」。本机面板仅允许本机访问。备用 CPU 频率为有效频率估算，不能代表每个核心的瞬时频率。
- Mac 可用指标取决于硬件和系统。Apple Silicon 共享内存不会计入独立显存，无风扇机型没有风扇读数。

## 隐私与安全

监控数据在设备之间传输，不上传到云端。检查更新时读取公开版本信息。配对信息通过 Android Keystore 加密保存。

- 局域网使用 HTTPS 和证书固定。
- 蓝牙使用随机挑战、双向密钥认证和 AES-GCM 加密。
- USB 使用已授权的 ADB 隧道，保留 HTTPS、证书固定与配对身份校验。

## 更新与兼容

- [v1.5.4](https://github.com/AriesOxO/GlanceRelay/releases/tag/v1.5.4) 新增各端安装与配对引导，优化小程序横屏布局和隐私弹窗。
- [v1.5.3](https://github.com/AriesOxO/GlanceRelay/releases/tag/v1.5.3) 小程序可独立启停前台帧率采集，新增 Mac 连接支持并优化横屏配对页。微信候选版尚未上架。
- [v1.5.2](https://github.com/AriesOxO/GlanceRelay/releases/tag/v1.5.2) 打开「游戏」自动跟随前台应用，修复守望先锋等应用的帧率采集。Android 默认常亮。请同步更新手机和电脑。
- [v1.5.1](https://github.com/AriesOxO/GlanceRelay/releases/tag/v1.5.1) 安装后，下一次发现新版时可在下载前查看更新说明。从旧版升级到 v1.5.1 时仍显示旧提示。
- [v1.5.0](https://github.com/AriesOxO/GlanceRelay/releases/tag/v1.5.0) 新增游戏监控、前台应用跟随和网络测量。

[全部版本记录](https://github.com/AriesOxO/GlanceRelay/releases)

Windows 从托盘、Mac 从菜单栏、Android 从「设置 → 关于屏脉」检查更新。可关闭每日自动检查。发现新版后，由你决定是否下载。电脑端校验后打开安装向导，Mac 会退出屏脉，Windows 绿色版也会进入安装版向导。Android 需要系统确认，可从「关于屏脉」重新发起安装。

为保留现有配对，沿用 Android 包名 `cn.pulsedesk.monitor`、电脑端程序名 `PulseDesk.exe`、配置目录和连接协议。自行构建时请妥善备份本地签名材料，使用同一签名才能覆盖安装。

## 常见问题

![桌面示意图，电脑正在编译，旁边的旧手机横屏显示 CPU、GPU 和内存曲线](docs/assets/desk-setup.png)

*桌面场景由仪表盘截图合成。*

**旧手机能当电脑副屏吗？需要买监控屏或安装 AIDA64 吗？**

用 Android 8.0 及以上手机和屏脉电脑端就能查看性能数据，无需另买监控屏或安装 AIDA64。屏脉有自己的卡片布局，不扩展电脑桌面，也不提供 SensorPanel 布局导入。按[首次配对](#首次配对)连接即可。

**怎样在手机上看 CPU、GPU 温度？**

在「系统」页查看处理器和显卡卡片。若使用率在变化，温度却显示「—」，说明连接正常，但没有读到对应传感器。Windows 用户可先检查 PawnIO 提示和权限。

**游戏卡顿时，怎样查看 FPS 和当时的硬件负载？**

按[游戏监控](#游戏监控)开启采集，切到「游戏」，点最近 30 秒内的帧间隔峰值，就能对照当时的 CPU、GPU 和内存读数。

**MacBook 可以用吗？没有 Wi-Fi 怎么办？**

macOS 13 及以上可通过局域网或蓝牙连接。没有可用网络时，Windows 用户还可以按 [USB 直连步骤](#usb-数据线直连)连接已授权的手机，无需开启网络共享。

## 连接问题

**手机找不到电脑？** 确认两端在可互通的局域网，电脑端已启动。尝试扫码，或在电脑端选择「复制配对信息」，通过可信渠道传到手机，在「设置 → 连接电脑 → 连接其他电脑与高级设置」粘贴并保存。

**温度或功耗显示「—」？** 先检查硬件支持。Windows 部分读数需要管理员权限和 PawnIO 驱动。

<details>
<summary>端口、防火墙、蓝牙、扫码与 USB 排查</summary>

- Wi-Fi：设备须在可互通的局域网；电脑 HTTPS 端口为 TCP 47631，自动发现为 UDP 47632。本机面板仅监听 `127.0.0.1:47630`。
- 如防火墙阻止访问，可在管理员 PowerShell 中运行 `scripts/Allow-Lan.ps1`，只允许专用网络的本地子网。
- 扫码：成功与失败均有文字和提示音，声音遵循系统通知音量。点击画面或“重新对焦”可辅助对焦；识别超时请放大电脑二维码、避免反光。
- 蓝牙：电脑与手机的蓝牙须开启。配对二维码包含电脑蓝牙地址；蓝牙开启后重新扫码可更新地址。应用级认证不依赖手动系统配对。
- USB：确认手机已授权 USB 调试、使用的是数据线，并在电脑端启动直连；多个 USB 手机或其他调试工具占用端口时会显示原因。
- 更换电脑网卡或 IP 后，在手机连接设置中修改地址；更换电脑身份或证书后重新扫码。

Windows 配置、证书和日志位于 `%LOCALAPPDATA%/PulseDesk/`，Mac 位于 `~/Library/Application Support/GlanceRelay/`。退出应用不会清除配对信息。

</details>

## 项目文档

[使用说明](docs/development/使用说明.md) · [文档索引](docs/README.md) · [测试报告](docs/testing/验证报告.md) · [路线图](ROADMAP.md) · [贡献指南](CONTRIBUTING.md)

## 从源码开始

<details>
<summary>Windows 与 Android 构建、签名及发布流程</summary>

在 Windows x64 上准备 PowerShell 7、JDK 21（设置 `JAVA_HOME`）和 Python 3.10+。在仓库根目录依次运行以下命令。

```powershell
./scripts/Prepare-Tools.ps1
./scripts/Build-All.ps1
```

生成的 `artifacts/GlanceRelay-1.5.4-bundle.zip` 包含电脑端和安卓安装包。只调试 Windows 端时，完成电脑端构建即可运行 `./scripts/Start-Desktop.ps1`。详见[构建与运行](docs/development/构建与运行.md)。

日常推送和拉取请求不触发构建。只有推送正式版本标签（如 `v1.5.4`）才会自动构建并发布，手动补发必须指定已有版本标签。GitHub Actions 统一构建 Windows、Mac 双架构和 Android，核验各端版本、正式 Android 签名和文件哈希后，在同一个 Release 发布全部文件和统一 SHA-256 清单。通信协议独立保持为 `1`。

</details>

### 仅构建 macOS 服务端

<details>
<summary>Mac 双架构构建与采集细节</summary>

在 macOS 13 或更高版本安装 Apple Command Line Tools，准备 Python 3，然后运行：

```bash
./scripts/Build-Mac.sh          # Intel x64 与 Apple Silicon arm64
./scripts/Start-Mac.sh         # 启动当前架构的菜单栏应用
python3 tests/macos.test.py     # 先退出服务端，再执行隔离验证
```

脚本校验并准备仓库固定版本的 .NET SDK，生成 `artifacts/GlanceRelay-1.5.4-macos-{x64,arm64}.pkg` 安装包与 SHA-256 清单。仅构建单一架构可传入 `arm64` 或 `x64`。双击对应架构的安装包，按系统提示安装到 `/Applications/GlanceRelay.app`，打开应用后从菜单栏选择“配对 Android 手机”，两端接入同一局域网，手机使用自动或 Wi-Fi 模式。Mac 包包含运行时，不需要另装 .NET，也不会构建 Windows 或 Android。

Mac 版读取真实 CPU 使用率、内存、网络、磁盘和进程信息，并通过 SMC、IOHID、IOReport 和 IORegistry 采集可用的 CPU/GPU 温度、功耗、频率、GPU 负载及风扇转速。频率按活动状态驻留时间加权，Apple Silicon 共享内存不冒充独立显存；硬件或系统未提供有效读数时返回 `null`，无风扇的机型返回空列表。支持经典蓝牙 RFCOMM，首次扫描请打开 Mac 系统蓝牙设置并允许应用访问蓝牙。下载并校验后需在系统安装器中确认。配置与证书位于 `~/Library/Application Support/GlanceRelay/`。本地包使用临时签名，尚未经过 Apple 公证；Intel 包仍需实机运行验收。详见 [Mac 构建指南](docs/development/macOS-构建与运行.md)。暂不开发 iPhone 客户端。

</details>

## 验证

<details>
<summary>Windows 构建后验证与运行时检查</summary>

```powershell
node tests/core.test.cjs
node tests/platform.test.cjs
./.tools/dotnet/dotnet.exe run --project tests/SelfTests.csproj -c Release
./scripts/Verify-Release.ps1
python -X utf8 tests/installer.test.py --check-runtime
python -X utf8 tests/runtime-preparation.test.py --live-download
```

安装包验证在双端打包完成后执行。运行时检查使用只保留检测和前置条件的临时 MSI 副本，不安装应用；额外验证 MSI 界面阶段的内嵌 EXE 调用与子安装互斥情况。环境准备测试使用隔离环境核对失败和恢复界面，`--live-download` 额外下载微软最新 ASP.NET Core x64 安装器并校验，不执行系统安装。

</details>

<details>
<summary>实装测试会先卸载已有程序，仅在专用测试环境运行</summary>

实装测试会先执行 `scripts/Uninstall-Desktop.ps1` 移除之前的屏脉安装，确认清理后安装到 `artifacts` 内的独立目录，验证快捷方式关联、安装目录和卸载确认，最后再次卸载。此项需要 Windows 管理员授权，不纳入云端静态验证；不会删除配对配置和共享组件。

```powershell
python -X utf8 tests/installer-installed.test.py
python -X utf8 tests/installer-installed.test.py --exe
```

</details>

## 参与开发

© 2026 AriesOxO。屏脉 GlanceRelay 的自有代码按 [MIT 许可证](LICENSE.md)授权。允许使用、修改、商业使用和再分发，须保留版权声明和许可声明；在适用法律允许的范围内不提供担保。第三方组件保留各自的版权及许可。

本项目认可并支持 [LINUX DO 社区](https://linux.do/)，感谢社区的交流与分享。

[项目源码](https://github.com/AriesOxO/GlanceRelay) · [贡献指南](CONTRIBUTING.md) · [第三方组件及其独立许可](THIRD_PARTY_NOTICES.md)

[lite]: https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-windows-x64-lite.exe
[offline]: https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-windows-x64.exe
[apk]: https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-android-universal.apk
[arm]: https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-macos-arm64.pkg
[intel]: https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-macos-x64.pkg
[bundle]: https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-bundle.zip
[sha]: https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-SHA256SUMS.txt
