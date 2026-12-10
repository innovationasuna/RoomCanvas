"""Session frontend, executed by the remote project Python over OpenSSH stdin."""
from functools import partial
import fcntl
import hashlib
import os
from pathlib import Path
import re
import signal
import socketserver
import sys
import threading
from urllib.parse import unquote, urlsplit


def main(project, local_port, gateway_port, marker):
    project = Path(project).resolve()
    sys.path.insert(0, str(project / 'web/scripts'))
    import serve
    import service_auth

    endpoint = f'127.0.0.1:{int(local_port)}'
    gateway = f'http://127.0.0.1:{int(gateway_port)}'
    bypass = os.environ.get('no_proxy') or os.environ.get('NO_PROXY', '')
    os.environ['no_proxy'] = ','.join(filter(None, [bypass, '127.0.0.1']))
    token = service_auth.load_token()
    os.umask(0o077)
    state = Path(os.environ.get('XDG_STATE_HOME') or Path.home() / '.local/state')
    private = state / 'roomcanvas/showcase' / hashlib.sha256(os.fsencode(project)).hexdigest()

    class Deletions(serve.RoomDeletions):
        def update(self, identifier, removed):
            # Several independent SSH sessions can share one account's preferences.
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with self.path.with_suffix('.lock').open('a') as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                return super().update(identifier, removed)

    class Frontend(serve.Handler):
        backend_token = token
        room_backend = viewforge = gateway
        cache = private / 'room-cache'
        deletions = Deletions(private / 'deleted-rooms.json')

        def cache_control(self):
            # Cache inventory and removal operate exclusively on the SSH user's client
            # data, never on the deployment's samples or another client's room cache.
            return serve.CacheManager(private, self.cache)

        def missing_sample(self, path):
            # The normal desktop frontend can install a missing sample into its checkout.
            # Here the checkout belongs to the running deployment; serve installed files only.
            return None

        def parse_request(self):
            if not super().parse_request():
                return False
            if self.headers.get_all('Host') != [endpoint]:
                self.send_error(403)
                return False
            if self.command not in ('GET', 'HEAD') and (
                    self.headers.get_all('Origin') != ['http://' + endpoint]
                    or self.headers.get('Sec-Fetch-Site') == 'cross-site'):
                self.send_error(403)
                return False
            return True

        def send_head(self):
            # Dynamic routes are handled by serve.Handler before SimpleHTTPRequestHandler
            # falls back to a filesystem read. Only ship the frontend and sample assets.
            name = unquote(urlsplit(self.path).path).lstrip('/')
            parts = name.rstrip('/').split('/')
            valid = ('\\' not in name and '\x00' not in name and all(
                part and not part.startswith('.') for part in parts))
            sample = re.fullmatch(r'samples/[\w-]+/(Room\.glb|room_objects\.json|thumbnail\.jpg)', name)
            ui = parts[0] == 'web' and not {'scripts', 'tests', 'showcase'}.intersection(parts)
            if not valid or not (ui or sample):
                return self.send_error(404)
            path = project / name
            if path.is_dir():
                path /= 'index.html'
            resolved = path.resolve()
            allowed = resolved == path
            vision = project / 'web/vendor/vision'
            if vision in path.parents:
                expected = project / 'gesture/public/vision' / path.relative_to(vision)
                allowed = allowed or resolved == expected
            if (path.suffix.lower() not in {'.html', '.css', '.js', '.mjs', '.json', '.svg', '.png',
                    '.jpg', '.webp', '.gif', '.woff2', '.ttf', '.wasm', '.task', '.bin', '.glb', '.ico'}
                    or not allowed or not path.is_file()):
                return self.send_error(404)
            return super().send_head()

        def list_directory(self, path):
            return self.send_error(404)

        def log_message(self, fmt, *args):
            pass

    class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
        daemon_threads = True
        request_queue_size = 64

    if not re.fullmatch('[0-9a-f]{32}', marker):
        raise ValueError('invalid session id')
    directory = Path('/tmp') / ('roomcanvas-' + marker)
    address = directory / 'frontend.sock'

    def stop(signum, frame):
        raise SystemExit

    for sig in (signal.SIGHUP, signal.SIGTERM):
        signal.signal(sig, stop)
    directory.mkdir(mode=0o700)
    try:
        with Server(str(address), partial(Frontend, directory=str(project))) as server:
            # All input following the Python source is reserved for the lifetime of
            # this connection. EOF also occurs when the local launcher is killed.
            def wait_for_client():
                os.read(0, 1)
                server.shutdown()
            threading.Thread(target=wait_for_client, daemon=True).start()
            print(marker, flush=True)
            server.serve_forever(poll_interval=.2)
    finally:
        address.unlink(missing_ok=True)
        directory.rmdir()


if __name__ == '__main__':
    try:
        main(*sys.argv[1:])
    except (OSError, ValueError, ImportError):
        raise SystemExit(43)
