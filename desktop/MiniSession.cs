using System.Security.Cryptography;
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
    public bool Authenticated => sessionKey != null;
    public MiniSession(Configuration configuration, bool supportsPairingRequests = false) { config = configuration; this.supportsPairingRequests = supportsPairingRequests; }
    public object Challenge => new { type = "challenge", protocol = 1, transportProtocol = 2,
        serverId = config.ServerId, nonce = Convert.ToBase64String(serverNonce), pairingRequestProtocol = supportsPairingRequests ? 1 : 0 };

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
