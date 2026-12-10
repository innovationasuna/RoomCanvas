"""Lossless, range-readable room snapshots. All offsets refer to one of two fixed files."""
from bisect import bisect_right
import hashlib
from itertools import accumulate
import json
import mmap
import struct
import zlib

BLOCK = 4 * 1024 * 1024
INDEX = 'history.json'
POOL = 'history.blocks'


def digest(path):
    with path.open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def glb_chunks(data):
    magic, version, length, json_size, kind = struct.unpack_from('<4sIII4s', data)
    if (magic, version, length, kind) != (b'glTF', 2, len(data), b'JSON'):
        raise ValueError('需要 glTF 2.0 房间模型')
    end = 20 + json_size
    spec = json.loads(data[20:end])
    cuts = {0, end, length}
    if end < length:
        size, kind = struct.unpack_from('<I4s', data, end)
        origin = end + 8
        if kind != b'BIN\0' or origin + size != length:
            raise ValueError('GLB 二进制数据长度不匹配')
        cuts.add(origin)
        for view in spec.get('bufferViews', []):
            if view['buffer'] == 0:
                start = origin + view.get('byteOffset', 0)
                stop = start + view['byteLength']
                if not origin <= start <= stop <= length:
                    raise ValueError('GLB 数据范围无效')
                cuts.update((start, stop))
    offsets = sorted(cuts)
    for first, stop in zip(offsets, offsets[1:]):
        for start in range(first, stop, BLOCK):
            yield start, data[start:min(stop, start + BLOCK)]


def pack(base, stages, index, pool):
    """Write into a new build staging directory. Preserve the original GLB headers and padding."""
    references, models = {}, {}
    with base.open('rb') as source, mmap.mmap(source.fileno(), 0, access=mmap.ACCESS_READ) as data:
        for offset, chunk in glb_chunks(data):
            references[hashlib.sha256(chunk).digest()] = [0, offset, len(chunk), len(chunk)]
    with pool.open('xb') as output:
        for name, path in stages.items():
            rows = []
            with path.open('rb') as source, mmap.mmap(source.fileno(), 0, access=mmap.ACCESS_READ) as data:
                for _, chunk in glb_chunks(data):
                    key = hashlib.sha256(chunk).digest()
                    if key not in references:
                        compressed = zlib.compress(chunk)
                        references[key] = [1, output.tell(), len(compressed), len(chunk)]
                        output.write(compressed)
                    rows.append(references[key])
            models[name] = rows
    with index.open('x', encoding='utf-8') as output:
        json.dump(dict(version=1, base=digest(base), pool=digest(pool), models=models),
                  output, separators=(',', ':'))


class Snapshot:
    def __init__(self, base, pool, rows, sizes):
        if not isinstance(rows, list) or not rows:
            raise ValueError('缺少房间快照数据')
        for row in rows:
            if not isinstance(row, list) or len(row) != 4 or any(type(v) is not int for v in row):
                raise ValueError('房间历史索引格式错误')
            kind, offset, stored, size = row
            if (kind not in (0, 1) or not 0 < size <= BLOCK or offset < 0 or stored <= 0
                    or stored > BLOCK + 65536 or offset + stored > sizes[kind] or (kind == 0 and stored != size)):
                raise ValueError('房间历史索引范围无效')
        self.base, self.pool, self.rows = base, pool, rows
        self.ends = list(accumulate(row[3] for row in rows))
        self.size = self.ends[-1]

    def chunks(self, start, length):
        """Yield only the requested interval; simultaneous requests have independent cursors."""
        with self.base.open('rb') as base, self.pool.open('rb') as pool:
            i = bisect_right(self.ends, start)
            while length:
                kind, offset, stored, size = self.rows[i]
                skip = start - (self.ends[i] - size)
                take = min(length, size - skip)
                if kind:
                    pool.seek(offset)
                    decoder = zlib.decompressobj()
                    chunk = decoder.decompress(pool.read(stored), size + 1)
                    if len(chunk) != size or not decoder.eof or decoder.unused_data:
                        raise ValueError('房间历史数据块损坏')
                    yield chunk[skip:skip + take]
                else:
                    base.seek(offset + skip)
                    chunk = base.read(take)
                    if len(chunk) != take:
                        raise ValueError('最终房间模型不完整')
                    yield chunk
                start += take
                length -= take
                i += 1


def load(base, index, pool):
    if index.stat().st_size > 32 * 1024 * 1024:
        raise ValueError('房间历史索引过大')
    doc = json.loads(index.read_bytes())
    if (not isinstance(doc, dict) or doc.get('version') != 1 or not isinstance(doc.get('models'), dict)
            or doc.get('base') != digest(base) or doc.get('pool') != digest(pool)):
        raise ValueError('最终房间或历史包版本不匹配')
    sizes = base.stat().st_size, pool.stat().st_size
    return {name: Snapshot(base, pool, rows, sizes) for name, rows in doc['models'].items()}
