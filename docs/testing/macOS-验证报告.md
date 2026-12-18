---
category: 测试
status: 本机安装验证通过
references: [../development/macOS-构建与运行.md, ../../tests/macos.test.py, ../../tests/macos-package.test.py, ../../tests/macos-browser.test.cjs]
last_updated: 2026-12-18
---

# macOS 本地验证报告

## 环境与产物

2026-12-18，在 Apple M1、macOS 27.2.1 上构建 Intel x64 与 Apple Silicon arm64 服务端。使用固定的 .NET SDK 8.0.428 与 Apple Command Line Tools，仅构建 Mac 应用及 `.pkg` 安装包。

安装包为 `artifacts/GlanceRelay-1.2.0-macos-{arm64,x64}.pkg`，SHA-256 清单位于 `artifacts/GlanceRelay-1.2.0-macos-SHA256SUMS.txt`。两包包含对应架构的原生菜单栏入口、硬件采集器、自包含运行时及许可文本。

通过 macOS 原生管理员授权执行系统 `installer`，arm64 安装及升级成功，实际应用路径为 `/Applications/GlanceRelay.app`。系统收据 `cn.pulsedesk.glancerelay.server` 记录版本 `1.2.0`、卷 `/`、位置 `Applications`。安装后的全部文件与安装包内容逐一核对一致，应用签名有效。

## 验证结果

| 验证 | 结果 |
| --- | --- |
| 双架构构建与包检查 | 两架构构建成功；24 项安装包验证通过，覆盖哈希、安装域、最低系统版本、固定路径、三层原生架构、签名、许可、安装收据与文件一致性 |
| 已安装服务端 | `python3 tests/macos.test.py --app /Applications/GlanceRelay.app`：40 项通过，覆盖真实硬件指标、鉴权、证书固定、二维码、UDP 发现、实时流、历史、异常恢复及配对持久化 |
| 构建与安装路径浏览器 | 已安装路径 14 项通过：真实 CPU 温度、二维码、卡片翻转、平台标签、主题、刷新恢复、存储脱敏及无页面异常 |
| 已安装菜单栏应用 | 7 项通过：启动、服务和采集器均来自安装目录、退出释放端口和子进程、重启保留身份 |
| CPU/GPU 实际负载 | 四个 CPU 负载进程与 Metal 计算负载验证通过，使用率、频率及功耗随负载变化；原始均值保存于 `artifacts/macos-sensor-load-report.json` |
| 共享前端回归 | `npm test` 12 项、`node tests/platform.test.cjs` 14 项通过 |

电脑名称改为读取系统 `ComputerName`，确认发现信息、配对信息、实时快照和页面显示一致；旧默认主机名自动迁移，用户自定义名称保留。通过安装器升级真实应用后，配对身份、密钥和证书保持不变。

本机已读到 CPU/GPU 温度、活动状态加权频率、功耗及 GPU 负载。温度来自 IOHID / SMC，功耗使用持续更新的 PMP 能耗计数器；macOS 27 上停滞的旧 CPU Energy 未用于展示。GPU 内存来自驱动计数器，共享内存不冒充独立显存。本机 SMC 未发现风扇，返回空列表。

服务测试使用独立配置目录；未认证请求返回 `401`，远程网页、二维码及浏览器会话接口返回 `404`。HTTPS 指纹与 Android 配对信息一致；重启保留身份与证书。原始报告、日志、隔离状态和截图位于忽略提交的 `artifacts/macos-*`，请勿公开测试配对配置。

## 待验收项

- 本机没有 Rosetta，Intel x64 包未运行；需 Intel Mac 验证实际传感器、GPU 驱动和运行兼容性。交叉链接提示缺少 x64 Swift Compatibility Packs 切片，链接和签名检查通过。
- 未连接 Android 实机；扫码、本地网络授权和设备防火墙仍需设备验收。
- 尚未验证 macOS 13 至 26 或其他 M 系列机型；硬件未提供有效读数时返回 `null`。Intel 当前 CPU 频率缺少可用驱动计数器时保持缺失，不使用标称频率代替。
- 应用使用临时签名，安装包未签名、未公证。当前不提供蓝牙及自动安装更新，iPhone 客户端不在范围内。
