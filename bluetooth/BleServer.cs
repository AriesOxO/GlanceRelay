using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using PulseDesk;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Storage.Streams;

internal sealed class BleServer
{
    private readonly Configuration config;
    private readonly Dictionary<string, Peer> peers = new();
    private GattLocalCharacteristic notify = null!;
    private CancellationToken stopping;
    private readonly bool discoverable;
    public BleServer(Configuration configuration, bool isDiscoverable = true) { config = configuration; discoverable = isDiscoverable; }

    public async Task RunAsync(CancellationToken ct)
    {
        stopping = ct;
        var serviceResult = await GattServiceProvider.CreateAsync(config.MiniBleService);
        if (serviceResult.Error != BluetoothError.Success) throw new InvalidOperationException("BLE 服务创建失败");
        var provider = serviceResult.ServiceProvider;
        var writeResult = await provider.Service.CreateCharacteristicAsync(Configuration.BleWrite, new GattLocalCharacteristicParameters {
            CharacteristicProperties = GattCharacteristicProperties.Write, WriteProtectionLevel = GattProtectionLevel.Plain });
        var notifyResult = await provider.Service.CreateCharacteristicAsync(Configuration.BleNotify, new GattLocalCharacteristicParameters {
            CharacteristicProperties = GattCharacteristicProperties.Indicate, ReadProtectionLevel = GattProtectionLevel.Plain });
        if (writeResult.Error != BluetoothError.Success || notifyResult.Error != BluetoothError.Success)
            throw new InvalidOperationException("BLE 特征创建失败");
        var write = writeResult.Characteristic; notify = notifyResult.Characteristic;
        write.WriteRequested += OnWrite; notify.SubscribedClientsChanged += OnSubscriptions;
        var advertised = new AdvertisingStartup();
        provider.AdvertisementStatusChanged += (_, status) => {
            Log.Write("小程序 BLE 广播状态：" + status.Status + "；" + status.Error);
            advertised.Observe(status.Status, status.Error);
        };
        provider.StartAdvertising(new GattServiceProviderAdvertisingParameters { IsConnectable = true, IsDiscoverable = discoverable });
        GattServiceProviderAdvertisementStatus advertisement;
        try { advertisement = await advertised.Completion.WaitAsync(TimeSpan.FromSeconds(8), ct); }
        catch { provider.StopAdvertising(); write.WriteRequested -= OnWrite; notify.SubscribedClientsChanged -= OnSubscriptions; throw; }
        if (OperatingSystem.IsWindowsVersionAtLeast(10, 0, 18362) && advertisement == GattServiceProviderAdvertisementStatus.StartedWithoutAllAdvertisementData)
            Log.Write("BLE 广播已启动但部分数据缺失，手机仍需发现并核对 GATT 服务");
        Console.WriteLine("BLE 广播状态：" + advertisement);
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(3) };
        http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", config.Token);
        try
        {
            while (!ct.IsCancellationRequested)
            {
                Peer[] connected; lock (peers) connected = peers.Values.ToArray();
                if (connected.Any(peer => !peer.Closed && peer.Session?.Authenticated == true))
                {
                    var game = connected.Any(peer => !peer.Closed && peer.Session?.GameRequested == true);
                    var query = game ? "?game=1" : "";
                    Snapshot? snapshot = null;
                    try { snapshot = await http.GetFromJsonAsync<Snapshot>($"http://127.0.0.1:{Configuration.LocalPort}/api/snapshot{query}", Configuration.JsonOptions, ct); }
                    catch (Exception exception) when (exception is HttpRequestException or JsonException or TaskCanceledException) { }
                    if (snapshot != null && snapshot.ServerId == config.ServerId)
                    {
                        var json = BleSnapshot.Serialize(snapshot);
                        var extended = game ? BleSnapshot.Serialize(snapshot, true) : json;
                        await Task.WhenAll(connected.Select(peer => Push(peer, snapshot.Sequence,
                            peer.Session?.GameRequested == true ? extended : json, ct)));
                    }
                }
                await Task.Delay(200, ct);
            }
        }
        finally
        {
            provider.StopAdvertising(); write.WriteRequested -= OnWrite; notify.SubscribedClientsChanged -= OnSubscriptions;
            lock (peers) { foreach (var peer in peers.Values) { peer.Closed = true; peer.CancelPairing(); peer.StopSession(); } peers.Clear(); }
        }
    }

    private void OnSubscriptions(GattLocalCharacteristic sender, object args)
    {
        var clients = sender.SubscribedClients; var ids = clients.Select(client => client.Session.DeviceId.Id).ToHashSet();
        lock (peers)
        {
            foreach (var id in peers.Keys.Where(id => !ids.Contains(id)).ToArray()) {
                peers[id].Closed = true; peers[id].CancelPairing(); peers[id].StopSession(); peers.Remove(id); Log.Write("BLE 客户端取消订阅");
            }
            foreach (var client in clients)
            {
                var id = client.Session.DeviceId.Id;
                if (peers.TryGetValue(id, out var peer)) { if (peer.Closed) { peer.CancelPairing(); peer.StopSession(); peers[id] = new Peer(client); } else peer.UpdateClient(client); }
                else if (peers.Count < 4) { peers[id] = new Peer(client); Log.Write("BLE 客户端已订阅，通知上限 " + client.MaxNotificationSize + " 字节"); }
            }
        }
    }

    private async void OnWrite(GattLocalCharacteristic sender, GattWriteRequestedEventArgs args)
    {
        var deferral = args.GetDeferral(); Peer? peer = null; byte[]? bytes = null;
        try
        {
            var request = await args.GetRequestAsync(); if (request == null) return;
            using var reader = DataReader.FromBuffer(request.Value); bytes = new byte[reader.UnconsumedBufferLength]; reader.ReadBytes(bytes);
            if (request.Option == GattWriteOption.WriteWithResponse) request.Respond();
            if (request.Offset != 0) return;
            var id = args.Session.DeviceId.Id;
            lock (peers)
            {
                peers.TryGetValue(id, out peer);
                // 重连可能复用系统订阅；写入先于订阅变化回调时也需恢复可用上下文。
                if (peer == null || peer.Closed)
                {
                    var client = notify.SubscribedClients.FirstOrDefault(value => value.Session.DeviceId.Id == id);
                    if (client != null && (peer != null || peers.Count < 4)) { peer?.CancelPairing(); peer?.StopSession(); peers[id] = peer = new Peer(client); }
                }
            }
        }
        catch (Exception exception) { Log.Write("BLE 写入结束：" + exception.GetType().Name); }
        finally { deferral.Complete(); }
        if (peer == null || bytes == null || peer.Closed || stopping.IsCancellationRequested) return;
        if (Interlocked.Increment(ref peer.PendingWrites) > 64) { Interlocked.Decrement(ref peer.PendingWrites); peer.Closed = true; return; }
        try
        {
            Task? pairingResult = null;
            await peer.Gate.WaitAsync(stopping);
            try
            {
                var message = peer.Reassemble(bytes); if (message == null) return;
                using var json = JsonDocument.Parse(message);
                if (json.RootElement.GetProperty("type").GetString() == "hello")
                {
                    Log.Write("小程序 BLE 客户端请求认证挑战");
                    var challenge = peer.BeginHandshake(config);
                    await Send(peer, challenge, stopping);
                    peer.ChallengedAt = DateTimeOffset.UtcNow;
                }
                else if (json.RootElement.GetProperty("type").GetString() == "pairRequest")
                {
                    if (peer.Session == null || peer.Session.Authenticated || DateTimeOffset.UtcNow - peer.ChallengedAt > TimeSpan.FromSeconds(10)) throw new InvalidDataException("连接申请状态无效");
                    using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(8) };
                    var endpoint = $"http://127.0.0.1:{Configuration.LocalPort}/api/pairing/requests";
                    using var response = await http.PostAsJsonAsync(endpoint, json.RootElement.Clone(), Configuration.JsonOptions, stopping);
                    response.EnsureSuccessStatusCode(); var pending = await response.Content.ReadFromJsonAsync<JsonElement>(Configuration.JsonOptions, stopping);
                    await Send(peer, new { type = "pairPending", request = pending }, stopping);
                    var id = pending.GetProperty("id").GetString()!;
                    Log.Write("已接收 BLE 连接申请，正在等待电脑确认");
                    var pairingStop = CancellationTokenSource.CreateLinkedTokenSource(stopping);
                    peer.CancelPairing(); peer.PairingStop = pairingStop;
                    pairingResult = PollPairing(peer, endpoint, id, pairingStop);
                }
                else if (json.RootElement.GetProperty("type").GetString() == "game")
                {
                    if (peer.Session == null) throw new InvalidDataException("帧率订阅尚未认证");
                    peer.Session.AcceptGame(json.RootElement);
                }
                else if (json.RootElement.GetProperty("type").GetString() == "ping")
                {
                    if (peer.Session == null) throw new InvalidDataException("保活尚未认证");
                    await Send(peer, peer.Session.AcceptPing(json.RootElement), stopping);
                    Log.Write("BLE 双向保活已确认");
                }
                else
                {
                    if (peer.Session == null || DateTimeOffset.UtcNow - peer.ChallengedAt > TimeSpan.FromSeconds(10))
                        throw new InvalidDataException("认证超时");
                    await Send(peer, peer.Session.Authenticate(message), stopping);
                    Log.Write("小程序 BLE 客户端认证成功");
                }
            }
            finally { peer.Gate.Release(); }
            // 等待电脑确认期间释放消息锁，允许手机取消后在同一 GATT 连接重新握手。
            if (pairingResult != null) await pairingResult;
        }
        catch (Exception exception) { peer.Closed = true; peer.CancelPairing(); Log.Write("BLE 客户端认证结束：" + exception.GetType().Name
            + (exception is InvalidDataException ? "；原因：" + exception.Message : "")); }
        finally { Interlocked.Decrement(ref peer.PendingWrites); }
    }

    private async Task PollPairing(Peer peer, string endpoint, string id, CancellationTokenSource pairingStop)
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(8) }; var completed = false;
        try
        {
            while (!peer.Closed && !pairingStop.IsCancellationRequested)
            {
                var result = await http.GetFromJsonAsync<JsonElement>(endpoint + "/" + id, Configuration.JsonOptions, pairingStop.Token);
                if (result.GetProperty("state").GetString() != "pending")
                {
                    await peer.Gate.WaitAsync(pairingStop.Token);
                    try { pairingStop.Token.ThrowIfCancellationRequested(); await Send(peer, new { type = "pairResult", request = result }, pairingStop.Token); completed = true; }
                    finally { peer.Gate.Release(); }
                    Log.Write("BLE 连接申请已结束：" + result.GetProperty("state").GetString()); return;
                }
                await Task.Delay(500, pairingStop.Token);
            }
        }
        catch (OperationCanceledException) when (pairingStop.IsCancellationRequested) { }
        catch (Exception exception)
        {
            if (ReferenceEquals(peer.PairingStop, pairingStop)) peer.Closed = true;
            Log.Write("BLE 连接申请等待结束：" + exception.GetType().Name);
        }
        finally
        {
            if (!completed) { try { await http.PostAsync(endpoint + "/" + id + "/cancel", null, CancellationToken.None); } catch { } }
            Interlocked.CompareExchange(ref peer.PairingStop, null, pairingStop);
            pairingStop.Dispose();
        }
    }

    private async Task Push(Peer peer, long sequence, string json, CancellationToken ct)
    {
        if (peer.Closed || peer.Session?.Authenticated != true || sequence == peer.LastSequence) return;
        try
        {
            await peer.Gate.WaitAsync(ct);
            try { if (peer.Closed || peer.Session?.Authenticated != true) return;
                await Send(peer, peer.Session.Encrypt(json), ct); peer.LastSequence = sequence; }
            finally { peer.Gate.Release(); }
        }
        catch (Exception exception) { peer.Closed = true; if (!ct.IsCancellationRequested) Log.Write("BLE 数据流结束：" + exception.GetType().Name); }
    }

    private async Task Send(Peer peer, object message, CancellationToken ct)
    {
        var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(message, Configuration.JsonOptions) + "\n");
        if (bytes.Length > 65536) throw new InvalidDataException("BLE 消息过长");
        var client = peer.Client;
        var capacity = Math.Min(180, (int)client.MaxNotificationSize) - 6;
        if (capacity <= 0) throw new IOException("BLE 通知长度无效");
        var count = (bytes.Length + capacity - 1) / capacity; var id = peer.MessageId++;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct); timeout.CancelAfter(20000);
        var elapsed = Stopwatch.StartNew(); var completed = 0;
        try
        {
            for (var index = 0; index < count; index++)
            {
                if (peer.Closed) throw new IOException("BLE 客户端已断开");
                using var writer = new DataWriter();
                writer.WriteBytes([(byte)(id >> 8), (byte)id, (byte)(index >> 8), (byte)index, (byte)(count >> 8), (byte)count]);
                writer.WriteBytes(bytes.AsSpan(index * capacity, Math.Min(capacity, bytes.Length - index * capacity)).ToArray());
                var result = await notify.NotifyValueAsync(writer.DetachBuffer(), client).AsTask(timeout.Token);
                if (result.Status != GattCommunicationStatus.Success) throw new IOException("BLE 通知失败：" + result.Status);
                completed++;
            }
            if (elapsed.ElapsedMilliseconds >= 1000) Log.Write($"BLE 消息发送完成：{count} 片，负载 {capacity} 字节，耗时 {elapsed.ElapsedMilliseconds} 毫秒");
        }
        catch (Exception error)
        {
            if (!ct.IsCancellationRequested) Log.Write($"BLE 消息发送失败：完成 {completed}/{count} 片，负载 {capacity} 字节，耗时 {elapsed.ElapsedMilliseconds} 毫秒，错误 {error.GetType().Name}"
                + (error is IOException ? "；原因：" + error.Message : ""));
            throw;
        }
    }

    internal sealed class Peer
    {
        public GattSubscribedClient Client;
        public readonly SemaphoreSlim Gate = new(1);
        public MiniSession? Session;
        public volatile bool Closed;
        public DateTimeOffset ChallengedAt;
        public long LastSequence = -1;
        public ushort MessageId;
        public int PendingWrites;
        public CancellationTokenSource? PairingStop;
        private GattSession? gattSession;
        private readonly BleMessageBuffer input = new();
        public Peer(GattSubscribedClient client) { Client = client; if (client != null) UpdateClient(client); }
        public void UpdateClient(GattSubscribedClient client)
        {
            Client = client;
            var session = client.Session; if (ReferenceEquals(session, gattSession)) return;
            StopSession(); gattSession = session;
            session.SessionStatusChanged += OnSessionStatus;
            session.MaxPduSizeChanged += OnMtuChanged;
            // 手机负责发起 BLE 连接；服务端不反向重建已断开的链路。
            Log.Write($"BLE 指示会话：状态 {session.SessionStatus}，MTU {session.MaxPduSize}，帧上限 {client.MaxNotificationSize}");
        }
        private void OnSessionStatus(GattSession session, GattSessionStatusChangedEventArgs args)
        {
            Log.Write("BLE 会话状态：" + args.Status + "；" + args.Error);
            if (args.Status == GattSessionStatus.Closed) { Closed = true; CancelPairing(); }
        }
        private void OnMtuChanged(GattSession session, object args) => Log.Write("BLE 会话 MTU 已变化：" + session.MaxPduSize);
        public void StopSession()
        {
            var session = gattSession; gattSession = null; if (session == null) return;
            session.SessionStatusChanged -= OnSessionStatus; session.MaxPduSizeChanged -= OnMtuChanged;
        }
        public object BeginHandshake(Configuration configuration)
        {
            CancelPairing();
            Session = new MiniSession(configuration, true, true); ChallengedAt = default; LastSequence = -1;
            return Session.Challenge;
        }
        public void CancelPairing()
        {
            var pending = Interlocked.Exchange(ref PairingStop, null);
            try { pending?.Cancel(); } catch (ObjectDisposedException) { }
        }
        public string? Reassemble(byte[] bytes) => input.Accept(bytes);
    }
}
