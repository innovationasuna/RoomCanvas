"""Manage the current real frontend and the non-secret connection history."""
from contextlib import closing
import sqlite3
from threading import RLock
import time

from deployment import inspect_deployment
from real_link import RealLink, validate_host, validate_port, validate_project


def name_of(value):
    if not isinstance(value, str) or not value.strip() or len(value) > 80 or not value.isprintable():
        raise ValueError('请填写 1 至 80 个字符的连接名称。')
    return value.strip()


def profile_of(data):
    if not isinstance(data, dict) or set(data) - {'name', 'mode', 'host', 'project', 'port'}:
        raise ValueError('连接配置只接受名称、连接方式、SSH 主机、项目目录和前端端口。')
    mode = data.get('mode')
    if mode not in ('local', 'ssh', 'gateway'):
        raise ValueError('请选择网关、SSH 网页或本机连接。')
    return dict(name=name_of(data.get('name')), mode=mode,
                host=validate_host(data.get('host', '')) if mode != 'local' else '',
                project=validate_project(data.get('project', '')) if mode != 'local' else '',
                port=validate_port(data.get('port', 7870 if mode == 'gateway' else 7880)))


class Connections:
    def __init__(self, path, link=None):
        self.path = path
        self.link = link if link is not None else RealLink()
        self.lock = RLock()
        self.active = None

    def database(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        db.execute('CREATE TABLE IF NOT EXISTS profiles (name TEXT PRIMARY KEY, mode TEXT NOT NULL, '
                   'host TEXT NOT NULL, project TEXT NOT NULL, port INTEGER NOT NULL, used INTEGER NOT NULL)')
        return db

    def status(self):
        with self.lock:
            url = self.link.status() if self.active else None
            if not url:
                self.active = None
            return self.snapshot(url)

    def snapshot(self, url):
        with closing(self.database()) as db:
            rows = db.execute('SELECT name, mode, host, project, port, used FROM profiles '
                              'ORDER BY used DESC, name').fetchall()
            profiles = [{k: row[k] for k in ('name', 'mode', 'host', 'project', 'port')} for row in rows]
            return dict(profiles=profiles, recent=rows[0]['name'] if rows and rows[0]['used'] else None,
                        active=self.active, url=url)

    def save(self, db, profile, previous, connected=False):
        # A rename and the field updates must appear together to another instance.
        db.execute('BEGIN IMMEDIATE')
        name = profile['name']
        if previous and previous != name:
            if db.execute('SELECT 1 FROM profiles WHERE name=?', (name,)).fetchone():
                raise ValueError('此连接名称已被使用。')
            if not db.execute('UPDATE profiles SET name=? WHERE name=?', (name, previous)).rowcount:
                raise ValueError('原配置已删除，请重新保存。')
        db.execute('''INSERT INTO profiles VALUES (:name,:mode,:host,:project,:port,:used)
            ON CONFLICT(name) DO UPDATE SET mode=excluded.mode, host=excluded.host,
            project=excluded.project, port=excluded.port, used=CASE
            WHEN excluded.used > 0 THEN excluded.used
            WHEN profiles.mode=excluded.mode AND profiles.host=excluded.host
                 AND profiles.project=excluded.project AND profiles.port=excluded.port THEN profiles.used
            ELSE 0 END''', dict(profile, used=time.time_ns() if connected else 0))
        db.commit()

    def action(self, action, data):
        if not isinstance(data, dict):
            raise ValueError('请求应为 JSON 对象。')
        if action == 'inspect':
            steps = inspect_deployment(profile_of(data))
            return dict(self.status(), steps=steps)
        with self.lock:
            if action == 'connect':
                profile = profile_of(data)
                with closing(self.database()) as db:
                    url = self.link.connect(profile)
                    try:
                        self.save(db, profile, None, connected=True)
                    except Exception:
                        self.close()
                        raise
                self.active = profile['name']
                return self.snapshot(url)
            elif action == 'save':
                profile = profile_of(data.get('profile'))
                previous = name_of(data['previous']) if data.get('previous') else None
                with closing(self.database()) as db:
                    old = db.execute('SELECT * FROM profiles WHERE name=?',
                                     (previous or profile['name'],)).fetchone()
                    self.save(db, profile, previous)
                if self.active and self.active == (previous or profile['name']):
                    if old and all(old[k] == profile[k] for k in ('mode','host','project','port')):
                        self.active = profile['name']
                    else:
                        self.close()
            elif action == 'delete':
                name = name_of(data.get('name'))
                with closing(self.database()) as db, db:
                    db.execute('DELETE FROM profiles WHERE name=?', (name,))
                if self.active == name:
                    self.close()
            elif action == 'disconnect':
                self.close()
            else:
                raise ValueError('未知连接操作。')
            return self.status()

    def close(self):
        with self.lock:
            self.link.disconnect()
            self.active = None
