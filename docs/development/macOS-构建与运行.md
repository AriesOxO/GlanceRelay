---
category: 开发
status: 双架构构建与自动发布
references: [../../macos/GlanceRelay.Server.csproj, ../../macos/native/Telemetry.swift, ../../macos/native/Main.swift, ../../macos/MacUpdates.cs, ../../macos/MetalFrames.cs, ../../desktop/ReleaseCheck.cs, ../../scripts/Build-Mac.sh, ../../tests/macos.test.py, ../../.github/workflows/build.yml]
last_updated: 2026-12-24
---

# macOS 构建与运行

## 范围与结构

支持 macOS 13 以上的 Intel x64 与 Apple Silicon arm64 服务端，支持 Android 8.0 以上客户端和微信小程序候选版。当前不开发 iPhone 客户端。

`macos/` 链接已有配置、HTTPS、二维码、浏览器会话与协议模型；`native/Bluetooth.swift` 注册 SDP 服务并桥接 RFCOMM 到随机本机回环端口，`BluetoothServer.cs` 验证身份并加密快照；采集器由 Swift / C 原生实现，菜单栏使用 AppKit，不引用 Windows Forms、LibreHardwareMonitor 或 PawnIO。

```mermaid
flowchart LR
    M[AppKit 菜单栏] --> S[.NET 8 服务端]
    S --> C[Swift / C / IOKit 采集器]
    C --> H[真实快照与五分钟历史]
    H --> W[本机网页仪表盘]
    H --> A[HTTPS / Android 客户端]
    S --> B[IOBluetooth RFCOMM 原生桥]
    B --> A
    M --> Q[本机二维码配对]
    Q --> A
    Q --> WXM[微信小程序]
    S --> TCP[加密 TCP 47633]
    TCP --> WXM
    S --> BLE[回环会话与 CoreBluetooth GATT 桥]
    BLE --> WXM
```

## 微信通信验收

菜单栏启动服务后，微信可发现 Mac、申请配对或扫描二维码。游戏页与 Mac 网页共用前台 Metal 订阅。微信 BLE 和 Android RFCOMM 分别启动独立的蓝牙辅助进程，蓝牙权限不可用时仍可使用 Wi-Fi。

安装包构建后，运行 `./.tools/dotnet/dotnet build tests/MacMiniTests.csproj -c Release` 和 `node tests/macos-mini.test.cjs` 检查真实服务程序集与微信客户端的加密通信。测试使用模拟传感器和 BLE 回环连接。运行 `python3 tests/macos.test.py --mini-only` 验证安装包内服务端的发现、配对参数和握手。此模式关闭蓝牙辅助进程以免 CI 弹出权限窗口。两种架构的蓝牙广播、手机连接和前台帧率还需实机验收。

## 构建

准备 Apple Command Line Tools 与 Python 3；首次构建需要联网下载 .NET SDK 和依赖。`Prepare-Mac.sh` 从微软发布清单读取 `global.json` 固定版本，核对 SDK 的 SHA-512 后解压到 `.tools/dotnet/`。

```bash
./scripts/Build-Mac.sh         # 按顺序构建 arm64 与 x64
./scripts/Build-Mac.sh arm64   # 仅 Apple Silicon
./scripts/Build-Mac.sh x64     # 仅 Intel
```

产物位于 `artifacts/macos-{arm64,x64}/GlanceRelay.app`，安装包为 `artifacts/GlanceRelay-1.2.2-macos-{arm64,x64}.pkg`，哈希写入 `GlanceRelay-1.2.2-macos-SHA256SUMS.txt`。每个包自带对应架构的 .NET 与 ASP.NET Core 运行时。此入口只构建 Mac 应用和 Mac 安装包。安装包固定安装到 `/Applications/GlanceRelay.app`，注册 `cn.pulsedesk.glancerelay.server` 收据，不搜索或覆盖开发目录中的应用。

程序使用本地临时签名，仅用于源码构建与本地验证；正式分发还需 Developer ID 签名及 Apple 公证。

## GitHub 自动发布

正式安装包由 `.github/workflows/build.yml` 在 GitHub Actions 中构建、校验并发布。本地构建仅用于安装验证，不将本地安装包上传到 Release。自 v1.2.1 起，正式工作流统一构建 Windows、Android 和 Mac；`Build-Mac.sh` 仍是本地仅构建 Mac 的入口。

