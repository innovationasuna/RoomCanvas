"""Check a real RoomCanvas web frontend, optionally through an owned OpenSSH tunnel."""
import http.client
import ipaddress
import json
from pathlib import Path
import re
import secrets
import shlex
import socket
import subprocess
import threading


def validate_host(value):
    """Allow a hostname or SSH Config alias, optionally prefixed with a username."""
    if isinstance(value, str) and len(value) <= 255:
        user, separator, address = value.rpartition('@')
        if not separator or re.fullmatch(r'[A-Za-z0-9_][A-Za-z0-9._-]*', user):
            if re.fullmatch(r'[A-Za-z0-9_][A-Za-z0-9._-]*', address):
                return value
            try:
                if '%' not in address and isinstance(ipaddress.ip_address(address), ipaddress.IPv6Address):
                    return value
            except ValueError:
                pass
    raise ValueError('请填写 SSH Config 主机别名、主机名或 user@host。自定义 SSH 端口可写入 SSH Config。')


def validate_project(value):
    if (not isinstance(value, str) or not value.startswith('/') or value.startswith('//')
            or not value.isprintable() or len(value) > 4096 or '..' in value.split('/')):
        raise ValueError('请填写服务器上 RoomCanvas 仓库的绝对路径，例如 /srv/RoomCanvas。')
    return value


def validate_port(value):
    if not isinstance(value, bool) and isinstance(value, (int, str)) and re.fullmatch(r'[0-9]{1,5}', str(value)):
        port = int(value)
        if 1 <= port <= 65535:
            return port
    raise ValueError('网页服务端口应为 1 到 65535 之间的整数。')


def ssh_args(host, *options):
    return ['ssh', '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
            '-o', 'ControlPath=none', '-o', 'ConnectTimeout=8', *options, validate_host(host)]


def ssh_error(stderr):
    """Classify SSH diagnostics without relaying remote text or local key paths to the browser."""
    message = stderr.decode(errors='replace') if isinstance(stderr, bytes) else str(stderr)
    message = message.lower()
    if 'permission denied' in message or 'authentication failed' in message:
        return 'SSH 身份验证失败。请在终端用同一 SSH 别名登录，并确认密钥已加载到 ssh-agent。'
    if 'host key' in message or 'identification has changed' in message:
        return 'SSH 主机密钥未确认或已变化。请在终端核对服务器指纹后再连接。'
    if 'resolve hostname' in message:
        return 'SSH 主机名无法解析。请检查别名、SSH Config、VPN 和网络。'
    if 'address already in use' in message or 'cannot listen to port' in message:
        return '本机转发端口被占用。请重新连接以分配新端口。'
    if 'timed out' in message or 'connection refused' in message or 'no route' in message:
        return 'SSH 服务器未响应。请检查主机地址、SSH 端口、VPN 和网络。'
    return 'SSH 连接未建立。请在终端用同一主机信息验证密钥登录和 TCP 转发权限。'


def _request(port, path, label, *, html=False):
    # Connect directly to loopback: no system HTTP proxies, HTTP redirects or forwarded credentials.
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
    try:
        conn.request('GET', path)
        response = conn.getresponse()
        if response.status in (401, 403):
            raise ValueError(f'{label}认证失败。请核对真实网页服务使用的 --token-file 与服务器凭证。')
        if response.status != 200:
            raise ValueError(f'{label}返回 HTTP {response.status}。请检查网页端口以及两套后端和网关的启动状态。')
        if response.headers.get('X-RoomCanvas-Cache') == 'stale':
            raise ValueError(f'{label}仅返回缓存，请检查后端后重试。')
        mime = response.headers.get_content_type()
        if mime != ('text/html' if html else 'application/json'):
            raise ValueError(f'{label}响应格式不符。请填写真实 RoomCanvas 网页服务端口（默认 7880）。')
        body = response.read(2 * 1024 * 1024 + 1)
        if len(body) > 2 * 1024 * 1024:
            raise ValueError(f'{label}响应超过连接检查的大小上限。')
        if html:
            return body
        try:
            result = json.loads(body)
        except (ValueError, UnicodeError) as exc:
            raise ValueError(f'{label}返回了无效 JSON。请核对服务地址与版本。') from exc
        if not isinstance(result, dict):
            raise ValueError(f'{label}响应结构不正确。请核对服务地址与版本。')
        return result
    except (OSError, http.client.HTTPException) as exc:
        raise ValueError(f'{label}未响应。请检查真实网页服务端口和 SSH 转发，或在首次部署中查看启动命令。') from exc
    finally:
        conn.close()


def verify_port(port):
    port = validate_port(port)
    page = _request(port, '/web/', '网页前端', html=True)
    if b'id="reconstruct-room"' not in page or b'./home.mjs' not in page:
        raise ValueError('未识别到 RoomCanvas 真实重建页面。请连接 serve.py 网页端口（默认 7880）。')
    health = _request(port, '/room-reconstruction/health', '房间服务')
    if health.get('ok') is not True or type(health.get('preview')) is not bool:
        raise ValueError('房间健康接口响应不符合 RoomCanvas 契约。请检查房间服务版本。')
    if health['preview']:
        raise ValueError('房间服务当前仅供预览。请在服务器上启用重建运行环境并重新连接。')
    # serve.py exposes the authenticated ViewForge catalog; /health belongs to the gateway.
    catalog = _request(port, '/viewforge/assets/catalog', '物品服务')
    if not isinstance(catalog.get('runs'), list):
        raise ValueError('物品目录接口响应不符合 RoomCanvas 契约。请检查物品服务版本。')


