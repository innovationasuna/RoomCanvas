"""Packaging regression tests, using small local stand-ins for large recorded artifacts."""
import hashlib
from importlib.util import find_spec
from pathlib import Path
import tempfile
import unittest

from build import from_prepared, install_object_dimensions, install_replay, write_json
from launcher import Catalog, read


class PackagingTest(unittest.TestCase):
    @unittest.skipUnless(find_spec('numpy') and find_spec('PIL'), 'needs Showcase build dependencies')
    def test_foreground_scan_matches_views_masks_and_camera_poses(self):
        import numpy as np
        from PIL import Image

        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp)
            (source/'images').mkdir()
            (source/'masks').mkdir()
            y, x = np.indices((8, 8))
            points = np.stack([x, y, np.ones_like(x)], axis=-1).astype(float)
            poses = np.repeat(np.eye(4)[None], 2, axis=0)
            poses[1, 0, 3] = -20
            # DA3 natural order is 2, 10. The exporter copies 10 first and 2 second.
            np.savez(source/'depth.npz', image_files=['2.png', '10.png'], extrinsics=poses,
                     pointmaps=np.stack([points, points + [-16, 0, 0]]))
            alpha = (x > 1) & (x < 6)
            for idx, name in enumerate(['001.png', '002.png']):
                rgb = np.zeros((8, 8, 3), dtype=np.uint8)
                rgb[:, :, 0 if idx else 2] = 200
                rgb[:, :, 1] = y * 20
                rgb[~alpha] = 255
                Image.fromarray(rgb).save(source/'images'/name)
                mask = Image.new('RGBA', (8, 8))
                mask.putalpha(Image.fromarray(alpha.astype(np.uint8) * 255))
                mask.save(source/'masks'/name)
            metadata = {'calibration': {'value': 1.2}}
            write_json(source/'dimensions.json', metadata)
            target = source/'data/object.json'
            install_object_dimensions(source, target)
            result = read(target)
            scan = result.pop('showcaseScan')
            self.assertEqual(metadata, result)
            coords, colors = np.array(scan['positions']), np.array(scan['colors'])
            self.assertEqual(coords.shape, (64, 3))
            self.assertFalse((colors == 255).any())
            red, blue = colors[:, 0] == 200, colors[:, 2] == 200
            self.assertGreater(coords[blue, 0].min(), coords[red, 0].max())
            self.assertTrue(np.allclose(coords[colors[:, 1] == 0, 1], 1))
            self.assertTrue(np.allclose(coords[colors[:, 1] == 140, 1], 0))
            previous = target.read_bytes()
            install_object_dimensions(source, target)
            self.assertEqual(previous, target.read_bytes())
            (source/'masks/002.png').unlink()
            install_object_dimensions(source, target)
            self.assertEqual(metadata, read(target))

    def test_replay_uses_identical_room_once_and_keeps_distinct_media_revisions(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            inputs, data = root/'export', root/'package/data'
            replay = inputs/'replay'
            rel = 'snapshots/published.glb'
            (replay/'files/snapshots').mkdir(parents=True)
            content = b'published model'
            (replay/'files'/rel).write_bytes(content)
            (replay/'scaffold').mkdir()
            for name in ('layout.json', 'points.bin', 'colors.bin'):
                (replay/'scaffold'/name).write_bytes(b'{}')
            image = 'photos/trial.png'
            for version in (1, 2):
                key = hashlib.sha256(f'v={version}'.encode()).hexdigest()
                directory = replay/'files/photos'/('.v-' + key)
                directory.mkdir(parents=True)
                (directory/'trial.png').write_bytes(bytes([version]))
            answer = {'live': False, 'stages': [{'id': 's'}], 'models': {'final': rel},
                      'events': [{'img': image, 'img_version': 1, 'media': [{'src': image, 'version': 2}]}]}
            write_json(replay/'answer.json', answer)
            room = dict(id='r', name='Room', description='example', directory='rooms/r',
                        replay='rooms/r/replay', job='1'*32)
            write_json(data/'rooms/r/room_objects.json', {})
            install_replay(inputs, data, room, hashlib.sha256(content).hexdigest())
            self.assertEqual(room['modelFiles'][rel], 'rooms/r/Room.glb')
            self.assertNotEqual(room['mediaFiles'][f'{image}?v=1'], room['mediaFiles'][f'{image}?v=2'])
            self.assertTrue(all(path.startswith('rooms/r/replay/media/') for path in room['mediaFiles'].values()))
            self.assertEqual(len(list(data.rglob('*.glb'))), 1)
            write_json(data/'manifest.json', dict(version=1, rooms=[room], objects=[]))
            (data/'private-token.txt').write_text('should never be copied')
            out = root/'repacked/data'
            from_prepared(data, out)
            self.assertFalse((out/'private-token.txt').exists())
            catalog = Catalog(out.parent)
            base = '/room-reconstruction/jobs/' + room['job'] + '/replay'
            self.assertTrue(catalog.answers['/showcase/catalog']['rooms'][0]['editable'])
            self.assertEqual(catalog.files[base+'/files/'+rel].read_bytes(), content)
            for version in (1, 2):
                self.assertEqual(catalog.files[f'{base}/files/{image}?v={version}'].read_bytes(), bytes([version]))


if __name__ == '__main__':
    unittest.main()
