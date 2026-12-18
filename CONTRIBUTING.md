# 参与开发

提交自有代码前，请确认有权按 [GPL-3.0-only](LICENSE.md) 授权。引入第三方代码时请注明来源并保留版权和许可声明。

请先阅读[构建指南](docs/development/构建与运行.md)。提交变更时说明使用场景、改动和实际验证环境。报告问题请附上复现步骤、预期和实际结果，隐藏设备标识、配对码、网络地址及私密配置。

仅开发 Mac 服务端时，阅读 [macOS 构建指南](docs/development/macOS-构建与运行.md)，运行 `./scripts/Build-Mac.sh` 生成双架构 `.pkg`，安装后可执行 `python3 tests/macos-package.test.py --installed` 核对安装收据。退出服务后执行 `npm run test:mac`。浏览器验收使用 `npm run test:mac:browser`。说明验证的 CPU 架构；跨架构构建不能替代 Intel 实机测试。

网页基础检查只需 Node.js。浏览器验收请使用 Node.js 22.4 以上版本，先启动电脑端，再执行以下命令。

```powershell
npm ci
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path (Get-Location) '.tools/browsers'
npx playwright install chromium webkit
npm run test:browser
```

实机测试使用已配对的调试版和 ADB，会操作设置、相机及连接。请使用测试设备。多台设备连接时通过环境变量 `ANDROID_SERIAL` 指定目标。截图和验证结果保存在本地 artifacts 目录。