新版本同步所有端的产品版本，准备 `.github/v<版本>.md` 发布说明，再推送对应 `v<版本>` 标签。Actions 并行构建 Windows/Android 和 Mac 双架构，完成各平台检查后生成统一 SHA-256 清单，上传到同一个草稿并核对远端文件摘要，全部通过后公开发布。版本维护步骤见[构建与运行](构建与运行.md#全平台统一版本与发布)。

已有标签需要补发时，在主分支工作流中指定标签，保留原标签与源码：

```bash
gh workflow run build.yml --ref main -f release_tag=v1.2.1
```

留空 `release_tag` 只构建。补发适用于包含统一构建脚本的标签，可以接管未发布草稿，替换其中的同名资产；已公开版本不会覆盖。最终 Release 同时提供 Windows、Android、Mac 文件与统一 SHA-256 清单，Actions artifact 归档用于流水线传递与核验。

## 运行与配对

双击本机架构对应的 `.pkg`，在系统安装器中完成安装；管理员授权只在 macOS 系统提示框内输入。安装后打开 `/Applications/GlanceRelay.app`。升级前退出屏脉，安装不删除用户配置。开发时可执行 `./scripts/Start-Mac.sh` 打开构建目录中的应用。应用位于菜单栏，可打开面板、配对 Android、检查更新、查看关于信息和日志、退出服务。选择“配对 Android 手机”，在手机扫描二维码；使用同一局域网中的自动或 Wi-Fi 模式。Mac 支持经典蓝牙 RFCOMM 传输：允许应用访问蓝牙；首次发现电脑时若需要系统配对，可手动打开 macOS 蓝牙设置。手机在“设置 → 连接”选择“查找蓝牙服务端”，列表按屏脉专用蓝牙服务过滤其他设备，点击目标电脑后保存手动蓝牙模式；仍需该电脑二维码中的密钥完成身份认证。

打开游戏页后自动跟随前台应用，最后一台设备离开游戏页后停止采集。需要系统提供 `/usr/bin/metalperftrace` 且目标进程产生可读的 Metal 呈现统计。切出时停止监听，切回重新计时。网络测量单独启用。详见[游戏模式与系统监控](../discuss/游戏模式.md)。

本机面板只绑定 `127.0.0.1:47630`；Android 使用 HTTPS `47631`，微信使用加密 TCP `47633`，两者通过 UDP `47632` 发现服务。macOS 请求本地网络或防火墙访问时，允许此应用与自己的测试设备通信。

电脑名称读取 macOS 系统设置中的 `ComputerName`，旧配置中的默认主机名在启动时自动迁移；手工设置的自定义名称保留。

配置、证书及日志保存于 `~/Library/Application Support/GlanceRelay/`。配置目录权限为 `700`，密钥文件为 `600`，重启及覆盖应用保留配对身份。`GLANCERELAY_STATE_DIR`、`GLANCERELAY_METRICS` 和 `GLANCERELAY_BLUETOOTH` 用于隔离开发验证，不应指向不可信目录或程序。

## 图标与检查更新

应用包包含 `macos/GlanceRelay.icns`，并通过 `CFBundleIconFile` 声明应用图标。图标源为 `web/icon.svg`；修改后使用已准备的 Playwright 环境运行 `node scripts/build-icon.cjs --mac` 重新生成。正常 Mac 构建直接复制图标文件，无需安装浏览器。应用保持菜单栏运行方式。

菜单栏提供“检查更新…”和“每天自动检查更新”；本机网页“关于”页的按钮也会触发原生检查。设置与每日成功检查时间保存于现有配置目录。更新复用 Windows 的正式版查询、接口限流回退及 SHA-256 校验，按当前进程架构选择 `macos-arm64.pkg` 或 `macos-x64.pkg`。发现新版本后先询问用户，确认后下载并校验，打开系统安装器并退出服务；失败时提供重试或正式版本页入口。手机不能调用此安装入口。

## 采集能力

| 指标 | 数据来源与行为 |
| --- | --- |
| CPU | Mach CPU 时间差计算使用率；`sysctl` 读取真实型号 |
| 内存 | Mach 活跃、驻留及压缩页；系统物理内存总量，单位 GiB |
| 网络 | 活动 `en*` 网卡计数差，单位字节/秒；重连或计数重置不产生峰值 |
| 磁盘 | APFS 数据卷的真实总容量与剩余空间，单位 GiB |
| 进程 | `libproc` 读取可访问进程；按 CPU 使用率取前五项，内存单位 MiB |
| 温度 | IOHID 的 CPU/GPU 温度事件；SMC 可读温度键作为备用，丢弃异常值 |
| 频率 | IOReport 活动状态驻留时间 × IORegistry DVFS 表，加权得到 MHz；分别保留 E/P 核心频率，不作为每核瞬时频率 |
| 功耗 | SMC 或 IOReport 能耗差 / 实际采样间隔，单位 W；优先 PMP，macOS 27 不使用停滞的旧 CPU Energy 数据 |
| 风扇 | SMC `F*Ac` 的真实 RPM；只读，不控制风扇；无风扇机型返回空列表 |
| GPU | Metal 型号；IOReport 活动驻留比例或 IORegistry 利用率，驱动内存单位 MiB；Apple Silicon 共享内存不计为独立显存 |
| 不可用指标 | 硬件、虚拟机或系统未开放传感器时返回 `null`；Intel 当前频率依赖实际驱动计数器，不用标称频率填充 |

首次 CPU 样本需要建立时间基线，使用率为 `null`。采样每秒执行，五分钟历史最多 300 条。采集子进程异常时重启，服务退出时清理子进程。

## 验证

退出正在运行的菜单栏应用，然后执行：

```bash
python3 tests/macos.test.py             # 本机架构，真实采集和隔离服务测试
python3 tests/macos.test.py --app /Applications/GlanceRelay.app  # 已安装路径
python3 tests/macos-package.test.py --installed  # 双架构包与本机安装收据
python3 tests/macos.test.py --arch x64  # 需要 Intel Mac 或已有 Rosetta
npm test
node tests/platform.test.cjs
npm ci && npx playwright install chromium
npm run test:mac:browser               # Mac 本机网页验收与截图
```

测试覆盖真实指标、HTTPS 证书指纹、鉴权、二维码、UDP 发现、本机面板访问限制、实时流、历史、进程异常恢复、退出清理与配对持久化。结果和隔离状态存放在忽略提交的 `artifacts/macos-verification-*/`，请勿公开配对配置。跨架构编译不能替代目标架构实机和 Android 扫码验收。

浏览器验收自行启动隔离服务，检查真实数据显示、Mac 平台标签、主题、配对入口、刷新恢复和页面异常，结果保存在 `artifacts/macos-browser-*/`。已有兼容 Chromium 时可通过 `GLANCERELAY_CHROMIUM` 指定可执行文件。

安装包没有 Developer ID Installer 签名或 Apple 公证。应用的临时签名只用于本机验证。包升级保留配置；卸载时先退出屏脉，再从应用程序目录移除应用，配对配置由用户自行保留。
