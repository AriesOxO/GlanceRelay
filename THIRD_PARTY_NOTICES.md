# 第三方组件说明

项目复用以下组件，不修改其许可证。发行目录包含相应原始许可文本；原文须保持完整，中文说明不能替代原始许可证。

| 组件 | 版本 | 许可 | 用途与来源 |
| --- | --- | --- | --- |
| LibreHardwareMonitorLib | 0.9.6 | MPL-2.0；部分内部组件另有许可 | [硬件传感器采集与源代码](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) |
| InTheHand.Net.Bluetooth | 4.2.2 | MIT | [Windows RFCOMM 传输](https://github.com/inthehand/32feet) |
| QRCoder | 1.9.0 | MIT | [生成配对二维码](https://github.com/codebude/QRCoder) |
| ZXing Core | 3.5.3 | Apache-2.0 | [手机二维码解码](https://github.com/zxing/zxing) |
| PawnIO 官方安装器 | 2.2.0 | GPL-2.0-or-later 与官方例外 | [已签名硬件访问驱动与源代码](https://github.com/namazso/PawnIO) |
| psutil | 7.2.2 | BSD-3-Clause | [跨平台性能采集](https://github.com/giampaolo/psutil) |
| python-qrcode | 8.3 | BSD-3-Clause | [Mac 配对二维码](https://github.com/lincolnloop/python-qrcode) |
| .NET 与 Windows 桌面运行时 | 8.0.34 | MIT 与附带第三方许可 | [微软运行时与源代码](https://github.com/dotnet) |

NuGet 的精确传递依赖保存在 `desktop/packages.lock.json`，对应元数据与许可见 NuGet 官方包页面。自包含运行时的原始 `LICENSE.txt` 和 `THIRD-PARTY-NOTICES.txt` 保留在电脑发行目录。

LibreHardwareMonitor 的源代码及内部第三方声明位于其官方仓库。项目只引用发布的库，未修改库源码。其 MPL 许可与传递依赖许可独立适用于各自组件。

Android 无广告、统计或云端 SDK。ZXing 的许可声明在 Android 设置的设备信息中提供，也随发行包单独分发。

PawnIO 安装器保持官方签名且未修改，安装时使用官方正常模式，不选择非受限版本。项目不修改驱动或其模块。Playwright 仅作为开发测试依赖，不进入运行时发行包。
