---
category: 开发
status: 已定型
references: [requirements/扩展与兼容需求.md, design/架构与协议.md, development/构建与运行.md, development/macOS-构建与运行.md, testing/验证报告.md, testing/macOS-验证报告.md, testing/兼容与交互验收.md]
last_updated: 2026-12-19
---

# 屏脉 GlanceRelay 文档索引

目标是将电脑的真实性能数据展示在 Android 仪表盘上。Windows x64 支持局域网或蓝牙；macOS Intel x64 与 Apple Silicon arm64 服务端支持局域网与经典蓝牙。自 v1.2.1 起，所有现有端统一产品版本并由 GitHub Actions 构建发布，通信协议保持 `1`。

技术栈：.NET 8 / Windows Forms / ASP.NET Core、LibreHardwareMonitor / PawnIO、Android Java / WebView、原生 HTML / CSS / JavaScript。安装环境准备程序使用 Windows 自带 .NET Framework / WinForms。Playwright 仅用于开发验收。

新增微信小程序候选版使用原生 WXML / WXSS / JavaScript 与 noble 加密组件，Windows 增加加密 TCP 和独立 BLE GATT 组件。候选版尚未纳入正式支持范围，真机与平台发布状态见专项验证报告。

小程序数据页已固定横屏，并通过 OPPO 微信真机观察到真实 Wi-Fi 数据和完整六卡布局。Windows BLE 启动状态误判已修复；用户最新反馈确认小程序 BLE 已能连接，但连接不稳定，下一步重点排查断流、重连与前后台生命周期。

小程序设置已采用横屏分栏与独立滚动；首次进入自动触发隐私及蓝牙授权，设置中按失败原因只保留一个恢复操作。当前交互通过浏览器模拟，微信真机与蓝牙完整链路状态仍以专项验证报告为准。

| 分类 | 文档 | 状态 |
| --- | --- | --- |
| 需求 | [扩展与兼容需求](requirements/扩展与兼容需求.md) | 已定型 |
| 设计 | [架构与协议](design/架构与协议.md) | 已定型 |
| 开发 | [构建与运行](development/构建与运行.md) | 全平台统一版本与发布 |
| 开发 | [macOS 构建与运行](development/macOS-构建与运行.md) | 双架构安装包、应用图标、蓝牙与原生检查更新 |
| 测试 | [验证报告](testing/验证报告.md) | 已定型 |
| 测试 | [macOS 验证报告](testing/macOS-验证报告.md) | 1.2.2 本机安装与更新入口验证，待界面确认 |
| 测试 | [兼容与交互验收](testing/兼容与交互验收.md) | 已定型 |
| 测试 | [全端体验检查报告](testing/全端体验检查报告.md) | 已定型：优化、安装与复验，保留实机边界 |
| 需求 | [微信小程序需求](requirements/微信小程序需求.md) | 进行中 |
| 设计 | [微信小程序通信](design/微信小程序通信.md) | 进行中 |
| 设计 | [无需扫码配对](design/无需扫码配对.md) | 已定型：发现、申请与电脑确认 |
| 开发 | [微信小程序候选版](development/微信小程序候选版.md) | 进行中 |
| 测试 | [微信小程序验证](testing/微信小程序验证.md) | 进行中 |
