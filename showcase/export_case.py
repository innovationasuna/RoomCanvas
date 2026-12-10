"""Run on the RoomCanvas server. Write only selected offline presentation assets to a tar stream."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import sys
import tarfile
from urllib.parse import quote, urlencode


def export(args):
    sys.path.insert(0, str(Path('scripts').resolve()))
    import service_auth
    token = service_auth.load_token()
    base = 'http://127.0.0.1:7870/room-reconstruction/jobs/' + args.job + '/replay'
    source = lambda suffix: service_auth.urlopen(base + suffix, token=token, timeout=180)
    with source('') as r:
        answer = json.load(r)
    if answer.get('live'):
        raise ValueError('Choose a finished replay')
    folder = 'replay/'
    with tarfile.open(fileobj=sys.stdout.buffer, mode='w|') as archive:
        def add(name, stream, size):
            item = tarfile.TarInfo(name)
            item.size = size
            archive.addfile(item, stream)

        def document(name, obj):
            data = json.dumps(obj, ensure_ascii=False).encode()
            add(name, io.BytesIO(data), len(data))

        def local(path, name):
            with path.open('rb') as stream:
                add(name, stream, path.stat().st_size)

        # Read media and models only through the same public file contract as the player.
        def fetch(suffix, name):
            with source(suffix) as r:
                add(name, r, int(r.headers['Content-Length']))

        document(folder + 'answer.json', answer)
        for name in ('layout.json', 'points.bin', 'colors.bin'):
            fetch('/scaffold/' + name, folder + 'scaffold/' + name)
        media = set()
        for event in answer['events']:
            if event.get('img'):
                media.add((event['img'], event.get('img_version')))
            media.update((m['src'], m.get('version')) for m in event.get('media', []))
        for name, version in sorted(media, key=str):
            suffix = '/files/' + quote(name)
            path = Path(name)
            if version is not None:
                query = urlencode({'v': version})
                suffix += '?' + query
                path = path.parent / ('.v-' + hashlib.sha256(query.encode()).hexdigest()) / path.name
            fetch(suffix, folder + 'files/' + path.as_posix())
        for name in set(answer['models'].values()):
            fetch('/files/' + quote(name), folder + 'files/' + name)
        run = Path(args.object_run)
        result = json.loads((run/'asset.json').read_bytes())
        base_info = json.loads((run/'dimensions-base.json').read_bytes())
        calibration = json.loads((run/'dimensions.json').read_bytes()) if (run/'dimensions.json').is_file() else None
        if calibration and calibration.get('source_key') != base_info.get('source_key'):
            calibration = None
        document('object/dimensions.json', dict(base={k:base_info[k] for k in ('bounds','lengths','transform')},
                 calibration=calibration, capabilities=result.get('capabilities', {})))
        for name in ('result.glb','collision.glb'):
            path = run/'reconstruction'/name
            if path.is_file():
                local(path, 'object/' + name)
        for kind in ('images', 'masks'):
            for n, path in enumerate(sorted((run/'input'/kind).glob('*.png')), 1):
                local(path, f'object/{kind}/{n:03}.png')
        depth = run/'da3/da3_output.npz'
        if depth.is_file():
            local(depth, 'object/depth.npz')
        if args.frames:
            photos = sorted(Path(args.frames).glob('frame_*.jpg'))
            for n, i in enumerate(sorted({int(len(photos)*f) for f in (.13,.49,.78)})):
                if photos:
                    local(photos[i], f'photos/{n+1:03}.jpg')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--job', required=True)
    parser.add_argument('--object-run', required=True)
    parser.add_argument('--frames')
    args = parser.parse_args()
    if not re.fullmatch('[a-f0-9]{32}', args.job):
        parser.error('Invalid job')
    export(args)
