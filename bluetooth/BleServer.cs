using System.Net.Http.Headers;
using System.Net.Http.Json;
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
            CharacteristicProperties = GattCharacteristicProperties.Notify, ReadProtectionLevel = GattProtectionLevel.Plain });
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
                    Snapshot? snapshot = null;
                    try { snapshot = await http.GetFromJsonAsync<Snapshot>($"http://127.0.0.1:{Configuration.LocalPort}/api/snapshot", Configuration.JsonOptions, ct); }
                    catch (Exception exception) when (exception is HttpRequestException or JsonException or TaskCanceledException) { }
                    if (snapshot != null && snapshot.ServerId == config.ServerId)
                    {
                        var json = JsonSerializer.Serialize(snapshot, Configuration.JsonOptions);
                        await Task.WhenAll(connected.Select(peer => Push(peer, snapshot.Sequence, json, ct)));
                    }
                }
                await Task.Delay(200, ct);
            }
        }
        finally
        {
            provider.StopAdvertising(); write.WriteRequested -= OnWrite; notify.SubscribedClientsChanged -= OnSubscriptions;
            lock (peers) { foreach (var peer in peers.Values) peer.Closed = true; peers.Clear(); }
        }
    }

    private void OnSubscriptions(GattLocalCharacteristic sender, object args)
    {
        var clients = sender.SubscribedClients; var ids = clients.Select(client => client.Session.DeviceId.Id).ToHashSet();
        lock (peers)
        {
            foreach (var id in peers.Keys.Where(id => !ids.Contains(id)).ToArray()) { peers[id].Closed = true; peers.Remove(id); }
            foreach (var client in clients)
            {
                var id = client.Session.DeviceId.Id;
                if (peers.TryGetValue(id, out var peer)) { if (peer.Closed) peers[id] = new Peer(client); else peer.Client = client; }
                else if (peers.Count < 4) peers[id] = new Peer(client);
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
            lock (peers) peers.TryGetValue(args.Session.DeviceId.Id, out peer);
        }
        catch (Exception exception) { Log.Write("BLE 写入结束：" + exception.GetType().Name); }
        finally { deferral.Complete(); }
        if (peer == null || bytes == null || peer.Closed || stopping.IsCancellationRequested) return;
        if (Interlocked.Increment(ref peer.PendingWrites) > 64) { Interlocked.Decrement(ref peer.PendingWrites); peer.Closed = true; return; }
        try
        {
            await peer.Gate.WaitAsync(stopping);
            try
            {
                var message = peer.Reassemble(bytes); if (message == null) return;
                using var json = JsonDocument.Parse(message);
                if (json.RootElement.GetProperty("type").GetString() == "hello")
                {
                    Log.Write("小程序 BLE 客户端请求认证挑战");
                    if (peer.Session != null) throw new InvalidDataException("会话重复初始化");
                    peer.Session = new MiniSession(config, true); peer.ChallengedAt = DateTimeOffset.UtcNow;
                    await Send(peer, peer.Session.Challenge, stopping);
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
                    try {
                        while (!peer.Closed && !stopping.IsCancellationRequested) {
                            var result = await http.GetFromJsonAsync<JsonElement>(endpoint + "/" + id, Configuration.JsonOptions, stopping);
                            if (result.GetProperty("state").GetString() != "pending") { await Send(peer, new { type = "pairResult", request = result }, stopping); break; }
                            await Task.Delay(500, stopping);
                        }
                    } finally { if (peer.Closed) { try { await http.PostAsync(endpoint + "/" + id + "/cancel", null, stopping); } catch { } } }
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
        }
        catch (Exception exception) { peer.Closed = true; Log.Write("BLE 客户端认证结束：" + exception.GetType().Name); }
        finally { Interlocked.Decrement(ref peer.PendingWrites); }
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
        var capacity = Math.Min(180, (int)peer.Client.MaxNotificationSize) - 6;
        if (capacity <= 0) throw new IOException("BLE 通知长度无效");
        var count = (bytes.Length + capacity - 1) / capacity; var id = peer.MessageId++;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct); timeout.CancelAfter(8000);
        for (var index = 0; index < count; index++)
        {
            if (peer.Closed) throw new IOException("BLE 客户端已断开");
            using var writer = new DataWriter();
            writer.WriteBytes([(byte)(id >> 8), (byte)id, (byte)(index >> 8), (byte)index, (byte)(count >> 8), (byte)count]);
            writer.WriteBytes(bytes.AsSpan(index * capacity, Math.Min(capacity, bytes.Length - index * capacity)).ToArray());
            var result = await notify.NotifyValueAsync(writer.DetachBuffer(), peer.Client).AsTask(timeout.Token);
            if (result.Status != GattCommunicationStatus.Success) throw new IOException("BLE 通知失败");
        }
    }

    private sealed class Peer
    {
        public GattSubscribedClient Client;
        public readonly SemaphoreSlim Gate = new(1);
        public MiniSession? Session;
        public volatile bool Closed;
        public DateTimeOffset ChallengedAt;
        public long LastSequence = -1;
        public ushort MessageId;
        public int PendingWrites;
        private readonly List<byte> input = new();
        private int fragmentId = -1, nextIndex, total;
        private DateTimeOffset started;
        public Peer(GattSubscribedClient client) { Client = client; }
        public string? Reassemble(byte[] bytes)
        {
            if (bytes.Length < 7) throw new InvalidDataException("BLE 分片无效");
            var id = (bytes[0] << 8) | bytes[1]; var index = (bytes[2] << 8) | bytes[3]; var count = (bytes[4] << 8) | bytes[5];
            if (count == 0 || count > 512 || index >= count) throw new InvalidDataException("BLE 分片数无效");
            if (fragmentId == -1) { if (index != 0) throw new InvalidDataException("BLE 分片乱序"); fragmentId = id; total = count; started = DateTimeOffset.UtcNow; }
            if (id != fragmentId || index != nextIndex || count != total || DateTimeOffset.UtcNow - started > TimeSpan.FromSeconds(5))
                throw new InvalidDataException("BLE 消息不完整");
            input.AddRange(bytes.AsSpan(6).ToArray()); if (input.Count > 4096) throw new InvalidDataException("BLE 认证消息过长");
            nextIndex++; if (nextIndex != total) return null;
            var message = new UTF8Encoding(false, true).GetString(input.ToArray());
            input.Clear(); fragmentId = -1; nextIndex = 0;
            if (!message.EndsWith('\n')) throw new InvalidDataException("BLE 认证消息未结束");
            return message.TrimEnd('\n', '\r');
        }
    }
}
