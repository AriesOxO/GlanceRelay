using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace PulseDesk;

// 连接申请只在电脑确认后发放密钥，公开查询始终返回加密结果。
public sealed class PairingRequests
{
    private sealed class Entry
    {
        public required string Id;
        public required string Name;
        public required string Code;
        public required byte[] PublicKey;
        public required byte[] Nonce;
        public required byte[] ServerPublicKey;
        public required byte[] ServerPrivateKey;
        public required DateTimeOffset Expires;
        public string State = "pending";
        public object? Envelope;
    }
    private readonly object gate = new();
    private readonly Dictionary<string, Entry> entries = new();
    private readonly Dictionary<string, Queue<DateTimeOffset>> arrivals = new();
    private readonly Func<object> pairing;
    private readonly Func<DateTimeOffset> now;
    public Action? Changed { get; set; }
    public PairingRequests(Func<object> payload, Func<DateTimeOffset>? clock = null) { pairing = payload; now = clock ?? (() => DateTimeOffset.UtcNow); }
    public static bool IsPublicPath(string path, string method) => path == "/api/pairing/requests" && method == "POST"
        || method == "GET" && System.Text.RegularExpressions.Regex.IsMatch(path, @"^/api/pairing/requests/[a-f0-9]{40}$")
        || method == "POST" && System.Text.RegularExpressions.Regex.IsMatch(path, @"^/api/pairing/requests/[a-f0-9]{40}/cancel$");
    private void Prune()
    {
        var time = now();
        foreach (var entry in entries.Values) if (entry.State == "pending" && entry.Expires <= time) { entry.State = "expired"; CryptographicOperations.ZeroMemory(entry.ServerPrivateKey); }
        foreach (var id in entries.Where(item => item.Value.Expires < time.AddMinutes(-1)).Select(item => item.Key).ToArray()) entries.Remove(id);
        foreach (var source in arrivals.Where(item => item.Value.Count == 0 || item.Value.Last() < time.AddMinutes(-1)).Select(item => item.Key).ToArray()) arrivals.Remove(source);
    }
    private static object Public(Entry entry) => new { id = entry.Id, name = entry.Name, code = entry.Code, serverPublicKey = Convert.ToBase64String(entry.ServerPublicKey), state = entry.State, expiresAt = entry.Expires.ToUnixTimeMilliseconds(), envelope = entry.Envelope };
    public object Create(string name, string encodedKey, string encodedNonce, string source)
    {
        if (string.IsNullOrWhiteSpace(name) || name.Length > 64 || name.Any(char.IsControl) || string.IsNullOrEmpty(encodedKey) || string.IsNullOrEmpty(encodedNonce) || encodedKey.Length > 256 || encodedNonce.Length > 64)
            throw new InvalidDataException("连接申请格式无效");
        var publicKey = Convert.FromBase64String(encodedKey); var nonce = Convert.FromBase64String(encodedNonce);
        if (publicKey.Length != 91 || nonce.Length != 32) throw new InvalidDataException("连接申请密钥无效");
        using (var peer = ECDiffieHellman.Create()) {
            peer.ImportSubjectPublicKeyInfo(publicKey, out var consumed);
            var parameters = peer.ExportParameters(false);
            if (consumed != publicKey.Length || parameters.Curve.Oid.Value != ECCurve.NamedCurves.nistP256.Oid.Value) throw new InvalidDataException("连接申请曲线无效");
        }
        object result;
        lock (gate) {
            Prune();
            var existing = entries.Values.FirstOrDefault(entry => entry.State == "pending" && entry.PublicKey.SequenceEqual(publicKey) && entry.Nonce.SequenceEqual(nonce));
            if (existing != null) return Public(existing);
            if (entries.Count >= 32 || entries.Values.Count(entry => entry.State == "pending") >= 8) throw new PairingRequestLimitException("电脑正在处理其他申请，请稍后重试");
            if (!arrivals.TryGetValue(source, out var queue)) {
                if (arrivals.Count >= 256) throw new PairingRequestLimitException("连接申请较频繁，请稍后重试");
                arrivals[source] = queue = new Queue<DateTimeOffset>();
            }
            while (queue.Count > 0 && queue.Peek() <= now().AddMinutes(-1)) queue.Dequeue();
            if (queue.Count >= 3) throw new PairingRequestLimitException("连接申请较频繁，请稍后重试");
            queue.Enqueue(now());
            using var server = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
            var serverPublicKey = server.ExportSubjectPublicKeyInfo();
            var code = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("GR-PAIR-1").Concat(publicKey).Concat(nonce).Concat(serverPublicKey).ToArray()))[..12];
            var entry = new Entry { Id = Convert.ToHexString(RandomNumberGenerator.GetBytes(20)).ToLowerInvariant(), Name = name.Trim(), Code = code,
                PublicKey = publicKey, Nonce = nonce, ServerPublicKey = serverPublicKey, ServerPrivateKey = server.ExportPkcs8PrivateKey(), Expires = now().AddSeconds(90) };
            entries.Add(entry.Id, entry); result = Public(entry);
        }
        try { Changed?.Invoke(); } catch (Exception error) { Log.Write("连接申请通知暂不可用：" + error.GetType().Name); }
        return result;
    }
    public object? Get(string id) { lock (gate) { Prune(); return entries.TryGetValue(id, out var entry) ? Public(entry) : null; } }
    public object[] Pending() { lock (gate) { Prune(); return entries.Values.Where(entry => entry.State == "pending").Select(Public).ToArray(); } }
    public bool Decide(string id, bool approve)
    {
        lock (gate) {
            Prune(); if (!entries.TryGetValue(id, out var entry) || entry.State != "pending") return false;
            if (!approve) { entry.State = "rejected"; CryptographicOperations.ZeroMemory(entry.ServerPrivateKey); return true; }
            using var peer = ECDiffieHellman.Create(); peer.ImportSubjectPublicKeyInfo(entry.PublicKey, out _);
            using var server = ECDiffieHellman.Create(); server.ImportPkcs8PrivateKey(entry.ServerPrivateKey, out _);
            var serverKey = entry.ServerPublicKey;
            var key = server.DeriveKeyFromHash(peer.PublicKey, HashAlgorithmName.SHA256,
                Encoding.UTF8.GetBytes("GR-PAIR-1").Concat(entry.Nonce).ToArray(), entry.PublicKey.Concat(serverKey).ToArray());
            try {
                var plain = JsonSerializer.SerializeToUtf8Bytes(pairing(), Configuration.JsonOptions);
                var nonce = RandomNumberGenerator.GetBytes(12); var cipher = new byte[plain.Length]; var tag = new byte[16];
                var associated = Encoding.UTF8.GetBytes("GR-PAIR-1:" + entry.Id + ":" + entry.Code);
                using var aes = new AesGcm(key, 16); aes.Encrypt(nonce, plain, cipher, tag, associated); CryptographicOperations.ZeroMemory(plain);
                entry.Envelope = new { serverPublicKey = Convert.ToBase64String(serverKey), nonce = Convert.ToBase64String(nonce),
                    ciphertext = Convert.ToBase64String(cipher.Concat(tag).ToArray()) };
                entry.State = "approved"; return true;
            } catch { entry.State = "rejected"; throw; }
            finally { CryptographicOperations.ZeroMemory(key); CryptographicOperations.ZeroMemory(entry.ServerPrivateKey); }
        }
    }
    public bool Cancel(string id) { lock (gate) { if (!entries.TryGetValue(id, out var entry) || entry.State != "pending") return false; entry.State = "cancelled"; CryptographicOperations.ZeroMemory(entry.ServerPrivateKey); return true; } }
    public async Task HandleStreamAsync(JsonElement request, string source, Func<object, Task> send, CancellationToken ct, Stream? sourceStream = null)
    {
        using var created = JsonDocument.Parse(JsonSerializer.Serialize(Create(request.GetProperty("name").GetString()!, request.GetProperty("publicKey").GetString()!, request.GetProperty("nonce").GetString()!, source), Configuration.JsonOptions));
        var id = created.RootElement.GetProperty("id").GetString()!;
        using var connected = CancellationTokenSource.CreateLinkedTokenSource(ct);
        async Task WatchClose() {
            if (sourceStream == null) return;
            try { await sourceStream.ReadAsync(new byte[1], connected.Token); }
            catch (Exception error) when (error is IOException or OperationCanceledException or ObjectDisposedException) { }
            finally { connected.Cancel(); }
        }
        var closed = WatchClose();
        try {
            await send(new { type = "pairPending", request = created.RootElement.Clone() });
            while (!connected.IsCancellationRequested) {
                var value = Get(id); if (value == null) break;
                using var json = JsonDocument.Parse(JsonSerializer.Serialize(value, Configuration.JsonOptions));
                if (json.RootElement.GetProperty("state").GetString() != "pending") { await send(new { type = "pairResult", request = json.RootElement.Clone() }); return; }
                await Task.Delay(300, connected.Token);
            }
        } finally { connected.Cancel(); Cancel(id); await closed; }
    }
}
public sealed class PairingRequestLimitException : InvalidOperationException
{ public PairingRequestLimitException(string message) : base(message) { } }
