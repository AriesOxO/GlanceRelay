---
category: 开发
status: 已定型
references: [requirements/扩展与兼容需求.md, design/架构与协议.md, development/构建与运行.md, development/macOS-构建与运行.md, testing/验证报告.md, testing/macOS-验证报告.md, testing/兼容与交互验收.md]
last_updated: 2026-12-20
---

# 屏脉 GlanceRelay 文档索引

统一产品版本 **1.4.0**，新增 USB 数据线直连并同步使用说明。发布范围为 Windows、Android 和 macOS。微信小程序正在开发中。

目标是将电脑的真实性能数据展示在 Android 仪表盘上。Windows x64 支持局域网或蓝牙；macOS Intel x64 与 Apple Silicon arm64 服务端支持局域网与经典蓝牙。自 v1.2.1 起，所有现有端统一产品版本并由 GitHub Actions 构建发布，通信协议保持 `1`。

技术栈：.NET 8 / Windows Forms / ASP.NET Core、LibreHardwareMonitor / PawnIO、Android Java / WebView、原生 HTML / CSS / JavaScript。安装环境准备程序使用 Windows 自带 .NET Framework / WinForms。Playwright 仅用于开发验收。

新增微信小程序候选版使用原生 WXML / WXSS / JavaScript 与 noble 加密组件，Windows 增加加密 TCP 和独立 BLE GATT 组件。候选版尚未纳入正式支持范围，真机与平台发布状态见专项验证报告。

小程序数据页已固定横屏，并通过 OPPO 微信真机观察到真实 Wi-Fi 数据和完整六卡布局。Windows BLE 启动状态误判已修复；BLE 连接稳定性标记为**待解决**。按用户最新要求暂停蓝牙修复，先排查微信 `backgroundfetch privacy fail`。

小程序设置已采用横屏分栏与独立滚动；首次进入自动触发隐私及蓝牙授权，设置中按失败原因只保留一个恢复操作。当前交互通过浏览器模拟，微信真机与蓝牙完整链路状态仍以专项验证报告为准。

小程序 BLE 发现已兼容服务数据 UUID，并通过已保存 UUID 或 GATT 特征核对筛选电脑，发现及连接扫描延长至十五秒；常亮等待页面准备完成。代码回归、界面模拟与本机隔离广播启动通过，当前 ADB 无连接设备，本轮手机无线链路尚未复测，详情见 [微信小程序验证](testing/微信小程序验证.md)。

2026-12-20 已修复同一 GATT 订阅重复握手及申请等待锁，完整卸载重装本机 1.3.0 服务端；用户确认电脑收到申请并可连接。最终候选增加显式指示订阅、发现与正式连接的所有权隔离、串行写入和认证双向保活。BLE 23 项、小程序完整检查 33 项及安装版接口 7 项通过；当前 ADB 无设备，两次自动真机调试未能连接，最新无线持续接收尚未通过。用户日志已确认常亮开启成功，尚未设置时的关闭错误按幂等处理。

公网连接技术可行，推荐各端主动出站连接 WSS 443 中继，保留端到端认证加密和本机管理边界；只形成[公网连接方案](discuss/公网连接方案.md)草案，未修改公网代码或部署。

微信 `backgroundfetch privacy fail` 已定位到基础库内部隐私缓存的私有请求，网络回退可独立成功，原生报错尚未消除，见[专项诊断](testing/微信隐私缓存预取错误.md)。[USB 数据线直连](design/USB数据线通道.md)通过 Android 原生客户端与 ADB USB 隧道实现，301 秒内收到 192 个真实快照、零非预期断开，不采用网络共享。微信不支持此直连方式，小程序提示使用原生客户端。

| 分类 | 文档 | 状态 |
| --- | --- | --- |
| 需求 | [扩展与兼容需求](requirements/扩展与兼容需求.md) | 已定型 |
| 设计 | [架构与协议](design/架构与协议.md) | 已定型 |
| 开发 | [构建与运行](development/构建与运行.md) | 全平台统一版本与发布 |
| 开发 | [使用说明](development/使用说明.md) | 1.4.0：安装、配对、USB 直连与连接排查 |
| 开发 | [macOS 构建与运行](development/macOS-构建与运行.md) | 双架构安装包、应用图标、蓝牙与原生检查更新 |
| 测试 | [验证报告](testing/验证报告.md) | 已定型 |
| 测试 | [macOS 验证报告](testing/macOS-验证报告.md) | 1.2.2 本机安装与更新入口验证，待界面确认 |
| 测试 | [兼容与交互验收](testing/兼容与交互验收.md) | 已定型 |
| 测试 | [全端体验检查报告](testing/全端体验检查报告.md) | 已定型：优化、安装与复验，保留实机边界 |
| 需求 | [微信小程序需求](requirements/微信小程序需求.md) | 进行中 |
| 设计 | [微信小程序通信](design/微信小程序通信.md) | 进行中 |
| 设计 | [无需扫码配对](design/无需扫码配对.md) | 已定型：发现、申请与电脑确认 |
| 讨论 | [公网连接方案](discuss/公网连接方案.md) | 草案：各端出站 WSS、中继、授权与验收范围 |
| 设计 | [USB 数据线直连](design/USB数据线通道.md) | 进行中：五分钟真实传输与 USB 重启恢复通过，已安装 |
| 测试 | [微信隐私缓存预取错误](testing/微信隐私缓存预取错误.md) | 进行中：基础库内部请求已定位，原生错误待解决 |
| 开发 | [微信小程序候选版](development/微信小程序候选版.md) | 进行中 |
| 测试 | [微信小程序验证](testing/微信小程序验证.md) | 进行中 |
