import AppKit
import Darwin

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let commands = Pipe()
    private let canTrace = FileManager.default.isExecutableFile(atPath: "/usr/bin/metalperftrace")
    private var followFront = UserDefaults.standard.object(forKey: "followFront") as? Bool ?? true
    private var candidate: NSRunningApplication?
    private var game: NSRunningApplication?
    private var gameActive: Bool?
    private var networkAddress = ""

    private var item: NSStatusItem?
    private var server: Process?
    private var log: FileHandle?
    private var signals: [DispatchSourceSignal] = []
    private var quitting = false
    private var updateItem: NSMenuItem?
    private var automaticItem: NSMenuItem?
    private var updateTimer: Timer?
    private var updateHelper: Process?
    private var updating = false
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
                                ("关于屏脉…", #selector(about)), ("打开日志目录", #selector(openLogs))] {
            let entry = NSMenuItem(title: title, action: action, keyEquivalent: "")
            entry.target = self; menu.addItem(entry)
        }
        menu.addItem(.separator())
        let frames = menu.addItem(withTitle: "游戏帧率", action: nil, keyEquivalent: "")
        let targets = NSMenu(title: frames.title)
        targets.delegate = self
        frames.submenu = targets
        let network = menu.addItem(withTitle: "网络测量…", action: #selector(measureNetwork), keyEquivalent: "")
        network.target = self
        menu.addItem(.separator())
        let check = NSMenuItem(title: "检查更新…", action: #selector(manualCheckUpdate), keyEquivalent: "")
        check.target = self; menu.addItem(check); updateItem = check
        let automatic = NSMenuItem(title: "每天自动检查更新", action: #selector(toggleUpdates), keyEquivalent: "")
        automatic.target = self
        automatic.state = FileManager.default.fileExists(atPath: stateDirectory().appendingPathComponent("updates-disabled").path) ? .off : .on
        menu.addItem(automatic); automaticItem = automatic
        menu.addItem(.separator())
        let quit = NSMenuItem(title: "退出屏脉", action: #selector(exitApp), keyEquivalent: "q")
        quit.target = self; menu.addItem(quit)
        status.menu = menu; item = status
        do {
            let resources = Bundle.main.resourceURL!
            let process = Process()
            process.executableURL = resources.appendingPathComponent("server/GlanceRelay.Server")
            signal(SIGPIPE, SIG_IGN)
            process.arguments = ["--menu"]
            process.standardInput = commands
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
            updateTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.pollUpdateRequest(); self?.pollPairingRequest(); self?.syncGame() }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.8) { [weak self] in self?.checkUpdate(manual: false) }
            scheduleAutomaticUpdate()
            if !CommandLine.arguments.contains("--background") { waitForPanel(attempt: 0) }
        } catch { fail("无法启动 Mac 服务端，请检查应用文件是否完整。") }
    }

    private func sendCommand(_ command: [String: Any]) {
        guard server?.isRunning == true, var data = try? JSONSerialization.data(withJSONObject: command) else { return }
        data.append(10)
        try? commands.fileHandleForWriting.write(contentsOf: data)
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        guard canTrace else {
            menu.addItem(withTitle: "此系统缺少 Metal 帧率工具", action: nil, keyEquivalent: "")
            return
        }
        let follow = menu.addItem(withTitle: "自动跟随前台应用", action: #selector(selectGame(_:)), keyEquivalent: "")
        follow.target = self
        follow.tag = 1
        follow.state = followFront ? .on : .off
        let off = menu.addItem(withTitle: "关闭采集", action: #selector(selectGame(_:)), keyEquivalent: "")
        off.target = self
        off.state = !followFront && game == nil ? .on : .off
        menu.addItem(.separator())
        let apps = NSWorkspace.shared.runningApplications.filter {
            $0.activationPolicy == .regular && !$0.isTerminated && $0.processIdentifier != getpid()
        }.sorted {
            if $0.isActive != $1.isActive { return $0.isActive }
            return ($0.localizedName ?? "") < ($1.localizedName ?? "")
        }
        for app in apps {
            let title = "\(app.localizedName ?? "应用") · \(app.processIdentifier)"
            let entry = menu.addItem(withTitle: title, action: #selector(selectGame(_:)), keyEquivalent: "")
            entry.target = self
            entry.representedObject = app
            entry.state = !followFront && game == app ? .on : .off
        }
    }

    @objc private func selectGame(_ sender: NSMenuItem) {
        followFront = sender.tag == 1
        UserDefaults.standard.set(followFront, forKey: "followFront")
        candidate = nil
        game = sender.representedObject as? NSRunningApplication
        gameActive = nil
        syncGame()
    }

    private func syncGame() {
        if followFront {
            guard canTrace else { return }
            let front = NSWorkspace.shared.frontmostApplication
            let next = front?.activationPolicy == .regular && front?.processIdentifier != getpid() ? front : nil
            // Stop immediately on focus loss, then wait for two matching ticks before starting.
            if candidate != next {
                candidate = next
                game = nil
            } else if game != next {
                game = next
                gameActive = nil
            }
            if game == nil && gameActive == true { gameActive = nil }
        }
        guard let target = game, !target.isTerminated else {
            if game != nil || gameActive == nil {
                game = nil
                gameActive = false
                sendCommand(["kind": "frames", "pid": 0, "name": "", "active": false, "automatic": followFront])
            }
            return
        }
        let active = target.isActive
        guard gameActive != active else { return }
        gameActive = active
        sendCommand(["kind": "frames", "pid": target.processIdentifier,
                     "name": target.localizedName ?? "应用", "active": active, "automatic": followFront])
    }

    @objc private func measureNetwork() {
        let alert = NSAlert()
        alert.messageText = "网络测量"
        alert.informativeText = "输入单个 IP 地址，每秒测量一次 ICMP 延迟。地址仅在本机使用，退出后清除。"
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
        field.stringValue = networkAddress
        field.placeholderString = "IPv4 或 IPv6"
        alert.accessoryView = field
        alert.window.initialFirstResponder = field
        alert.addButton(withTitle: "开始测量")
        alert.addButton(withTitle: "取消")
        if !networkAddress.isEmpty { alert.addButton(withTitle: "停止测量") }
        NSApp.activate(ignoringOtherApps: true)
        while true {
            let response = alert.runModal()
            if response == .alertThirdButtonReturn { networkAddress = ""; break }
            guard response == .alertFirstButtonReturn else { return }
            let input = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            var v4 = in_addr(), v6 = in6_addr()
            if (inet_pton(AF_INET, input, &v4) == 1 && (1..<224).contains(v4.s_addr.bigEndian >> 24)) ||
                (inet_pton(AF_INET6, input, &v6) == 1 && v6.__u6_addr.__u6_addr8.0 != 255 &&
                 withUnsafeBytes(of: v6, { $0.contains { $0 != 0 } })) {
                networkAddress = input
                break
            }
            alert.informativeText = "请输入有效的单播 IP 地址。"
        }
        sendCommand(["kind": "network", "address": networkAddress])
    }

    private func waitForPanel(attempt: Int) {
        guard !quitting else { return }
        if attempt >= 40 { fail("监控面板尚未就绪，请查看日志后重新启动。"); return }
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
        alert.addButton(withTitle: "打开日志目录"); alert.addButton(withTitle: "退出屏脉")
        NSApp.activate(ignoringOtherApps: true)
        if alert.runModal() == .alertFirstButtonReturn { openLogs() }
        NSApp.terminate(nil)
    }
    private func stateDirectory() -> URL {
        if let custom = ProcessInfo.processInfo.environment["GLANCERELAY_STATE_DIR"] { return URL(fileURLWithPath: custom) }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/GlanceRelay")
    }
    @objc private func openPanel() { NSWorkspace.shared.open(URL(string: base)!) }
    @objc private func pairPhone() { NSWorkspace.shared.open(URL(string: base + "#connect")!) }
    @objc private func about() { NSWorkspace.shared.open(URL(string: base + "#about")!) }
    @objc private func manualCheckUpdate() { checkUpdate(manual: true) }
    @objc private func toggleUpdates() {
        let disabled = stateDirectory().appendingPathComponent("updates-disabled")
        do {
            if automaticItem?.state == .on {
                try Data("关闭".utf8).write(to: disabled, options: .atomic)
                automaticItem?.state = .off
            } else {
                try FileManager.default.removeItem(at: disabled)
                automaticItem?.state = .on
                checkUpdate(manual: false)
            }
        } catch { updateFailure("无法保存自动检查设置，请检查日志目录的权限。") }
    }
    private func pollUpdateRequest() {
        guard !quitting, !updating else { return }
        let request = stateDirectory().appendingPathComponent("update-request")
        guard FileManager.default.fileExists(atPath: request.path) else { return }
        do { try FileManager.default.removeItem(at: request); checkUpdate(manual: true) }
        catch { updateFailure("无法读取检查更新请求，请检查日志目录的权限。") }
    }
    private func pollPairingRequest() {
        guard !quitting else { return }
        let request = stateDirectory().appendingPathComponent("pairing-request")
        guard FileManager.default.fileExists(atPath: request.path) else { return }
        do { try FileManager.default.removeItem(at: request); pairPhone() }
        catch { updateFailure("无法打开连接申请，请从菜单栏进入配对手机。") }
    }
    private func scheduleAutomaticUpdate() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 3600) { [weak self] in
            guard let self, !self.quitting else { return }
            self.checkUpdate(manual: false); self.scheduleAutomaticUpdate()
        }
    }
    private func runUpdateHelper(_ arguments: [String], completion: @escaping ([String: Any]?) -> Void) {
        let process = Process(), output = Pipe()
        process.executableURL = Bundle.main.resourceURL!.appendingPathComponent("server/GlanceRelay.Server")
        process.arguments = arguments; process.standardOutput = output; process.standardError = log
        process.environment = ProcessInfo.processInfo.environment
        do { try process.run(); updateHelper = process }
        catch { completion(nil); return }
        DispatchQueue.global(qos: .utility).async { [weak self] in
            let data = output.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            let result = process.terminationStatus == 0 ? (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] : nil
            DispatchQueue.main.async {
                guard let self, !self.quitting else { return }
                self.updateHelper = nil; completion(result)
            }
        }
    }
    private func checkUpdate(manual: Bool) {
        guard !quitting, !updating, manual || automaticItem?.state == .on else { return }
        updating = true; updateItem?.title = "正在检查更新…"
        runUpdateHelper(manual ? ["--check-update"] : ["--check-update", "--if-due"]) { [weak self] result in
            guard let self else { return }
            self.updateItem?.title = "检查更新…"
            guard let result else {
                if manual { self.updateFailure("检查失败，请重试或查看正式版本。") }
                self.updating = false
                return
            }
            let message = result["message"] as? String ?? "检查失败，请重试或查看正式版本。"
            guard let next = result["next"] as? String else {
                if manual {
                    if message.contains("失败") { self.updateFailure(message) }
                    else { self.updateAlert(message).runModal() }
                }
                self.updating = false
                return
            }
            let alert = self.updateAlert("发现新版本 " + next + "，当前版本 " + (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "") + "。\n下载并校验后打开 macOS 安装器，屏脉将退出。")
            let scroll = NSTextView.scrollableTextView()
            scroll.frame = NSRect(x: 0, y: 0, width: 360, height: 164)
            scroll.borderType = .bezelBorder
            if let notes = scroll.documentView as? NSTextView {
                notes.isEditable = false
                notes.isRichText = false
                notes.font = .systemFont(ofSize: 13)
                notes.textContainerInset = NSSize(width: 6, height: 8)
                notes.string = result["notes"] as? String ?? "暂未获取到更新说明。"
                notes.setAccessibilityLabel("更新内容")
                notes.scrollToBeginningOfDocument(nil)
            }
            alert.accessoryView = scroll
            alert.buttons[0].title = "稍后"
            alert.addButton(withTitle: "下载安装")
            guard alert.runModal() == .alertSecondButtonReturn else { self.updating = false; return }
            self.updating = true; self.updateItem?.title = "正在下载并校验更新…"
            self.runUpdateHelper(["--download-update", next]) { [weak self] download in
                guard let self else { return }
                self.updateItem?.title = "检查更新…"
                guard let path = download?["path"] as? String,
                      NSWorkspace.shared.open(URL(fileURLWithPath: path)) else {
                    self.updateFailure("下载安装包失败或 SHA-256 校验未通过，请重试或查看正式版本。")
                    self.updating = false
                    return
                }
                NSApp.terminate(nil)
            }
        }
    }
    private func updateAlert(_ message: String) -> NSAlert {
        let alert = NSAlert(); alert.messageText = "屏脉 · 检查更新"; alert.informativeText = message
        alert.addButton(withTitle: "确定"); NSApp.activate(ignoringOtherApps: true)
        return alert
    }
    private func updateFailure(_ message: String) {
        let alert = updateAlert(message); alert.addButton(withTitle: "查看正式版本")
        if alert.runModal() == .alertSecondButtonReturn {
            NSWorkspace.shared.open(URL(string: "https://github.com/AriesOxO/GlanceRelay/releases/latest")!)
        }
    }
    @objc private func openLogs() { NSWorkspace.shared.open(stateDirectory()) }
    @objc private func exitApp() { NSApp.terminate(nil) }
    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        updateTimer?.invalidate()
        try? commands.fileHandleForWriting.close()
        if let updateHelper, updateHelper.isRunning { updateHelper.terminate() }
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
