namespace PulseDesk;

public static class Log
{
    private static readonly object Gate = new();
    public static void Write(string message)
    {
        lock (Gate)
        {
            try
            {
                Directory.CreateDirectory(Configuration.StateDirectory);
                var path = Path.Combine(Configuration.StateDirectory, "collector.log");
                if (File.Exists(path) && new FileInfo(path).Length > 2_000_000) File.Move(path, path + ".previous", true);
                File.AppendAllText(path, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {message}{Environment.NewLine}");
            }
            catch { }
        }
    }
}
