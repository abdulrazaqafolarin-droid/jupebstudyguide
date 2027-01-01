import numpy as np, sys, json
from pathlib import Path
from glbwrite import read_parts, write_glb
from boundary import trace_boundary
from pieces import resample, resample_n, smooth, tube, smooth_normals, convex_hull_2d, ribbon, ellipsoid_blob

ROOT = Path(__file__).resolve().parents[2]

def _arg(flag, default):
    return sys.argv[sys.argv.index(flag) + 1] if flag in sys.argv else default

# Original Meshy GLB (not committed): pass --src, or drop it at the default path.
SRC = _arg('--src', str(ROOT / 'public' / 'rutex_character_complete.glb'))
DST = _arg('--dst', str(ROOT / 'public' / 'rutex_character_refined.glb'))
js, parts = read_parts(SRC)
P = {p['name']: p for p in parts}

def comps_of(pos, idx):
    parent = np.arange(len(pos))
    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]; x = parent[x]
        return x
    tri = idx.reshape(-1,3)
    for a,b,c in tri:
        ra, rb, rc = find(a), find(b), find(c)
        if ra != rb: parent[rb] = ra
        if find(c) != ra: parent[find(c)] = ra
    roots = np.array([find(i) for i in range(len(pos))])
    used = np.zeros(len(pos), bool); used[tri.ravel()] = True
    out = []
    for r in np.unique(roots[used]):
        m = (roots == r) & used
        tri_mask = used[tri[:,0]] & (roots[tri[:,0]] == r)
        out.append((m, tri_mask))
    out.sort(key=lambda t: -int(t[0].sum()))
    return out

new_parts = []
report = {}

# ---------- 1. Replace stray skin island at the back-left shoulder with a hoodie cloth patch ----------
skin = P['Skin']
comps = comps_of(skin['pos'], skin['idx'])
m, tm = comps[5]
assert int(m.sum()) == 139, int(m.sum())
base = skin['pos'][m].astype(float); nrm_ = skin['nrm'][m].astype(float)
c0 = base.mean(0)
patch = (c0 + (base - c0) * 1.42) + nrm_ * 0.005
tri_all = skin['idx'].reshape(-1,3)
remap = -np.ones(len(skin['pos']), int); remap[m] = np.arange(m.sum())
new_parts.append(dict(name='Hoodie_Patch', pos=patch.astype(np.float32), nrm=nrm_.astype(np.float32), idx=remap[tri_all[tm]].astype(np.uint32), mat='Hoodie'))
tri_keep = tri_all[~tm]
used = np.unique(tri_keep)
newidx = -np.ones(len(skin['pos']), int); newidx[used] = np.arange(len(used))
skin['pos'] = skin['pos'][used]; skin['nrm'] = skin['nrm'][used]; skin['idx'] = newidx[tri_keep].astype(np.uint32)
report['Hoodie_Patch'] = f'removed 139-vert skin island ({int(tm.sum())} tris), patch scaled 1.42'

# ---------- generic cloth fade ribbon ----------
def make_cloth_ribbon(part, loop_idx, closed, toward_mode, a_vals, alphas, rgb, spacing=0.004, sigma=0.007):
    pos = part['pos']; nrm_all = part['nrm']
    pts = pos[loop_idx].astype(float); nn = nrm_all[loop_idx].astype(float)
    c, n = resample_n(pts, nn, spacing, closed)
    c_s = smooth(c, sigma, spacing, closed=closed, passes=2)
    n_s = smooth(n, sigma, spacing, closed=closed, passes=2)
    N = len(c_s)
    T = np.zeros((N,3))
    if closed:
        T = np.roll(c_s, -1, axis=0) - np.roll(c_s, 1, axis=0)
    else:
        T[1:-1] = c_s[2:] - c_s[:-2]; T[0] = c_s[1]-c_s[0]; T[-1] = c_s[-1]-c_s[-2]
    T /= (np.linalg.norm(T, axis=1, keepdims=True) + 1e-12)
    n_s = n_s - T*np.sum(n_s*T, axis=1, keepdims=True)
    n_s /= (np.linalg.norm(n_s, axis=1, keepdims=True) + 1e-12)
    s = np.cross(n_s, T)
    s /= (np.linalg.norm(s, axis=1, keepdims=True) + 1e-12)
    if toward_mode[0] == 'axis':
        cx, cz = toward_mode[1], toward_mode[2]
        tw = np.stack([np.full(N, cx) - c_s[:,0], np.zeros(N), np.full(N, cz) - c_s[:,2]], axis=1)
    else:
        tw = np.asarray(toward_mode[1])[None,:] - c_s
    sgn = np.sign(np.sum(s*tw, axis=1)); sgn[sgn == 0] = 1
    s *= sgn[:,None]
    offs = np.array([0.0022 + (0.0008 if a <= 0 else 0.0) for a in a_vals])
    rgba = np.array([[rgb[0], rgb[1], rgb[2], al] for al in alphas], np.float32)
    return ribbon(c_s, n_s, s, np.array(a_vals), offs, rgba, closed=closed)

