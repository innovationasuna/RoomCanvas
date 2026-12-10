"""Real frontend checks using loopback HTTP and isolated local SSH process stand-ins."""
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import http.client
import os
from pathlib import Path
import re
import secrets
import socket
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

import real_link


@contextmanager
def frontend():
    responses = {
        '/web/': (200, 'text/html', b'<button id="reconstruct-room"></button><script src="./home.mjs"></script>'),
        '/room-reconstruction/health': (200, 'application/json', {'ok': True, 'preview': False}),
        '/viewforge/assets/catalog': (200, 'application/json', {'runs': []}),
    }
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append(self.path)
            status, mime, data = responses[self.path]
            self.send_response(status)
            self.send_header('Content-Type', mime)
            if isinstance(data, dict):
                data = json.dumps(data).encode()
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield server.server_port, responses, requests
        finally:
            server.shutdown()
            thread.join()


class RealLinkTests(unittest.TestCase):
    def test_current_services_before_entering_and_after_reconnect(self):
        link = real_link.RealLink()
        self.addCleanup(link.disconnect)
        with frontend() as (port, responses, requests):
            profile = dict(mode='local', port=str(port))
            url = f'http://127.0.0.1:{port}/web/'
            self.assertEqual(url, link.connect(profile))
            self.assertEqual(list(responses), requests)
            self.assertEqual(url, link.status())
            self.assertEqual(list(responses) * 2, requests)
            responses['/room-reconstruction/health'] = (401, 'text/html', b'internal details')
            self.assertIsNone(link.status())
            with self.assertRaisesRegex(ValueError, '认证失败'):
                link.connect(profile)
            self.assertIsNone(link.status())

    def test_incompatible_services_and_failed_switch(self):
        link = real_link.RealLink()
        self.addCleanup(link.disconnect)
        with frontend() as (port, _, _), frontend() as (other, responses, _):
            url = link.connect(dict(mode='local', port=port))
            for path, reply, expected in [
                ('/web/', (302, 'text/html', b''), '302'),
                ('/web/', (200, 'text/html', b'RoomCanvas Showcase'), '真实重建页面'),
                ('/room-reconstruction/health', (200, 'application/json', {'ok': True, 'preview': True}), '仅供预览'),
                ('/viewforge/assets/catalog', (200, 'application/json', b'broken'), '无效 JSON'),
                ('/viewforge/assets/catalog', (200, 'application/json', {'objects': []}), '目录接口'),
                ('/viewforge/assets/catalog', (403, 'application/json', {}), '认证失败'),
            ]:
                with self.subTest(path=path, expected=expected), patch.dict(responses, {path: reply}):
                    with self.assertRaisesRegex(ValueError, expected):
                        link.connect(dict(mode='local', port=other))
                    self.assertEqual(url, link.status())
            link.disconnect()
            self.assertIsNone(link.status())
            self.assertEqual(url, link.connect(dict(mode='local', port=port)))

    def test_input_validation_and_ssh_command(self):
        for host in ['-F', 'bad host', 'host;cmd', 'a@b@c', '', 'x\n', 'x%h']:
            with self.subTest(host=host), self.assertRaises(ValueError):
                real_link.ssh_args(host)
        for host in ['scut407', 'user@gpu01', '127.0.0.1', '2001:db8::1']:
            cmd = real_link.ssh_args(host)
            self.assertEqual(cmd[-1], host)
            self.assertIn('StrictHostKeyChecking=yes', cmd)
            self.assertIn('BatchMode=yes', cmd)
        self.assertEqual('/data/房间 A', real_link.validate_project('/data/房间 A'))
        for path in ['~', 'relative', '/../tmp', '//host/data', '/data\nfoo']:
            with self.subTest(path=path), self.assertRaises(ValueError):
                real_link.validate_project(path)
        for port in ['0', -1, True, '8080/path', 65536, 1.0]:
            with self.subTest(port=port), self.assertRaises(ValueError):
                real_link.validate_port(port)

    def test_tunnel_ownership_ready_signal_cleanup_and_failures(self):
        mint = real_link.subprocess.Popen
        processes = []
        profile = dict(mode='ssh', port=7880, host='example', project="/srv/RoomCanvas Team's")
        def spawn(command, **kwargs):
            self.assertEqual(command[-2], profile['host'])
            self.assertIn('ExitOnForwardFailure=yes', command)
            self.assertRegex(command[command.index('-L') + 1], r'^127\.0\.0\.1:\d+:127\.0\.0\.1:7880$')
            marker = re.search(r' ([0-9a-f]{32}); exec cat', command[-1]).group(1)
            child = mint([sys.executable, '-u', '-c', script.format(marker=marker)], **kwargs)
            processes.append(child)
            return child

        link = real_link.RealLink()
        self.addCleanup(link.disconnect)
        script = "import sys; print('{marker}'); sys.stdin.read()"
        with patch('real_link.subprocess.Popen', side_effect=spawn), patch('real_link.verify_port') as verify:
            url = link.connect(profile)
            verify.assert_called_once_with(link.port)
            self.assertEqual(url, link.status())
            original = processes[0]
            for script, error in [
                ("print('Permission denied (publickey)'); exit(255)", 'SSH 身份验证失败'),
                ("exit(42)", '项目目录缺少'),
            ]:
                with self.subTest(error=error), self.assertRaisesRegex(ValueError, error):
                    link.connect(profile)
                self.assertIsNotNone(processes[-1].poll())
                self.assertEqual(url, link.status())
            script = "import sys; print('{marker}'); sys.stdin.read()"
            with patch('real_link.verify_port', side_effect=ValueError('认证失败')):
                with self.assertRaisesRegex(ValueError, '认证失败'):
                    link.connect(profile)
            self.assertIsNotNone(processes[-1].poll())
            self.assertIsNone(original.poll())
            link.disconnect()
            self.assertIsNotNone(original.poll())
            self.assertIsNone(link.status())

    @unittest.skipUnless(os.name == 'posix', 'the gateway runs on the Linux deployment host')
    def test_gateway_private_session_serves_real_ui_with_remote_only_auth(self):
        root = Path(__file__).resolve().parents[1]
        secret = secrets.token_hex(32)
        observed = []

        class Gateway(BaseHTTPRequestHandler):
            def do_GET(self):
                observed.append((self.path, self.headers.get('Authorization') == 'Bearer ' + secret))
                self.send_response(200 if observed[-1][1] else 401)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                body = {'ok': True, 'preview': False} if self.path.endswith('/health') else {'runs': []}
                self.wfile.write(json.dumps(body).encode())

            def log_message(self, *args):
                pass

        with tempfile.TemporaryDirectory() as files, ThreadingHTTPServer(('127.0.0.1', 0), Gateway) as gateway:
            token_file = Path(files) / 'token'
            token_file.write_text(secret)
            token_file.chmod(0o600)
            t = threading.Thread(target=gateway.serve_forever, daemon=True)
            t.start()
            self.addCleanup(gateway.shutdown)
            mint = real_link.subprocess.Popen
            # Run the same remote shell, bootstrap stream and project code locally on
            # Linux. Access the actual Unix socket directly in lieu of an SSH account.
            def local_remote(cmd, **kw):
                forwarding = cmd[cmd.index('-L') + 1]
                self.assertRegex(forwarding, r'^127\.0\.0\.1:\d+:/tmp/roomcanvas-[0-9a-f]{32}/frontend.sock$')
                nonlocal address
                address = Path(forwarding.split(':', 2)[2])
                env = dict(os.environ, ROOMCANVAS_TOKEN_FILE=str(token_file),
                           XDG_STATE_HOME=files, http_proxy='http://127.0.0.1:1', no_proxy='', NO_PROXY='')
                return mint(['sh', '-c', cmd[-1]], env=env, **kw)

            address = None
            profile = dict(mode='gateway', host='fixture', port=gateway.server_port, project=str(root))
            with patch('real_link.subprocess.Popen', side_effect=local_remote):
                tunnel = real_link._Tunnel(profile)
            try:
                self.assertEqual(address.parent.stat().st_mode & 0o777, 0o700)
                self.assertEqual(address.stat().st_mode & 0o077, 0)
                host = f'127.0.0.1:{tunnel.port}'
                def request(url, method='GET', headers=None):
                    conn = http.client.HTTPConnection('localhost')
                    conn.sock = socket.socket(socket.AF_UNIX)
                    conn.sock.settimeout(4)
                    try:
                        conn.sock.connect(str(address))
                        conn.request(method, url, headers={'Host':host, **(headers or {})})
                        response = conn.getresponse()
                        return response.status, response.read()
                    finally:
                        conn.close()
                for path in ['/web/', '/web/home.mjs', '/web/editor/', '/web/assets/fonts/manrope-latin-400-normal.woff2',
                             '/room-reconstruction/health', '/viewforge/assets/catalog']:
                    with self.subTest(path=path):
                        code, body = request(path)
                        self.assertEqual(code, 200)
                        self.assertNotIn(secret.encode(), body)
                self.assertEqual(observed, [('/room-reconstruction/health', True), ('/viewforge/assets/catalog', True)])
                self.assertEqual(json.loads(request('/web/cache')[1])['entries'], [])
                self.assertEqual(request('/samples/activity-classroom/room_objects.json')[0], 200)
                self.assertEqual(request('/web/rooms/example', 'DELETE', {'Origin':'http://' + host})[0], 200)
                saved, = (Path(files) / 'roomcanvas/showcase').glob('*/deleted-rooms.json')
                self.assertIn('example', json.loads(saved.read_text()))
                for path in ['/.git/config', '/web/%2e%2e/.env', '/web/scripts/serve.py', '/web/vendor/']:
                    self.assertEqual(request(path)[0], 404)
                self.assertEqual(request('/web/', headers={'Host':'other.test'})[0], 403)
                self.assertEqual(request('/viewforge/objects/create', 'POST')[0], 403)
                self.assertEqual(request('/web/rooms/example', 'DELETE', {'Origin':'https://other.test'})[0], 403)
            finally:
                tunnel.close()
            self.assertFalse(address.parent.exists())
