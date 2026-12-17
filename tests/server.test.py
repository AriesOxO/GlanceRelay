import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "server"))
import monitor


class ContractTests(unittest.TestCase):
    def test_cpu_vendors(self):
        self.assertEqual(monitor.cpu_vendor("AMD Ryzen 9 9950X"), "amd")
        self.assertEqual(monitor.cpu_vendor("Intel Core i7"), "intel")
        self.assertEqual(monitor.cpu_vendor("Apple M4"), "apple")

    def test_real_sensor_format(self):
        value = monitor.parse_power_metrics("CPU die temperature: 42.50 C\nGPU die temperature: 55 C\nCPU Power: 12340 mW\nGPU Power: 4.5 W")
        self.assertEqual(value["cpu_temperature"], 42.5)
        self.assertEqual(value["gpu_temperature"], 55)
        self.assertEqual(value["cpu_power"], 12.34)
        self.assertEqual(value["gpu_power"], 4.5)

    def test_missing_sensors(self):
        self.assertEqual(monitor.parse_power_metrics("采集接口不可用"), {})
        self.assertIsNone(monitor.accelerator_metrics({"没有统计": []}))

    def test_accelerator_format(self):
        value = monitor.accelerator_metrics([{"IORegistryEntryName": "AGXAccelerator", "PerformanceStatistics": {"Device Utilization %": 31}}])
        self.assertEqual(value["usage"], 31)
        self.assertIsNone(value["temperature"])

    def test_browser_authentication(self):
        token = monitor.base64.b64encode(bytes(range(32))).decode()
        cookie = monitor.browser_session(token, 100000)
        self.assertTrue(monitor.valid_session(cookie, token, 100001))
        self.assertFalse(monitor.valid_session(cookie, token, 100000 + 29 * 86400))
        self.assertFalse(monitor.valid_session(cookie[:-1] + "!", token, 100001))
        self.assertFalse(monitor.valid_session("错误会话", token, 100001))


if __name__ == "__main__":
    unittest.main()