# ---------- 2. Hoodie_Collar: rolled rim ring fitted in neck-cylindrical coords ----------
h = P['Hoodie']
loops, be = trace_boundary(h['pos'], h['idx'])
main = None; branch = None
for l in loops:
    p = h['pos'][l]; c = p.mean(0)
    if not (-0.12 < c[0] < 0.11 and 0.40 < c[1] < 0.62 and -0.18 < c[2] < 0.08): continue
    if len(l) > 200 and main is None: main = l
for l in loops:
    if l is main or len(l) < 12 or len(l) > 40: continue
    p = h['pos'][l]
    if p[:,2].max() > 0.0: continue
    if min(np.linalg.norm(p[0]-h['pos'][main[0]]), np.linalg.norm(p[-1]-h['pos'][main[0]])) < 0.002:
        branch = l
ptsN = np.vstack([h['pos'][main], h['pos'][branch]])
cx, cz = 0.0, -0.02
th = np.arctan2(ptsN[:,0]-cx, ptsN[:,2]-cz)
r = np.hypot(ptsN[:,0]-cx, ptsN[:,2]-cz)
yb = ptsN[:,1]
nb = 60
bins = ((th + np.pi) / (2*np.pi) * nb).astype(int) % nb
rs = np.full(nb, np.nan); ys = np.full(nb, np.nan)
for b in range(nb):
    mm = bins == b
    if mm.sum() >= 2:
        rs[b] = np.median(r[mm]); ys[b] = np.median(yb[mm])
idxb = np.arange(nb); ok = ~np.isnan(rs)
def circ_interp(vals, ok):
    x = np.arange(len(vals)); xs = np.concatenate([x[ok]-len(vals), x[ok], x[ok]+len(vals)]); vs = np.concatenate([vals[ok], vals[ok], vals[ok]])
    return np.interp(x, xs, vs)
rs = circ_interp(rs, ok); ys = circ_interp(ys, ok)
def circ_smooth(v, sigma_bins, passes=2):
    k = int(max(1, round(sigma_bins*2.2))); x = np.arange(-k, k+1)
    w = np.exp(-0.5*(x/sigma_bins)**2); w /= w.sum()
    for _ in range(passes):
        ext = np.concatenate([v[-k:], v, v[:k]])
        v = np.convolve(ext, w, mode='same')[k:-k]
    return v
rs = circ_smooth(rs, 2.2); ys = circ_smooth(ys, 2.2)
th_f = (np.arange(nb) + 0.5) / nb * 2*np.pi - np.pi
ring = np.stack([cx + rs*np.sin(th_f), ys, cz + rs*np.cos(th_f)], axis=1)
r0 = resample(np.vstack([ring, ring[:1]]), 0.004, closed=True)
V, I, Nn = tube(r0, 0.0115, sides=18, closed=True)
new_parts.append(dict(name='Hoodie_Collar', pos=V, nrm=Nn, idx=I, mat='Hoodie'))
report['Hoodie_Collar'] = f'{len(r0)} ring pts'

# collar cloth fade ribbon along the real cut boundary
assert branch is not None and main is not None
if branch[0] == main[0]:
    loop_c = list(main) + list(branch[::-1][:-1])
elif branch[-1] == main[0]:
    loop_c = list(main) + list(branch[1:-1])
else:
    raise SystemExit('cannot chain collar loop')
