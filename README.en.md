# GlanceRelay · Windows PC monitor for Android

[简体中文](README.md)

Turn an Android phone into a live second screen for a Windows PC. GlanceRelay shows CPU and GPU temperature, usage, frequency, power, memory, network traffic, disk capacity and active processes. It connects directly over Wi-Fi or Bluetooth without an account or cloud service.

![GlanceRelay dashboard](dashboard.png)

## Download

See the [latest release](https://github.com/AriesOxO/GlanceRelay/releases/latest).

- **Windows light EXE** for most users. It can download missing .NET 8 dependencies after confirmation.
- **Windows offline EXE** includes the runtime and works without internet access.
- **MSI** packages support managed installation.
- **Android APK** requires Android 8.0 or later.

Use one Windows package and the APK. Verify downloads with `SHA256SUMS.txt`.

## Quick start

1. Install the Windows package and follow the dependency and PawnIO prompts.
2. Install the APK on Android.
3. Open the Windows tray menu and choose **Pair phone**.
4. In the Android app choose **Pair**, scan the QR code, then keep the devices on the same network.
5. The app prefers Wi-Fi and can fall back to Bluetooth. Connection mode can be changed in settings.

The QR code and pairing text contain private keys. Do not share them.

## Features

- Live CPU, GPU, memory, network, disk, process and fan data.
- Wi-Fi HTTPS with certificate pinning and authenticated encrypted Bluetooth.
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

## License

GlanceRelay source code is licensed under [GPL-3.0-only](LICENSE.md). Third-party components retain their own licenses in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
