"""Read-only local server for a prepared RoomCanvas Showcase distribution."""
import argparse
import hashlib
import http.client
import json
import mimetypes
import os
from pathlib import Path
import re
import socket
import sqlite3
import sys
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlencode, urlsplit
import webbrowser
from connections import Connections
import room_history

MIME = {'.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm',
        '.glb': 'model/gltf-binary', '.json': 'application/json', '.task': 'application/octet-stream'}
ID = re.compile(r'[a-zA-Z0-9_-]+')
WEB = {'assets', 'vendor', 'editor', 'replay', 'showcase', 'replay.html', 'theme.css', 'icon.svg'}


def relative(name):
    if (not isinstance(name, str) or not name or name.startswith('/') or
            any(part in ('', '.', '..') or part.startswith('.') for part in name.split('/')) or
            any(c in name for c in '\\:\0?#')):
        raise ValueError(f'无效的资源路径 {name!r}')
    return name


def file_under(root, name):
    path = (root / relative(name)).resolve()
    if not path.is_relative_to(root.resolve()):
        raise ValueError('资源超出目录')
    return path


def read(path):
    return json.loads(path.read_bytes())


class Catalog:
    def __init__(self, root, data=None):
        self.root = root
        self.data = data if data is not None else root / 'data'
        doc = read(self.data / 'manifest.json')
        if doc.get('version') != 1:
            raise ValueError('案例清单版本不兼容')
        self.files, self.answers = {}, {}
        self.snapshots, self.history_inputs = {}, set()
        rooms, objects, room_list, runs = [], [], [], []
        for kind, entries in [('rooms', rooms), ('objects', objects)]:
            seen = set()
            for spec in doc[kind]:
                ident = spec['id']
                if not ID.fullmatch(ident) or ident in seen:
                    raise ValueError('案例编号无效或重复')
                seen.add(ident)
                entry = {k: spec[k] for k in ('id', 'name', 'description')}
                entry['photos'] = self.media(spec.get('photos', []))
                entry['cover'] = next(iter(self.media([spec['cover']])), None) if spec.get('cover') else None
                if kind == 'rooms':
                    folder = relative(spec['directory'])
                    route = '/demo/rooms/' + ident
                    files = [self.map(route + '/' + n, folder + '/' + n) for n in ('Room.glb', 'room_objects.json')]
                    entry['editable'] = all(files)
                    room_list.append(dict(id=ident, name=entry['name'], dir=route))
                    entry['replay'] = self.replay(spec, entry)
                else:
                    route = '/viewforge/assets/' + ident
                    model = self.map(route + '/result.glb', spec['model'])
                    dimensions = file_under(self.data, spec['dimensions'])
                    entry['model'] = route + '/result.glb' if model else None
                    entry['asset'] = None
                    if dimensions.is_file() and model:
                        asset = read(dimensions)
                        if not all(k in asset['base'] for k in ('lengths', 'bounds', 'transform')):
                            raise ValueError(f'{ident} 缺少模型尺寸或显示变换')
                        self.answers[route] = dict(asset, name=entry['name'])
                        entry['asset'] = route
                        runs.append(ident)
                    if spec.get('collision'):
                        self.map(route + '/collision.glb', spec['collision'])
                    entry['stages'] = [dict(title=s['title'], description=s['description'],
                                            media=self.media(s.get('media', [])), view=s.get('view', 'media'))
                                       for s in spec['stages']]
                entries.append(entry)
        self.answers['/web/rooms.json'] = dict(rooms=room_list)
        self.answers['/viewforge/assets/catalog'] = dict(runs=runs)
        self.answers['/showcase/catalog'] = dict(rooms=rooms, objects=objects)
        self.answers['/showcase/instance'] = {'installation': installation(root)}

    def map(self, route, name):
        path = file_under(self.data, name)
        if path.is_file() and path.stat().st_size:
            self.files[route] = path
            return True
        return False

    def media(self, names):
        return [url for name in names if self.map(url := '/media/' + relative(name), name)]

    def replay(self, spec, entry):
        folder, job = relative(spec['replay']), spec['job']
        if not re.fullmatch('[0-9a-f]{32}', job):
            raise ValueError('回放任务编号格式不兼容')
        source = file_under(self.data, folder + '/answer.json')
        if not source.is_file():
            return None
        answer = read(source)
        if answer.get('live') or not answer.get('events') or not answer.get('stages'):
            return None
        route = '/room-reconstruction/jobs/' + job + '/replay'
        if route in self.answers:
            raise ValueError('回放任务编号重复')
        snapshots = {}
        index = file_under(self.data, folder + '/' + room_history.INDEX)
        if index.is_file():
            pool = file_under(self.data, folder + '/' + room_history.POOL)
            base = file_under(self.data, spec['directory'] + '/Room.glb')
            try:
                snapshots = room_history.load(base, index, pool)
            except (OSError, ValueError):
                pass  # An existing full-snapshot case can still serve its physical files.
            else:
                self.history_inputs.update((base, index, pool))
        for rel in answer.get('models', {}).values():
            key = route + '/files/' + relative(rel)
            if rel in snapshots:
                self.snapshots[key] = snapshots[rel]
                continue
            mapped = spec.get('modelFiles', {}).get(rel, folder + '/files/' + relative(rel))
            if not self.map(key, mapped):
                return None
        for name in ('points.bin', 'layout.json', 'colors.bin'):
            found = self.map(route + '/scaffold/' + name, folder + '/scaffold/' + name)
            if not found and name != 'colors.bin':
                return None
        missing_media = set()
        for event in answer['events']:
            media = [(event.get('img'), event.get('img_version'))]
            media.extend((m['src'], m.get('version')) for m in event.get('media', []))
            for rel, version in media:
                if not rel:
                    continue
                rel = relative(rel)
                key = route + '/files/' + rel
                query = urlencode({'v': version}) if version is not None else ''
                media_key = rel + ('?' + query if query else '')
                mapped = spec.get('mediaFiles', {}).get(media_key)
                if mapped:
                    if not self.map(route + '/files/' + media_key, mapped):
                        missing_media.add((rel, version))
                    continue
                self.map(key, folder + '/files/' + rel)
                if version is not None:
                    digest = hashlib.sha256(query.encode()).hexdigest()
                    parent, _, name = rel.rpartition('/')
                    versioned = f"{folder}/files/{parent + '/' if parent else ''}.v-{digest}/{name}"
                    # Cache version directories are internal, never accepted from a URL.
                    path = source.parent / versioned.removeprefix(folder + '/')
                    if path.resolve().is_relative_to(self.data.resolve()) and path.is_file():
                        self.files[key + '?' + query] = path
                    if key + '?' + query in self.files:
                        continue
                if key not in self.files:
                    missing_media.add((rel, version))
        if missing_media:
            for event in answer['events']:
                if (event.get('img'), event.get('img_version')) in missing_media:
                    event.pop('img', None)
                if 'media' in event:
                    event['media'] = [m for m in event['media'] if (m['src'], m.get('version')) not in missing_media]
        self.answers[route] = dict(answer, live=False, showcaseRoom=entry['id'], editable=entry['editable'])
        return dict(job=job, source=spec.get('replaySource', '已保存的重建记录'), missingMedia=len(missing_media))


