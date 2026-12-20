# Repository Guidelines

## Project Structure & Module Organization

- `desktop/`: .NET 8 Windows Forms collector, tray application, HTTPS server, and Bluetooth protocol.
- `android/`: native Java client; sources in `src/cn/pulsedesk/monitor/`, resources in `res/`.
- `web/`: shared HTML/CSS/JavaScript dashboard and `icon.svg`; bundled into both applications.
- `installer/` and `scripts/`: Windows installation helpers, dependency manifests, and build tooling.
- `tests/`: Node.js checks, Playwright acceptance scripts, C# self-tests, and Python installer checks.
- `docs/`: requirements, architecture, development, and testing documentation. Generated files belong in ignored `.tools/` and `artifacts/` directories.

## Build, Test, and Development Commands

Run commands from the repository root. Full builds require Windows x64, PowerShell 7, JDK 21 with `JAVA_HOME` configured, and Python 3.10+. The .NET SDK is pinned in `global.json`.

- `./scripts/Prepare-Tools.ps1`: prepare and verify local build dependencies.
- `./scripts/Build-All.ps1`: build both applications and package release artifacts.
- `./scripts/Build-Desktop.ps1`: build only the Windows collector.
- `./scripts/Start-Desktop.ps1`: launch the built collector and tray interface.
- `npm test`: run dependency-free dashboard data checks.
- `node tests/platform.test.cjs`: check platform detection and screen protection.
- `dotnet run --project tests/SelfTests.csproj -c Release`: verify authentication, encryption, and updates (Windows).

## Coding Style & Naming Conventions

Follow surrounding code: two-space JavaScript indentation; four spaces for C#, Java, Python, and PowerShell. Use PascalCase for C# types/methods and Java classes; camelCase for Java/JavaScript methods and variables. Keep script names descriptive, such as `Build-Android.ps1`. No formatter or linter is configured. Preserve LF endings and existing PowerShell UTF-8 BOM encoding for Windows compatibility.

## Testing Guidelines

Tests use custom assertions, Playwright, and C# self-tests; no coverage threshold is configured. Follow `tests/*.test.cjs`, `tests/*.test.py`, and `*Tests.cs` naming patterns. Run relevant checks before submitting. Desktop builds and C# self-tests must run sequentially because they share build intermediates.

For browser acceptance, use Node.js 22.4+, run `npm ci` and `npx playwright install chromium` with `PLAYWRIGHT_BROWSERS_PATH` set to `.tools/browsers`, start the collector, then run `npm run test:browser`. `npm run test:phone` requires an already-paired debug APK and an authorized ADB test device; select it with `ANDROID_SERIAL`.

## Commit & Pull Request Guidelines

Use concise Chinese, action-oriented subjects, matching Git history; Conventional Commits prefixes are not established. Keep commits focused. PRs should describe the use case, changes, verification commands and environment, and relevant issues. Include screenshots for dashboard changes.

## Security & Configuration Tips

Keep pairing keys, certificates, signing materials, and private configuration out of commits and reports. Preserve third-party notices and MIT licensing for project-owned code. Read `CONTRIBUTING.md` before contributing.
