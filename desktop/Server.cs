using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using QRCoder;

namespace PulseDesk;

public sealed class Server
{
    private readonly Configuration config;
    private readonly Collector collector;
    private readonly BluetoothServer bluetooth;
    private readonly X509Certificate2 certificate;
    private readonly int localPort;
    private readonly int lanPort;
    internal Action? RequestUpdate { get; set; }
    public PairingRequests PairingRequests { get; }
    private int streamingClients;
    private readonly UsbBridge usbBridge;
    public Server(Configuration configuration, Collector telemetry, BluetoothServer bt, X509Certificate2 cert, int localPort = Configuration.LocalPort, int lanPort = Configuration.LanPort, PairingRequests? pairingRequests = null, UsbBridge? usb = null) {
        config = configuration; collector = telemetry; bluetooth = bt; certificate = cert;
        this.localPort = localPort; this.lanPort = lanPort;
        PairingRequests = pairingRequests ?? new PairingRequests(() => Pairing); bluetooth.PairingRequests = PairingRequests;
        usbBridge = usb ?? new UsbBridge();
    }
    public object Pairing => config.Pairing(certificate, bluetooth.Address);
    public string PairingText => "pulsedesk://pair?data=" + Convert.ToBase64String(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(Pairing, Configuration.JsonOptions))).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    private object UsbPairing {
        get {
            var value = JsonSerializer.SerializeToElement(Pairing, Configuration.JsonOptions).EnumerateObject().ToDictionary(property => property.Name, property => (object)property.Value.Clone());
            value["mode"] = "usb"; value["usbProtocol"] = 1; return value;
        }
    }
    private object Health => new { protocol = 1, name = config.Name, serverId = config.ServerId, version = Configuration.Version, os = Configuration.Os, cpuVendor = Configuration.CpuVendor(collector.Latest?.Cpu.Name ?? ""), addresses = Configuration.Addresses(), port = lanPort, bluetoothAvailable = bluetooth.Available, bluetoothAddress = bluetooth.Address, bluetoothStatus = bluetooth.Status, pairingRequestProtocol = 1, miniProgramPort = Configuration.Os == "windows" ? Configuration.MiniProgramPort : 0 };

    public async Task RunAsync(CancellationToken ct)
    {
        var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions { Args = [], ContentRootPath = AppContext.BaseDirectory });
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(options =>
        {
            options.Listen(IPAddress.Loopback, localPort);
            options.ListenAnyIP(lanPort, listen => listen.UseHttps(certificate));
            options.Limits.MaxRequestBodySize = 4096;
            options.Limits.MaxConcurrentConnections = 32;
        });
        await using var app = builder.Build();
        app.Use(async (context, next) =>
        {
            if (!IsLocal(context) && (!context.Request.Path.StartsWithSegments("/api") || context.Request.Path.StartsWithSegments("/api/browser")))
            {
                context.Response.StatusCode = 404;
                return;
            }
            context.Response.Headers.CacheControl = "no-store";
            context.Response.Headers.XContentTypeOptions = "nosniff";
            context.Response.Headers["Referrer-Policy"] = "no-referrer";
            context.Response.Headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'";
            if (context.Request.Path.StartsWithSegments("/api") && context.Request.Path != "/api/health" && context.Request.Path != "/api/local-config" && context.Request.Path != "/api/qr"
                && !PulseDesk.PairingRequests.IsPublicPath(context.Request.Path.Value ?? "", context.Request.Method))
            {
                var auth = context.Request.Headers.Authorization.ToString();
                var validHeader = Configuration.IsAuthorized(auth.StartsWith("Bearer ", StringComparison.Ordinal) ? auth[7..] : null, config.Token);
                var validCookie = IsLocal(context) && context.Request.Method == "GET" && BrowserSession.Validate(context.Request.Cookies[BrowserSession.CookieName], config.Token, DateTimeOffset.UtcNow.ToUnixTimeSeconds());
                if (!validHeader && !validCookie) { context.Response.StatusCode = 401; await context.Response.WriteAsJsonAsync(new { error = "配对密钥无效，请重新配对" }); return; }
            }
            await next(context);
        });
        bool IsLocal(HttpContext context) => context.Connection.LocalPort == localPort && context.Connection.RemoteIpAddress != null && IPAddress.IsLoopback(context.Connection.RemoteIpAddress) && context.Request.Host.Host is "127.0.0.1" or "localhost";
        app.MapPost("/api/browser/update", (HttpContext context) => {
            if (!IsLocal(context) || context.Request.Headers["X-GlanceRelay"] != "check" || RequestUpdate == null)
                return Results.NotFound();
            RequestUpdate();
            return Results.Ok();
        });
        app.MapGet("/api/health", () => Results.Json(Health, Configuration.JsonOptions));
        app.MapGet("/api/local-config", (HttpContext context) => {
            if (!IsLocal(context)) return Results.NotFound();
            var usb = context.Request.Query["transport"] == "usb";
            if (usb && !usbBridge.Ready) return Results.Json(new { error = "请先启动 USB 数据线直连" }, statusCode: 409);
            var pairing = usb ? UsbPairing : Pairing;
            var pairingText = "pulsedesk://pair?data=" + Convert.ToBase64String(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(pairing, Configuration.JsonOptions))).TrimEnd('=').Replace('+', '-').Replace('/', '_');
            return Results.Json(new { pairing, pairingText, localPort = Configuration.LocalPort, os = Configuration.Os, usb = usbBridge.Status }, Configuration.JsonOptions);
        });
        // 二维码直接编码 JSON，避免 URI 的 Base64 扩大约三分之一；旧客户端已支持 JSON。
        app.MapGet("/api/qr", (HttpContext context) => {
            if (!IsLocal(context)) return Results.NotFound();
            var usb = context.Request.Query["transport"] == "usb";
            if (usb && !usbBridge.Ready) return Results.Json(new { error = "USB 数据线尚未连接" }, statusCode: 409);
            return Results.Bytes(PngByteQRCodeHelper.GetQRCode(JsonSerializer.Serialize(usb ? UsbPairing : Pairing, Configuration.JsonOptions), QRCodeGenerator.ECCLevel.M, 9), "image/png");
        });
        app.MapPost("/api/usb/enable", async (HttpContext context) => {
            if (!IsLocal(context) || context.Request.Headers["X-GlanceRelay"] != "usb") return Results.NotFound();
            try { await usbBridge.ConnectAsync(context.RequestAborted); return Results.Json(usbBridge.Status, Configuration.JsonOptions); }
            catch (IOException error) { return Results.Json(new { error = error.Message }, statusCode: 409); }
        });
        app.MapPost("/api/pairing/requests", async (HttpContext context) => {
            try {
                using var body = await JsonDocument.ParseAsync(context.Request.Body, cancellationToken: context.RequestAborted);
                var value = body.RootElement;
                return Results.Json(PairingRequests.Create(value.GetProperty("name").GetString()!, value.GetProperty("publicKey").GetString()!,
                    value.GetProperty("nonce").GetString()!, context.Connection.RemoteIpAddress?.ToString() ?? "unknown"), Configuration.JsonOptions);
            } catch (PairingRequestLimitException error) { return Results.Json(new { error = error.Message }, statusCode: 429); }
            catch (Exception error) when (error is JsonException or FormatException or InvalidDataException or System.Security.Cryptography.CryptographicException or KeyNotFoundException or ArgumentException or InvalidOperationException)
            { return Results.Json(new { error = "连接申请无效，请重新发起" }, statusCode: 400); }
        });
        app.MapGet("/api/pairing/requests/{id}", (string id) => PairingRequests.Get(id) is { } value ? Results.Json(value, Configuration.JsonOptions) : Results.NotFound());
        app.MapPost("/api/pairing/requests/{id}/cancel", (string id) => PairingRequests.Cancel(id) ? Results.Ok() : Results.NotFound());
        app.MapGet("/api/browser/pairing-requests", (HttpContext context) => IsLocal(context) ? Results.Json(PairingRequests.Pending(), Configuration.JsonOptions) : Results.NotFound());
        app.MapPost("/api/browser/pairing-requests/{id}", async (HttpContext context, string id) => {
            if (!IsLocal(context) || context.Request.Headers["X-GlanceRelay"] != "pairing") return Results.NotFound();
            try {
                using var json = await JsonDocument.ParseAsync(context.Request.Body, cancellationToken: context.RequestAborted);
                var decision = json.RootElement.GetProperty("decision").GetString();
                if (decision is not ("approve" or "reject")) return Results.BadRequest();
                return PairingRequests.Decide(id, decision == "approve") ? Results.Ok() : Results.Conflict();
            } catch (Exception error) when (error is JsonException or InvalidOperationException or KeyNotFoundException) { return Results.BadRequest(); }
        });
        object PublicConfiguration(HttpContext context) => new { protocol = 1, name = config.Name, serverId = config.ServerId, version = Configuration.Version, host = context.Request.Host.Host, port = context.Connection.LocalPort, mode = "wifi", os = Configuration.Os };
        app.MapPost("/api/browser/pair", (HttpContext context) => {
            context.Response.Cookies.Append(BrowserSession.CookieName, BrowserSession.Create(config.Token, DateTimeOffset.UtcNow.ToUnixTimeSeconds()), new CookieOptions { HttpOnly = true, Secure = context.Request.IsHttps, SameSite = SameSiteMode.Strict, Path = "/", MaxAge = TimeSpan.FromDays(28) });
            return Results.Json(PublicConfiguration(context), Configuration.JsonOptions);
        });
        app.MapGet("/api/snapshot", (HttpContext context) => {
            if (context.Request.Query["game"] == "1") collector.FrameViewers.Poll();
            return collector.Latest == null ? Results.Json(new { error = "采集初始化中" }, statusCode: 503) : Results.Json(collector.Latest, Configuration.JsonOptions);
        });
        app.MapGet("/api/history", () => Results.Json(collector.History(), Configuration.JsonOptions));
        app.MapGet("/api/stream", async (HttpContext context) =>
        {
            if (Interlocked.Increment(ref streamingClients) > 8) { Interlocked.Decrement(ref streamingClients); context.Response.StatusCode = 429; return; }
            try
            {
                using var viewer = context.Request.Query["game"] == "1" ? collector.FrameViewers.Subscribe() : null;
                context.Response.ContentType = "application/x-ndjson; charset=utf-8";
                context.Response.Headers["X-Accel-Buffering"] = "no";
                var token = context.RequestAborted; long last = -1;
                while (!token.IsCancellationRequested)
                {
                    var sample = collector.Latest;
                    if (sample != null && sample.Sequence != last)
                    {
                        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token); timeout.CancelAfter(8000);
                        await context.Response.WriteAsync(JsonSerializer.Serialize(sample, Configuration.JsonOptions) + "\n", timeout.Token);
                        await context.Response.Body.FlushAsync(timeout.Token);
                        last = sample.Sequence;
                    }
                    await Task.Delay(200, token);
                }
            }
            catch (OperationCanceledException) { }
            catch (IOException) { }
            finally { Interlocked.Decrement(ref streamingClients); }
        });
        app.MapGet("/{**path}", (string? path) =>
        {
            var file = path switch { null or "" => "index.html", "app.js" => "app.js", "game.js" => "game.js", "pairing.js" => "pairing.js", "style.css" => "style.css", "core.js" => "core.js", "features.js" => "features.js", "protection.js" => "protection.js", "manifest.webmanifest" => "manifest.webmanifest", "sw.js" => "sw.js", "icon.svg" => "icon.svg", _ => null };
            if (file == null) return Results.NotFound();
            var full = Path.Combine(AppContext.BaseDirectory, "web", file);
            var mime = file.EndsWith(".js") ? "text/javascript; charset=utf-8" : file.EndsWith(".css") ? "text/css; charset=utf-8" : file.EndsWith(".webmanifest") ? "application/manifest+json" : file.EndsWith(".svg") ? "image/svg+xml" : "text/html; charset=utf-8";
            return File.Exists(full) ? Results.File(full, mime) : Results.NotFound();
        });
        await app.StartAsync(ct);
        var usbMonitoring = usbBridge.RunAsync(ct);
        Log.Write("局域网与本机面板服务已启动");
        try { await Task.Delay(Timeout.Infinite, ct); } catch (OperationCanceledException) { }
        await app.StopAsync(CancellationToken.None);
        await usbMonitoring;
    }

    public async Task DiscoverAsync(CancellationToken ct)
    {
        using var udp = new UdpClient(Configuration.DiscoveryPort);
        var lastResponses = new Dictionary<string, DateTime>();
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var request = await udp.ReceiveAsync(ct);
                if (request.Buffer.Length > 128 || Encoding.UTF8.GetString(request.Buffer) != "PULSEDESK_DISCOVER_V1") continue;
                var address = request.RemoteEndPoint.Address.ToString();
                if (lastResponses.TryGetValue(address, out var last) && DateTime.UtcNow - last < TimeSpan.FromSeconds(1)) continue;
                if (lastResponses.Count > 256) lastResponses.Clear();
                lastResponses[address] = DateTime.UtcNow;
                await udp.SendAsync(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(Health, Configuration.JsonOptions)), request.RemoteEndPoint, ct);
            }
            catch (OperationCanceledException) { break; }
            catch (Exception ex) { Log.Write("局域网发现暂时失败：" + ex.GetType().Name); await Task.Delay(1000, ct); }
        }
    }
}
