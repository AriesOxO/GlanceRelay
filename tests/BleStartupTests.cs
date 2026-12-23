using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using System.Text;
using System.Text.Json;
using PulseDesk;

var passed = 0;
var configuration = new Configuration { ServerId = "ble-handshake-fixture", Token = Convert.ToBase64String(Enumerable.Range(0, 32).Select(value => (byte)value).ToArray()) };
var key = Convert.FromBase64String(configuration.Token); var clientNonce = Enumerable.Repeat((byte)7, 32).ToArray();
JsonElement Challenge(object value) => JsonSerializer.SerializeToElement(value, Configuration.JsonOptions);
string Authenticate(JsonElement challenge) => JsonSerializer.Serialize(new { type = "auth", transportProtocol = 2,
    nonce = Convert.ToBase64String(clientNonce), proof = Convert.ToBase64String(Protocol.Proof(key, "PD2-client", Convert.FromBase64String(challenge.GetProperty("nonce").GetString()!), clientNonce)) }, Configuration.JsonOptions);
var peer = new BleServer.Peer(null!);
var firstChallenge = Challenge(peer.BeginHandshake(configuration)); var firstAuthentication = Authenticate(firstChallenge);
peer.Session!.Authenticate(firstAuthentication); peer.LastSequence = 12; peer.ChallengedAt = DateTimeOffset.UtcNow;
var nextChallenge = Challenge(peer.BeginHandshake(configuration));
if (peer.Session!.Authenticated || peer.LastSequence != -1 || peer.ChallengedAt != default
    || nextChallenge.GetProperty("nonce").GetString() == firstChallenge.GetProperty("nonce").GetString())
    throw new InvalidOperationException("同一 GATT 订阅重连时未清理认证上下文");
try { peer.Session.Authenticate(firstAuthentication); throw new InvalidOperationException("旧认证证明被接受"); } catch (InvalidDataException) { }
peer.Session.Authenticate(Authenticate(nextChallenge));
if (!peer.Session.Authenticated) throw new InvalidOperationException("重新握手无法认证");
Console.WriteLine("通过：同一 GATT 订阅重新握手可认证，清除旧序号并拒绝旧证明"); passed++;
using (var pendingPairing = new CancellationTokenSource())
{
    peer.PairingStop = pendingPairing; var retryChallenge = Challenge(peer.BeginHandshake(configuration));
    if (!pendingPairing.IsCancellationRequested || peer.PairingStop != null || peer.Session!.Authenticated
        || retryChallenge.GetProperty("pairingRequestProtocol").GetInt32() != 1)
        throw new InvalidOperationException("忘记电脑后未取消旧申请并准备新握手");
    peer.Session.Authenticate(Authenticate(retryChallenge));
}
Console.WriteLine("通过：忘记电脑后取消旧申请，新挑战保留连接申请能力"); passed++;
var snapshot = new Snapshot("snapshot", 1, configuration.ServerId, "仪表盘验收电脑", 9, 1000, 0,
    new Metric("零值 CPU", Usage: 0), null, new Metric("内存", Usage: 0, Used: 0, Total: 100),
    new NetworkMetric(0, 1024), [new DiskMetric("磁盘", 0, 100)], [new FanMetric("未展示风扇", 1200)],
    [new ProcessMetric("进程", 0, 50)], ["传感器缺失"], new PlatformMetric("windows", "x64", "intel", ["cpu"]),
    new Dictionary<string, object?> { ["cpuNeedsAdmin"] = true, ["game"] = new { fps = 60 }, ["diagnostics"] = new string('测', 5000) });
