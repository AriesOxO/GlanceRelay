import Foundation
import CoreBluetooth
import Network

// 所有回调在主队列串行执行。每台手机独占一个回环连接，认证和采集订阅由共享服务管理。
final class MiniBluetooth: NSObject, CBPeripheralManagerDelegate {
    private let port: UInt16
    private let serviceID: CBUUID
    private let input: CBMutableCharacteristic
    private let output: CBMutableCharacteristic
    private var radio: CBPeripheralManager!
    private var peers: [UUID: Peer] = [:]

    init(port: UInt16, service: String, write: String, notify: String) {
        self.port = port
        serviceID = CBUUID(string: service)
        input = CBMutableCharacteristic(type: CBUUID(string: write), properties: .write,
                                        value: nil, permissions: .writeable)
        output = CBMutableCharacteristic(type: CBUUID(string: notify), properties: .indicate,
                                         value: nil, permissions: [])
        super.init()
        radio = CBPeripheralManager(delegate: self, queue: .main)
    }

    private func report(_ status: String) {
        if let data = try? JSONSerialization.data(withJSONObject: ["status": status]) {
            FileHandle.standardOutput.write(data)
            FileHandle.standardOutput.write(Data([10]))
        }
    }

    func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
        for peer in peers.values { peer.close() }
        peers.removeAll()
        guard peripheral.state == .poweredOn else {
            report("微信 BLE 暂不可用，请检查 Mac 蓝牙开关与授权。")
            return
        }
        peripheral.stopAdvertising()
        peripheral.removeAllServices()
        let service = CBMutableService(type: serviceID, primary: true)
        service.characteristics = [input, output]
        peripheral.add(service)
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, didAdd service: CBService, error: Error?) {
        guard error == nil else { report("微信 BLE 服务注册失败"); exit(1) }
        peripheral.startAdvertising([CBAdvertisementDataServiceUUIDsKey: [serviceID]])
    }

    func peripheralManagerDidStartAdvertising(_ peripheral: CBPeripheralManager, error: Error?) {
        guard error == nil else { report("微信 BLE 广播失败"); exit(1) }
        report("微信 BLE 服务已启动")
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, central: CBCentral,
                           didSubscribeTo characteristic: CBCharacteristic) {
        guard characteristic.uuid == output.uuid, peers[central.identifier] == nil, peers.count < 4 else { return }
        peers[central.identifier] = Peer(central: central, port: port) { [weak self] data in
            guard let self else { return false }
            return self.radio.updateValue(data, for: self.output, onSubscribedCentrals: [central])
        }
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, central: CBCentral,
                           didUnsubscribeFrom characteristic: CBCharacteristic) {
        peers.removeValue(forKey: central.identifier)?.close()
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
        guard let request = requests.first else { return }
        guard requests.count == 1, request.characteristic.uuid == input.uuid, request.offset == 0,
              let frame = request.value, let peer = peers[request.central.identifier],
              peer.accept(frame) else {
            peripheral.respond(to: request, withResult: .invalidAttributeValueLength)
            return
        }
        peripheral.respond(to: request, withResult: .success)
    }

    func peripheralManagerIsReady(toUpdateSubscribers peripheral: CBPeripheralManager) {
        for peer in peers.values { peer.flush() }
    }
}

private final class Peer {
    private let port: UInt16
    private let send: (Data) -> Bool
    private let capacity: Int
    private var connection: NWConnection?
    private var packet = Data()
    private var messageID = 0, index = 0, count = 0
    private var started = 0.0, last = 0.0
    private var buffer = Data()
    private var outgoing: UInt16 = 0
    private var pending: [Data] = []
    private var sent = 0
    private var reading = false

    init(central: CBCentral, port: UInt16, send: @escaping (Data) -> Bool) {
        self.port = port
        self.send = send
        capacity = min(512, central.maximumUpdateValueLength) - 6
    }

    func close() {
        connection?.cancel()
        connection = nil
        packet.removeAll()
        index = 0
        buffer.removeAll()
        pending.removeAll()
        sent = 0
        reading = false
    }

    func accept(_ frame: Data) -> Bool {
        let bytes = [UInt8](frame)
        guard bytes.count >= 7, bytes.count <= 512, capacity > 0 else { return false }
        func field(_ i: Int) -> Int { Int(bytes[i]) * 256 + Int(bytes[i + 1]) }
        let now = ProcessInfo.processInfo.systemUptime
        if field(2) == 0 {
            packet.removeAll()
            messageID = field(0)
            index = 0
            count = field(4)
            started = now
            last = now
        }
        guard field(0) == messageID, field(2) == index, field(4) == count,
              count <= 4096, index < count, now - last <= 5, now - started <= 10,
              packet.count + bytes.count - 6 <= 4096 else { return false }
        last = now
        packet.append(contentsOf: bytes.dropFirst(6))
        index += 1
        if index < count { return true }
        guard packet.last == 10, !packet.dropLast().contains(10) else { return false }
        if let message = try? JSONSerialization.jsonObject(with: packet) as? [String: Any],
           message["type"] as? String == "hello" {
            close()
            let link = NWConnection(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!, using: .tcp)
            connection = link
            link.stateUpdateHandler = { [weak self, weak link] state in
                guard let self, let link, self.connection === link else { return }
                switch state {
                case .ready: self.flush()
                case .failed, .cancelled: self.close()
                default: break
                }
            }
            link.start(queue: .main)
            return true
        }
        guard let link = connection else { return false }
        link.send(content: packet, completion: .contentProcessed { [weak self, weak link] error in
            if error != nil, let self, self.connection === link { self.close() }
        })
        return true
    }

    // 发送队列满时保留当前分片，收到可写回调再继续。每次只从回环连接取一条完整消息。
    func flush() {
        guard let link = connection, !reading else { return }
        while true {
            while sent < pending.count {
                guard send(pending[sent]) else { return }
                sent += 1
            }
            pending.removeAll(keepingCapacity: true)
            sent = 0
            guard let end = buffer.firstIndex(of: 10) else { break }
            let line = Data(buffer[...end])
            buffer.removeSubrange(...end)
            let total = (line.count + capacity - 1) / capacity
            guard line.count <= 65536, total <= 4096 else { close(); return }
            outgoing &+= 1
            for i in 0..<total {
                var frame = Data()
                for word in [Int(outgoing), i, total] {
                    frame.append(UInt8(word >> 8))
                    frame.append(UInt8(word & 255))
                }
                frame.append(line[(i * capacity)..<min(line.count, (i + 1) * capacity)])
                pending.append(frame)
            }
        }
        guard buffer.count < 65536 else { close(); return }
        reading = true
        link.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self, weak link] data, _, done, error in
            guard let self, let link, self.connection === link else { return }
            self.reading = false
            if let data, !data.isEmpty {
                self.buffer.append(data)
                self.flush()
            } else if done || error != nil { self.close() }
            else { self.flush() }
        }
    }
}
