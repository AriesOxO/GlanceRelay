using System.Diagnostics;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;

namespace PulseDesk;

public sealed class Configuration
{
    public const int LanPort = 47631;
    public const int LocalPort = 47630;
    public const int DiscoveryPort = 47632;
    public static string Os => OperatingSystem.IsMacOS() ? "macos" : "windows";
    public static string Version => typeof(Configuration).Assembly.GetName().Version?.ToString(3) ?? "1.3.0";
    public const int MiniProgramPort = 47633;
    public static readonly Guid BleService = new("4f903ce3-e2d0-4e3e-9b4b-f79be9027732");
    public static readonly Guid BleWrite = new("4f903ce3-e2d0-4e3e-9b4b-f79be9027733");
    public static readonly Guid BleNotify = new("4f903ce3-e2d0-4e3e-9b4b-f79be9027734");
    public static readonly Guid BluetoothService = new("4f903ce3-e2d0-4e3e-9b4b-f79be9027731");
    public static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    public string ServerId { get; set; } = Guid.NewGuid().ToString("N");
    public string Token { get; set; } = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
    private static readonly string DefaultComputerName = ReadComputerName();
    public string Name { get; set; } = DefaultComputerName;
    public Guid MiniBleService => new(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes("PD2-BLE:" + ServerId)).AsSpan(0, 16));
    public static string StateDirectory { get; } = OperatingSystem.IsMacOS()
        ? Environment.GetEnvironmentVariable("GLANCERELAY_STATE_DIR") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Library", "Application Support", "GlanceRelay")
        : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PulseDesk");
    public static string ConfigPath => Path.Combine(StateDirectory, "config.json");
    public static string CpuVendor(string name) => name.Contains("Apple", StringComparison.OrdinalIgnoreCase) ? "apple" : name.Contains("AMD", StringComparison.OrdinalIgnoreCase) || name.Contains("Ryzen", StringComparison.OrdinalIgnoreCase) || name.Contains("EPYC", StringComparison.OrdinalIgnoreCase) ? "amd" : name.Contains("Intel", StringComparison.OrdinalIgnoreCase) || name.Contains("Xeon", StringComparison.OrdinalIgnoreCase) ? "intel" : "unknown";

    public static Configuration Load()
    {
        Directory.CreateDirectory(StateDirectory);
        if (OperatingSystem.IsMacOS()) File.SetUnixFileMode(StateDirectory, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        if (File.Exists(ConfigPath))
        {
            var config = JsonSerializer.Deserialize<Configuration>(File.ReadAllText(ConfigPath), JsonOptions) ?? throw new InvalidDataException("配置文件为空");
            if (Convert.FromBase64String(config.Token).Length != 32) throw new InvalidDataException("配对密钥无效");
            if (OperatingSystem.IsMacOS() && (string.IsNullOrWhiteSpace(config.Name) || config.Name == Environment.MachineName)
                && config.Name != DefaultComputerName)
            {
                config.Name = DefaultComputerName;
                File.WriteAllText(ConfigPath, JsonSerializer.Serialize(config, JsonOptions));
                Protect(ConfigPath);
            }
            return config;
        }
        var created = new Configuration();
        File.WriteAllText(ConfigPath, JsonSerializer.Serialize(created, JsonOptions));
        Protect(ConfigPath);
        return created;
    }

    private static string ReadComputerName()
    {
        if (OperatingSystem.IsMacOS())
        {
            try
            {
                using var process = new Process { StartInfo = new ProcessStartInfo("/usr/sbin/scutil", "--get ComputerName")
                    { UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true } };
                process.Start();
                if (!process.WaitForExit(2000)) { process.Kill(); return Environment.MachineName; }
                var name = process.StandardOutput.ReadToEnd().Trim();
                if (process.ExitCode == 0 && !string.IsNullOrWhiteSpace(name)) return name;
            }
            catch (Exception error) when (error is System.ComponentModel.Win32Exception or InvalidOperationException or IOException) { }
        }
        return Environment.MachineName;
    }

    public static X509Certificate2 LoadCertificate()
    {
        var path = Path.Combine(StateDirectory, "server.pfx");
        if (File.Exists(path)) return new X509Certificate2(path, "", X509KeyStorageFlags.Exportable);
        using var key = RSA.Create(2048);
        var request = new CertificateRequest("CN=PulseDesk", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        request.CertificateExtensions.Add(new X509BasicConstraintsExtension(false, false, 0, true));
        request.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature | X509KeyUsageFlags.KeyEncipherment, true));
        var usages = new OidCollection { new("1.3.6.1.5.5.7.3.1") };
        request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(usages, true));
        var san = new SubjectAlternativeNameBuilder();
        san.AddDnsName("localhost");
        san.AddIpAddress(System.Net.IPAddress.Loopback);
        foreach (var ip in Addresses()) san.AddIpAddress(System.Net.IPAddress.Parse(ip));
        request.CertificateExtensions.Add(san.Build());
        using var cert = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddYears(5));
        var pfx = cert.Export(X509ContentType.Pfx);
        File.WriteAllBytes(path, pfx);
        Protect(path);
        return new X509Certificate2(pfx, "", X509KeyStorageFlags.Exportable);
    }

    private static void Protect(string path)
    {
        if (OperatingSystem.IsMacOS()) File.SetUnixFileMode(path, UnixFileMode.UserRead | UnixFileMode.UserWrite);
    }

    public static string[] Addresses() => NetworkInterface.GetAllNetworkInterfaces()
        .Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType is NetworkInterfaceType.Ethernet or NetworkInterfaceType.Wireless80211)
        .OrderBy(n => n.Description.Contains("Virtual", StringComparison.OrdinalIgnoreCase) || n.Description.Contains("VPN", StringComparison.OrdinalIgnoreCase) || n.Name.StartsWith("utun", StringComparison.OrdinalIgnoreCase))
        .SelectMany(n => n.GetIPProperties().UnicastAddresses)
        .Where(a => a.Address.AddressFamily == AddressFamily.InterNetwork && !a.Address.ToString().StartsWith("169.254."))
        .Select(a => a.Address.ToString()).Distinct().ToArray();

    public object Pairing(X509Certificate2 certificate, string? bluetoothAddress) => new
    {
        protocol = 1, name = Name, serverId = ServerId, version = Version,
        host = Addresses().FirstOrDefault() ?? "127.0.0.1", port = LanPort,
        token = Token, certificate = Convert.ToHexString(SHA256.HashData(certificate.RawData)).ToLowerInvariant(),
        bluetoothAddress, bluetoothService = BluetoothService.ToString(), os = Os,
        miniProgram = Os == "windows" ? new { port = MiniProgramPort, transportProtocol = 2,
            bleService = MiniBleService.ToString(), bleWrite = BleWrite.ToString(), bleNotify = BleNotify.ToString() } : null
    };

    public static bool IsAuthorized(string? supplied, string expected)
    {
        if (string.IsNullOrEmpty(supplied) || supplied.Length > 128) return false;
        var left = System.Text.Encoding.UTF8.GetBytes(supplied);
        var right = System.Text.Encoding.UTF8.GetBytes(expected);
        return CryptographicOperations.FixedTimeEquals(left, right);
    }
}
