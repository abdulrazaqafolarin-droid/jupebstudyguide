import numpy as np

def resample(pts, spacing, closed=False):
    pts = np.asarray(pts, float)
    P = np.vstack([pts, pts[:1]]) if closed else pts
    seg = np.linalg.norm(np.diff(P, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    L = s[-1]
    n = max(3, int(round(L / spacing)))
    t = np.linspace(0, L, n, endpoint=not closed)
    out = np.stack([np.interp(t, s, P[:, k]) for k in range(3)], axis=1)
    return out

def smooth(pts, sigma, spacing=0.004, closed=False, passes=1):
    pts = np.asarray(pts, float)
    k = int(max(1, round(sigma / spacing)))
    if k < 1: return pts
    x = np.arange(-3*k, 3*k+1)
    w = np.exp(-0.5*(x/k)**2); w /= w.sum()
    out = pts.copy()
    for _ in range(passes):
        if closed:
            ext = np.vstack([out[-3*k:], out, out[:3*k]])
            res = np.stack([np.convolve(ext[:,c], w, mode='same') for c in range(3)], axis=1)
            out = res[3*k:-3*k]
        else:
            pad = np.vstack([np.repeat(out[:1], 3*k, 0), out, np.repeat(out[-1:], 3*k, 0)])
            res = np.stack([np.convolve(pad[:,c], w, mode='same') for c in range(3)], axis=1)
            out = res[3*k:-3*k]
    return out

def tube(points, radius, sides=16, closed=True, radii=None):
    """Generate a tube mesh along ordered points."""
    P = np.asarray(points, float); N = len(P)
    T = np.zeros_like(P)
    for i in range(N):
        if closed:
            a, b = P[(i-1) % N], P[(i+1) % N]
        else:
            a, b = P[max(i-1,0)], P[min(i+1,N-1)]
        t = b - a; T[i] = t / (np.linalg.norm(t) + 1e-12)
    ref = np.array([0,0,1.0]) if abs(T[0,2]) < 0.9 else np.array([1.0,0,0])
    n = np.cross(T[0], ref); n /= np.linalg.norm(n)
    frames_n = [n]; frames_b = [np.cross(T[0], n)]
    for i in range(1, N):
        nprev = frames_n[-1]
        n = nprev - T[i] * np.dot(nprev, T[i])
        ln = np.linalg.norm(n)
        n = n / ln if ln > 1e-6 else nprev
        frames_n.append(n); frames_b.append(np.cross(T[i], n))
    frames_n = np.array(frames_n); frames_b = np.array(frames_b)
    if radii is None: radii = np.full(N, radius)
    V = []; cols = []
    ang = np.linspace(0, 2*np.pi, sides, endpoint=False)
    for i in range(N):
        r = radii[i]
        ring = P[i] + r*(np.cos(ang)[:,None]*frames_n[i] + np.sin(ang)[:,None]*frames_b[i])
        V.append(ring)
        cols.append(np.cos(ang)[:,None]*frames_n[i] + np.sin(ang)[:,None]*frames_b[i])
    V = np.vstack(V).astype(np.float32); cols = np.vstack(cols).astype(np.float32)
    idx = []
    rows = N if closed else N-1
    for i in range(rows):
        i2 = (i+1) % N
        for j in range(sides):
            j2 = (j+1) % sides
            a, b, c, d = i*sides+j, i2*sides+j, i2*sides+j2, i*sides+j2
            idx += [a, b, c, a, c, d]
    return V, np.array(idx, np.uint32), cols

def smooth_normals(V, idx):
    V = np.asarray(V, float)
    Nn = np.zeros_like(V)
    tri = np.asarray(idx).reshape(-1,3)
    fn = np.cross(V[tri[:,1]]-V[tri[:,0]], V[tri[:,2]]-V[tri[:,0]])
    for k in range(3):
        np.add.at(Nn, tri[:,k], fn)
    ln = np.linalg.norm(Nn, axis=1); ln[ln==0] = 1
    return (Nn / ln[:,None]).astype(np.float32)

def convex_hull_2d(pts):
    pts = sorted(set((round(float(x),6), round(float(y),6)) for x,y in pts))
    if len(pts) <= 2: return np.array(pts)
    def cross(o,a,b): return (a[0]-o[0])*(b[1]-o[1]) - (a[1]-o[1])*(b[0]-o[0])
    lower = []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0: lower.pop()
        lower.append(p)
    upper = []
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0: upper.pop()
        upper.append(p)
    return np.array(lower[:-1] + upper[:-1])

def ribbon(center, nrm, sdir, a_vals, offsets, rgba_rows, closed=False):
    """center/nrm/sdir: (N,3). a_vals: (R,), offsets: (R,), rgba_rows: (R,4)."""
    N = len(center); R = len(a_vals)
    V = np.zeros((N*R, 3), np.float32); C = np.zeros((N*R, 4), np.float32); Nn = np.zeros((N*R,3), np.float32)
    for i in range(N):
        for j in range(R):
            V[i*R+j] = center[i] + sdir[i]*a_vals[j] + nrm[i]*offsets[j]
            Nn[i*R+j] = nrm[i]
            C[i*R+j] = rgba_rows[j]
    idx = []
    rows = N if closed else N-1
    for i in range(rows):
        i2 = (i+1) % N
        for j in range(R-1):
            a, b, c, d = i*R+j, i2*R+j, i2*R+j+1, i*R+j+1
            idx += [a, b, c, a, c, d]
    return V, np.array(idx, np.uint32), Nn, C

def resample_n(pts, nrms, spacing, closed=False):
    P = np.vstack([pts, pts[:1]]) if closed else pts
    Nn = np.vstack([nrms, nrms[:1]]) if closed else nrms
    seg = np.linalg.norm(np.diff(P, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)]); L = s[-1]
    n = max(3, int(round(L / spacing)))
    t = np.linspace(0, L, n, endpoint=not closed)
    out = np.stack([np.interp(t, s, P[:, k]) for k in range(3)], axis=1)
    outn = np.stack([np.interp(t, s, Nn[:, k]) for k in range(3)], axis=1)
    outn /= (np.linalg.norm(outn, axis=1, keepdims=True) + 1e-12)
    return out, outn

def ellipsoid_blob(center, ax, ay, az, rx, ry, rz, rings=10, segs=14):
    """Ellipsoid with semi-axes rx along ax, ry along ay, rz along az (az made orthogonal)."""
    ax = np.asarray(ax, float); ax = ax/np.linalg.norm(ax)
    ay = np.asarray(ay, float); ay = ay - ax*np.dot(ay,ax); ay /= np.linalg.norm(ay)
    az = np.cross(ax, ay)
    V = []
    for i in range(rings+1):
        phi = np.pi * i / rings
        y = np.cos(phi); rr = np.sin(phi)
        for j in range(segs):
            th = 2*np.pi*j/segs
            x = rr*np.cos(th); z = rr*np.sin(th)
            V.append(center + ax*(rx*x) + ay*(ry*y) + az*(rz*z))
    V = np.array(V, np.float64)
    idx = []
    for i in range(rings):
        for j in range(segs):
            j2 = (j+1) % segs
            a, b, c, d = i*segs+j, (i+1)*segs+j, (i+1)*segs+j2, i*segs+j2
            if i > 0: idx += [a, b, c]
            if i < rings-1: idx += [a, c, d]
    return V.astype(np.float32), np.array(idx, np.uint32)
