---
category: 开发
status: 已定型
references: [requirements/扩展与兼容需求.md, design/架构与协议.md, development/构建与运行.md, development/macOS-构建与运行.md, testing/验证报告.md, testing/macOS-验证报告.md, testing/兼容与交互验收.md]
last_updated: 2026-12-19
---

# 屏脉 GlanceRelay 文档索引

目标是将电脑的真实性能数据展示在 Android 仪表盘上。Windows x64 支持局域网或蓝牙；macOS Intel x64 与 Apple Silicon arm64 服务端支持局域网与经典蓝牙。自 v1.2.1 起，所有现有端统一产品版本并由 GitHub Actions 构建发布，通信协议保持 `1`。

技术栈：.NET 8 / Windows Forms / ASP.NET Core、LibreHardwareMonitor / PawnIO、Android Java / WebView、原生 HTML / CSS / JavaScript。安装环境准备程序使用 Windows 自带 .NET Framework / WinForms。Playwright 仅用于开发验收。

| 分类 | 文档 | 状态 |
| --- | --- | --- |
| 需求 | [扩展与兼容需求](requirements/扩展与兼容需求.md) | 已定型 |
| 设计 | [架构与协议](design/架构与协议.md) | 已定型 |
| 开发 | [构建与运行](development/构建与运行.md) | 全平台统一版本与发布 |
| 开发 | [macOS 构建与运行](development/macOS-构建与运行.md) | 双架构安装包、应用图标、蓝牙与原生检查更新 |
| 测试 | [验证报告](testing/验证报告.md) | 已定型 |
| 测试 | [macOS 验证报告](testing/macOS-验证报告.md) | 1.2.2 本机安装与更新入口验证，待界面确认 |
| 测试 | [兼容与交互验收](testing/兼容与交互验收.md) | 已定型 |
