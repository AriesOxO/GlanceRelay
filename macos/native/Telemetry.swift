import Foundation
import Darwin
import Metal

struct Metric: Encodable {
    let name: String
    var usage: Double? = nil
    var temperature: Double? = nil
    var clock: Double? = nil
    var power: Double? = nil
    var used: Double? = nil
    var total: Double? = nil

    // Preserve explicit nulls for unavailable sensors in protocol v1.
    func encode(to encoder: Encoder) throws {
        var values = encoder.container(keyedBy: Keys.self)
        try values.encode(name, forKey: .name)
        try values.encode(usage, forKey: .usage)
        try values.encode(temperature, forKey: .temperature)
        try values.encode(clock, forKey: .clock)
        try values.encode(power, forKey: .power)
        try values.encode(used, forKey: .used)
        try values.encode(total, forKey: .total)
    }
    private enum Keys: String, CodingKey { case name, usage, temperature, clock, power, used, total }
}
struct NetworkMetric: Encodable { let download: Double; let upload: Double }
struct DiskMetric: Encodable { let name: String; let used: Double; let total: Double }
struct ProcessMetric: Encodable { let name: String; let cpu: Double; let memory: Double }
struct FanMetric: Encodable { let name: String; let rpm: Double }
struct PlatformMetric: Encodable { let os: String; let architecture: String; let cpuVendor: String; let capabilities: [String] }
struct Details: Encodable {
    let logicalProcessors: Int
    let systemVersion: String
    let memorySharedWithGpu: Bool
    let cpuClockSource: String
    let gpuClockSource: String
    let cpuPowerSource: String
    let gpuPowerSource: String
    let efficiencyClock: Double?
    let performanceClock: Double?
    let gpuMemoryBudget: Double?
}
struct NativeSample: Encodable {
    let uptime: Double
    let cpu: Metric
    let gpu: Metric?
    let memory: Metric
    let network: NetworkMetric
    let disks: [DiskMetric]
    let processes: [ProcessMetric]
    let fans: [FanMetric]
    let notices: [String]
    let platform: PlatformMetric
    let details: Details
}

final class Telemetry {
    private let hardware = GRHardwareOpen()
    private let host = mach_host_self()
    private let cpuName: String
    private let gpuName = MTLCreateSystemDefaultDevice()?.name
    private var ticks: [UInt32]?
    private var interfaces: [String: (UInt32, UInt32)] = [:]
    private var processes: [Int32: (UInt64, UInt64)] = [:]
    private var previousTime: Double?
    private let cores = ProcessInfo.processInfo.activeProcessorCount
    private let gib = 1_073_741_824.0

    init() {
        var size = 0
        if sysctlbyname("machdep.cpu.brand_string", nil, &size, nil, 0) == 0, size > 0 {
            var buffer = [CChar](repeating: 0, count: size)
            cpuName = sysctlbyname("machdep.cpu.brand_string", &buffer, &size, nil, 0) == 0 ? String(cString: buffer) : "处理器"
        } else {
            cpuName = "处理器"
        }
    }
    deinit { GRHardwareClose(hardware); mach_port_deallocate(mach_task_self_, host) }