def installation(root):
    return hashlib.sha256(os.fsencode(str(root.resolve()))).hexdigest()


class Handler(BaseHTTPRequestHandler):
    def real_json(self, value, status=200, head=False):
        payload = json.dumps(value, ensure_ascii=False).encode()
        self.headers_for('application/json; charset=utf-8', len(payload), status)
        if not head:
            self.wfile.write(payload)

    def do_POST(self):
        origin = f'127.0.0.1:{self.server.server_port}'
        if self.headers.get_all('Host') != [origin] or self.headers.get_all('Origin') != ['http://' + origin]:
            return self.send_error(403)
        actions = {f'/showcase/real/{action}': action
                   for action in ('connect', 'inspect', 'save', 'delete', 'disconnect')}
        if self.path not in actions:
            return self.send_error(404)
        if self.headers.get_content_type() != 'application/json':
            return self.send_error(415)
        lengths = self.headers.get_all('Content-Length') or []
        if len(lengths) != 1 or not re.fullmatch(r'[0-9]{1,5}', lengths[0]) or int(lengths[0]) > 8192:
            return self.send_error(413)
        try:
            params = json.loads(self.rfile.read(int(lengths[0])))
            result = self.server.connections.action(actions[self.path], params)
        except (ValueError, RecursionError) as exc:
            return self.real_json({'error': str(exc)}, 400)
        except (OSError, sqlite3.Error):
            return self.real_json({'error': '连接操作未完成，请检查 SSH 工具及本机用户目录的读写权限。'}, 503)
        self.real_json(result)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if self.headers.get('Host') != f'127.0.0.1:{self.server.server_port}':
            return self.send_error(403)
        url = urlsplit(self.path)
        path = unquote(url.path)
        catalog = self.server.catalog
        if path == '/showcase/real/status':
            try:
                state = self.server.connections.status()
            except (OSError, sqlite3.Error, ValueError):
                return self.real_json({'error': '无法读取连接状态，请检查用户目录及连接配置。'},
                                      503, head=self.command == 'HEAD')
            return self.real_json(state, head=self.command == 'HEAD')
        if path in ('/', '/web/', '/web/index.html', '/web/showcase', '/web/editor'):
            self.send_response(302)
            self.send_header('Location', '/web/editor/' if path == '/web/editor' else '/web/showcase/')
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        if path == '/web/showcase/':
            path = '/web/showcase/index.html'
        elif path == '/web/editor/':
            path += 'index.html'
        if path in catalog.answers:
            data = json.dumps(catalog.answers[path], ensure_ascii=False).encode()
            self.headers_for('application/json; charset=utf-8', len(data))
            if self.command == 'GET':
                self.wfile.write(data)
            return
        target = catalog.files.get(path + '?' + url.query) or catalog.files.get(path)
        if not target and path.startswith('/web/'):
            name = path[5:]
            if name.split('/')[0] in WEB:
                try:
                    target = file_under(catalog.root / 'web', name)
                except ValueError:
                    pass
        snapshot = catalog.snapshots.get(path)
        if snapshot is None and (not target or not target.is_file()):
            return self.send_error(404, 'Resource unavailable')
        size = snapshot.size if snapshot else target.stat().st_size
        start, end, status = 0, size - 1, 200
        if header := self.headers.get('Range'):
            match = re.fullmatch(r'bytes=(\d*)-(\d*)', header)
            if not match or not any(match.groups()):
                return self.send_error(416)
            a, b = match.groups()
            start = int(a) if a else max(0, size - int(b))
            end = min(int(b), end) if a and b else end
            if start > end:
                return self.send_error(416)
            status = 206
        length = end - start + 1
        mime = MIME['.glb'] if snapshot else MIME.get(target.suffix) or mimetypes.guess_type(target.name)[0]
        self.headers_for(mime or 'application/octet-stream', length, status,
                         f'bytes {start}-{end}/{size}' if status == 206 else None)
        if self.command == 'GET':
            try:
                if snapshot:
                    for block in snapshot.chunks(start, length):
                        self.wfile.write(block)
                else:
                    with target.open('rb') as source:
                        source.seek(start)
                        while length and (block := source.read(min(length, 256 * 1024))):
                            self.wfile.write(block)
                            length -= len(block)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass

    def headers_for(self, mime, length, status=200, byte_range=None):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(length))
        self.send_header('Accept-Ranges', 'bytes')
        if byte_range:
            self.send_header('Content-Range', byte_range)
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'none'")
        self.end_headers()

    def log_message(self, fmt, *args):
        pass


