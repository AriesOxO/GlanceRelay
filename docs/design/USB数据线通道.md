---
category: 设计
status: 进行中
references: [../requirements/微信小程序需求.md, ../requirements/扩展与兼容需求.md, 微信小程序通信.md, 架构与协议.md, ../testing/微信小程序验证.md]
last_updated: 2026-12-20
---

# USB 数据线直连

## 目标与支持范围

按用户要求，通过 USB 数据线直接传输电脑指标。Android 原生客户端使用已授权的 ADB USB 隧道，不创建网卡或启用网络共享。Windows 随包提供校验后的 ADB 和完整许可，macOS 可使用本机已有的 ADB。

[微信 TCP 官方限制](https://developers.weixin.qq.com/miniprogram/dev/api/network/tcp/wx.createTCPSocket)禁止连接本机 IP，微信也未开放 USB 设备直连接口。因此直接 USB 保底通道由 Android 版屏脉提供；小程序扫描直连二维码时提示使用原生客户端，不保存错误配对。原网络共享实现已撤回，当前代码不检测 RNDIS/NCM 网卡或添加 USB 网络防火墙规则。

## 使用流程

1. 使用数据线连接 Android 手机和电脑，在手机开启 USB 调试并授权电脑。
2. 在电脑端“配对手机”点击“USB 数据线直连”。电脑检查 USB 手机并建立数据隧道。
3. 用 Android 版屏脉扫描专用二维码，自动保存 USB 模式，显示“USB 数据线 · 已连接”。
4. 拔线后显示中断；接回已授权手机时电脑恢复隧道，客户端重新连接。手机前后台仍使用原生命周期。
5. 电脑端可恢复普通二维码，Android 客户端可切回其他连接模式。

仅充电线不能承担此通道。USB 调试授权和 Android USB 驱动属于系统前置条件，当前测试手机已有授权和驱动。未授权或接入多台 USB 手机时提供明确错误，不绕过系统确认。

## 传输链路

```mermaid
flowchart LR
  UI[Android 仪表盘] --> H[本机 HTTPS：127.0.0.1:47631]
  H --> D[手机 adbd]
  D -->|USB 数据线| A[电脑 ADB 服务]
  A --> S[电脑 HTTPS 47631]
  S --> C[单一硬件采集缓存]
```

手机回环 TCP 是应用连接 USB 隧道的本机入口，跨设备数据经过 ADB 的 USB 传输。Wi-Fi、蓝牙和网络共享不参与这条跨设备链路。Android 允许此回环入口，微信小程序受另一套接口限制。

原生客户端保留 HTTPS、服务器证书 SHA-256 固定、Bearer 配对密钥、电脑身份和快照序号校验，不创建第二个采集循环。原配对的局域网地址保留，USB 模式内部选择手机回环地址，切回其他模式仍使用原地址。

## 电脑端处理

`UsbBridge` 使用 `adb -d` 明确选择 USB 手机，ADB 服务端固定为电脑回环 5037。只建立 `reverse --no-rebind tcp:47631 tcp:47631`，不映射 47630 管理端口；发生端口冲突时拒绝覆盖。

`POST /api/usb/enable` 要求本机访问、有效 Bearer 密钥和 `X-GlanceRelay: usb`。成功后，本机配置与二维码提供 `mode: usb`、`usbProtocol: 1`。配对读取仍限本机，远程已配对客户端不能读取密钥或二维码。

每两秒检查已启用的隧道，操作串行、单次命令超时五秒，缺失映射时恢复同一数据端口。退出时只清理由本次创建且仍匹配的映射，不删除其他映射或结束用户的 ADB 服务。状态和错误不输出设备序列号或配对密钥。

Windows 使用 Android Platform Tools 33.0.2，固定官方来源与 SHA-256；随包包含 adb.exe、两个 USB 支持库和完整 NOTICE，构建自动准备。

## 验证记录

- 小程序完整检查 34 项通过，包含拒绝 USB 直连二维码。
- C# 自测 13 项通过，新增端口匹配、USB 选择、退出清理及冲突保护。
- USB 配对与接口检查 7 项通过，执行真实 C# 服务和浏览器，ADB 响应为明确夹具。
- Android 新调试包已安装到小米 8。真实设备已通过 USB 隧道接收真实 CPU、内存和递增快照；电脑 HTTPS 对端进程是 ADB，未出现 RNDIS/NCM 网卡。
- 五分钟真实 USB 传输通过：301 秒、192 个不同快照序号、零非预期断开，CPU 与内存指标有效，所有后续观察均显示 USB 标签。结果位于本机 `artifacts/usb-android-live-verification.json`；通过应用调试入口启动，不表述为物理触摸验收。
- 已安装最终版本后，重启手机 adbd 的 USB 传输，电脑自动重建映射，原生客户端九秒内恢复并收到三份新快照，标签为 USB。结果位于 `artifacts/usb-recovery-verification.json`；这是实际 USB 传输重启对照，未将它表述为物理拔线。
- Windows 完整卸载重装均退出 0，配对配置与证书哈希不变，安装文件匹配清单，三个端口由同一新进程监听。安装版接口检查 7 项通过；真实 USB 手机下的电脑端直连按钮、协议字段和二维码入口也通过。

功能尚未正式发布。iPhone、其他 Android 厂商驱动和 macOS 实机未覆盖。蓝牙稳定性与微信隐私缓存私有接口错误分别保持待解决。
