# GlanceRelay · Computer monitor for Android

[简体中文](README.md)

Turn an Android phone into a live second screen for a Windows PC. GlanceRelay shows CPU and GPU temperature, usage, frequency, power, memory, network traffic, disk capacity and active processes. It connects over Wi-Fi, Bluetooth or a direct USB data cable without an account or cloud service.

![GlanceRelay dashboard](dashboard.png)

[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE.md) [![LINUX DO community](https://img.shields.io/badge/community-LINUX%20DO-orange)](https://linux.do/)

## Download

Game view shows frame rates, frame time peaks and optional network measurements. macOS follows the foreground app by default. On Windows, enable foreground tracking in the tray menu or select a game window.

Starting with v1.5.1, update prompts show release notes before you download a newer version.

All supported applications use **v1.5.1**. macOS: [Apple Silicon](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-macos-arm64.pkg) · [Intel x64](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-macos-x64.pkg) · [SHA-256](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-SHA256SUMS.txt).

Windows: [light EXE](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-windows-x64-lite.exe) · [offline EXE](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-windows-x64.exe). Android: [universal APK](https://github.com/AriesOxO/GlanceRelay/releases/download/v1.5.1/GlanceRelay-1.5.1-android-universal.apk). All files are available in the same [release](https://github.com/AriesOxO/GlanceRelay/releases/tag/v1.5.1).

- **Windows light EXE** for most users. It can download missing .NET 8 dependencies after confirmation.
- **Windows offline EXE** includes the runtime and works without internet access.
- **MSI** packages support managed installation.
- **Android APK** requires Android 8.0 or later.

Use the matching Mac or Windows installer and the Android APK. Verify downloads with `SHA256SUMS.txt`.

## Quick start

1. Install the Windows package and follow the dependency and PawnIO prompts.
2. Install the APK on Android.
3. Open the Windows tray menu and choose **Pair phone**.
4. In Android, discover a computer and request a connection, then compare the request codes and approve on the computer. Scanning the computer's QR code remains a direct pairing shortcut. Keep both devices on the same network when using Wi-Fi.
5. The app prefers Wi-Fi and can fall back to Bluetooth. Connection mode can be changed in settings.

The QR code and pairing text contain private keys. Do not share them.

## Features

For direct USB, enable USB debugging on Android and authorize your computer, click **USB direct connection** in the computer's pairing panel, then scan its QR code with the Android app. Windows packages include the USB tools. Data travels through the USB tunnel without network sharing, and the connection recovers after reconnecting the cable. macOS requires an installed ADB tool.

The WeChat mini program is in development.

- Live CPU, GPU, memory, network, disk, process and fan data.
- Wi-Fi HTTPS with certificate pinning and authenticated encrypted Bluetooth.
- Direct USB with certificate pinning, pairing authentication and automatic tunnel recovery.
- Automatic reconnect, five-minute history, landscape dashboard and OLED protection.
- No account, telemetry or cloud service.

Unsupported or unavailable sensors are shown as `—`.

## Troubleshooting

- Wi-Fi uses TCP `47631`; discovery uses UDP `47632`.
- The local dashboard listens on `127.0.0.1:47630`.
- Check that Windows Firewall permits the private network.
- Enable Bluetooth on both devices when using Bluetooth mode.
- Re-pair after changing the PC network identity or certificate.

## Development

See the [build and run guide](docs/development/构建与运行.md), [verification report](docs/testing/验证报告.md), and [contribution guide](CONTRIBUTING.md).

Official version tags trigger GitHub Actions to build Windows, both Mac architectures and Android from the same commit. The workflow checks application versions, the existing Android signing certificate, package contents and remote file digests before publishing one complete release with a shared SHA-256 manifest. Product versions are unified; the communication protocol remains `1`. Local installers are for verification and are not uploaded to releases.

### macOS server

On macOS 13+, with Apple Command Line Tools and Python 3 installed:

```bash
./scripts/Build-Mac.sh       # Build Intel x64 and Apple Silicon arm64
./scripts/Start-Mac.sh       # Launch the native menu bar application
python3 tests/macos.test.py  # Quit the application before testing
```

The script verifies the pinned .NET SDK and bundles the runtime into each `artifacts/GlanceRelay-1.5.1-macos-{x64,arm64}.pkg` installer. It builds only the Mac server. Open the matching installer to install `/Applications/GlanceRelay.app`, then launch the app. Pair the existing Android app from the menu bar and connect over the local network. CPU usage, memory, network, disks and processes come from native APIs. SMC, IOHID, IOReport and IORegistry provide available CPU/GPU temperatures, power, active residency frequencies, GPU usage and fan RPM. Unified memory is not reported as dedicated VRAM; unavailable sensors remain `null`, and fanless Macs report no fans. Classic Bluetooth RFCOMM is supported; keep Mac Bluetooth settings open for initial discovery and allow Bluetooth access. Android discovery only lists computers advertising the GlanceRelay Bluetooth service. Automatic updates are currently unavailable. The applications use ad-hoc signing; the installers are unsigned and have not been notarized. Intel packages still require hardware validation. Configuration lives in `~/Library/Application Support/GlanceRelay/`. An iPhone client is outside the current scope.

## License

© 2026 AriesOxO. GlanceRelay source code is licensed under the [MIT License](LICENSE.md). Use, modification, commercial use and redistribution are permitted provided the copyright and permission notices are retained. The software is provided without warranty. Third-party components retain their own licenses in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

GlanceRelay supports the [LINUX DO community](https://linux.do/) and its spirit of open exchange.
