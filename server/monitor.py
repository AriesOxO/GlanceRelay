from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import http.cookies
import http.server
import io
import ipaddress
import json
import math
import os
import platform
import plistlib
import re
import secrets
import socket
import ssl
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import psutil
import qrcode
import qrcode.image.svg

VERSION = "1.1.0"
COOKIE = "pulsedesk-session"
WEB = Path(__file__).resolve().parent.parent / "web"


def encoded(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).decode("ascii").rstrip("=")


def cpu_vendor(name: str) -> str:
    if re.search(r"AMD|Ryzen|EPYC|Athlon", name, re.I):
        return "amd"
    if re.search(r"Intel|Xeon|Celeron|Pentium", name, re.I):
        return "intel"
    if re.search(r"Apple|\bM[1-9]", name, re.I):
        return "apple"
    return "unknown"


def os_name() -> str:
    return {"Darwin": "macos", "Windows": "windows", "Linux": "linux"}.get(platform.system(), "unknown")


def run(command: list[str], timeout: float = 4) -> str:
    try:
        result = subprocess.run(command, capture_output=True, timeout=timeout, check=False)
        return result.stdout.decode("utf-8", errors="replace") if result.returncode == 0 else ""
    except (OSError, subprocess.TimeoutExpired):
        return ""


def cpu_name() -> str:
    if sys.platform == "darwin":
        return run(["sysctl", "-n", "machdep.cpu.brand_string"]).strip() or platform.processor() or "Apple 处理器"
    if os.name == "nt":
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0") as key:
                return winreg.QueryValueEx(key, "ProcessorNameString")[0].strip()
        except OSError:
            pass
    return platform.processor() or "处理器"


def addresses() -> list[str]:
    result = []
    for name, entries in psutil.net_if_addrs().items():
        if any(word in name.lower() for word in ("loopback", "virtual", "vmnet", "utun", "veth")):
            continue
        for entry in entries:
            if entry.family == socket.AF_INET and not ipaddress.ip_address(entry.address).is_loopback and not entry.address.startswith("169.254."):
                result.append(entry.address)
    return result or ["127.0.0.1"]


def browser_session(token: str, now: int) -> str:
    payload = f"{now + 28 * 86400}.{encoded(secrets.token_bytes(16))}"
    signature = hmac.new(base64.b64decode(token), ("PD1-browser:" + payload).encode(), hashlib.sha256).digest()
    return payload + "." + encoded(signature)


def valid_session(value: str, token: str, now: int) -> bool:
    try:
        expiry, nonce, signature = value.split(".")
        if len(value) > 180 or len(nonce) != 22 or not now < int(expiry) <= now + 29 * 86400:
            return False
        expected = encoded(hmac.new(base64.b64decode(token), f"PD1-browser:{expiry}.{nonce}".encode(), hashlib.sha256).digest())
        return hmac.compare_digest(expected, signature)
    except (ValueError, TypeError):
        return False


def parse_power_metrics(text: str) -> dict:
    result = {}
    for key, pattern in (("cpu_temperature", r"CPU die temperature:\s*([\d.]+)"), ("gpu_temperature", r"GPU die temperature:\s*([\d.]+)"), ("cpu_power", r"CPU Power:\s*([\d.]+)\s*(mW|W)"), ("gpu_power", r"GPU Power:\s*([\d.]+)\s*(mW|W)")):
        match = re.search(pattern, text, re.I)
        if match:
            value = float(match[1])
            if key.endswith("power") and match[2].lower() == "mw":
                value /= 1000
            if math.isfinite(value):
                result[key] = value
    return result


def accelerator_metrics(value) -> dict | None:
    if isinstance(value, list):
        for item in value:
            found = accelerator_metrics(item)
            if found:
                return found
    if isinstance(value, dict):
        stats = value.get("PerformanceStatistics")
        if isinstance(stats, dict):
            usage = next((stats[key] for key in ("Device Utilization %", "GPU Activity(%)", "GPU Core Utilization") if isinstance(stats.get(key), (int, float))), None)
            if usage is not None:
                return {"name": value.get("IORegistryEntryName", "macOS 图形处理器"), "usage": max(0, min(100, usage)), "temperature": None, "clock": None, "power": None, "used": None, "total": None}
        for child in value.values():
            if isinstance(child, (dict, list)):
                found = accelerator_metrics(child)
                if found:
                    return found
    return None


