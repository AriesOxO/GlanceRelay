using System.Diagnostics;
using System.Text.Json;
using PulseDesk;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.Advertisement;
using Windows.Storage.Streams;
using Windows.Devices.Bluetooth.GenericAttributeProfile;

// 打包机只检查依赖加载位置，不访问蓝牙适配器或用户配置。
if (args.Contains("--verify-runtime"))
{
    var assemblies = new[] { typeof(object).Assembly, typeof(BluetoothAdapter).Assembly, typeof(WinRT.IObjectReference).Assembly };
    if (assemblies.All(assembly => string.Equals(assembly.Location,
        Path.Combine(AppContext.BaseDirectory, assembly.GetName().Name + ".dll"), StringComparison.OrdinalIgnoreCase)))
        Console.WriteLine("OK");
    else
        Environment.ExitCode = 1;
    return;
}

using var stop = new CancellationTokenSource();
Console.CancelKeyPress += (_, value) => { value.Cancel = true; stop.Cancel(); };
try
{
    var adapter = await BluetoothAdapter.GetDefaultAsync();
    if (args.Contains("--probe-gatt-trace"))
    {
        var service = await GattServiceProvider.CreateAsync(Guid.NewGuid());
        if (service.Error != BluetoothError.Success) throw new InvalidOperationException("基础 GATT 服务创建失败");
        var provider = service.ServiceProvider; var trace = new List<string>();
        using var writer = new DataWriter(); writer.WriteByte(1);
        await provider.Service.CreateCharacteristicAsync(Guid.NewGuid(), new GattLocalCharacteristicParameters {
            CharacteristicProperties = GattCharacteristicProperties.Read, ReadProtectionLevel = GattProtectionLevel.Plain, StaticValue = writer.DetachBuffer() });
        provider.AdvertisementStatusChanged += (_, state) => { lock (trace) trace.Add(state.Status + ":" + state.Error); };
        try {
            provider.StartAdvertising(new GattServiceProviderAdvertisingParameters { IsConnectable = true, IsDiscoverable = true });
            await Task.Delay(6000); string[] events; lock (trace) events = trace.ToArray();
            Console.WriteLine(JsonSerializer.Serialize(new { finalStatus = provider.AdvertisementStatus.ToString(), events }, Configuration.JsonOptions));
        } finally { provider.StopAdvertising(); }
        return;
    }
    if (args.Contains("--probe-beacon"))
    {
        var publisher = new BluetoothLEAdvertisementPublisher();
        using var writer = new DataWriter(); writer.WriteString("GlanceRelay");
        publisher.Advertisement.ManufacturerData.Add(new BluetoothLEManufacturerData(0xFFFE, writer.DetachBuffer()));
        var finished = new TaskCompletionSource<BluetoothLEAdvertisementPublisherStatusChangedEventArgs>(TaskCreationOptions.RunContinuationsAsynchronously);
        publisher.StatusChanged += (_, state) => { if (state.Status is BluetoothLEAdvertisementPublisherStatus.Started or BluetoothLEAdvertisementPublisherStatus.Aborted) finished.TrySetResult(state); };
        try {
            publisher.Start(); var state = await finished.Task.WaitAsync(TimeSpan.FromSeconds(6));
            Console.WriteLine(JsonSerializer.Serialize(new { status = state.Status.ToString(), error = state.Error.ToString() }, Configuration.JsonOptions));
            if (state.Status != BluetoothLEAdvertisementPublisherStatus.Started) Environment.ExitCode = 1;
        } finally { publisher.Stop(); }
        return;
    }
    if (args.Contains("--diagnostic"))
    {
        string? packageIdentity = null;
        try { packageIdentity = Windows.ApplicationModel.Package.Current.Id.Name; } catch (InvalidOperationException) { }
        Console.WriteLine(JsonSerializer.Serialize(new { adapterAvailable = adapter != null,
            peripheralRoleSupported = adapter?.IsPeripheralRoleSupported ?? false, packageIdentity }, Configuration.JsonOptions)); return;
    }
    if (adapter == null || !adapter.IsPeripheralRoleSupported)
    { Log.Write("小程序 BLE 外设角色不可用，可使用 Wi-Fi"); return; }
    var parentIndex = Array.IndexOf(args, "--parent");
    if (parentIndex >= 0 && parentIndex + 1 < args.Length && int.TryParse(args[parentIndex + 1], out var parentId))
    {
        var parent = Process.GetProcessById(parentId);
        _ = Task.Run(async () => { using (parent) { try { await parent.WaitForExitAsync(stop.Token); stop.Cancel(); } catch (OperationCanceledException) { } } });
    }
    var configuration = args.Contains("--probe-isolated") ? new Configuration { ServerId = Guid.NewGuid().ToString("N"), Name = "BLE 广播诊断" } : Configuration.Load();
    var server = new BleServer(configuration, !args.Contains("--probe-nondiscoverable"));
    if (args.Any(arg => arg.StartsWith("--probe"))) stop.CancelAfter(8000);
    await server.RunAsync(stop.Token);
}
catch (OperationCanceledException) when (stop.IsCancellationRequested) { }
catch (Exception exception)
{
    Log.Write("小程序 BLE 服务不可用：" + exception.GetType().Name);
    if (args.Contains("--diagnostic") || args.Any(arg => arg.StartsWith("--probe"))) { Console.WriteLine("BLE 验证失败：" + exception.GetType().Name); Environment.ExitCode = 1; }
}
