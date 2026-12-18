using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.GenericAttributeProfile;

var passed = 0;
var startup = new AdvertisingStartup();
startup.Observe(GattServiceProviderAdvertisementStatus.Aborted, BluetoothError.Success);
if (startup.Completion.IsCompleted) throw new InvalidOperationException("中间状态被误判为最终失败");
startup.Observe(GattServiceProviderAdvertisementStatus.Started, BluetoothError.Success);
if (await startup.Completion != GattServiceProviderAdvertisementStatus.Started) throw new InvalidOperationException("没有等待真正的启动状态");
Console.WriteLine("通过：Aborted / Success 后仍等待并接受 Started / Success"); passed++;
var failed = new AdvertisingStartup(); failed.Observe(GattServiceProviderAdvertisementStatus.Aborted, BluetoothError.RadioNotAvailable);
try { await failed.Completion; throw new InvalidOperationException("真实广播失败未被拒绝"); } catch (IOException) { }
Console.WriteLine("通过：真实蓝牙不可用错误结束启动等待"); passed++;
Console.WriteLine("BLE 启动状态回归完成：" + passed + " 项。");
