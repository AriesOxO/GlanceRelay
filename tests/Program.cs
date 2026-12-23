using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Runtime.InteropServices;
using PulseDesk;

if (args.Contains("--experience-qr"))
{ Console.WriteLine(Convert.ToBase64String(QRCoder.PngByteQRCodeHelper.GetQRCode(Console.In.ReadToEnd(), QRCoder.QRCodeGenerator.ECCLevel.M, 7))); return; }
if (args.Contains("--pairing-fixture") || args.Contains("--usb-fixture")) { await PairingFixture.RunAsync(args.Contains("--usb-fixture")); return; }

if (args.Contains("--mini-fixture") || args.Contains("--mini-live-fixture"))
{ await MiniProgramFixture.RunAsync(args.Contains("--mini-live-fixture")); return; }

var passed = 0;
void Check(string name, Action action)
{
    try { action(); passed++; Console.WriteLine("通过：" + name); }
    catch (Exception e) { Console.WriteLine("失败：" + name + "；" + e.Message); Environment.ExitCode = 1; }
}
void Assert(bool condition) { if (!condition) throw new InvalidOperationException("结果与预期不一致"); }
Check("最后一个游戏页离开后释放帧率订阅", () => {
    var demand = new FrameDemand();
    Assert(!demand.Active);
    var phone = demand.Subscribe();
    var browser = demand.Subscribe();
    phone.Dispose();
    phone.Dispose();
    Assert(demand.Active);
    browser.Dispose();
    Assert(!demand.Active);
    demand.Poll();
    Assert(demand.Active);
});
Check("守望先锋 DXGI 提交识别、探测过滤及嵌套去重", () => {
    var frames = new List<(long Chain, long Time)>();
    var trace = new PresentTrace(123, (chain, time) => frames.Add((chain, time)), [123, 456]);
    var data = Marshal.AllocHGlobal(16);
    try
    {
        var record = new PresentTrace.Record {
            Provider = new Guid("ca11c036-0102-4a2d-a6ad-f03cfed5d3c9"),
            ProcessId = 123, ThreadId = 7, Data = data
        };
        void Emit(ushort id, long time, int a, int b = 0, int c = 0, int d = 0, ushort length = 16)
        {
            Marshal.Copy(new[] { a, b, c, d }, 0, data, 4);
            record.Id = id; record.Timestamp = time; record.Length = length;
            trace.Receive(record);
        }
        var dxgi = record.Provider;
        record.Provider = new Guid("802ec45a-1e99-4b83-9920-87c98277ba9d");
        record.ProcessId = 999;
        Emit(469, 1, 44);
        record.ProcessId = 456;
        Emit(469, 2, 44);
        record.Provider = dxgi;
        Emit(178, 10, 11, 0, 1, 0);
        Emit(179, 11, 0, length: 4);
        Emit(178, 20, 11, 0, 0, 1);
        Emit(179, 21, 0);
        Emit(178, 30, 11, length: 12);
        Emit(179, 31, 0);
        Emit(178, 40, 11);
        Emit(179, 41, -1);
        Emit(178, 50, 11);
        Emit(42, 51, 22);
        Emit(43, 52, 0);
        Emit(179, 53, 0);
        record.Flags = 0x20;
        Emit(178, 60, 33, 1, 0, length: 12);
        Emit(179, 61, 0);
        record.Provider = new Guid("802ec45a-1e99-4b83-9920-87c98277ba9d");
        Emit(469, 62, 44);
        Assert(frames.SequenceEqual(new (long, long)[] { (44, 2), (11, 10), (22, 51), (33, 60) }));
    }
    finally { Marshal.FreeHGlobal(data); }
});
Check("USB 隧道只接受完整的客户端端口映射", () => {
    Assert(UsbBridge.HasMapping("host tcp:47631 tcp:47631\n"));
    Assert(!UsbBridge.HasMapping("host tcp:476310 tcp:47631\n"));
    Assert(!UsbBridge.HasMapping("host tcp:47631 tcp:47630\n"));
});
Check("USB 直连只选 USB 设备，建立映射并在退出时清理自己的端口", () => {
    var mapped = false; var removed = false;
    var bridge = new UsbBridge((command, ct) => {
        Assert(command[0] == "-d");
        if (command[1] == "get-state") return Task.FromResult("device\n");
        if (command[2] == "--list") return Task.FromResult(mapped ? "host tcp:47631 tcp:47631\n" : "");
        if (command[2] == "--no-rebind") { mapped = true; Assert(command[3] == "tcp:47631" && command[4] == "tcp:47631"); }
        else if (command[2] == "--remove") { mapped = false; removed = true; Assert(command[3] == "tcp:47631"); }
        return Task.FromResult("");
    });
    bridge.ConnectAsync(CancellationToken.None).GetAwaiter().GetResult(); Assert(bridge.Ready && mapped);
    using var stop = new CancellationTokenSource(); stop.Cancel(); bridge.RunAsync(stop.Token).GetAwaiter().GetResult(); Assert(removed && !mapped);
});
Check("USB 端口冲突不会覆盖其他调试映射", () => {
    var changed = false;
    var bridge = new UsbBridge((command, ct) => {
        if (command[1] == "get-state") return Task.FromResult("device\n");
        if (command[2] == "--list") return Task.FromResult("host tcp:47631 tcp:12345\n");
        changed = true; return Task.FromResult("");
    });
    try { bridge.ConnectAsync(CancellationToken.None).GetAwaiter().GetResult(); throw new InvalidOperationException("冲突被接受"); } catch (IOException) { }
    Assert(!changed && !bridge.Ready);
});
Check("认证严格比较完整密钥", () => { Assert(Configuration.IsAuthorized("密钥甲", "密钥甲")); Assert(!Configuration.IsAuthorized("密钥甲 ", "密钥甲")); Assert(!Configuration.IsAuthorized(null, "密钥甲")); Assert(!Configuration.IsAuthorized(new string('a', 129), "a")); });
var key = Enumerable.Range(0, 32).Select(i => (byte)i).ToArray();
var serverNonce = Enumerable.Repeat((byte)1, 32).ToArray();
var clientNonce = Enumerable.Repeat((byte)2, 32).ToArray();
Check("双向认证使用不同方向的证明", () => { var client = Protocol.Proof(key, "PD1-client", serverNonce, clientNonce); var server = Protocol.Proof(key, "PD1-server", clientNonce, serverNonce); Assert(!client.SequenceEqual(server)); });
Check("新的挑战使旧认证证明失效", () => { var first = Protocol.Proof(key, "PD1-client", serverNonce, clientNonce); var changed = serverNonce.ToArray(); changed[0]++; Assert(!first.SequenceEqual(Protocol.Proof(key, "PD1-client", changed, clientNonce))); });
Check("错误密钥不能生成相同会话密钥", () => { var changed = key.ToArray(); changed[0]++; Assert(!Protocol.Proof(key, "PD1-session", serverNonce, clientNonce).SequenceEqual(Protocol.Proof(changed, "PD1-session", serverNonce, clientNonce))); });
Check("蓝牙数据可由标准 AES-GCM 解密", () => {
    var encrypted = Protocol.Encrypt(key, [1, 2, 3, 4], 0, "真实电脑性能");
    using var json = JsonDocument.Parse(JsonSerializer.Serialize(encrypted));
    var nonce = Convert.FromBase64String(json.RootElement.GetProperty("nonce").GetString()!);
    var combined = Convert.FromBase64String(json.RootElement.GetProperty("ciphertext").GetString()!);
    var plain = new byte[combined.Length - 16]; using var aes = new AesGcm(key, 16);
    aes.Decrypt(nonce, combined.AsSpan(0, plain.Length), combined.AsSpan(plain.Length), plain, Encoding.UTF8.GetBytes("PD1"));
    Assert(Encoding.UTF8.GetString(plain) == "真实电脑性能");
    combined[0] ^= 1; var rejected = false;
    try { aes.Decrypt(nonce, combined.AsSpan(0, plain.Length), combined.AsSpan(plain.Length), plain, Encoding.UTF8.GetBytes("PD1")); } catch (CryptographicException) { rejected = true; }
    Assert(rejected);
});
Check("消息计数生成不同随机数", () => { using var a = JsonDocument.Parse(JsonSerializer.Serialize(Protocol.Encrypt(key, [1, 2, 3, 4], 0, "数据"))); using var b = JsonDocument.Parse(JsonSerializer.Serialize(Protocol.Encrypt(key, [1, 2, 3, 4], 1, "数据"))); Assert(a.RootElement.GetProperty("nonce").GetString() != b.RootElement.GetProperty("nonce").GetString()); });
Check("浏览器会话正确认证且拒绝篡改与过期", () => { var token = Convert.ToBase64String(key); var cookie = BrowserSession.Create(token, 100000); Assert(BrowserSession.Validate(cookie, token, 100001)); Assert(!BrowserSession.Validate(cookie + "!", token, 100001)); Assert(!BrowserSession.Validate(cookie, token, 100000 + 29 * 86400)); });
Check("不同电脑密钥不能认证相同浏览器会话", () => { var token = Convert.ToBase64String(key); var cookie = BrowserSession.Create(token, 100000); Assert(!BrowserSession.Validate(cookie, Convert.ToBase64String(new byte[32]), 100001)); });
Check("托盘更新按版本数字比较并区分平台和预发布", () => {
    var sample = new { tag_name = "v1.10.0", draft = false, prerelease = false,
        assets = new[] { new { name = "GlanceRelay-1.10.0-windows-x64-lite.exe" }, new { name = "GlanceRelay-1.10.0-SHA256SUMS.txt" } } };
    var installed = new Version(1,9,0);
    Assert(ReleaseCheck.Compare(JsonSerializer.SerializeToElement(sample), installed, "windows-x64-lite.exe").Newer);
    Assert(!ReleaseCheck.Compare(JsonSerializer.SerializeToElement(sample), new Version(1,10,0)).Newer);
    Assert(!ReleaseCheck.Compare(JsonSerializer.SerializeToElement(sample with { prerelease = true }), installed, "windows-x64-lite.exe").Newer);
    Assert(!ReleaseCheck.Compare(JsonSerializer.SerializeToElement(sample with { assets = [] }), installed, "windows-x64-lite.exe").Newer);
});
Check("接口限流时从正式版跳转和校验清单识别更新", () => {
    using var http = new HttpClient(new LimitedRelease());
    var result = ReleaseCheck.CheckAsync(http, "windows-x64-lite.exe").GetAwaiter().GetResult();
    Assert(result.Newer && result.FileName == "GlanceRelay-2.1.0-windows-x64-lite.exe");
    Assert(!ReleaseCheck.CheckAsync(http, "windows-x64.msi").GetAwaiter().GetResult().Newer);
});
Console.WriteLine("完成 " + passed + " 项验证。");
if (args.Contains("--bluetooth-diagnostic"))
{
    try {
        var radio = InTheHand.Net.Bluetooth.BluetoothRadio.Default;
        Console.WriteLine("蓝牙适配器已识别：" + radio.Name);
        using var listener = new InTheHand.Net.Sockets.BluetoothListener(Configuration.BluetoothService);
        Console.WriteLine("蓝牙监听器已创建"); listener.ServiceName = "屏脉性能监控"; listener.Start(); Console.WriteLine("蓝牙监听器启动成功"); listener.Stop();
    } catch (Exception exception) { Console.WriteLine("蓝牙诊断异常：" + exception); }
}

sealed class LimitedRelease : HttpMessageHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        if (request.RequestUri!.Host == "api.github.com")
            return Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.TooManyRequests));
        if (request.RequestUri.AbsolutePath.EndsWith("/latest"))
            request.RequestUri = new Uri("https://github.com/AriesOxO/GlanceRelay/releases/tag/v2.1.0");
        return Task.FromResult(new HttpResponseMessage {
            RequestMessage = request,
            Content = new StringContent(new string('a', 64) + "  GlanceRelay-2.1.0-windows-x64-lite.exe\n")
        });
    }
}