class Collector:
    def __init__(self, config: dict):
        self.config = config
        self.name = cpu_name()
        self.latest = None
        self.history = []
        self.sequence = 0
        self.previous_net = None
        self.previous_processes = {}
        self.sensors = {}
        self.lock = threading.Lock()
        self.stop = threading.Event()

    def sensor_loop(self):
        while not self.stop.is_set():
            values = {}
            if sys.platform == "darwin":
                raw = run(["ioreg", "-r", "-c", "IOAccelerator", "-a"])
                if raw:
                    try:
                        values["gpu"] = accelerator_metrics(plistlib.loads(raw.encode()))
                    except (ValueError, plistlib.InvalidFileException):
                        pass
                if os.geteuid() == 0:
                    text = run(["powermetrics", "--samplers", "smc,cpu_power,gpu_power", "-n", "1", "-i", "1000"])
                    if not text:
                        text = run(["powermetrics", "--samplers", "cpu_power,gpu_power", "-n", "1", "-i", "1000"])
                    values.update(parse_power_metrics(text))
            elif hasattr(psutil, "sensors_temperatures"):
                try:
                    entries = psutil.sensors_temperatures()
                    cpu_values = [item.current for key, items in entries.items() if key in ("coretemp", "k10temp", "zenpower") for item in items if math.isfinite(item.current)]
                    if cpu_values:
                        values["cpu_temperature"] = max(cpu_values)
                except (OSError, RuntimeError):
                    pass
            with self.lock:
                self.sensors = values
            self.stop.wait(5)

    def sample(self):
        now = time.monotonic()
        memory = psutil.virtual_memory()
        net = psutil.net_io_counters()
        received, sent = net.bytes_recv, net.bytes_sent
        download = upload = 0.0
        if self.previous_net:
            previous, old_received, old_sent = self.previous_net
            interval = max(.1, now - previous)
            download, upload = max(0, received - old_received) / interval, max(0, sent - old_sent) / interval
        interval = max(.1, now - self.previous_net[0]) if self.previous_net else 1
        self.previous_net = now, received, sent
        processes, alive = [], set()
        for process in psutil.process_iter(["pid", "name", "memory_info", "create_time"]):
            try:
                info = process.info
                cpu = process.cpu_times()
                total = cpu.user + cpu.system
                previous = self.previous_processes.get(info["pid"])
                percent = (total - previous[0]) / interval / (psutil.cpu_count() or 1) * 100 if previous and previous[1] == info["create_time"] else 0
                self.previous_processes[info["pid"]] = total, info["create_time"]
                alive.add(info["pid"])
                processes.append({"name": info["name"] or "进程", "cpu": round(max(0, min(100, percent)), 1), "memory": round(info["memory_info"].rss / 1048576, 1)})
            except (psutil.Error, OSError, TypeError, AttributeError):
                pass
        self.previous_processes = {pid: data for pid, data in self.previous_processes.items() if pid in alive}
        processes.sort(key=lambda value: (value["cpu"], value["memory"]), reverse=True)
        disks, seen = [], set()
        for disk in psutil.disk_partitions():
            if disk.mountpoint in seen or disk.fstype in ("tmpfs", "devfs", "squashfs"):
                continue
            try:
                usage = psutil.disk_usage(disk.mountpoint)
                if usage.total:
                    disks.append({"name": disk.mountpoint, "used": usage.used / 1073741824, "total": usage.total / 1073741824})
                    seen.add(disk.mountpoint)
            except (OSError, PermissionError):
                pass
        with self.lock:
            sensors = dict(self.sensors)
        try:
            frequency = psutil.cpu_freq()
            clock = frequency.current if frequency and math.isfinite(frequency.current) else None
        except (OSError, NotImplementedError, RuntimeError):
            clock = None
        cpu = {"name": self.name, "usage": psutil.cpu_percent(), "temperature": sensors.get("cpu_temperature"), "clock": clock, "power": sensors.get("cpu_power"), "used": None, "total": None}
        gpu = sensors.get("gpu")
        if gpu:
            gpu = dict(gpu)
            gpu.update(temperature=sensors.get("gpu_temperature"), power=sensors.get("gpu_power"))
        notices = []
        if cpu["temperature"] is None:
            notices.append("当前 macOS 未提供 CPU 温度，部分传感器需系统授权" if sys.platform == "darwin" else "此通用采集端未提供 CPU 温度；Windows 可使用原生采集端")
        capabilities = ["cpu", "memory", "network", "disks", "processes", "https", "browser"]
        if gpu:
            capabilities.append("gpu")
        self.sequence += 1
        return {"type": "snapshot", "protocol": 1, "serverId": self.config["serverId"], "name": self.config["name"], "sequence": self.sequence, "timestamp": int(time.time() * 1000), "uptime": max(0, time.time() - psutil.boot_time()), "cpu": cpu, "gpu": gpu, "memory": {"name": "物理内存", "usage": (memory.total - memory.available) / memory.total * 100, "used": (memory.total - memory.available) / 1073741824, "total": memory.total / 1073741824, "temperature": None, "clock": None, "power": None}, "network": {"download": download, "upload": upload}, "disks": disks, "fans": [], "processes": processes[:5], "notices": notices, "platform": {"os": os_name(), "architecture": platform.machine().lower(), "cpuVendor": cpu_vendor(self.name), "capabilities": capabilities}, "details": {"logicalProcessors": psutil.cpu_count()}}

    def run(self):
        psutil.cpu_percent()
        threading.Thread(target=self.sensor_loop, daemon=True).start()
        while not self.stop.is_set():
            start = time.monotonic()
            try:
                value = self.sample()
                with self.lock:
                    self.latest = value
                    self.history.append(value)
                    self.history = self.history[-300:]
            except (OSError, psutil.Error, RuntimeError):
                print("采集暂时失败，正在恢复。", flush=True)
            self.stop.wait(max(.05, 1 - (time.monotonic() - start)))