var compact = BleSnapshot.Serialize(snapshot); var original = JsonSerializer.Serialize(snapshot, Configuration.JsonOptions);
using (var value = JsonDocument.Parse(compact)) using (var full = JsonDocument.Parse(original))
{
    foreach (var field in new[] { "type", "protocol", "serverId", "name", "sequence", "timestamp", "uptime", "cpu", "gpu", "memory", "network", "disks", "processes", "notices" })
        if (value.RootElement.GetProperty(field).GetRawText() != full.RootElement.GetProperty(field).GetRawText())
            throw new InvalidOperationException("BLE 精简快照改变了指标：" + field);
    if (value.RootElement.GetProperty("details").TryGetProperty("diagnostics", out _) || value.RootElement.TryGetProperty("fans", out _)
        || value.RootElement.GetProperty("platform").GetProperty("os").GetString() != "windows") throw new InvalidOperationException("未展示的明细仍占用 BLE 快照");
}
var normal = JsonDocument.Parse(compact).RootElement.GetProperty("details");
var gaming = JsonDocument.Parse(BleSnapshot.Serialize(snapshot, true)).RootElement.GetProperty("details");
if (!normal.GetProperty("cpuNeedsAdmin").GetBoolean() || normal.TryGetProperty("game", out _)
    || gaming.GetProperty("game").GetProperty("fps").GetInt32() != 60 || gaming.TryGetProperty("diagnostics", out _))
    throw new InvalidOperationException("BLE 帧率明细未按需传输");
var originalFrames = (Encoding.UTF8.GetByteCount(JsonSerializer.Serialize(peer.Session!.Encrypt(original), Configuration.JsonOptions)) + 14) / 14;
var compactFrames = (Encoding.UTF8.GetByteCount(JsonSerializer.Serialize(peer.Session.Encrypt(compact), Configuration.JsonOptions)) + 14) / 14;
if (compactFrames >= originalFrames / 2) throw new InvalidOperationException("低 MTU 分片数量未得到有效降低");
Console.WriteLine("通过：BLE 快照保留六卡、零值和缺失字段，诊断明细不会挤占低 MTU 带宽"); passed++;
var keepAliveChallenge = Challenge(peer.BeginHandshake(configuration)); peer.Session!.Authenticate(Authenticate(keepAliveChallenge));
var sessionKey = Protocol.Proof(key, "PD2-session", Convert.FromBase64String(keepAliveChallenge.GetProperty("nonce").GetString()!), clientNonce);
JsonElement Game(long counter, bool enabled) => Challenge(new { type = "game", counter, enabled,
    proof = Convert.ToBase64String(Protocol.Proof(sessionKey, "PD2-game", Encoding.UTF8.GetBytes(counter.ToString()), [enabled ? (byte)1 : (byte)0])) });
peer.Session.AcceptGame(Game(0, true));
if (!peer.Session.GameRequested) throw new InvalidOperationException("未开启帧率订阅");
peer.Session.AcceptGame(Game(1, false));
if (peer.Session.GameRequested) throw new InvalidOperationException("未关闭帧率订阅");
Console.WriteLine("通过：BLE 会话按需订阅帧率并保留 CPU 权限提示"); passed++;
JsonElement Ping(long counter, byte[] proof) => JsonSerializer.SerializeToElement(new { type = "ping", counter, proof = Convert.ToBase64String(proof) }, Configuration.JsonOptions);
var ping = Ping(0, Protocol.Proof(sessionKey, "PD2-ping", Encoding.UTF8.GetBytes("0"), []));
var pong = Challenge(peer.Session.AcceptPing(ping));
if (pong.GetProperty("type").GetString() != "pong" || pong.GetProperty("counter").GetInt64() != 0
    || pong.GetProperty("proof").GetString() != Convert.ToBase64String(Protocol.Proof(sessionKey, "PD2-pong", Encoding.UTF8.GetBytes("0"), [])))
    throw new InvalidOperationException("双向保活证明不互通");
try { peer.Session.AcceptPing(ping); throw new InvalidOperationException("保活重放被接受"); } catch (InvalidDataException) { }
try { peer.Session.AcceptPing(Ping(1, new byte[32])); throw new InvalidOperationException("伪造保活被接受"); } catch (InvalidDataException) { }
Console.WriteLine("通过：会话保活双向证明互通，拒绝重放和伪造请求"); passed++;
var unverified = new MiniSession(configuration, true, true);
try { unverified.AcceptPing(ping); throw new InvalidOperationException("未认证连接接受保活"); } catch (InvalidDataException) { }
var renewed = Challenge(peer.BeginHandshake(configuration)); peer.Session!.Authenticate(Authenticate(renewed));
try { peer.Session.AcceptPing(ping); throw new InvalidOperationException("旧会话保活被新连接接受"); } catch (InvalidDataException) { }
if (Challenge(new MiniSession(configuration).Challenge).GetProperty("keepAliveProtocol").GetInt32() != 0)
    throw new InvalidOperationException("旧通道错误声明保活能力");
