"""Prepare an offline Showcase distribution from a finished export or curated case directory."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import urlencode

from launcher import Catalog, file_under, read, relative
import room_history
from scan import foreground_scan

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
NAME = 'RoomCanvas-Showcase'


def copy(source, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def sha256(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def install_object_dimensions(source, target):
    dimensions = read(source/'dimensions.json')
    scan = foreground_scan(source)
    if scan:
        dimensions['showcaseScan'] = scan
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(dimensions, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')


def web_assets(output):
    web = ROOT / 'web'
    for name in ['theme.css', 'icon.svg', 'replay.html']:
        copy(web / name, output / name)
    for component in ('editor', 'replay', 'showcase'):
        for src in (web / component).iterdir():
            if src.is_file() and src.suffix in ('.css', '.mjs', '.js', '.html'):
                copy(src, output / component / src.name)
    for component in ('build', 'examples', 'gesture', 'n8ao', 'qrcode', 'heic-to'):
        for src in (web / 'vendor' / component).rglob('*'):
            if src.is_file() and (src.suffix == '.js' or src.name in ('LICENSE', 'README.md', 'COPYING-GPL-3.0')):
                copy(src, output / src.relative_to(web))
    copy(web/'vendor/LICENSE', output/'vendor/LICENSE')
    for src in (web/'assets/fonts').iterdir():
        if src.is_file() and (src.suffix == '.woff2' or src.name == 'manrope-OFL.txt'):
            copy(src, output/'assets/fonts'/src.name)
    # Git on Windows may check the vision symlink out as a short text file.
    vision = ROOT / 'gesture/public'
    manifest = read(vision/'vision/manifest.json')
    for entry in manifest['resources']:
        rel = Path(relative(entry['path'])).relative_to('public')
        src = vision / rel
        target = output/'vendor'/rel
        content = src.read_bytes()
        if src.suffix == '.js':
            # A Windows Git checkout may have CRLF line endings in the verified JS payload.
            content = content.replace(b'\r\n', b'\n')
        if len(content) != entry['bytes'] or hashlib.sha256(content).hexdigest() != entry['sha256']:
            raise ValueError(f'手势资源与清单不符 {rel}')
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
    copy(vision/'vision/manifest.json', output/'vendor/vision/manifest.json')


def photos(files, data, folder, *, transparent=False):
    from PIL import Image, ImageOps
    results = []
    for n, src in enumerate(files, 1):
        name = f'{folder}/{n:03}.' + ('png' if transparent else 'jpg')
        dst = file_under(data, name)
        dst.parent.mkdir(parents=True, exist_ok=True)
        with Image.open(src) as image:
            pixels = ImageOps.exif_transpose(image).convert('RGBA' if transparent else 'RGB')
            pixels.thumbnail((1440, 1440), Image.Resampling.LANCZOS)
            pixels.info.clear()
            pixels.save(dst, **({} if transparent else {'quality': 89, 'optimize': True}))
        results.append(name)
    return results


def depth_images(path, data, folder):
    """One common robust scale across the saved camera views, nearer points brighter."""
    import numpy as np
    from PIL import Image
    with np.load(path, allow_pickle=False) as array:
        depth = array['depth']
    if depth.ndim != 3:
        raise ValueError(f'DA3 深度维度有误 {depth.shape}')
    valid = np.isfinite(depth) & (depth > 0)
    if not valid.any():
        return []
    near, far = np.percentile(depth[valid], [2, 98])
    palette = np.array([[27, 31, 43], [45, 80, 98], [98, 145, 143], [223, 204, 156], [255, 242, 211]])
    results = []
    for n, (frame, mask) in enumerate(zip(depth, valid), 1):
        weight = np.zeros(frame.shape)
        weight[mask] = 1 - np.clip((frame[mask] - near) / max(far - near, 1e-9), 0, 1)
        channels = [np.interp(weight, np.linspace(0, 1, len(palette)), stops) for stops in palette.T]
        rgb = np.stack(channels, axis=-1).astype(np.uint8)
        rgb[~mask] = [24, 24, 24]
        name = f'{folder}/{n:03}.png'
        dest = file_under(data, name)
        dest.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(rgb).save(dest)
        results.append(name)
    return results


def install_replay(source, data, room, published_digest):
    src = source/'replay'
    dst = file_under(data, room['replay'])
    answer = read(src/'answer.json')
    if answer.get('live') or not answer.get('events') or not answer.get('stages'):
        raise ValueError('需要已完成的回放记录')
    copy(src/'answer.json', dst/'answer.json')
    for name in ('layout.json', 'points.bin', 'colors.bin'):
        copy(src/'scaffold'/name, dst/'scaffold'/name)

    media = set()
    for event in answer['events']:
        if event.get('img'):
            media.add((relative(event['img']), event.get('img_version')))
        media.update((relative(item['src']), item.get('version')) for item in event.get('media', []))
    media_files = room.setdefault('mediaFiles', {})
    for name, version in sorted(media, key=str):
        path = Path(name)
        key = name
        if version is not None:
            query = urlencode({'v': version})
            key += '?' + query
            digest = hashlib.sha256(query.encode()).hexdigest()
            path = path.parent / ('.v-' + digest) / path.name
        source_image = (src/'files'/path).resolve()
        if not source_image.is_relative_to(src.resolve()):
            raise ValueError('回放媒体超出资源目录')
        target = dst/'media'/(sha256(source_image) + path.suffix.lower())
        if not target.exists():
            copy(source_image, target)
        media_files[key] = target.relative_to(data).as_posix()

    model = file_under(data, room['directory'] + '/Room.glb')
    models = {}
    if model.is_file():
        models[sha256(model)] = model.relative_to(data).as_posix()
    for name in dict.fromkeys(answer['models'].values()):
        src_model = file_under(src/'files', name)
        digest = sha256(src_model)
        if not model.is_file() and digest == published_digest:
            copy(src_model, model)
            models[digest] = model.relative_to(data).as_posix()
        if digest not in models:
            target = dst/'models'/(digest + '.glb')
            copy(src_model, target)
            models[digest] = target.relative_to(data).as_posix()
        room.setdefault('modelFiles', {})[name] = models[digest]


def pack_replay(data, room):
    """Replace only the intermediate GLBs created by install_replay in this staging tree."""
    base = file_under(data, room['directory'] + '/Room.glb')
    folder = file_under(data, room['replay'])
    stages = {name: file_under(data, path) for name, path in room['modelFiles'].items()}
    stages = {name: path for name, path in stages.items() if path != base}
    if not stages:
        return
    index, pool = folder/room_history.INDEX, folder/room_history.POOL
    room_history.pack(base, stages, index, pool)
    for name, snapshot in room_history.load(base, index, pool).items():
        result = hashlib.sha256()
        for chunk in snapshot.chunks(0, snapshot.size):
            result.update(chunk)
        if result.hexdigest() != sha256(stages[name]):
            raise ValueError(f'还原后的模型与原始快照不一致：{name}')
    for path in set(stages.values()):
        if path.parent != folder/'models':
            raise ValueError('只能转换构建目录内的阶段模型')
        path.unlink()


def from_export(source, data, *, full_replay_models=False):
    doc = read(HERE/'manifest.json')
    room, = doc['rooms']
    obj, = doc['objects']
    sample = file_under(ROOT/'samples', room.pop('sample'))
    if source.exists():
        marker = source/'complete'
        if not marker.is_file():
            raise ValueError(f'资源导出未完成 {source}')
        if marker.stat().st_size:  # Earlier exports used an empty completion marker.
            identity = read(marker)
            if identity['job'] != room['job'] or identity['object_run'] != obj['sourceRun']:
                raise ValueError('导出的案例与构建配方不符，请核对 manifest.json 的 job 和 sourceRun')
    release = next(item for item in read(ROOT/'samples/models.json')['models']
                   if item['path'] == (sample/'Room.glb').relative_to(ROOT).as_posix())
    directory = file_under(data, room['directory'])
    for name in ('thumbnail.jpg', 'room_objects.json', 'Room.glb'):
        if (sample/name).is_file():
            if name == 'Room.glb' and sha256(sample/name) != release['sha256']:
                raise ValueError('本地示例房间与 samples/models.json 的 SHA-256 不匹配')
            copy(sample/name, directory/name)
    if source.exists():
        install_replay(source, data, room, release['sha256'])
        if room.get('replayStorage') == 'lossless' and not full_replay_models:
            pack_replay(data, room)
        room['photos'] = photos(sorted((source/'photos').glob('*.jpg')), data, room['directory'] + '/photos')
        obj_src = source/'object'
        for key, filename in [('model', 'result.glb'), ('collision', 'collision.glb')]:
            if (obj_src/filename).is_file():
                copy(obj_src/filename, file_under(data, obj[key]))
        if (obj_src/'dimensions.json').is_file():
            install_object_dimensions(obj_src, file_under(data, obj['dimensions']))
        folder = Path(obj['model']).parent.as_posix()
        views = {}
        for kind, subdir in [('photos', 'images'), ('masks', 'masks')]:
            views[kind] = photos(sorted((obj_src/subdir).glob('*.png')), data, f'{folder}/{subdir}', transparent=kind=='masks')
        if (obj_src/'depth.npz').is_file():
            views['depth'] = depth_images(obj_src/'depth.npz', data, f'{folder}/depth')
        obj['photos'] = views['photos']
        if views['masks'] or obj['photos']:
            obj['cover'] = (views['masks'] or obj['photos'])[0]
        for stage in obj['stages']:
            stage['media'] = views.get(stage['view'], [])
    else:
        print(f'尚无已导出案例，构建将使用现有示例资源：{source}')
    write_json(data/'manifest.json', doc)


def from_prepared(source, dest):
    source = source.resolve()
    catalog = Catalog(source.parent, data=source)
    # Copy only manifest-declared resources, including each cached revision used by the player.
    resources = set(catalog.files.values()) | catalog.history_inputs | {source/'manifest.json'}
    doc = read(source/'manifest.json')
    for room in doc['rooms']:
        resources.add(file_under(source, room['replay'] + '/answer.json'))
    for obj in doc['objects']:
        resources.add(file_under(source, obj['dimensions']))
    for path in resources:
        if path.is_file():
            copy(path, dest/path.relative_to(source))
    copied = Catalog(dest.parent, data=dest)
    if copied.files.keys() != catalog.files.keys() or copied.snapshots.keys() != catalog.snapshots.keys():
        raise ValueError('复制后声明的资源不齐全，请将源包中使用的符号链接转换为实际文件')


def freeze(output, python):
    with tempfile.TemporaryDirectory(prefix='roomcanvas-freeze-') as scratch:
        temp = Path(scratch)
        subprocess.run([str(python), '-m', 'PyInstaller', '--onedir', '--noupx', '--console',
                        '--name', NAME, '--add-data', str(HERE/'gateway_frontend.py') + os.pathsep + '.',
                        '--distpath', str(temp/'dist'), '--workpath', str(temp/'work'),
                        '--specpath', scratch, str(HERE/'launcher.py')], check=True)
        for path in (temp/'dist'/NAME).iterdir():
            shutil.move(str(path), output/path.name)
        py_license = subprocess.check_output([str(python), '-c',
            "from pathlib import Path;import sys,sysconfig; "
            "paths=[Path(sys.base_prefix)/'LICENSE.txt',Path(sysconfig.get_path('stdlib'))/'LICENSE.txt']; "
            "print(next(str(p) for p in paths if p.is_file()))"], text=True).strip()
        copy(Path(py_license), output/'licenses/Python-LICENSE.txt')
        boot_license = subprocess.check_output([str(python), '-c',
            "from importlib.metadata import distribution;d=distribution('pyinstaller');"
            "print(next(str(d.locate_file(f)) for f in d.files if f.name=='COPYING.txt'))"], text=True).strip()
        copy(Path(boot_license), output/'licenses/PyInstaller-COPYING.txt')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group()
    source.add_argument('--data', type=Path, help='已准备的含 manifest.json 的展示资源目录')
    source.add_argument('--input', type=Path, default=ROOT/'runs/showcase-input', help='collect.py 完成的案例导出')
    parser.add_argument('--output', type=Path, default=ROOT/'dist'/NAME, help='新的发布目录')
    parser.add_argument('--pyinstaller-python', type=Path, default=Path(sys.executable))
    parser.add_argument('--assets-only', action='store_true', help='准备资源供开发验证，跳过冻结启动器')
    parser.add_argument('--full-replay-models', action='store_true', help='从原始导出构建时保留全部独立 GLB 快照')
    args = parser.parse_args()
    if args.data and args.full_replay_models:
        parser.error('--data 保留已有案例格式；请用 --input 和 --full-replay-models 从原始导出构建')
    output = args.output.resolve()
    if output.exists():
        parser.error(f'发布目录已存在，请选新的 --output：{output}')
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='rc-', dir=output.parent) as temp:
        stage = Path(temp)/'pkg'
        stage.mkdir()
        if args.data:
            from_prepared(args.data, stage/'data')
        else:
            from_export(args.input, stage/'data', full_replay_models=args.full_replay_models)
        web_assets(stage/'web')
        catalog = Catalog(stage)
        summary = catalog.answers['/showcase/catalog']
        for r in summary['rooms']:
            print(f"{r['name']}：回放 {bool(r['replay'])}，编辑 {r['editable']}")
        for o in summary['objects']:
            print(f"{o['name']}：模型 {bool(o['model'])}，标定 {bool(o['asset'])}")
        copy(ROOT/'LICENSE', stage/'LICENSE')
        copy(ROOT/'gesture/docs/sources.md', stage/'licenses/gesture-sources.md')
        copy(HERE/'README.md', stage/'README.md')
        if not args.assets_only:
            freeze(stage, args.pyinstaller_python)
        stage.rename(output)
    print(output)


if __name__ == '__main__':
    main()
