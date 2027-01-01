import json, struct, sys
import numpy as np
from pathlib import Path

def load_glb(path):
    b = Path(path).read_bytes()
    magic, ver, length = struct.unpack_from('<4sII', b, 0)
    off = 12
    js = None; bin_ = None
    while off < length:
        clen, ctype = struct.unpack_from('<I4s', b, off); off += 8
        data = b[off:off+clen]; off += clen
        if ctype == b'JSON': js = json.loads(data.decode('utf-8'))
        elif ctype == b'BIN\x00': bin_ = data
    return js, bin_

CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}

def acc(js, bin_, i):
    a = js['accessors'][i]
    bv = js['bufferViews'][a['bufferView']]
    dt = np.dtype(CT[a['componentType']]).newbyteorder('<')
    n = NC[a['type']]
    start = bv.get('byteOffset',0) + a.get('byteOffset',0)
    stride = bv.get('byteStride', 0) or dt.itemsize*n
    count = a['count']
    if stride == dt.itemsize*n:
        arr = np.frombuffer(bin_, dtype=dt, count=count*n, offset=start).reshape(count, n)
    else:
        arr = np.ndarray((count, n), dtype=dt, buffer=bin_, offset=start, strides=(stride, dt.itemsize))
    return arr

def parts(path):
    js, bin_ = load_glb(path)
    out = {}
    def walk(nodes, parent_tf=None):
        for ni in nodes:
            n = js['nodes'][ni]
            if 'mesh' in n:
                m = js['meshes'][n['mesh']]
                name = n.get('name') or m.get('name') or f'mesh{ni}'
                prims = []
                for p in m['primitives']:
                    pos = acc(js, bin_, p['attributes']['POSITION']).astype(np.float64)
                    idx = acc(js, bin_, p['indices']).ravel().astype(np.int64) if 'indices' in p else np.arange(len(pos))
                    prims.append((pos, idx, p.get('material')))
                out[name] = prims
            if 'children' in n: walk(n['children'])
    walk(js['scenes'][0]['nodes'])
    return js, bin_, out

if __name__ == '__main__':
    default_glb = Path(__file__).resolve().parents[2] / 'public' / 'rutex_character_complete.glb'
    js, bin_, P = parts(sys.argv[1] if len(sys.argv)>1 else str(default_glb))
    print('nodes:', [n.get('name') for n in js['nodes']][:40])
    print('materials:', [(m.get('name'), m.get('doubleSided')) for m in js.get('materials',[])])
    for name, prims in P.items():
        for pos, idx, mat in prims:
            mn, mx = pos.min(0), pos.max(0)
            print(f'{name:14s} verts={len(pos):7d} tris={len(idx)//3:7d} bbox=({mn[0]:.3f},{mn[1]:.3f},{mn[2]:.3f})..({mx[0]:.3f},{mx[1]:.3f},{mx[2]:.3f})')
