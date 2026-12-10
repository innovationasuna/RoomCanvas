import hashlib
import http.client
import json
from pathlib import Path
import tempfile
import threading
import unittest

from launcher import Catalog, Handler, Server, existing, file_under, ports, remember_port
from connections import Connections


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding='utf8')


class ShowcaseTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.data = self.root/'data'
        self.job = 'a' * 32
        self.room = dict(id='studio', name='Studio', description='', directory='studio',
                         job=self.job, replay='record', modelFiles={'final.glb': 'studio/Room.glb'})
        self.obj = dict(id='toy', name='Toy', description='', model='toy/result.glb',
                        dimensions='toy/asset.json', stages=[])
        self.manifest = dict(version=1, rooms=[self.room], objects=[self.obj])
        save(self.data/'manifest.json', self.manifest)
        save(self.data/'studio/room_objects.json', {})
        (self.data/'studio/Room.glb').write_bytes(b'0123456789')
        self.doc = dict(live=False, stages=[dict(id='scan')], events=[dict(img='p.jpg', img_version='2')],
                        models={'final':'final.glb'})
        save(self.data/'record/answer.json', self.doc)
        save(self.data/'record/scaffold/layout.json', {})
        (self.data/'record/scaffold/points.bin').write_bytes(bytes(12))
        self.version = hashlib.sha256(b'v=2').hexdigest()
        photo = self.data/'record/files'/('.v-'+self.version)/'p.jpg'
        photo.parent.mkdir(parents=True)
        photo.write_bytes(b'image')
        save(self.root/'web/showcase/index.html', 'welcome')
        save(self.data/'toy/asset.json', dict(base=dict(bounds={}, lengths={}, transform=[])))

    def serve(self):
        server = Server(('127.0.0.1', 0), Handler)
        server.catalog = Catalog(self.root)
        server.connections = Connections(self.root/'user'/'profiles.sqlite3')
        thread = threading.Thread(target=server.serve_forever, kwargs={'poll_interval':.01})
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        self.port = server.server_port

    def request(self, path, **kwargs):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=2)
        try:
            c.request(kwargs.pop('method','GET'), path, **kwargs)
            r = c.getresponse()
            return r.status, dict(r.getheaders()), r.read()
        finally:
            c.close()

    def test_local_navigation_and_isolation(self):
        self.serve()
        with self.assertRaises(OSError):
            Server(('127.0.0.1', self.port), Handler)
        self.assertEqual(self.request('/')[1]['Location'], '/web/showcase/')
        self.assertEqual(self.request('/web/showcase/')[0], 200)
        self.assertTrue(existing(self.port, self.root))
        self.assertFalse(existing(self.port, self.root/'other'))
        for url in ['/data/manifest.json','/.git/config','/web/scripts/serve.py',
                    '/web/editor/%2e%2e/scripts/serve.py','/viewforge/objects','/room-reconstruction/jobs']:
            self.assertEqual(self.request(url)[0], 404, url)
        self.assertEqual(self.request('/showcase/catalog', headers={'Host':'unrelated.test'})[0], 403)
        self.assertGreaterEqual(self.request('/room-reconstruction/jobs', method='POST')[0], 400)
        self.assertEqual(self.request('/demo/rooms/studio/Room.glb')[2], b'0123456789')

    def test_range_and_recorded_media(self):
        self.serve()
        base = '/room-reconstruction/jobs/' + self.job + '/replay'
        self.assertEqual(json.loads(self.request(base)[2])['showcaseRoom'], 'studio')
        self.assertEqual(self.request(base+'/files/p.jpg?v=2')[2], b'image')
        for header, expected in [('bytes=0-3',b'0123'),('bytes=8-',b'89'),('bytes=-3',b'789')]:
            status, headers, body = self.request(base+'/files/final.glb', headers={'Range':header})
            self.assertEqual((status,body),(206,expected))
            self.assertEqual(int(headers['Content-Length']), len(body))
        self.assertEqual(self.request(base+'/files/final.glb', headers={'Range':'bytes=99-'})[0],416)
        self.assertEqual(self.request(base+'/files/final.glb', method='HEAD')[2], b'')

    def test_connection_management_only_accepts_same_origin_json(self):
        self.serve()
        url = '/showcase/real/save'
        body = json.dumps({'profile': {'mode':'local', 'port':7880, 'name':'test'}})
        origin = f'http://127.0.0.1:{self.port}'
        for headers, status in [
            ({'Content-Type':'application/json'}, 403),
            ({'Content-Type':'application/json','Origin':'https://example.org'}, 403),
            ({'Content-Type':'text/plain','Origin':origin}, 415),
            ({'Content-Type':'application/json','Origin':origin}, 200),
        ]:
            self.assertEqual(self.request(url, method='POST', headers=headers, body=body)[0], status)
        state = json.loads(self.request('/showcase/real/status')[2])
        self.assertEqual([p['name'] for p in state['profiles']], ['test'])
        self.assertIsNone(state['active'])
        self.assertEqual(self.request('/showcase/real/connect')[0], 404)

    def test_independent_missing_and_restored_cases(self):
        catalog = Catalog(self.root)
        self.assertIsNone(catalog.answers['/showcase/catalog']['objects'][0]['asset'])
        (self.data/'toy/result.glb').write_bytes(b'mesh')
        (self.data/'studio/Room.glb').unlink()
        catalog = Catalog(self.root)
        self.assertEqual(catalog.answers['/viewforge/assets/catalog']['runs'], ['toy'])
        self.assertFalse(catalog.answers['/showcase/catalog']['rooms'][0]['editable'])
        self.assertIsNone(catalog.answers['/showcase/catalog']['rooms'][0]['replay'])
        self.assertEqual(catalog.answers['/viewforge/assets/toy']['name'], 'Toy')

    def test_paths_and_live_jobs(self):
        for name in ('/private','../bad','path/../bad','C:/users/me','//host/file','a\\b','.env'):
            with self.assertRaises(ValueError):
                file_under(self.root, name)
        save(self.data/'record/answer.json', dict(self.doc, live=True))
        self.assertIsNone(Catalog(self.root).answers['/showcase/catalog']['rooms'][0]['replay'])

    def test_keep_port_after_competing_service_releases_it(self):
        record = self.root/'profile'/'instance'
        remember_port(record, 7922)
        self.assertEqual(ports(7920, record)[:3], [7922, 7920, 7921])
        self.assertEqual(ports(0, record), [0])
        self.assertEqual(ports(8100, record)[0], 8100)


if __name__ == '__main__':
    unittest.main()
