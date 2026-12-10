"""Stream one finished room replay and one object run from an authorized SSH checkout."""
import argparse
import json
from pathlib import Path
import shlex
import shutil
import subprocess
import tarfile

def collect(args):
    if args.output.exists():
        raise ValueError('请选择新的资源目录，以免覆盖已有案例')
    args.output.mkdir(parents=True)
    remote = 'cd ' + shlex.quote(args.checkout) + ' && python3 - ' + shlex.join([
        '--job', args.job, '--object-run', args.object_run, *(['--frames', args.frames] if args.frames else [])])
    with Path(__file__).with_name('export_case.py').open('rb') as script:
        with subprocess.Popen(['ssh', '-o', 'BatchMode=yes', '--', args.host, remote],
                              stdin=script, stdout=subprocess.PIPE) as proc:
            with tarfile.open(fileobj=proc.stdout, mode='r|') as tar:
                for file in tar:
                    target = (args.output / file.name).resolve()
                    if not file.isfile() or not target.is_relative_to(args.output.resolve()):
                        raise ValueError('无效的归档条目')
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with target.open('xb') as out, tar.extractfile(file) as src:
                        shutil.copyfileobj(src, out, 1024*1024)
            if proc.wait():
                raise RuntimeError('资源传输未完成，请检查 SSH 输出')
    marker = dict(job=args.job, object_run=Path(args.object_run).name)
    (args.output / 'complete').write_text(json.dumps(marker, ensure_ascii=False), encoding='utf-8')


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    for name in ('host','checkout','job','object-run'):
        p.add_argument('--'+name, required=True)
    p.add_argument('--frames')
    p.add_argument('--output', type=Path, required=True)
    collect(p.parse_args())
