import json, struct
import numpy as np
from pathlib import Path
from glbinfo import load_glb, acc

def read_parts(path):
    js, bin_ = load_glb(path)
    out = []
    def walk(nodes):
        for ni in nodes:
            n = js['nodes'][ni]
            if 'mesh' in n:
                m = js['meshes'][n['mesh']]
                name = n.get('name') or m.get('name')
                for p in m['primitives']:
                    pos = acc(js, bin_, p['attributes']['POSITION']).astype(np.float32)
                    nrm = acc(js, bin_, p['attributes']['NORMAL']).astype(np.float32) if 'NORMAL' in p['attributes'] else None
                    idx = acc(js, bin_, p['indices']).ravel().astype(np.uint32) if 'indices' in p else np.arange(len(pos), dtype=np.uint32)
                    out.append(dict(name=name, pos=pos, nrm=nrm, idx=idx))
            if 'children' in n: walk(n['children'])
    walk(js['scenes'][0]['nodes'])
    return js, out

def write_glb(path, parts, materials, generator='RUTEX local refine'):
    """parts: list of dict(name, pos, nrm, idx, mat, col=None (N,4 float RGBA))."""
    buf = bytearray()
    views = []; accs = []; meshes = []; nodes_child = []; mats = []
    mat_index = {}
    for m in materials:
        mat_index[m['name']] = len(mats); mats.append(m)

    def add_view(data, target=None):
        while len(buf) % 4: buf.append(0)
        off = len(buf); buf.extend(data)
        v = {'buffer':0,'byteOffset':off,'byteLength':len(data)}
        if target: v['target'] = target
        views.append(v); return len(views)-1

    def add_acc(arr, ctype, atype, target, minmax=False):
        dt = {5126:np.float32, 5125:np.uint32}[ctype]
        a = np.ascontiguousarray(arr, dtype=dt)
        v = add_view(a.tobytes(), target)
        ac = {'bufferView':v,'componentType':ctype,'count':int(a.shape[0]),'type':atype}
        if minmax:
            ac['min'] = [float(x) for x in a.min(0)]; ac['max'] = [float(x) for x in a.max(0)]
        accs.append(ac); return len(accs)-1

    for p in parts:
        pos = np.asarray(p['pos'], dtype=np.float32); nrm = np.asarray(p['nrm'], dtype=np.float32)
        idx = np.asarray(p['idx'], dtype=np.uint32).ravel()
        attrs = {'POSITION': add_acc(pos, 5126, 'VEC3', 34962, True), 'NORMAL': add_acc(nrm, 5126, 'VEC3', 34962)}
        if p.get('col') is not None:
            attrs['COLOR_0'] = add_acc(np.asarray(p['col'], dtype=np.float32), 5126, 'VEC4', 34962)
        ia = add_acc(idx.reshape(-1,1), 5125, 'SCALAR', 34963)
        mi = mat_index[p['mat']]
        meshes.append({'name':p['name'],'primitives':[{'attributes':attrs,'indices':ia,'material':mi,'mode':4}]})
        nodes_child.append(len(meshes))  # node index = len(meshes) (root is 0)

    nodes = [{'name':'RUTEX_Character','children':nodes_child}]
    for i,p in enumerate(parts):
        nodes.append({'name':p['name'],'mesh':i})
    while len(buf) % 4: buf.append(0)
    gltf = {
        'asset':{'version':'2.0','generator':generator},
        'scene':0,'scenes':[{'nodes':[0]}],'nodes':nodes,'meshes':meshes,
        'materials':mats,'accessors':accs,'bufferViews':views,
        'buffers':[{'byteLength':len(buf)}],
    }
    jb = json.dumps(gltf, separators=(',',':')).encode('utf-8')
    while len(jb) % 4: jb += b' '
    total = 12 + 8 + len(jb) + 8 + len(buf)
    out = bytearray()
    out += struct.pack('<4sII', b'glTF', 2, total)
    out += struct.pack('<I4s', len(jb), b'JSON') + jb
    out += struct.pack('<I4s', len(buf), b'BIN\x00') + bytes(buf)
    Path(path).write_bytes(out)
    return total