HOODIE_RGB = (0.805, 0.768, 0.694)
aC = [-0.008, -0.004, 0.0, 0.004, 0.008, 0.012, 0.016, 0.020, 0.024]
alC = [1, 1, 1, 1, 0.94, 0.80, 0.58, 0.32, 0.0]
Vc, Ic, Nc, Cc = make_cloth_ribbon(h, loop_c, True, ('axis', cx, cz), aC, alC, HOODIE_RGB, sigma=0.007)
cloth_V = [Vc]; cloth_I = [Ic]; cloth_N = [Nc]; cloth_C = [Cc]
off = len(Vc); report['ClothFade_collar'] = f'{len(Vc)} verts'

# ---------- 3. Hoodie_Cuff + hand patch fade ribbon ----------
pts = []
for a, b in be:
    for v in (a, b):
        p = h['pos'][v]
        if 0.06 < p[0] < 0.20 and 0.16 < p[1] < 0.27 and 0.06 < p[2] < 0.22: pts.append(p)
pts = np.unique(np.round(np.array(pts), 5), axis=0)
ctr = pts.mean(0)
u, s, vt = np.linalg.svd(pts - ctr)
ax1, ax2, axn = vt[0], vt[1], vt[2]
hull = convex_hull_2d(np.stack([(pts-ctr)@ax1, (pts-ctr)@ax2], axis=1))
h3 = ctr + hull[:,:1]*ax1 + hull[:,1:]*ax2
cuff_curve = resample(h3, 0.004, closed=True)
cuff_curve = smooth(cuff_curve, 0.007, 0.004, closed=True, passes=2)
cuff_curve = resample(cuff_curve, 0.004, closed=True)
V, I, Nn = tube(cuff_curve, 0.0100, sides=14, closed=True)
new_parts.append(dict(name='Hoodie_Cuff', pos=V, nrm=Nn, idx=I, mat='Hoodie'))
report['Hoodie_Cuff'] = f'{len(cuff_curve)} ring pts, ctr={np.round(ctr,3)}'

hand_loop = None
for l in loops:
    p = h['pos'][l]
    if len(l) > 100 and p[:,0].min() < -0.24 and 0.20 < p[:,1].mean() < 0.34: hand_loop = l
assert hand_loop is not None
hc_pts = h['pos'][hand_loop]
hand_ctr = hc_pts.mean(0)
aH = [-0.010, -0.005, 0.0, 0.004, 0.007, 0.010, 0.013, 0.016]
alH = [1, 1, 1, 0.92, 0.74, 0.50, 0.26, 0.0]
Vh, Ih, Nh, Ch = make_cloth_ribbon(h, hand_loop, True, ('point', hand_ctr), aH, alH, HOODIE_RGB, sigma=0.006)
cloth_V.append(Vh); cloth_I.append(Ih + off); cloth_N.append(Nh); cloth_C.append(Ch)
off += len(Vh); report['ClothFade_hand'] = f'{len(Vh)} verts'
wrist_loop = None
for l in loops:
    p = h['pos'][l]
    c = p.mean(0)
    if len(l) > 60 and 0.06 < c[0] < 0.20 and 0.16 < c[1] < 0.27 and 0.06 < c[2] < 0.22:
        if wrist_loop is None or len(l) > len(wrist_loop): wrist_loop = l
assert wrist_loop is not None, 'no wrist loop'
wr_ctr = h['pos'][wrist_loop].mean(0)
aW = [-0.010, -0.005, 0.0, 0.004, 0.007, 0.010, 0.013, 0.016]
alW = [1, 1, 1, 0.92, 0.74, 0.50, 0.26, 0.0]
Vw, Iw, Nw, Cw = make_cloth_ribbon(h, wrist_loop, True, ('point', wr_ctr), aW, alW, HOODIE_RGB, sigma=0.006)
cloth_V.append(Vw); cloth_I.append(Iw + off); cloth_N.append(Nw); cloth_C.append(Cw)
off += len(Vw); report['ClothFade_wrist'] = f'{len(Vw)} verts'
CLUD = np.vstack(cloth_V).astype(np.float32); CLUN = np.vstack(cloth_N).astype(np.float32); CLUC = np.vstack(cloth_C).astype(np.float32)
CLUI = np.concatenate(cloth_I).astype(np.uint32)
new_parts.append(dict(name='Cloth_Fade', pos=CLUD, nrm=CLUN, idx=CLUI, mat='Cloth_Fade', col=CLUC))