Console.WriteLine("通过：保活仅在协商且已认证的当前会话使用，旧通道保持兼容"); passed++;
var startup = new AdvertisingStartup();
startup.Observe(GattServiceProviderAdvertisementStatus.Aborted, BluetoothError.Success);
if (startup.Completion.IsCompleted) throw new InvalidOperationException("中间状态被误判为最终失败");
startup.Observe(GattServiceProviderAdvertisementStatus.Started, BluetoothError.Success);
if (await startup.Completion != GattServiceProviderAdvertisementStatus.Started) throw new InvalidOperationException("没有等待真正的启动状态");
Console.WriteLine("通过：Aborted / Success 后仍等待并接受 Started / Success"); passed++;
var failed = new AdvertisingStartup(); failed.Observe(GattServiceProviderAdvertisementStatus.Aborted, BluetoothError.RadioNotAvailable);
try { await failed.Completion; throw new InvalidOperationException("真实广播失败未被拒绝"); } catch (IOException) { }
Console.WriteLine("通过：真实蓝牙不可用错误结束启动等待"); passed++;
if (OperatingSystem.IsWindowsVersionAtLeast(10, 0, 18362))
{
    var partial = new AdvertisingStartup(); partial.Observe(GattServiceProviderAdvertisementStatus.StartedWithoutAllAdvertisementData, BluetoothError.Success);
    if (await partial.Completion != GattServiceProviderAdvertisementStatus.StartedWithoutAllAdvertisementData)
        throw new InvalidOperationException("广告数据不完整时未交由服务端降级处理");
    Console.WriteLine("通过：广告数据不完整时立即返回状态，允许保留 GATT 服务并降级"); passed++;
}

byte[][] Frames(string text)
{
    var bytes = Encoding.UTF8.GetBytes(text); var count = (bytes.Length + 13) / 14;
    return Enumerable.Range(0, count).Select(index => new byte[] { 0, 7, (byte)(index >> 8), (byte)index, (byte)(count >> 8), (byte)count }
        .Concat(bytes.Skip(index * 14).Take(14)).ToArray()).ToArray();
}
void Rejected(Action action)
{
    try { action(); } catch (InvalidDataException) { return; }
    throw new InvalidOperationException("无效 BLE 消息未被拒绝");
}
var time = DateTimeOffset.UnixEpoch;
var buffer = new BleMessageBuffer(() => time); var text = "{\"name\":\"" + new string('测', 800) + "\"}\n";
string? result = null;
foreach (var frame in Frames(text)) { result = buffer.Accept(frame); time = time.AddMilliseconds(40); }
if (time - DateTimeOffset.UnixEpoch <= TimeSpan.FromSeconds(5) || result != text.TrimEnd('\n')) throw new InvalidOperationException("持续推进的分片被误判超时");
Console.WriteLine("通过：服务端认证消息持续分片超过五秒仍可完整重组"); passed++;
var parts = Frames(text); time = DateTimeOffset.UnixEpoch; buffer.Accept(parts[0]); time = time.AddMilliseconds(5001);
Rejected(() => buffer.Accept(parts[1]));
time = DateTimeOffset.UnixEpoch;
for (var index = 0; index < 21; index++) { buffer.Accept(parts[index]); time = time.AddMilliseconds(500); }
Rejected(() => buffer.Accept(parts[21]));
Console.WriteLine("通过：服务端保留五秒空闲与十秒总时长限制"); passed++;
Rejected(() => buffer.Accept(parts[1]));
Rejected(() => { foreach (var frame in Frames(new string('x', 4097) + "\n")) buffer.Accept(frame); });
Rejected(() => { foreach (var frame in Frames("没有换行")) buffer.Accept(frame); });
foreach (var frame in Frames("有效\n")) result = buffer.Accept(frame);
if (result != "有效") throw new InvalidOperationException("无效消息污染后续组包");
Console.WriteLine("通过：服务端拒绝乱序、超长与未结束消息，失败后可重新组包"); passed++;
Console.WriteLine("BLE 启动与分片回归完成：" + passed + " 项。");
