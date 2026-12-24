<p align="center"><img src="web/icon.svg" width="76" alt="GlanceRelay"></p>
<h1 align="center">GlanceRelay</h1>
<p align="center"><strong>Turn a spare Android phone into a live performance monitor for your PC or Mac.</strong></p>

<div align="center">

![Windows x64](https://img.shields.io/badge/Windows-x64-1769aa) ![macOS 13+](https://img.shields.io/badge/macOS-13%2B-444444) ![Android 8.0+](https://img.shields.io/badge/Android-8.0%2B-087f72) ![Local connection](https://img.shields.io/badge/Local-No_cloud-087f72)

[![Release](https://img.shields.io/github/v/release/AriesOxO/GlanceRelay?color=087f72)](https://github.com/AriesOxO/GlanceRelay/releases/latest) [![Downloads](https://img.shields.io/github/downloads/AriesOxO/GlanceRelay/total?color=167a97)](https://github.com/AriesOxO/GlanceRelay/releases) [![Build](https://img.shields.io/github/actions/workflow/status/AriesOxO/GlanceRelay/build.yml?branch=main&label=build)](https://github.com/AriesOxO/GlanceRelay/actions/workflows/build.yml) [![MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE.md) [![LINUX DO](https://img.shields.io/badge/community-LINUX%20DO-orange)](https://linux.do/)

[Download](#download) · [Quick start](#quick-start) · [Features](#features) · [FAQ](#faq) · [Troubleshooting](#troubleshooting) · [Project site](https://ariesoxo.github.io/projects/glancerelay/en/) · [简体中文](README.md)

</div>

Keep an eye on frame rates while gaming, GPU temperature while rendering, or CPU-heavy processes during a build. Place your phone beside your display to see live readings without switching windows.

The desktop app collects the data. Your phone displays it over a local network or Bluetooth, without an account or cloud service. Direct USB is tested on Windows. Mac users need their own ADB installation, and USB on Mac remains unverified.

![Android dashboard showing CPU, GPU, memory, network, disks and processes](dashboard.png)

**Explore** · [System metrics](#system-dashboard) · [FPS and latency](#game-view) · [Themes and OLED protection](#layout-and-screen-protection) · [Connections](#connection-options)

## Download

**v1.5.4** · Choose one desktop installer and the Android APK, or get the [Windows and Android bundle][bundle].

| Device | Download |
| --- | --- |
| Android 8.0 or later | [Universal APK][apk] |
| Windows x64 | [Light EXE][lite] · [Offline EXE][offline] |
| macOS 13+, Apple Silicon | [Apple silicon package][arm] |
| macOS 13+, Intel | [Intel x64 package][intel] |

[All packages](https://github.com/AriesOxO/GlanceRelay/releases/tag/v1.5.4) · [SHA-256 checksums][sha] · [Latest release](https://github.com/AriesOxO/GlanceRelay/releases/latest)

- **Windows** users can start with the light installer. It asks before downloading missing .NET 8 dependencies. Once the checks pass, continue installation. The offline installer includes the runtimes.
- **Mac** packages include the runtime. They are not notarized by Apple. Intel hardware validation is still pending.

<details>
<summary>Windows installers, portable builds and managed deployment</summary>

| Package | Light | Offline |
| --- | --- | --- |
| Standard installer | [EXE][lite] | [EXE][offline] |
| Managed deployment | [MSI](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-windows-x64-lite.msi) | [MSI](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-windows-x64.msi) |
| Portable | [ZIP](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-windows-x64-lite.zip) | [ZIP](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-windows-x64.zip) |

Extract the entire ZIP and run `安装并启动电脑端.cmd`. The light ZIP uses WinGet to install missing runtimes. Choose the offline ZIP if WinGet is unavailable.

Light builds require the .NET 8 Desktop and ASP.NET Core 8 runtimes. Install both before deploying a light MSI with `/qn` or `/qb`. Quit the tray app and uninstall the installed edition before switching formats or changing editions at the same version. Uninstalling preserves pairing settings, shared runtimes and PawnIO.

</details>

## Quick start

1. **Launch GlanceRelay.** On Windows, open it from Start and follow the PawnIO driver prompts. On macOS, open it from Applications and look for the menu bar icon.
2. **Scan the QR code.** Connect both devices to the same local network. Ethernet works on the computer. On Windows, right-click the tray icon and select **配对手机** (Pair phone). On Mac, choose **配对 Android 手机** from the menu bar. On Android, tap **扫码连接** and scan the code.
3. **Check the readings.** When the status shows **已连接** (Connected) and the charts start updating, turn your phone sideways. Choose your metrics under **设置 → 卡片布局** (Settings → Card layout).

**Prefer to pair without a camera?** Tap **发现附近电脑** (Discover nearby computers), select your computer and request a connection. Approve the request on the computer only if both codes match.

QR codes and copied pairing details contain private keys. Keep them between your own devices and avoid sharing screenshots of them.

## Features

### System dashboard

| View | Readings |
| --- | --- |
| CPU and GPU | Utilization, clock speed, temperature, power and GPU memory |
| Processes | Five most CPU-intensive processes |
| Memory and storage | Physical memory usage and disk capacity |
| Network | Upload and download rates |
| Cooling | Available fan speeds and temperatures |

GlanceRelay samples once per second, keeps five minutes of history in memory and charts the most recent minute. Tap a card for details. Unavailable readings appear as `—`.

### Game view

Switch between **系统** (System) and **游戏** (Game) without losing your card layout. Tap a frame time peak from the last 30 seconds to inspect GPU, CPU and memory readings near that moment.

![Game view with live FPS, frame times and hardware readings](docs/assets/game-dark.png)

| Inspect a frame time peak | Frame rate and skipped frames on Mac |
| --- | --- |
| ![Peak details](docs/assets/game-peak.png) | ![Mac game view](docs/assets/game-mac.png) |

*Game screenshots use sample data to illustrate the interface.*

- **Windows** tracks the foreground app while Game is visible. If CPU temperature or power is missing, quit GlanceRelay from the tray, then right-click its Start menu shortcut and choose **Run as administrator**.
- **Mac** tracks the foreground app while Game is visible. Presented frame rates and skipped frames require Metal frame statistics from the system and app. Mac data does not support 1% lows.
- **Network measurements** show latency, jitter and packet loss for one IP address. These probes may differ from the latency reported by a game.

Foreground tracking shares the name of the app producing frame data with paired clients. Frame collection stops when the last viewer leaves Game. Static windows and apps without supported frame events may show no readings.

### Layout and screen protection

Rearrange six cards, hide individual cards and adjust their font sizes. Choose a dark, pure black or light theme and one of three accent colors.

<details>
<summary>Preview the light theme</summary>

![Light theme with sample game data](docs/assets/game-light.png)

</details>

The dashboard stays awake in the foreground and follows system brightness by default. The connection pauses in the background. Pixel shifting is enabled by default. Idle dimming and the screensaver are optional. Lower brightness for extended use. Software cannot eliminate burn-in risk.

## Connection options

Automatic mode prefers the local network, tries Bluetooth when the network is unavailable and periodically checks whether it can switch back. USB requires its own pairing code.

<details>
<summary>Bluetooth only</summary>

Enable Bluetooth on both devices and grant Nearby Devices access on Android. Keep Bluetooth settings open on Mac during initial discovery. In **设置 → 连接电脑**, expand **连接其他电脑与高级设置**, choose **仅蓝牙** (Bluetooth only) and tap **查找蓝牙电脑**. Select your computer and save. Only computers advertising the GlanceRelay service appear. You still need to pair with the app.

</details>

### Direct USB

1. Enable USB debugging on Android. Connect a data cable and authorize only a trusted computer.
2. Open the computer's pairing panel and choose **USB 数据线直连**.
3. Scan the USB-specific QR code in GlanceRelay. Look for **USB 数据线 · 已连接** and live readings.

No USB tethering is needed. Reconnecting the authorized phone restores the tunnel. Windows packages include the tools but may require your phone's USB driver. Mac requires a separate ADB installation. The tested combination is Windows and Android.

## Platform support

Windows x64 and macOS run the collector. Android 8.0+ runs the mobile dashboard. The WeChat mini program is in development. An iPhone client is outside the current scope.

The Windows tray menu lets you launch GlanceRelay at sign-in. The Windows desktop dashboard accepts local connections only. Fallback CPU frequencies are estimates. Mac readings vary by hardware and OS support. Unified memory does not count as dedicated VRAM, and fanless Macs have no fan readings.

## Privacy and security

Performance data travels directly between devices. Update checks read public release information without uploading monitoring data. Android protects stored pairing details with the Android Keystore.

- Local network connections use HTTPS and certificate pinning.
- Bluetooth uses mutual authentication and AES-GCM encryption.
- USB retains HTTPS, certificate pinning and pairing checks over an authorized ADB tunnel.

## Updates and compatibility

- [v1.5.4](https://github.com/AriesOxO/GlanceRelay/releases/tag/v1.5.4) Added setup and pairing guides across platforms and improved the WeChat Mini Program layout and privacy dialog.
- [v1.5.3](https://github.com/AriesOxO/GlanceRelay/releases/tag/v1.5.3) The WeChat candidate can request frame rates independently, connect to a Mac, and use a redesigned landscape pairing screen. WeChat publication remains separate.
- [v1.5.2](https://github.com/AriesOxO/GlanceRelay/releases/tag/v1.5.2) Game view tracks the foreground app and fixes missing FPS in Overwatch. Android stays awake by default. Update both devices.
- [v1.5.1](https://github.com/AriesOxO/GlanceRelay/releases/tag/v1.5.1) shows release notes before downloading the next update. The upgrade to v1.5.1 itself still uses the older prompt.
- [v1.5.0](https://github.com/AriesOxO/GlanceRelay/releases/tag/v1.5.0) added game monitoring, foreground tracking and network measurements.

[All releases](https://github.com/AriesOxO/GlanceRelay/releases)

Check for updates from the Windows tray, the Mac menu bar or **设置 → 关于屏脉** on Android. Daily checks can be disabled. You choose whether to download. Desktop apps verify the download and open the installer. GlanceRelay quits on Mac for installation. Updating a portable Windows build opens the standard installer.

Android requires your confirmation and the same signing key for an in-place update. You can reopen the prompt from **关于屏脉** (About).

## FAQ

![Desk illustration with a build running on a PC and an Android phone displaying the hardware dashboard](docs/assets/desk-setup.png)

*Illustration based on a dashboard screenshot.*

**Can I use a spare phone instead of a dedicated sensor panel?**

Yes. Pair an Android 8.0+ phone with the desktop app. GlanceRelay uses its own cards and needs no AIDA64 installation. It does not extend your desktop or import SensorPanel layouts.

**Why is CPU or GPU temperature missing?**

If usage changes but temperature shows a dash, the app is receiving data. The sensor may be unavailable. On Windows, check permissions and any PawnIO prompts.

**How can I check FPS during a stutter?**

Enable [Game view](#game-view) and tap a frame-time spike from the last 30 seconds to compare it with CPU, GPU and memory readings.

**Can I connect a MacBook without Wi-Fi?**

On macOS 13 or later, try Bluetooth. Windows users can also use [direct USB](#direct-usb) without tethering.

## Troubleshooting

**Computer missing?** Check that the app is running, both devices can reach each other and the firewall allows local traffic. Try scanning the QR code. Discovery uses UDP `47632` and data uses TCP `47631`. The local dashboard listens on `127.0.0.1:47630`.

**Missing temperature or power readings?** Check hardware support. Some Windows sensors require administrator privileges and PawnIO.

<details>
<summary>Bluetooth, USB and pairing issues</summary>

Check Bluetooth permissions on both devices. For USB, connect only one authorized phone and check for port conflicts. Update the address after an IP change. Pair again if the computer identity or certificate changes.

Settings, certificates and logs live in `%LOCALAPPDATA%/PulseDesk/` on Windows and `~/Library/Application Support/GlanceRelay/` on Mac.

</details>

## Documentation

[User guide](docs/development/使用说明.md) · [Documentation index](docs/README.md) · [Test report](docs/testing/验证报告.md) · [Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md) (in Chinese)

## Development

<details>
<summary>Windows and Android builds</summary>

On Windows x64, prepare PowerShell 7, JDK 21 (`JAVA_HOME`) and Python 3.10+. From the repository root, run the following commands.

```powershell
./scripts/Prepare-Tools.ps1
./scripts/Build-All.ps1
```

See the [build and run guide](docs/development/构建与运行.md). Test builds with a different Android signature cannot replace the installed app in place. The Windows installation tests uninstall the existing app first. Use a dedicated test environment.

Official version tags trigger GitHub Actions to build Windows, both Mac architectures and Android from the same commit. The workflow checks application versions, the existing Android signing certificate, package contents and remote file digests before publishing one complete release with a shared SHA-256 manifest. Product versions are unified; the communication protocol remains `1`. Local installers are for verification and are not uploaded to releases.

</details>

### macOS server

<details>
<summary>Build both architectures and check hardware support</summary>

On macOS 13+, with Apple Command Line Tools and Python 3 installed:

```bash
./scripts/Build-Mac.sh       # Build Intel x64 and Apple Silicon arm64
./scripts/Start-Mac.sh       # Launch the native menu bar application
python3 tests/macos.test.py  # Quit the application before testing
```

The script verifies the pinned .NET SDK and bundles the runtime into each `artifacts/GlanceRelay-1.5.4-macos-{x64,arm64}.pkg` installer. It builds only the Mac server. Open the matching installer to install `/Applications/GlanceRelay.app`, then launch the app. Pair the existing Android app from the menu bar and connect over the local network. CPU usage, memory, network, disks and processes come from native APIs. SMC, IOHID, IOReport and IORegistry provide available CPU/GPU temperatures, power, active residency frequencies, GPU usage and fan RPM. Unified memory is not reported as dedicated VRAM; unavailable sensors remain `null`, and fanless Macs report no fans. Classic Bluetooth RFCOMM is supported; keep Mac Bluetooth settings open for initial discovery and allow Bluetooth access. Android discovery only lists computers advertising the GlanceRelay Bluetooth service. The applications use ad-hoc signing. The installers are unsigned and have not been notarized. See the [Mac build guide](docs/development/macOS-构建与运行.md).

</details>

## License

© 2026 AriesOxO. GlanceRelay source code is licensed under the [MIT License](LICENSE.md). Use, modification, commercial use and redistribution are permitted provided the copyright and permission notices are retained. The software is provided without warranty. Third-party components retain their own licenses in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

GlanceRelay supports the [LINUX DO community](https://linux.do/) and its spirit of open exchange.

[lite]: https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-windows-x64-lite.exe
[offline]: https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-windows-x64.exe
[apk]: https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-android-universal.apk
[arm]: https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-macos-arm64.pkg
[intel]: https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-macos-x64.pkg
[bundle]: https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-bundle.zip
[sha]: https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.4/GlanceRelay-1.5.4-SHA256SUMS.txt