    private func cpuUsage() -> Double? {
        var info = host_cpu_load_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<host_cpu_load_info_data_t>.size / MemoryLayout<integer_t>.size)
        let result = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { host_statistics(host, HOST_CPU_LOAD_INFO, $0, &count) }
        }
        guard result == KERN_SUCCESS else { return nil }
        let current = withUnsafeBytes(of: info.cpu_ticks) { Array($0.bindMemory(to: UInt32.self)) }
        defer { ticks = current }
        guard let previous = ticks else { return nil }
        let delta = zip(current, previous).map { UInt64($0 &- $1) }
        let total = delta.reduce(0, +)
        guard total > 0 else { return nil }
        return min(100, max(0, Double(total - delta[Int(CPU_STATE_IDLE)]) / Double(total) * 100))
    }

    private func memory() -> Metric {
        let total = Double(ProcessInfo.processInfo.physicalMemory) / gib
        var info = vm_statistics64_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<vm_statistics64_data_t>.size / MemoryLayout<integer_t>.size)
        let result = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { host_statistics64(host, HOST_VM_INFO64, $0, &count) }
        }
        guard result == KERN_SUCCESS else { return Metric(name: "物理内存", total: total) }
        let pages = UInt64(info.active_count) + UInt64(info.wire_count) + UInt64(info.compressor_page_count)
        let used = min(total, Double(pages) * Double(vm_kernel_page_size) / gib)
        return Metric(name: "物理内存", usage: total > 0 ? used / total * 100 : nil, used: used, total: total)
    }

    private func network(_ elapsed: Double) -> NetworkMetric {
        var head: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&head) == 0 else { interfaces = [:]; return NetworkMetric(download: 0, upload: 0) }
        defer { freeifaddrs(head) }
        var current: [String: (UInt32, UInt32)] = [:]
        var node = head
        while let item = node {
            defer { node = item.pointee.ifa_next }
            let value = item.pointee
            let name = String(cString: value.ifa_name)
            guard name.hasPrefix("en"), value.ifa_flags & UInt32(IFF_UP) != 0,
                  value.ifa_addr?.pointee.sa_family == UInt8(AF_LINK), let data = value.ifa_data else { continue }
            let counters = data.assumingMemoryBound(to: if_data.self).pointee
            current[name] = (counters.ifi_ibytes, counters.ifi_obytes)
        }
        var download = 0.0, upload = 0.0
        if previousTime != nil {
            for (name, value) in current {
                guard let previous = interfaces[name] else { continue }
                // Counter resets and interface reconnects must not create throughput spikes.
                download += value.0 >= previous.0 ? Double(value.0 - previous.0) / elapsed : 0
                upload += value.1 >= previous.1 ? Double(value.1 - previous.1) / elapsed : 0
            }
        }
        interfaces = current
        return NetworkMetric(download: download, upload: upload)
    }

    private func disks() -> [DiskMetric] {
        let url = URL(fileURLWithPath: "/System/Volumes/Data")
        guard let values = try? url.resourceValues(forKeys: [.volumeTotalCapacityKey, .volumeAvailableCapacityKey, .volumeNameKey]),
              let total = values.volumeTotalCapacity, let free = values.volumeAvailableCapacity, total > 0 else { return [] }
        return [DiskMetric(name: values.volumeName ?? "Macintosh HD", used: Double(max(0, total - free)) / gib, total: Double(total) / gib)]
    }

    private func topProcesses(_ elapsed: Double) -> [ProcessMetric] {
        let estimated = proc_listallpids(nil, 0)
        guard estimated > 0 else { processes = [:]; return [] }
        var pids = [Int32](repeating: 0, count: Int(estimated) + 128)
        let byteCount = pids.count * MemoryLayout<Int32>.size
        let count = pids.withUnsafeMutableBytes { proc_listallpids($0.baseAddress, Int32(byteCount)) }
        guard count > 0 else { processes = [:]; return [] }
        var current: [Int32: (UInt64, UInt64)] = [:]
        var result: [ProcessMetric] = []
        for pid in pids.prefix(min(Int(count), pids.count)) where pid > 0 {
            var task = proc_taskinfo(), bsd = proc_bsdinfo()
            guard proc_pidinfo(pid, PROC_PIDTASKINFO, 0, &task, Int32(MemoryLayout<proc_taskinfo>.size)) == MemoryLayout<proc_taskinfo>.size,
                  proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &bsd, Int32(MemoryLayout<proc_bsdinfo>.size)) == MemoryLayout<proc_bsdinfo>.size else { continue }
            let time = task.pti_total_user + task.pti_total_system
            let start = bsd.pbi_start_tvsec * 1_000_000 + bsd.pbi_start_tvusec
            current[pid] = (time, start)
            var usage = 0.0
            if let previous = processes[pid], previous.1 == start, time >= previous.0 {
                usage = min(100, Double(time - previous.0) / 1_000_000_000 / elapsed / Double(cores) * 100)
            }
            let name = withUnsafeBytes(of: bsd.pbi_name) { String(decoding: $0.prefix(while: { $0 != 0 }), as: UTF8.self) }
            result.append(ProcessMetric(name: name.isEmpty ? "进程 \(pid)" : name, cpu: usage, memory: Double(task.pti_resident_size) / 1_048_576))
        }
        processes = current
        return result.sorted { $0.cpu == $1.cpu ? $0.memory > $1.memory : $0.cpu > $1.cpu }.prefix(5).map { $0 }
    }

    func sample() -> NativeSample {
        let now = ProcessInfo.processInfo.systemUptime
        let elapsed = max(0.01, now - (previousTime ?? now))
        let usage = cpuUsage(), net = network(elapsed), active = topProcesses(elapsed)
        let sensors = GRHardwareRead(hardware, previousTime == nil ? 0 : elapsed)
        previousTime = now
        #if arch(arm64)
        let architecture = "arm64"
        #else
        let architecture = "x64"
        #endif
        let apple = cpuName.localizedCaseInsensitiveContains("Apple")
        func valid(_ value: Double) -> Double? { value.isFinite ? value : nil }
        func powerSource(_ value: Int32) -> String { [1: "SMC", 2: "IOReport PMP", 3: "IOReport Energy Model", 4: "IORegistry"][value] ?? "unavailable" }
        let fans = (0..<Int(sensors.fanCount)).compactMap { index -> FanMetric? in
            guard let rpm = valid(GRHardwareFanRPM(hardware, Int32(index))) else { return nil }
            return FanMetric(name: "风扇 \(index + 1)", rpm: rpm)
        }
        let gpuDevice = MTLCreateSystemDefaultDevice()
        let gpuBudget = gpuDevice.map { Double($0.recommendedMaxWorkingSetSize) / 1_048_576 }
        var notices = ["手机请使用局域网连接"]
        if valid(sensors.cpuTemperature) == nil { notices.append("CPU 温度传感器未提供有效读数") }
        if gpuName != nil && valid(sensors.gpuTemperature) == nil { notices.append("GPU 温度传感器未提供有效读数") }
        if valid(sensors.cpuPower) == nil { notices.append("CPU 能耗计数器或 SMC 功耗传感器不可用") }
        if sensors.smcAvailable == 0 { notices.append("无法访问 SMC，温度和风扇可能需要额外权限") }
        var capabilities = ["cpu", "memory", "network", "disks", "processes", "https"]
        if gpuName != nil { capabilities.append("gpu") }
        if valid(sensors.cpuTemperature) != nil { capabilities.append("cpuTemperature") }
        if valid(sensors.cpuClock) != nil { capabilities.append("cpuClock") }
        if valid(sensors.cpuPower) != nil { capabilities.append("cpuPower") }
        if valid(sensors.gpuUsage) != nil { capabilities.append("gpuUsage") }
        if valid(sensors.gpuTemperature) != nil { capabilities.append("gpuTemperature") }
        if valid(sensors.gpuClock) != nil { capabilities.append("gpuClock") }
        if valid(sensors.gpuPower) != nil { capabilities.append("gpuPower") }
        if !fans.isEmpty { capabilities.append("fans") }
        return NativeSample(uptime: now, cpu: Metric(name: cpuName, usage: usage, temperature: valid(sensors.cpuTemperature), clock: valid(sensors.cpuClock), power: valid(sensors.cpuPower)),
            gpu: gpuName.map { Metric(name: $0, usage: valid(sensors.gpuUsage), temperature: valid(sensors.gpuTemperature), clock: valid(sensors.gpuClock), power: valid(sensors.gpuPower), used: valid(sensors.gpuUsedMemory)) },
            memory: memory(), network: net, disks: disks(), processes: active, fans: fans,
            notices: notices,
            platform: PlatformMetric(os: "macos", architecture: architecture, cpuVendor: apple ? "apple" : cpuName.localizedCaseInsensitiveContains("Intel") ? "intel" : "unknown", capabilities: capabilities),
            details: Details(logicalProcessors: cores, systemVersion: ProcessInfo.processInfo.operatingSystemVersionString, memorySharedWithGpu: apple,
                cpuClockSource: sensors.cpuClock.isFinite ? "IOReport active residency" : "unavailable",
                gpuClockSource: sensors.gpuClock.isFinite ? (apple ? "IOReport active residency" : "IORegistry") : "unavailable",
                cpuPowerSource: powerSource(sensors.cpuPowerSource), gpuPowerSource: powerSource(sensors.gpuPowerSource),
                efficiencyClock: valid(sensors.efficiencyClock), performanceClock: valid(sensors.performanceClock), gpuMemoryBudget: gpuBudget))
    }
}

let telemetry = Telemetry()
let encoder = JSONEncoder()
let parent = getppid()
let once = CommandLine.arguments.contains("--once")
repeat {
    let start = ProcessInfo.processInfo.systemUptime
    do {
        let output = try encoder.encode(telemetry.sample())
        FileHandle.standardOutput.write(output)
        FileHandle.standardOutput.write(Data([10]))
    } catch { fputs("macOS 采集编码失败\n", stderr); exit(1) }
    if once { break }
    Thread.sleep(forTimeInterval: max(0.02, 1 - (ProcessInfo.processInfo.systemUptime - start)))
} while getppid() == parent
