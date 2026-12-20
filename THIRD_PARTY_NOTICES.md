# 第三方组件说明

屏脉自有代码采用 GPL-3.0-only。下列第三方组件保留各自的版权及许可。发行目录包含相应原始许可文本；原文须保持完整，中文说明不能替代原始许可证。

| 组件 | 版本 | 许可 | 用途与来源 |
| --- | --- | --- | --- |
| LibreHardwareMonitorLib | 0.9.6 | MPL-2.0；部分内部组件另有许可 | [硬件传感器采集与源代码](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) |
| InTheHand.Net.Bluetooth | 4.2.2 | MIT | [Windows RFCOMM 传输](https://github.com/inthehand/32feet) |
| QRCoder | 1.9.0 | MIT | [生成配对二维码](https://github.com/codebude/QRCoder) |
| ZXing Core | 3.5.3 | Apache-2.0 | [手机二维码解码](https://github.com/zxing/zxing) |
| PawnIO 官方安装器 | 2.2.0 | GPL-2.0-or-later 与官方例外 | [已签名硬件访问驱动与源代码](https://github.com/namazso/PawnIO) |
| .NET 与 Windows 桌面运行时 | 8.0.34 | MIT 与附带第三方许可 | [微软运行时与源代码](https://github.com/dotnet) |
| noble-ciphers | 1.3.0 | MIT | [小程序 AES-GCM 加解密](https://github.com/paulmillr/noble-ciphers) |
| noble-hashes | 1.8.0 | MIT | [小程序 HMAC-SHA256 认证](https://github.com/paulmillr/noble-hashes) |
| Android Platform Tools / ADB | 33.0.2 | Apache-2.0 与原始 NOTICE 所列组件许可 | [USB 数据线直连工具与源代码](https://android.googlesource.com/platform/packages/modules/adb/) |

NuGet 的精确传递依赖保存在 `desktop/packages.lock.json`，对应元数据与许可见 NuGet 官方包页面。自包含运行时的原始 `LICENSE.txt` 和 `THIRD-PARTY-NOTICES.txt` 保留在电脑发行目录。

macOS 服务端仅引用 QRCoder 和 .NET / ASP.NET Core 运行时，依赖锁文件为 `macos/packages.lock.json`。AppKit、Darwin 与 Metal 使用操作系统提供的框架，不将 Apple 系统框架复制到发行包。Mac 包保留 QRCoder 和所含微软运行时的许可文本。硬件采集参考 macmon 的 AppleSMC / IOReport / IOHID ABI、频率驻留和传感器命名实现（MIT，https://github.com/vladkens/macmon）；原始许可保存在 `licenses/macmon-MIT.txt` 并随应用分发。IOKit 与 IOReport 同样由系统提供。

LibreHardwareMonitor 的源代码及内部第三方声明位于其官方仓库。项目只引用发布的库，未修改库源码。其 MPL 许可与传递依赖许可独立适用于各自组件。

Android 无广告、统计或云端 SDK。ZXing 的许可声明在 Android 设置的设备信息中提供，也随发行包单独分发。

Windows 电脑端随包提供经过 SHA-256 校验的 ADB 及两个 Windows USB 支持库，原始完整第三方声明保留在 `电脑端/usb/NOTICE.txt`。ADB 只选用已授权的 USB 手机，建立客户端 HTTPS 数据端口的有线隧道；不采用网络共享。macOS 复用直连协议，主机需提供自己的 ADB 工具。

PawnIO 安装器保持官方签名且未修改，安装时使用官方正常模式，不选择非受限版本。项目不修改驱动或其模块。Playwright 仅作为开发测试依赖，不进入运行时发行包。

小程序的 noble 原始 MIT 许可位于 `miniprogram/licenses/`，构建时从锁定版本的 npm 包复制。esbuild 0.25.12 仅作为开发构建依赖，不进入小程序运行时。BLE 组件通过 Windows SDK 的 C#/WinRT 投影调用系统接口，保留发布目录中微软附带的许可文件。
微信小程序连接申请新增 `@noble/curves` 1.9.7（MIT），用于 P-256 临时密钥交换。许可随小程序候选包保留在 `miniprogram/licenses/noble-curves-MIT.txt`。