class _Tunnel:
    def __init__(self, profile):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.bind(('127.0.0.1', 0))
            self.port = sock.getsockname()[1]
        target = validate_port(profile['port'])
        project = shlex.quote(validate_project(profile['project']))
        marker = secrets.token_hex(16)
        # OpenSSH starts the remote command after it owns the forwarding socket.
        source = b''
        remote = f'127.0.0.1:{target}'
        run = f'printf "%s\\n" {marker}; exec cat >/dev/null'
        if profile['mode'] == 'gateway':
            try:
                source = Path(__file__).with_name('gateway_frontend.py').read_bytes()
            except OSError as exc:
                raise ValueError('程序包缺少真实网关组件，请重新解压完整程序包。') from exc
            remote = f'/tmp/roomcanvas-{marker}/frontend.sock'
            bootstrap = f"import sys; exec(compile(sys.stdin.buffer.read({len(source)}), '<showcase>', 'exec'))"
            run = ('py="${ROOMCANVAS_HOME:-$PWD}/runtime/litereality-env/bin/python"; '
                   'test -x "$py" || py=python3; '
                   f'exec "$py" -u -c {shlex.quote(bootstrap)} "$PWD" {self.port} {target} {marker}')
        command = ssh_args(profile['host'], '-o', 'ExitOnForwardFailure=yes',
                           '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=2',
                           '-L', f'127.0.0.1:{self.port}:{remote}')
        command.append(f'cd {project} && test -r web/scripts/serve.py || exit 42; {run}')
        try:
            self.process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                            stderr=subprocess.STDOUT,
                                            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        except OSError as exc:
            raise ValueError('无法启动系统 OpenSSH。请安装 OpenSSH 客户端并确认终端可运行 ssh。') from exc
        self.ready = False
        self.detail = ''
        event = threading.Event()

        def drain():
            try:
                if source:
                    self.process.stdin.write(source)
                    self.process.stdin.flush()
                while data := self.process.stdout.readline(4096):
                    if data.strip() == marker.encode():
                        self.ready = True
                        event.set()
                    else:
                        self.detail = (self.detail + data.decode(errors='replace'))[-8192:]
            except (BrokenPipeError, OSError):
                pass
            finally:
                event.set()

        self.reader = threading.Thread(target=drain, daemon=True)
        self.reader.start()
        try:
            if not event.wait(14):
                raise ValueError('SSH 连接超时。请检查网络及密钥登录，然后重新连接。')
            if not self.ready or self.process.poll() is not None:
                # A closed stdout normally means SSH has already exited. Some wrappers
                # close it early: treat that as a failed handshake and reap them too.
                try:
                    code = self.process.wait(timeout=.5)
                except subprocess.TimeoutExpired:
                    code = None
                if code == 42:
                    raise ValueError('服务器项目目录缺少 web/scripts/serve.py。请核对路径或进入首次部署。')
                if code == 43 or (profile['mode'] == 'gateway' and code in (1, 126, 127)):
                    raise ValueError('专用前端未能启动。请检查服务器的项目 Python 环境、服务凭证及 /tmp 的写入权限。')
                raise ValueError(ssh_error(self.detail))
        except BaseException:
            self.close()
            raise

    def close(self):
        # The remote frontend also exits when the launcher disappears and SSH closes stdin.
        if self.ready:
            self.process.stdin.close()
            try:
                self.process.wait(timeout=1)
            except subprocess.TimeoutExpired:
                pass
        if self.process.poll() is None:
            self.process.terminate()
        try:
            self.process.wait(timeout=2)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait()
        self.reader.join(timeout=1)
        try:
            self.process.stdin.close()
        except BrokenPipeError:
            pass
        self.process.stdout.close()


class RealLink:
    """One active connection. A failed switch leaves the previous connection intact."""
    def __init__(self):
        self.port = None
        self.tunnel = None
        self.lock = threading.Lock()

    def _clear(self):
        if self.tunnel:
            self.tunnel.close()
        self.port = self.tunnel = None

    def connect(self, profile):
        with self.lock:
            mode = profile.get('mode')
            port = validate_port(profile.get('port', 7870 if mode == 'gateway' else 7880))
            if mode not in ('gateway', 'ssh', 'local'):
                raise ValueError('请选择 SSH 网关、SSH 网页转发或本机网页服务。')
            if mode == 'local' and self.tunnel and port == self.port:
                raise ValueError('该临时端口属于当前 SSH 连接。请选择原 SSH 配置，或填写独立网页服务端口。')
            tunnel = None
            if mode != 'local':
                tunnel = _Tunnel(dict(profile, port=port))
                port = tunnel.port
            try:
                verify_port(port)
                if tunnel and tunnel.process.poll() is not None:
                    raise ValueError('SSH 转发已经断开，请重新连接。')
            except BaseException:
                if tunnel:
                    tunnel.close()
                raise
            self._clear()
            self.port, self.tunnel = port, tunnel
            return f'http://127.0.0.1:{port}/web/'

    def status(self):
        with self.lock:
            if self.port is None:
                return None
            try:
                if self.tunnel and self.tunnel.process.poll() is not None:
                    raise ValueError('SSH 转发已经断开。')
                verify_port(self.port)
                return f'http://127.0.0.1:{self.port}/web/'
            except ValueError:
                self._clear()
                return None

    def disconnect(self):
        with self.lock:
            self._clear()