def existing(port, root):
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=.6)
    try:
        conn.request('GET', '/showcase/instance')
        res = conn.getresponse()
        return res.status == 200 and json.loads(res.read(300)).get('installation') == installation(root)
    except (OSError, ValueError, AttributeError, http.client.HTTPException):
        return False
    finally:
        conn.close()


def port_record(root):
    state = os.environ.get('LOCALAPPDATA') if os.name == 'nt' else os.environ.get('XDG_STATE_HOME')
    return (Path(state) if state else Path.home()/'.local/state') / 'RoomCanvasShowcase' / installation(root)


def ports(first, record):
    if first == 0:
        return [0]
    candidates = list(range(first, min(first + 32, 65536)))
    try:
        saved = int(record.read_text(encoding='ascii'))
        if saved in candidates:
            candidates.remove(saved)
            candidates.insert(0, saved)
    except (ValueError, OSError):
        pass
    return candidates


def remember_port(record, port):
    # Reuse the browser origin even when a competing service later releases the default port.
    try:
        record.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode='w', encoding='ascii', dir=record.parent, delete=False) as out:
            out.write(str(port))
        try:
            os.replace(out.name, record)
        finally:
            Path(out.name).unlink(missing_ok=True)
    except OSError:
        pass


class Server(ThreadingHTTPServer):
    request_queue_size = 64
    allow_reuse_address = os.name != 'nt'
    allow_reuse_port = False

    def server_bind(self):
        if os.name == 'nt':
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=Path(sys.executable if getattr(sys, 'frozen', False) else __file__).resolve().parent)
    parser.add_argument('--no-browser', action='store_true')
    parser.add_argument('--port', type=int, default=7920)
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error('--port must be between 0 and 65535')
    root = args.root.resolve()
    catalog = Catalog(root)
    if not (root / 'web/showcase/index.html').is_file():
        raise ValueError('缺少网页资源，请解压完整的发布目录。')
    record = port_record(root)
    for port in ports(args.port, record):
        url = f'http://127.0.0.1:{port}/'
        try:
            server = Server(('127.0.0.1', port), Handler)
        except OSError:
            if existing(port, root):
                if not args.no_browser:
                    webbrowser.open(url)
                print(f'RoomCanvas Showcase 已在运行 {url}', flush=True)
                return
            continue
        server.catalog = catalog
        server.connections = Connections(record.with_suffix('.connections.sqlite3'))
        with server:
            if args.port:
                remember_port(record, server.server_port)
            url = f'http://127.0.0.1:{server.server_port}/'
            print(f'RoomCanvas Showcase  {url}\n关闭此窗口或按 Ctrl+C 退出。', flush=True)
            if not args.no_browser:
                webbrowser.open(url)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass
            finally:
                server.connections.close()
        return
    raise RuntimeError('可用端口不足，请用 --port 指定其他起始端口。')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError, KeyError, TypeError) as exc:
        print(f'RoomCanvas Showcase 启动失败：{exc}', file=sys.stderr)
        if getattr(sys, 'frozen', False) and sys.stdin.isatty():
            input('按回车退出。')
        sys.exit(1)
