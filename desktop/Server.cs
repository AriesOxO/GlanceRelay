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
    internal Action? RequestUpdate { get; set; }
    private int streamingClients;
    public Server(Configuration configuration, Collector telemetry, BluetoothServer bt, X509Certificate2 cert) { config = configuration; collector = telemetry; bluetooth = bt; certificate = cert; }
    public object Pairing => config.Pairing(certificate, bluetooth.Address);
    public string PairingText => "pulsedesk://pair?data=" + Convert.ToBase64String(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(Pairing, Configuration.JsonOptions))).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    private object Health => new { protocol = 1, name = config.Name, serverId = config.ServerId, version = Configuration.Version, os = Configuration.Os, cpuVendor = Configuration.CpuVendor(collector.Latest?.Cpu.Name ?? ""), addresses = Configuration.Addresses(), port = Configuration.LanPort, bluetoothAvailable = bluetooth.Available, bluetoothAddress = bluetooth.Address, bluetoothStatus = bluetooth.Status };

    public async Task RunAsync(CancellationToken ct)
    {
        var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions { Args = [], ContentRootPath = AppContext.BaseDirectory });
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(options =>
        {
            options.Listen(IPAddress.Loopback, Configuration.LocalPort);
            options.ListenAnyIP(Configuration.LanPort, listen => listen.UseHttps(certificate));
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
            if (context.Request.Path.StartsWithSegments("/api") && context.Request.Path != "/api/health" && context.Request.Path != "/api/local-config" && context.Request.Path != "/api/qr")
            {
                var auth = context.Request.Headers.Authorization.ToString();
                var validHeader = Configuration.IsAuthorized(auth.StartsWith("Bearer ", StringComparison.Ordinal) ? auth[7..] : null, config.Token);
                var validCookie = IsLocal(context) && context.Request.Method == "GET" && BrowserSession.Validate(context.Request.Cookies[BrowserSession.CookieName], config.Token, DateTimeOffset.UtcNow.ToUnixTimeSeconds());
                if (!validHeader && !validCookie) { context.Response.StatusCode = 401; await context.Response.WriteAsJsonAsync(new { error = "配对密钥无效，请重新配对" }); return; }
            }
            await next(context);
        });
        bool IsLocal(HttpContext context) => context.Connection.LocalPort == Configuration.LocalPort && context.Connection.RemoteIpAddress != null && IPAddress.IsLoopback(context.Connection.RemoteIpAddress) && context.Request.Host.Host is "127.0.0.1" or "localhost";
        app.MapPost("/api/browser/update", (HttpContext context) => {
            if (!IsLocal(context) || context.Request.Headers["X-GlanceRelay"] != "check" || RequestUpdate == null)
                return Results.NotFound();
            RequestUpdate();
            return Results.Ok();
        });
        app.MapGet("/api/health", () => Results.Json(Health, Configuration.JsonOptions));
        app.MapGet("/api/local-config", (HttpContext context) => IsLocal(context) ? Results.Json(new { pairing = Pairing, pairingText = PairingText, localPort = Configuration.LocalPort, os = Configuration.Os }, Configuration.JsonOptions) : Results.NotFound());
        app.MapGet("/api/qr", (HttpContext context) => IsLocal(context) ? Results.Bytes(PngByteQRCodeHelper.GetQRCode(PairingText, QRCodeGenerator.ECCLevel.M, 7), "image/png") : Results.NotFound());
        object PublicConfiguration(HttpContext context) => new { protocol = 1, name = config.Name, serverId = config.ServerId, version = Configuration.Version, host = context.Request.Host.Host, port = context.Connection.LocalPort, mode = "wifi", os = Configuration.Os };
        app.MapPost("/api/browser/pair", (HttpContext context) => {
            context.Response.Cookies.Append(BrowserSession.CookieName, BrowserSession.Create(config.Token, DateTimeOffset.UtcNow.ToUnixTimeSeconds()), new CookieOptions { HttpOnly = true, Secure = context.Request.IsHttps, SameSite = SameSiteMode.Strict, Path = "/", MaxAge = TimeSpan.FromDays(28) });
            return Results.Json(PublicConfiguration(context), Configuration.JsonOptions);
        });
        app.MapGet("/api/snapshot", () => collector.Latest == null ? Results.Json(new { error = "采集初始化中" }, statusCode: 503) : Results.Json(collector.Latest, Configuration.JsonOptions));
        app.MapGet("/api/history", () => Results.Json(collector.History(), Configuration.JsonOptions));
        app.MapGet("/api/stream", async (HttpContext context) =>
        {
            if (Interlocked.Increment(ref streamingClients) > 8) { Interlocked.Decrement(ref streamingClients); context.Response.StatusCode = 429; return; }
            try
            {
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
            var file = path switch { null or "" => "index.html", "app.js" => "app.js", "style.css" => "style.css", "core.js" => "core.js", "features.js" => "features.js", "protection.js" => "protection.js", "manifest.webmanifest" => "manifest.webmanifest", "sw.js" => "sw.js", "icon.svg" => "icon.svg", _ => null };
            if (file == null) return Results.NotFound();
            var full = Path.Combine(AppContext.BaseDirectory, "web", file);
            var mime = file.EndsWith(".js") ? "text/javascript; charset=utf-8" : file.EndsWith(".css") ? "text/css; charset=utf-8" : file.EndsWith(".webmanifest") ? "application/manifest+json" : file.EndsWith(".svg") ? "image/svg+xml" : "text/html; charset=utf-8";
            return File.Exists(full) ? Results.File(full, mime) : Results.NotFound();
        });
        await app.StartAsync(ct);
        Log.Write("局域网与本机面板服务已启动");
        try { await Task.Delay(Timeout.Infinite, ct); } catch (OperationCanceledException) { }
        await app.StopAsync(CancellationToken.None);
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