# ---------- 3b. Neck_Wall: skin-coloured wall rising from the LOW far-side arc of the neck cut boundary ----------
sloops, _ = trace_boundary(skin['pos'], skin['idx'])
neck_loop = None
for l in sloops:
    pp = skin['pos'][l]; cc = pp.mean(0)
    if len(l) > 200 and cc[1] < 0.62 and pp[:,1].min() < 0.50:
        neck_loop = l
assert neck_loop is not None
ptsS = skin['pos'][neck_loop].astype(float); nnS = skin['nrm'][neck_loop].astype(float)
cS, nS = resample_n(ptsS, nnS, 0.004, True)
cS = smooth(cS, 0.006, 0.004, closed=True, passes=2)
nS = smooth(nS, 0.006, 0.004, closed=True, passes=2)
NS = len(cS)
TS = np.roll(cS, -1, axis=0) - np.roll(cS, 1, axis=0)
TS /= (np.linalg.norm(TS, axis=1, keepdims=True) + 1e-12)
nS = nS - TS*np.sum(nS*TS, axis=1, keepdims=True); nS /= (np.linalg.norm(nS, axis=1, keepdims=True) + 1e-12)
sS = np.cross(nS, TS); sS /= (np.linalg.norm(sS, axis=1, keepdims=True) + 1e-12)
twS = np.stack([np.full(NS, cx) - cS[:,0], np.zeros(NS), np.full(NS, cz) - cS[:,2]], axis=1)
sgnS = np.sign(np.sum(sS*twS, axis=1)); sgnS[sgnS == 0] = 1
sS *= sgnS[:,None]
# select the low far-side arc (x<0 side under the jaw)
mask = (cS[:,0] < -0.015) & (cS[:,1] < 0.520) & (cS[:,2] < 0.040)
idx_m = np.where(mask)[0]
# contiguous run with wraparound
runs = np.split(idx_m, np.where(np.diff(idx_m) != 1)[0] + 1)
if len(runs) > 1 and runs[0][0] == 0 and runs[-1][-1] == NS - 1:
    runs = [np.concatenate([runs[-1], runs[0] + NS])] + runs[1:-1]
run = max(runs, key=len)
pad = 5
arc_idx = np.array([(i + k) % NS for i in range(run[0] - pad, run[-1] + pad + 1) for k in (0,)])
cA = cS[arc_idx]; nA = nS[arc_idx]; sA = sS[arc_idx]
# light smoothing of the open arc endpoints region
cA = smooth(cA, 0.004, 0.004, closed=False, passes=1)
nA = smooth(nA, 0.004, 0.004, closed=False, passes=1)
nA /= (np.linalg.norm(nA, axis=1, keepdims=True) + 1e-12)
NA = len(cA)
TA = np.zeros((NA,3)); TA[1:-1] = cA[2:] - cA[:-2]; TA[0] = cA[1]-cA[0]; TA[-1] = cA[-1]-cA[-2]
TA /= (np.linalg.norm(TA, axis=1, keepdims=True) + 1e-12)
nA = nA - TA*np.sum(nA*TA, axis=1, keepdims=True); nA /= (np.linalg.norm(nA, axis=1, keepdims=True) + 1e-12)
sA = np.cross(nA, TA); sA /= (np.linalg.norm(sA, axis=1, keepdims=True) + 1e-12)
sgnA = np.sign(np.sum(sA*twS[arc_idx], axis=1)); sgnA[sgnA == 0] = 1
sA *= sgnA[:,None]
dirA = sA * 0.42 + np.array([0.0, 0.92, 0.0]); dirA /= (np.linalg.norm(dirA, axis=1, keepdims=True) + 1e-12)
aN = [-0.008, -0.002, 0.006, 0.016, 0.028, 0.040, 0.052, 0.064, 0.074]
offN = np.array([0.0008, 0.0, -0.0005, -0.001, -0.0015, -0.002, -0.0025, -0.003, -0.0035])
rgbS = (0.34, 0.11, 0.043)
rgbaS = np.array([[rgbS[0], rgbS[1], rgbS[2], 1.0] for _ in aN], np.float32)
Vn, In, Nn_, Cn = ribbon(cA, nA, dirA, np.array(aN), offN, rgbaS, closed=False)
new_parts.append(dict(name='Neck_Wall', pos=Vn.astype(np.float32), nrm=Nn_.astype(np.float32), idx=In.astype(np.uint32), mat='Neck_Wall', col=Cn))
report['Neck_Wall'] = f'arc {NA} pts ({len(cA)*0.004:.2f} m)'

