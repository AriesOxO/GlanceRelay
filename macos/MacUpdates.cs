using System.Text.Json;
using System.Text.RegularExpressions;

namespace PulseDesk;

// The AppKit launcher owns dialogs; this helper reuses the Windows release and digest checks.
internal static class MacUpdates
{
    internal static void Request() => File.WriteAllText(Path.Combine(Configuration.StateDirectory, "update-request"), "check");

    internal static async Task<int> RunAsync(string[] args)
    {
        try {
            Directory.CreateDirectory(Configuration.StateDirectory);
            if (OperatingSystem.IsMacOS()) File.SetUnixFileMode(Configuration.StateDirectory, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
            if (args[0] == "--check-update") {
                if (args.Length == 2 && args[1] == "--if-due" && !ReleaseCheck.Due) {
                    Console.WriteLine("null");
                    return 0;
                }
                Console.WriteLine(JsonSerializer.Serialize(await ReleaseCheck.Query(), Configuration.JsonOptions));
                return 0;
            }
            if (args.Length != 2 || !Regex.IsMatch(args[1], @"^[0-9]+\.[0-9]+\.[0-9]+\z")
                || !Version.TryParse(args[1], out var version) || version <= ReleaseCheck.Current)
                throw new InvalidDataException();
            var result = new ReleaseCheck.Result("", version, $"GlanceRelay-{version}-{ReleaseCheck.PackageSuffix()}");
            var path = await ReleaseCheck.Download(result, CancellationToken.None);
            Console.WriteLine(JsonSerializer.Serialize(new { path }, Configuration.JsonOptions));
            return 0;
        } catch {
            Console.Error.WriteLine("更新失败，请重试或查看正式版本。");
            return 1;
        }
    }
}
