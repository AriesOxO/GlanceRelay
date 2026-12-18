---
category: 测试
status: 本机安装验证通过，等待用户界面确认
references: [../development/macOS-构建与运行.md, ../../tests/macos.test.py, ../../tests/macos-package.test.py, ../../tests/macos-browser.test.cjs, ../../macos/MacUpdates.cs]
last_updated: 2026-12-19
---

# macOS 本地验证报告

## 环境与产物

2026-12-19，在 Apple M1、macOS 27.2.1 上本地构建 Intel x64 与 Apple Silicon arm64 服务端。使用固定的 .NET SDK 8.0.428 与 Apple Command Line Tools，仅构建 Mac 应用和 `.pkg`，产品版本保持 `1.2.2`。本轮没有新建版本标签或发布 Release。

安装包为 `artifacts/GlanceRelay-1.2.2-macos-{arm64,x64}.pkg`，SHA-256 清单位于 `artifacts/GlanceRelay-1.2.2-macos-SHA256SUMS.txt`。包内包含应用图标、原生菜单栏入口、硬件采集器、蓝牙桥、自包含运行时及许可文本。

通过 macOS 原生管理员授权执行系统 `installer`，arm64 覆盖安装成功，应用路径为 `/Applications/GlanceRelay.app`。收据 `cn.pulsedesk.glancerelay.server` 记录版本 `1.2.2`、卷 `/`、位置 `Applications`。安装后的全部文件与安装包内容逐一核对一致，应用签名有效；原有配对配置与证书摘要在升级后及重新启动后保持一致。

## 本轮修复

- 为应用包加入由 `web/icon.svg` 生成的 `.icns`，并补充 `CFBundleIconFile`；保持菜单栏应用方式。
- 移除只跳转系统设置的“蓝牙连接设置…”菜单，保留配对 Android 手机入口与原生蓝牙传输。
- 增加“检查更新…”和“每天自动检查更新”。本机网页“关于”页可触发原生检查，复用 Windows 的正式版查询、回退和 SHA-256 校验，选择对应架构的 `.pkg`，经用户确认后打开系统安装器。

## 验证结果

| 验证 | 结果 |
| --- | --- |
| 双架构安装包与真实安装 | `python3 tests/macos-package.test.py --installed`：30 项通过，覆盖哈希、安装域、最低系统版本、图标、固定路径、原生架构、签名、许可、收据及安装文件一致性 |
| 已安装服务端 | `python3 tests/macos.test.py --app /Applications/GlanceRelay.app`：44 项通过，覆盖真实指标、认证、证书、发现、实时流、历史、异常恢复、配置保留及更新接口访问限制 |
| 已安装路径网页 | Mac 浏览器验收 16 项通过，包括真实数据、电脑名称、二维码、主题、Mac 更新按钮和本机更新请求 |
| 更新辅助程序 | 实际联网查询返回“已是最新版本”；关闭自动检查时跳过请求；人工检查仍可执行并记录时间；拒绝下载当前版本 |
| 共享前端与 Android | 数据检查 12 项、平台检查 14 项、Android 连接页面回归 12 项通过 |
| 统一版本 | 所有端及网页保持 `1.2.2`，协议保持 `1` |

用户重新启动的正式安装路径服务端返回真实 CPU 数据，电脑名称与快照一致，蓝牙服务状态为可用。蓝牙连接此前由用户人工确认；本轮没有重新执行 Android 真机连接验收。

测试使用隔离目录；原始报告、日志和网页截图位于忽略提交的 `artifacts/macos-*`，不要公开测试配对配置。用户手动退出服务不计为程序故障。

## 验证范围

Intel x64 包完成构建、架构及签名检查，尚未在 Intel Mac 上运行；本机链接器提示缺少 x64 Swift Compatibility Packs 切片，但构建和包检查通过。其他 M 系列机型及 macOS 13 至 26 未重新验收。

本轮没有可安装的更高正式版本，因此未执行真实线上更新安装。下载和 SHA-256 校验沿用 Windows 逻辑；系统安装器已用于本轮 arm64 本地覆盖安装。原生更新弹窗及 Finder 图标显示需用户界面确认。应用使用临时签名，安装包未签名、未公证；iPhone 客户端不在范围内。

2026-12-18 的历史负载验收已确认 CPU 与 Metal GPU 负载下使用率、频率及功耗随负载变化；原始均值保存在本地 `artifacts/macos-sensor-load-report.json`，本轮未重复执行负载测试。
