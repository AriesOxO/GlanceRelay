using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.GenericAttributeProfile;

public sealed class AdvertisingStartup
{
    private readonly TaskCompletionSource<GattServiceProviderAdvertisementStatus> completion = new(TaskCreationOptions.RunContinuationsAsynchronously);
    public Task<GattServiceProviderAdvertisementStatus> Completion => completion.Task;
    public void Observe(GattServiceProviderAdvertisementStatus status, BluetoothError error)
    {
        // 部分驱动启动时先报告 Aborted / Success，随后才报告 Started。
        if (status == GattServiceProviderAdvertisementStatus.Started || (OperatingSystem.IsWindowsVersionAtLeast(10, 0, 18362)
            && status == GattServiceProviderAdvertisementStatus.StartedWithoutAllAdvertisementData))
            completion.TrySetResult(status);
        else if (status == GattServiceProviderAdvertisementStatus.Aborted && error != BluetoothError.Success)
            completion.TrySetException(new IOException("BLE 广播失败：" + error));
    }
}
