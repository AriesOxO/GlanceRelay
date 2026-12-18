import AppKit
import Darwin

final class AppDelegate: NSObject, NSApplicationDelegate {
    private var item: NSStatusItem?
    private var server: Process?
    private var log: FileHandle?
    private var signals: [DispatchSourceSignal] = []
    private var quitting = false
    private let base = "http://127.0.0.1:47630/"

    func applicationDidFinishLaunching(_ notification: Notification) {
        for number in [SIGTERM, SIGINT] {
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
            source.setEventHandler { NSApp.terminate(nil) }
            source.resume(); signals.append(source)
        }
        let peers = NSRunningApplication.runningApplications(withBundleIdentifier: Bundle.main.bundleIdentifier ?? "cn.pulsedesk.glancerelay")
        if peers.contains(where: { $0.processIdentifier != getpid() }) {
            openPanel(); NSApp.terminate(nil); return
        }
        let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        status.button?.image = NSImage(systemSymbolName: "waveform.path.ecg", accessibilityDescription: "屏脉服务端")
        status.button?.toolTip = "屏脉 · Mac 性能监控"
        let menu = NSMenu()
        for (title, action) in [("打开监控面板", #selector(openPanel)), ("配对 Android 手机…", #selector(pairPhone)),
                                ("蓝牙连接设置…", #selector(bluetoothSettings)), ("关于屏脉…", #selector(about)), ("打开日志目录", #selector(openLogs))] {
            let entry = NSMenuItem(title: title, action: action, keyEquivalent: "")
            entry.target = self; menu.addItem(entry)
        }
        menu.addItem(.separator())
        let quit = NSMenuItem(title: "退出屏脉", action: #selector(exitApp), keyEquivalent: "q")
        quit.target = self; menu.addItem(quit)
        status.menu = menu; item = status
        do {
            let resources = Bundle.main.resourceURL!
            let process = Process()
            process.executableURL = resources.appendingPathComponent("server/GlanceRelay.Server")
            process.currentDirectoryURL = resources
            var environment = ProcessInfo.processInfo.environment
            environment["GLANCERELAY_METRICS"] = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/GlanceRelay.Metrics").path
            environment["GLANCERELAY_BLUETOOTH"] = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/GlanceRelay.Bluetooth").path
            process.environment = environment
            let folder = stateDirectory()
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            let path = folder.appendingPathComponent("launcher.log")
            if !FileManager.default.fileExists(atPath: path.path) { FileManager.default.createFile(atPath: path.path, contents: nil, attributes: [.posixPermissions: 0o600]) }
            log = try FileHandle(forWritingTo: path); try log?.seekToEnd()
            process.standardOutput = log; process.standardError = log
            process.terminationHandler = { [weak self] _ in
                DispatchQueue.main.async {
                    guard let self, !self.quitting else { return }
                    self.fail("服务端已停止，请检查端口占用及日志后重新启动。")
                }
            }
            try process.run(); server = process
            if !CommandLine.arguments.contains("--background") { waitForPanel(attempt: 0) }
        } catch { fail("无法启动 Mac 服务端，请检查应用文件是否完整。") }
    }

    private func waitForPanel(attempt: Int) {
        guard !quitting, attempt < 40 else { return }
        URLSession.shared.dataTask(with: URL(string: base + "api/health")!) { [weak self] _, response, _ in
            DispatchQueue.main.async {
                guard let self, !self.quitting else { return }
                if (response as? HTTPURLResponse)?.statusCode == 200 { self.openPanel() }
                else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { self.waitForPanel(attempt: attempt + 1) } }
            }
        }.resume()
    }
    private func fail(_ message: String) {
        let alert = NSAlert(); alert.messageText = "屏脉服务端"; alert.informativeText = message
        alert.addButton(withTitle: "关闭"); NSApp.activate(ignoringOtherApps: true); alert.runModal()
        NSApp.terminate(nil)
    }
    private func stateDirectory() -> URL {
        if let custom = ProcessInfo.processInfo.environment["GLANCERELAY_STATE_DIR"] { return URL(fileURLWithPath: custom) }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/GlanceRelay")
    }
    @objc private func openPanel() { NSWorkspace.shared.open(URL(string: base)!) }
    @objc private func pairPhone() { NSWorkspace.shared.open(URL(string: base + "#connect")!) }
    @objc private func about() { NSWorkspace.shared.open(URL(string: base + "#about")!) }
    @objc private func bluetoothSettings() { NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.BluetoothSettings")!) }
    @objc private func openLogs() { NSWorkspace.shared.open(stateDirectory()) }
    @objc private func exitApp() { NSApp.terminate(nil) }
    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        if let server, server.isRunning {
            server.terminate()
            let deadline = Date().addingTimeInterval(5)
            while server.isRunning, Date() < deadline { Thread.sleep(forTimeInterval: 0.05) }
            if server.isRunning { kill(server.processIdentifier, SIGKILL) }
        }
        try? log?.close()
        if let item { NSStatusBar.system.removeStatusItem(item) }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