class Application:
    def __init__(self, state: Path, port: int, local_port: int):
        state.mkdir(parents=True, exist_ok=True)
        if os.name != "nt":
            state.chmod(0o700)
        config_path = state / "config.json"
        if config_path.exists():
            self.config = json.loads(config_path.read_text(encoding="utf-8"))
        else:
            self.config = {"name": platform.node() or "我的电脑", "serverId": uuid.uuid4().hex, "token": base64.b64encode(secrets.token_bytes(32)).decode()}
            config_path.write_text(json.dumps(self.config), encoding="utf-8")
        self.port, self.local_port = port, local_port
        self.certificate, self.key = state / "certificate.pem", state / "key.pem"
        if not self.certificate.exists() or not self.key.exists():
            settings = state / "certificate.cnf"
            sans = "DNS:localhost,IP:127.0.0.1," + ",".join("IP:" + ip for ip in addresses())
            settings.write_text("[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=PulseDesk\n[ext]\nsubjectAltName=" + sans + "\nextendedKeyUsage=serverAuth\n", encoding="utf-8")
            result = subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1825", "-keyout", str(self.key), "-out", str(self.certificate), "-config", str(settings)], capture_output=True)
            if result.returncode:
                raise RuntimeError("生成服务端证书失败，请检查 openssl")
        if os.name != "nt":
            self.key.chmod(0o600)
            config_path.chmod(0o600)
        der = ssl.PEM_cert_to_DER_cert(self.certificate.read_text(encoding="ascii"))
        self.fingerprint = hashlib.sha256(der).hexdigest()
        self.collector = Collector(self.config)
        self.streams = threading.BoundedSemaphore(8)

    def pairing(self):
        return {**self.config, "protocol": 1, "host": addresses()[0], "port": self.port, "certificate": self.fingerprint, "bluetoothAddress": None, "bluetoothService": "4f903ce3-e2d0-4e3e-9b4b-f79be9027731"}

    def health(self):
        return {"protocol": 1, "name": self.config["name"], "serverId": self.config["serverId"], "version": VERSION, "os": os_name(), "cpuVendor": cpu_vendor(self.collector.name), "addresses": addresses(), "port": self.port, "bluetoothAvailable": False, "bluetoothAddress": None, "bluetoothStatus": "此服务端使用局域网连接"}


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    @property
    def app(self):
        return self.server.app

    def local(self):
        return self.server.server_address[0] == "127.0.0.1" and ipaddress.ip_address(self.client_address[0]).is_loopback and urlsplit("http://" + self.headers.get("Host", "")).hostname in ("127.0.0.1", "localhost")

    def authorized(self, cookie=True):
        value = self.headers.get("Authorization", "")
        if value.startswith("Bearer ") and hmac.compare_digest(value[7:], self.app.config["token"]):
            return True
        if cookie:
            jar = http.cookies.SimpleCookie()
            try:
                jar.load(self.headers.get("Cookie", ""))
                return COOKIE in jar and valid_session(jar[COOKIE].value, self.app.config["token"], int(time.time()))
            except http.cookies.CookieError:
                pass
        return False

    def send(self, value, status=200, mime="application/json; charset=utf-8", cookie=None):
        data = value if isinstance(value, bytes) else json.dumps(value, ensure_ascii=False, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'")
        if cookie:
            self.send_header("Set-Cookie", f"{COOKIE}={cookie}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2419200" + ("; Secure" if self.server.is_tls else ""))
        self.end_headers()
        self.wfile.write(data)

    def public_config(self):
        return {"protocol": 1, "name": self.app.config["name"], "serverId": self.app.config["serverId"], "host": urlsplit("http://" + self.headers.get("Host", "")).hostname, "port": self.server.server_address[1], "mode": "wifi", "os": os_name()}

    def do_POST(self):
        if self.path != "/api/browser/pair" or not self.authorized(False):
            self.send({"error": "配对密钥无效"}, 401)
            return
        self.send(self.public_config(), cookie=browser_session(self.app.config["token"], int(time.time())))

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/health":
            self.send(self.app.health())
        elif path == "/api/local-config":
            if not self.local():
                self.send({"error": "仅本机可访问"}, 404)
                return
            pairing = self.app.pairing()
            data = encoded(json.dumps(pairing, ensure_ascii=False, separators=(",", ":")).encode())
            self.send({"pairing": pairing, "pairingText": "pulsedesk://pair?data=" + data, "browserPairingText": f"https://{pairing['host']}:{self.app.port}/#pair={data}", "localPort": self.app.local_port})
        elif path == "/api/qr":
            if not self.local():
                self.send({"error": "仅本机可访问"}, 404)
                return
            pairing = self.app.pairing()
            data = encoded(json.dumps(pairing, ensure_ascii=False, separators=(",", ":")).encode())
            text = f"https://{pairing['host']}:{self.app.port}/#pair={data}" if parse_qs(urlsplit(self.path).query).get("client") == ["web"] else "pulsedesk://pair?data=" + data
            output = io.BytesIO()
            qrcode.make(text, image_factory=qrcode.image.svg.SvgPathFillImage).save(output)
            self.send(output.getvalue(), mime="image/svg+xml")
        elif path.startswith("/api/"):
            if not self.authorized():
                self.send({"error": "配对密钥无效，请重新配对"}, 401)
            elif path == "/api/browser/session":
                self.send(self.public_config())
            elif path == "/api/snapshot":
                with self.app.collector.lock:
                    value = self.app.collector.latest
                self.send(value or {"error": "采集初始化中"}, 200 if value else 503)
            elif path == "/api/history":
                with self.app.collector.lock:
                    values = list(self.app.collector.history)
                self.send(values)
            elif path == "/api/stream":
                self.stream()
            else:
                self.send({"error": "接口不存在"}, 404)
        else:
            names = {"/": "index.html", "/index.html": "index.html", "/app.js": "app.js", "/core.js": "core.js", "/features.js": "features.js", "/protection.js": "protection.js", "/style.css": "style.css", "/sw.js": "sw.js", "/manifest.webmanifest": "manifest.webmanifest", "/icon.svg": "icon.svg"}
            name = names.get(path)
            if not name:
                self.send({"error": "页面不存在"}, 404)
                return
            mime = "text/javascript" if name.endswith(".js") else "text/css" if name.endswith(".css") else "application/manifest+json" if name.endswith(".webmanifest") else "image/svg+xml" if name.endswith(".svg") else "text/html"
            self.send((WEB / name).read_bytes(), mime=mime + "; charset=utf-8")

    def stream(self):
        if not self.app.streams.acquire(False):
            self.send({"error": "连接数量已达上限"}, 429)
            return
        try:
            self.connection.settimeout(8)
            self.send_response(200)
            self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            sequence = -1
            while not self.app.collector.stop.is_set():
                with self.app.collector.lock:
                    value = self.app.collector.latest
                if value and value["sequence"] != sequence:
                    self.wfile.write(json.dumps(value, ensure_ascii=False, allow_nan=False).encode() + b"\n")
                    self.wfile.flush()
                    sequence = value["sequence"]
                time.sleep(.2)
        except (OSError, BrokenPipeError):
            pass
        finally:
            self.app.streams.release()
            self.close_connection = True


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 16

    def get_request(self):
        connection, address = self.socket.accept()
        connection.settimeout(8)
        try:
            if self.is_tls:
                connection = self.tls_context.wrap_socket(connection, server_side=True)
            return connection, address
        except OSError:
            connection.close()
            raise


def main():
    parser = argparse.ArgumentParser(description="屏脉跨平台局域网采集端")
    parser.add_argument("--port", type=int, default=47631)
    parser.add_argument("--local-port", type=int, default=47630)
    parser.add_argument("--discovery-port", type=int, default=47632)
    parser.add_argument("--prepare", action="store_true")
    parser.add_argument("--state", type=Path, default=Path.home() / "Library/Application Support/PulseDesk" if sys.platform == "darwin" else Path.home() / ".pulsedesk")
    args = parser.parse_args()
    app = Application(args.state, args.port, args.local_port)
    if args.prepare:
        print("服务端配置与证书已准备。", flush=True)
        return
    threading.Thread(target=app.collector.run, daemon=True).start()
    def discover():
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp:
                udp.bind(("0.0.0.0", args.discovery_port))
                udp.settimeout(1)
                seen = {}
                while not app.collector.stop.is_set():
                    try:
                        message, endpoint = udp.recvfrom(129)
                        if message != b"PULSEDESK_DISCOVER_V1" or time.monotonic() - seen.get(endpoint[0], 0) < 1:
                            continue
                        if len(seen) > 256:
                            seen.clear()
                        seen[endpoint[0]] = time.monotonic()
                        udp.sendto(json.dumps(app.health()).encode(), endpoint)
                    except socket.timeout:
                        pass
        except OSError:
            print("自动发现端口不可用，可通过二维码连接。", flush=True)
    threading.Thread(target=discover, daemon=True).start()
    local = Server(("127.0.0.1", args.local_port), Handler)
    remote = Server(("0.0.0.0", args.port), Handler)
    for server, secure in ((local, False), (remote, True)):
        server.app = app
        server.is_tls = secure
        server.daemon_threads = True
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_cert_chain(app.certificate, app.key)
    remote.tls_context = context
    threading.Thread(target=remote.serve_forever, daemon=True).start()
    print(f"屏脉 {VERSION} 已启动；本机配对面板：http://127.0.0.1:{args.local_port}", flush=True)
    try:
        local.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        app.collector.stop.set()
        remote.shutdown()
        local.server_close()
        remote.server_close()


if __name__ == "__main__":
    main()
