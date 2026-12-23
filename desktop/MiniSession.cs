using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace PulseDesk;

// 小程序 TCP 与 BLE 共用独立的认证上下文，不改变旧客户端协议。
public sealed class MiniSession
{
    private readonly Configuration config;
    private readonly byte[] serverNonce = RandomNumberGenerator.GetBytes(32);
    private readonly byte[] prefix = RandomNumberGenerator.GetBytes(4);
    private byte[]? sessionKey;
    private ulong counter;
    private readonly bool supportsPairingRequests;
    private readonly bool supportsKeepAlive;
    private long lastGame = -1;
    private volatile bool gameRequested;
    public bool GameRequested => gameRequested;

    public void AcceptGame(JsonElement message)
    {
        if (sessionKey == null || message.GetProperty("type").GetString() != "game")
            throw new InvalidDataException("帧率订阅尚未认证");
        var value = message.GetProperty("counter").GetInt64();
        var enabled = message.GetProperty("enabled").GetBoolean();
        if (value <= lastGame || value > 9007199254740991L) throw new InvalidDataException("帧率订阅计数无效");
        var bytes = Encoding.UTF8.GetBytes(value.ToString(System.Globalization.CultureInfo.InvariantCulture));
        var proof = Convert.FromBase64String(message.GetProperty("proof").GetString()!);
        if (!CryptographicOperations.FixedTimeEquals(proof, Protocol.Proof(sessionKey, "PD2-game", bytes, [enabled ? (byte)1 : (byte)0])))
            throw new InvalidDataException("帧率订阅认证失败");
        lastGame = value;
        gameRequested = enabled;
    }

    private long lastPing = -1;
    public bool Authenticated => sessionKey != null;
    public MiniSession(Configuration configuration, bool supportsPairingRequests = false, bool supportsKeepAlive = false) {
        config = configuration; this.supportsPairingRequests = supportsPairingRequests; this.supportsKeepAlive = supportsKeepAlive;
    }
    public object Challenge => new { type = "challenge", protocol = 1, transportProtocol = 2,
        serverId = config.ServerId, nonce = Convert.ToBase64String(serverNonce), pairingRequestProtocol = supportsPairingRequests ? 1 : 0,
        gameProtocol = 1, keepAliveProtocol = supportsKeepAlive ? 1 : 0 };

    public object AcceptPing(JsonElement message)
    {
        if (!supportsKeepAlive || sessionKey == null || message.GetProperty("type").GetString() != "ping")
            throw new InvalidDataException("保活状态无效");
        var value = message.GetProperty("counter").GetInt64();
        if (value < 0 || value <= lastPing || value > 9007199254740991L) throw new InvalidDataException("保活计数无效");
        var bytes = Encoding.UTF8.GetBytes(value.ToString(System.Globalization.CultureInfo.InvariantCulture));
        var proof = Convert.FromBase64String(message.GetProperty("proof").GetString()!);
        if (proof.Length != 32 || !CryptographicOperations.FixedTimeEquals(proof, Protocol.Proof(sessionKey, "PD2-ping", bytes, [])))
            throw new InvalidDataException("保活认证失败");
        lastPing = value;
        return new { type = "pong", counter = value, proof = Convert.ToBase64String(Protocol.Proof(sessionKey, "PD2-pong", bytes, [])) };
    }

    public object Authenticate(string line)
    {
        if (Authenticated || line.Length > 4096) throw new InvalidDataException("认证状态无效");
        using var json = JsonDocument.Parse(line);
        var value = json.RootElement;
        if (value.GetProperty("type").GetString() != "auth" || value.GetProperty("transportProtocol").GetInt32() != 2)
            throw new InvalidDataException("认证协议不匹配");
        var clientNonce = Convert.FromBase64String(value.GetProperty("nonce").GetString()!);
        var proof = Convert.FromBase64String(value.GetProperty("proof").GetString()!);
        var key = Convert.FromBase64String(config.Token);
        if (clientNonce.Length != 32 || proof.Length != 32 || !CryptographicOperations.FixedTimeEquals(
            proof, Protocol.Proof(key, "PD2-client", serverNonce, clientNonce)))
            throw new InvalidDataException("配对信息无效");
        sessionKey = Protocol.Proof(key, "PD2-session", serverNonce, clientNonce);
        return new { type = "welcome", protocol = 1, transportProtocol = 2, serverId = config.ServerId,
            proof = Convert.ToBase64String(Protocol.Proof(key, "PD2-server", clientNonce, serverNonce)) };
    }

    public object Encrypt(string snapshot)
    {
        if (sessionKey == null || counter == ulong.MaxValue) throw new InvalidOperationException("会话不可用");
        return Protocol.Encrypt(sessionKey, prefix, counter++, snapshot);
    }
}