# ---------- 4. Hair_Fade ribbon along the side hairline (fade) ----------
H = np.array([-0.006, 0.715, 0.02])
def frame_on_head(curve):
    N = len(curve)
    T = np.zeros((N,3))
    T[1:-1] = curve[2:] - curve[:-2]; T[0] = curve[1]-curve[0]; T[-1] = curve[-1]-curve[-2]
    T /= (np.linalg.norm(T, axis=1, keepdims=True) + 1e-12)
    nrm = curve - H
    nrm -= T * (np.sum(nrm*T, axis=1, keepdims=True))
    nrm /= (np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-12)
    d = np.array([0,-1.0,0])
    s = d - nrm*(nrm@d)[:,None] - T*(T@d)[:,None]
    s /= (np.linalg.norm(s, axis=1, keepdims=True) + 1e-12)
    flip = np.sum(s*d, axis=1) < 0
    s[flip] *= -1
    return T, nrm, s

hs = P['Hair_Sides']
loops, _ = trace_boundary(hs['pos'], hs['idx'])
low = None
for l in loops:
    p = hs['pos'][l]
    if len(l) > 120 and p[:,1].min() < 0.70: low = l
c1 = hs['pos'][low]
c1 = resample(c1, 0.004); c1 = smooth(c1, 0.008, 0.004, closed=False, passes=2); c1 = resample(c1, 0.004)
T1, N1_, S1 = frame_on_head(c1)
a1 = [-0.006, -0.002, 0.002, 0.006, 0.010, 0.0135, 0.0165, 0.019, 0.021]
al1 = [1, 1, 1, 1, 0.86, 0.63, 0.40, 0.19, 0.0]
rgb = (0.0436, 0.0176, 0.0094)
offs = np.array([0.0022 + (0.001 if a <= 0 else 0.0) for a in a1])
rgba = np.array([[rgb[0], rgb[1], rgb[2], al] for al in al1], np.float32)
Vf, If, Nf, Cf = ribbon(c1, N1_, S1, np.array(a1), offs, rgba)
new_parts.append(dict(name='Hair_Fade', pos=Vf.astype(np.float32), nrm=Nf.astype(np.float32), idx=If.astype(np.uint32), mat='Hair_Fade', col=Cf))
report['Hair_Fade'] = f'{len(c1)} pts'

# ---------- 5. Hair_Fringe: row of chunky curl lobes over the front hairline seam ----------
hc = P['Hair_Curls']
loops, _ = trace_boundary(hc['pos'], hc['idx'])
cl = max(loops, key=len)
p = hc['pos'][cl]
if np.linalg.norm(p[0]-p[-1]) < 0.006: p = p[:-1]
front = p[:,2] > 0.045
idxs = np.where(front)[0]
runs = np.split(idxs, np.where(np.diff(idxs) != 1)[0]+1)
if len(runs) > 1 and runs[0][0] == 0 and runs[-1][-1] == len(p)-1:
    runs = [np.concatenate([runs[-1], runs[0]])] + runs[1:-1]
