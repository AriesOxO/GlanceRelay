namespace PulseDesk;

// macOS currently uses the same authenticated HTTPS transport as Android Wi-Fi mode.
public sealed class BluetoothServer
{
    public string? Address => null;
    public bool Available => false;
    public string Status => "macOS 服务端请使用局域网连接";
}
