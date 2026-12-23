# Repository Guidelines

## 跨端功能验收

所有用户可见功能默认同步 Android、Windows 网页、Mac 网页和微信小程序。平台限制导致无法同步时，必须明确说明原因。微信小程序即使尚未上架，也必须同步开发、构建和验收，产品版本跟随 package.json。每次变更运行 npm run test:parity 刷新本地候选目录并验证跨端行为，为新功能补充一致性用例。微信上架独立进行，不影响其他平台发布。未经授权不上传微信平台。

## Project Structure

- `desktop/` contains the .NET Windows collector and tray app. `bluetooth/` provides Windows BLE support.
- `macos/` shares server code with `desktop/`. Native Swift/C collectors and AppKit controls live in `macos/native/`.
- `android/` holds Java sources under `src/cn/pulsedesk/monitor/` and resources under `res/`.
- `web/` supplies the shared dashboard and `icon.svg`. For WeChat, edit pages in `miniprogram/` and rebuild generated bundles from `miniprogram-src/crypto.js` and `web/core.js`.

## Build and Run

Read `CONTRIBUTING.md` and the relevant guide in `docs/development/`. Run commands from the repository root. Use the SDK pinned in `global.json`.

- On Windows x64 with PowerShell 7, JDK 21 (`JAVA_HOME` set) and Python 3.10+, run `./scripts/Prepare-Tools.ps1`, then `./scripts/Build-All.ps1` to package Windows and Android. Launch with `./scripts/Start-Desktop.ps1`.
- On macOS, install Apple Command Line Tools and Python 3. Run `./scripts/Build-Mac.sh` for both architectures, then `./scripts/Start-Mac.sh`.
- For WeChat, run `npm ci` then `npm run build:mini` to refresh `artifacts/miniprogram-candidate/`.

## Coding Style

Indent JavaScript with two spaces and C#, Java, Python and PowerShell with four. Use PascalCase for C# types and methods and Java classes. Use camelCase for Java and JavaScript methods and variables. Preserve existing PowerShell BOMs. No formatter or linter is configured.

## Testing Guidelines

Under `tests/`, follow `*.test.cjs`, `*.test.py` and `*Tests.cs`. No coverage threshold is configured.

- Run `npm test` for dashboard data and `npm run test:mini -- --unit-only` for WeChat client logic.
- Run `dotnet run --project tests/SelfTests.csproj -c Release` after Windows builds finish. They share intermediate files.
- For Playwright, use Node.js 22.4+, run `npm ci`, set `PLAYWRIGHT_BROWSERS_PATH` to the absolute path of `.tools/browsers`, then run `npx playwright install chromium webkit`. Check layouts with `npm run test:controls`.
- Start the Windows collector before `npm run test:browser`. Quit the Mac service before `npm run test:mac` or `npm run test:mac:browser`.
- Run `npm run test:phone` only on an authorized ADB test device with a paired debug APK. Select it with `ANDROID_SERIAL`. Tests change settings and use the camera.

## Commits and Pull Requests

Write focused Chinese commit subjects such as `优化各端控件布局`. Describe the use case, changes, verification commands and environment. Link relevant issues and include screenshots for UI changes. Redact pairing data, device identifiers and signing credentials.

## Releases

Preserve MIT and third-party notices. Synchronize product versions with `package.json`, increment the Android version code and run `python3 scripts/verify-versions.py`. GitHub Actions builds official releases from tags.