run = max(runs, key=len)
ext = 4; lo, hi = run[0]-ext, run[-1]+ext
arc = np.vstack([p[(lo+i) % len(p)] for i in range(hi-lo+1)]) if (lo < 0 or hi >= len(p)) else p[lo:hi+1]
c2 = resample(arc, 0.004); c2 = smooth(c2, 0.006, 0.004, closed=False, passes=2); c2 = resample(c2, 0.004)
T2, N2_, S2 = frame_on_head(c2)
seg = np.linalg.norm(np.diff(c2, axis=0), axis=1); sacc = np.concatenate([[0], np.cumsum(seg)]); Ltot = sacc[-1]
rng = np.random.default_rng(11)
nblob = int(round(Ltot / 0.027))
blob_pos = np.linspace(0, Ltot, nblob, endpoint=False) + 0.008
Vs = []; Is = []; off = 0
for k, sdist in enumerate(blob_pos):
    ii = np.searchsorted(sacc, sdist); ii = min(max(ii, 1), len(c2)-1)
    f = (sdist - sacc[ii-1]) / max(seg[ii-1], 1e-9)
    c = c2[ii-1]*(1-f) + c2[ii]*f
    n_ = N2_[ii-1]*(1-f) + N2_[ii]*f; n_ /= np.linalg.norm(n_)
    t_ = T2[ii-1]*(1-f) + T2[ii]*f; t_ /= np.linalg.norm(t_)
    s_ = S2[ii-1]*(1-f) + S2[ii]*f; s_ /= np.linalg.norm(s_)
    big = rng.random() < 0.4
    down = rng.uniform(0.010, 0.014) if big else rng.uniform(0.004, 0.008)
    out = rng.uniform(0.006, 0.010)
    center = c + n_*out + s_*down + t_*rng.uniform(-0.004, 0.004)
    if big:
        r_along = rng.uniform(0.028, 0.036); r_down = rng.uniform(0.018, 0.024); r_out = rng.uniform(0.014, 0.019)
    else:
        r_along = rng.uniform(0.018, 0.025); r_down = rng.uniform(0.011, 0.015); r_out = rng.uniform(0.011, 0.015)
    vb, ib = ellipsoid_blob(center, t_, s_, n_, r_along, r_down, r_out, rings=10, segs=14)
    Vs.append(vb); Is.append(ib + off); off += len(vb)
Vfr = np.vstack(Vs).astype(np.float32); Ifr = np.vstack(Is).astype(np.uint32)
new_parts.append(dict(name='Hair_Fringe', pos=Vfr, nrm=smooth_normals(Vfr, Ifr), idx=Ifr, mat='Hair_Curls'))
report['Hair_Fringe'] = f'{nblob} blobs, {len(Vfr)} verts'

# ---------- 6. Soles_Rim: slim welt tube along sole/upper seam ----------
so = P['Soles']
loops, _ = trace_boundary(so['pos'], so['idx'])
l2 = max(loops, key=len)
c3 = so['pos'][l2]
c3 = resample(c3, 0.005, closed=True); c3 = smooth(c3, 0.008, 0.005, closed=True, passes=2); c3 = resample(c3, 0.005, closed=True)
fc = np.array([c3[:,0].mean(), 0, c3[:,2].mean()])
inn = c3 - fc; inn[:,1] = 0; inn /= (np.linalg.norm(inn, axis=1, keepdims=True) + 1e-9)
c3r = c3 - inn * 0.0035
V, I, Nn = tube(c3r, 0.0062, sides=12, closed=True)
new_parts.append(dict(name='Soles_Rim', pos=V, nrm=Nn, idx=I, mat='Soles_Rim'))
report['Soles_Rim'] = f'{len(c3r)} ring pts'

# ---------- debug curves ----------
if '--curves' in sys.argv:
    np.savez('curves.npz', collar=r0, cuff=cuff_curve, sole=c3r, fringe=c2, raw_collar=ptsN, raw_cuff=pts)

# ---------- assemble & write ----------
mats = [dict(m) for m in js['materials']]
for nm in ('Hair_Fade', 'Cloth_Fade'):
    mats.append(dict(name=nm, doubleSided=True, alphaMode='BLEND', pbrMetallicRoughness=dict(baseColorFactor=[1,1,1,1], metallicFactor=0.0, roughnessFactor=0.8)))
mats.append(dict(name='Soles_Rim', doubleSided=True, pbrMetallicRoughness=dict(baseColorFactor=[0.66,0.63,0.57,1], metallicFactor=0.0, roughnessFactor=0.7)))
mats.append(dict(name='Neck_Wall', doubleSided=True, pbrMetallicRoughness=dict(baseColorFactor=[1,1,1,1], metallicFactor=0.0, roughnessFactor=0.62)))
out_parts = []
for p in parts:
    out_parts.append(dict(name=p['name'], pos=p['pos'], nrm=p['nrm'] if p['nrm'] is not None else smooth_normals(p['pos'], p['idx']), idx=p['idx'], mat=p['name']))
out_parts.extend(new_parts)
total = write_glb(DST, out_parts, mats)
print('wrote', DST, total, 'bytes')
for k, v in report.items(): print(' ', k, v)
