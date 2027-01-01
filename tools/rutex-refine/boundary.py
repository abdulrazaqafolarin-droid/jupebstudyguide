import numpy as np, sys
from collections import defaultdict
from pathlib import Path

def trace_boundary(pos, idx, min_len=0):
    """Trace undirected boundary polylines from triangle mesh. Returns list of vertex-index polylines."""
    tri = idx.reshape(-1,3)
    edges = np.vstack([tri[:,[0,1]], tri[:,[1,2]], tri[:,[2,0]]])
    n = len(pos)
    key = np.sort(edges, axis=1).astype(np.int64)
    k = key[:,0]*n + key[:,1]
    uniq, inv, counts = np.unique(k, return_inverse=True, return_counts=True)
    bmask = counts[inv] == 1
    bedges = key[bmask]
    # dedupe
    bedges = np.unique(bedges, axis=0)
    adj = defaultdict(list)
    for a,b in bedges:
        adj[int(a)].append(int(b)); adj[int(b)].append(int(a))
    used = set()
    def ekey(a,b): return (min(a,b), max(a,b))
    loops = []
    # start from degree-2 vertices first (open paths), then any remaining
    starts = [v for v in adj if len(adj[v]) == 2] + [v for v in adj if len(adj[v]) != 2]
    for s in starts:
        for nb in adj[s]:
            if ekey(s, nb) in used: continue
            # walk
            path = [s, nb]; used.add(ekey(s, nb)); prev, cur = s, nb
            while True:
                if len(adj[cur]) != 2: break
                nxts = [x for x in adj[cur] if x != prev or len(adj[cur]) == 1]
                # for degree 2: neighbors are prev and other
                cand = [x for x in adj[cur] if ekey(cur, x) not in used]
                if not cand: break
                nxt = cand[0]
                used.add(ekey(cur, nxt)); path.append(nxt); prev, cur = cur, nxt
                if cur == s: break
            loops.append(path)
    # leftover edges (cycles of high-degree vertices) ignored
    loops = [l for l in loops if l[0] != l[-1] and len(l) > 2] + [l for l in loops if l[0] == l[-1]]
    return loops, bedges

def closed_flag(pos, l):
    return np.linalg.norm(pos[l[0]] - pos[l[-1]]) < 0.006

if __name__ == '__main__':
    from glbinfo import parts
    glb = sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith('-') else str(
        Path(__file__).resolve().parents[2] / 'public' / 'rutex_character_complete.glb')
    js, bin_, P = parts(glb)
    names = [n for n in sys.argv[1:] if n != glb] or list(P.keys())
    for name in names:
        for pos, idx, mat in P[name]:
            loops, be = trace_boundary(pos, idx)
            loops = sorted(loops, key=lambda l: -len(l))
            print(f'== {name}: boundary edges={len(be)} polylines={len(loops)}')
            for l in loops[:14]:
                if len(l) < 10: continue
                p = pos[l]
                L = np.linalg.norm(np.diff(p, axis=0), axis=1).sum()
                print(f'   n={len(l):4d} len={L:.3f} closed={closed_flag(pos,l)} x[{p[:,0].min():+.3f},{p[:,0].max():+.3f}] y[{p[:,1].min():+.3f},{p[:,1].max():+.3f}] z[{p[:,2].min():+.3f},{p[:,2].max():+.3f}] c=({p[:,0].mean():+.3f},{p[:,1].mean():+.3f},{p[:,2].mean():+.3f})')
