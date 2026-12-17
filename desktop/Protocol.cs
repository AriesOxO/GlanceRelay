using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;

namespace PulseDesk;

public static class Protocol
{
    public static byte[] Proof(byte[] key, string label, byte[] first, byte[] second)
    {
        var prefix = Encoding.UTF8.GetBytes(label);
        var input = new byte[prefix.Length + first.Length + second.Length];
        prefix.CopyTo(input, 0); first.CopyTo(input, prefix.Length); second.CopyTo(input, prefix.Length + first.Length);
        return HMACSHA256.HashData(key, input);
    }

    public static object Encrypt(byte[] key, byte[] prefix, ulong counter, string message)
    {
        var nonce = new byte[12]; prefix.CopyTo(nonce, 0); BinaryPrimitives.WriteUInt64BigEndian(nonce.AsSpan(4), counter);
        var plain = Encoding.UTF8.GetBytes(message);
        var encrypted = new byte[plain.Length]; var tag = new byte[16];
        using var cipher = new AesGcm(key, 16);
        cipher.Encrypt(nonce, plain, encrypted, tag, Encoding.UTF8.GetBytes("PD1"));
        var combined = new byte[encrypted.Length + tag.Length]; encrypted.CopyTo(combined, 0); tag.CopyTo(combined, encrypted.Length);
        return new { type = "encrypted", nonce = Convert.ToBase64String(nonce), ciphertext = Convert.ToBase64String(combined) };
    }
}
