import Foundation
import IOBluetooth
import Network
import Darwin

// The native radio channel carries the existing authenticated PD1 byte stream.
final class Relay: NSObject, IOBluetoothRFCOMMChannelDelegate {
    let channel: IOBluetoothRFCOMMChannel
    private let connection: NWConnection
    private weak var owner: BluetoothBridge?
    private let queue = DispatchQueue(label: "cn.pulsedesk.bluetooth.relay")
    private var closed = false

    init(channel: IOBluetoothRFCOMMChannel, port: UInt16, owner: BluetoothBridge) {
        self.channel = channel; self.owner = owner
        connection = NWConnection(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!, using: .tcp)
        super.init()
        channel.setDelegate(self)
        connection.stateUpdateHandler = { [weak self] state in
            guard let self else { return }
            switch state {
            case .ready: self.receive()
            case .failed, .cancelled: self.close()
            default: break
            }
        }
        connection.start(queue: queue)
    }

    func rfcommChannelData(_ channel: IOBluetoothRFCOMMChannel!, data pointer: UnsafeMutableRawPointer!, length: Int) {
        guard length > 0 else { return }
        let data = Data(bytes: pointer, count: length)
        queue.async { [weak self] in
            guard let self, !self.closed else { return }
            self.connection.send(content: data, completion: .contentProcessed { [weak self] error in
                if error != nil { self?.close() }
            })
        }
    }
    func rfcommChannelClosed(_ channel: IOBluetoothRFCOMMChannel!) { close() }
    private func receive() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] data, _, complete, error in
            guard let self, !self.closed else { return }
            if let data, !data.isEmpty {
                let mtu = max(1, Int(self.channel.getMTU()))
                let result: Bool = data.withUnsafeBytes { raw in
                    var offset = 0
                    while offset < data.count {
                        let length = min(mtu, data.count - offset)
                        if self.channel.writeSync(UnsafeMutableRawPointer(mutating: raw.baseAddress!.advanced(by: offset)), length: UInt16(length)) != kIOReturnSuccess { return false }
                        offset += length
                    }
                    return true
                }
                if !result { self.close(); return }
            }
            if complete || error != nil { self.close() } else { self.receive() }
        }
    }
    func close() {
        queue.async { [weak self] in
            guard let self, !self.closed else { return }
            self.closed = true; self.connection.cancel()
            DispatchQueue.main.async { self.channel.close(); self.owner?.remove(self.channel) }
        }
    }
}

final class BluetoothBridge: NSObject {
    private let port: UInt16
    private var record: IOBluetoothSDPServiceRecord?
    private var notification: IOBluetoothUserNotification?
    private var relays: [ObjectIdentifier: Relay] = [:]
    private var signals: [DispatchSourceSignal] = []
    private var powerTimer: Timer?

    init(port: UInt16) { self.port = port }
    func start() -> Bool {
        guard let host = IOBluetoothHostController.default(), host.powerState.rawValue == 1,
              let rawAddress = host.addressAsString(), !rawAddress.isEmpty else {
            status(false, "Mac 蓝牙未开启或权限未允许，请在系统设置中检查蓝牙。")
            return false
        }
        let service: [String: Any] = [
            "0001 - ServiceClassIDList": [Data([0x4f,0x90,0x3c,0xe3,0xe2,0xd0,0x4e,0x3e,0x9b,0x4b,0xf7,0x9b,0xe9,0x02,0x77,0x31])],
            "0004 - ProtocolDescriptorList": [
                [Data([0x01,0x00])],
                [Data([0x00,0x03]), ["DataElementType": 1, "DataElementSize": 1, "DataElementValue": 1]] as [Any],
            ],
            "0005 - BrowseGroupList": [Data([0x10,0x02])],
            "0100 - ServiceName": "屏脉性能监控",
            "LocalAttributes": ["Persistent": false],
        ]
        guard let published = IOBluetoothSDPServiceRecord.publishedServiceRecord(with: service) else {
            status(false, "Mac 蓝牙服务注册失败，请允许屏脉访问蓝牙。")
            return false
        }
        record = published
        var channel: BluetoothRFCOMMChannelID = 0
        guard published.getRFCOMMChannelID(&channel) == kIOReturnSuccess, channel > 0 else {
            stop(); status(false, "Mac 蓝牙通道不可用。"); return false
        }
        notification = IOBluetoothRFCOMMChannel.register(forChannelOpenNotifications: self,
            selector: #selector(opened(_:channel:)), withChannelID: channel,
            direction: kIOBluetoothUserNotificationChannelDirectionIncoming)
        guard notification != nil else { stop(); status(false, "Mac 蓝牙监听启动失败。"); return false }
        status(true, "蓝牙服务已启动；首次扫描请打开 Mac 系统蓝牙设置。", address: rawAddress.replacingOccurrences(of: "-", with: ":").uppercased())
        powerTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            guard let self else { return }
            if IOBluetoothHostController.default()?.powerState.rawValue != 1 {
                self.status(false, "Mac 蓝牙已关闭，请重新开启。"); self.stop(); exit(1)
            }
        }
        for number in [SIGTERM, SIGINT] {
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
            source.setEventHandler { [weak self] in self?.stop(); exit(0) }
            source.resume(); signals.append(source)
        }
        return true
    }
    @objc private func opened(_ notification: IOBluetoothUserNotification, channel: IOBluetoothRFCOMMChannel) {
        guard relays.count < 4 else { channel.close(); return }
        relays[ObjectIdentifier(channel)] = Relay(channel: channel, port: port, owner: self)
    }
    func remove(_ channel: IOBluetoothRFCOMMChannel) { relays.removeValue(forKey: ObjectIdentifier(channel)) }
    func stop() {
        powerTimer?.invalidate(); powerTimer = nil
        notification?.unregister(); notification = nil
        for relay in Array(relays.values) { relay.close() }
        _ = record?.remove(); record = nil
    }
    private func status(_ available: Bool, _ message: String, address: String = "") {
        let value: [String: Any] = ["available": available, "status": message, "address": address]
        if let data = try? JSONSerialization.data(withJSONObject: value) {
            FileHandle.standardOutput.write(data); FileHandle.standardOutput.write(Data([10]))
        }
    }
}

@main
struct RadioMain {
    static func main() {
        let args = CommandLine.arguments
        guard [2, 5].contains(args.count), let port = UInt16(args[1]), port > 0 else { exit(2) }
        if args.count == 5 {
            let mini = MiniBluetooth(port: port, service: args[2], write: args[3], notify: args[4])
            withExtendedLifetime(mini) { RunLoop.main.run() }
        } else {
            let bridge = BluetoothBridge(port: port)
            if !bridge.start() { exit(1) }
            withExtendedLifetime(bridge) { RunLoop.main.run() }
        }
    }
}
