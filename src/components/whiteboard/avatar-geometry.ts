import * as THREE from "three";

export type Vec3 = [number, number, number];

export interface CurveSweepOptions {
  radialSegments?: number;
  initialAxis?: THREE.Vector3;
  capStart?: boolean;
  capEnd?: boolean;
  colorAt?: (u: number, ring: number) => THREE.Color;
}

function smoothHermite(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * Sample a scalar profile bound to ascending y keys with Catmull-Rom style
 * tangents. Radii stay smooth across stations so lofted garments have no
 * faceted bands where the profile changes.
 */
export function createProfile(keys: ReadonlyArray<readonly [number, number]>) {
  const values = [...keys].sort((a, b) => a[0] - b[0]);
  const slopes = values.map((point, index) => {
    const prev = values[Math.max(0, index - 1)];
    const next = values[Math.min(values.length - 1, index + 1)];
    const dx = next[0] - prev[0];
    return dx === 0 ? 0 : (next[1] - prev[1]) / dx;
  });
  return (y: number): number => {
    if (y <= values[0][0]) return values[0][1];
    const last = values[values.length - 1];
    if (y >= last[0]) return last[1];
    let lo = 0;
    let hi = values.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (values[mid][0] <= y) lo = mid;
      else hi = mid;
    }
    const p0 = values[lo];
    const p1 = values[hi];
    const span = p1[0] - p0[0];
    const t = span === 0 ? 0 : (y - p0[0]) / span;
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    return h00 * p0[1] + h10 * span * slopes[lo] + h01 * p1[1] + h11 * span * slopes[hi];
  };
}

export function sampleCatmullRom(points: ReadonlyArray<Vec3>, samples: number): THREE.Vector3[] {
  const curve = new THREE.CatmullRomCurve3(
    points.map((point) => new THREE.Vector3(...point)),
    false,
    "centripetal",
  );
  return curve.getPoints(Math.max(2, samples));
}

/**
 * Sweep an elliptical section along a path using parallel-transport frames.
 * Used for sleeves, trouser legs, drawstrings, laces, seams, curls and hood
 * rolls, so limbs and trims are continuous swept surfaces rather than stacked
 * primitives.
 */
export function makeSweepGeometry(
  points: ReadonlyArray<THREE.Vector3>,
  radiusA: ReadonlyArray<number>,
  radiusB: ReadonlyArray<number>,
  options: CurveSweepOptions = {},
): THREE.BufferGeometry {
  const count = points.length;
  const radial = Math.max(6, options.radialSegments ?? 16);
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i < count; i += 1) {
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(count - 1, i + 1)];
    const tangent = next.clone().sub(prev);
    if (tangent.lengthSq() < 1e-10) tangent.set(0, -1, 0);
    tangents.push(tangent.normalize());
  }

  const axisA = options.initialAxis?.clone() ?? new THREE.Vector3(1, 0, 0);
  axisA.addScaledVector(tangents[0], -axisA.dot(tangents[0]));
  if (axisA.lengthSq() < 1e-6) {
    axisA.set(0, 0, 1).addScaledVector(tangents[0], -tangents[0].z);
    if (axisA.lengthSq() < 1e-6) axisA.set(0, 1, 0);
  }
  axisA.normalize();
  const axisB = new THREE.Vector3().crossVectors(tangents[0], axisA).normalize();
  const twist = new THREE.Quaternion();
  const ringLengths: number[] = [0];
  for (let i = 1; i < count; i += 1) {
    ringLengths.push(ringLengths[i - 1] + points[i].distanceTo(points[i - 1]));
  }
  const totalLength = Math.max(1e-6, ringLengths[count - 1]);

  for (let i = 0; i < count; i += 1) {
    if (i > 0) {
      twist.setFromUnitVectors(tangents[i - 1], tangents[i]);
      axisA.applyQuaternion(twist).normalize();
    }
    const axisC = new THREE.Vector3().crossVectors(tangents[i], axisA).normalize();
    axisB.copy(axisC);
    const v = ringLengths[i] / totalLength;
    for (let j = 0; j < radial; j += 1) {
      const theta = (j / radial) * Math.PI * 2;
      const ca = Math.cos(theta) * Math.max(0.0004, radiusA[i] ?? radiusA[radiusA.length - 1] ?? 0.01);
      const cb = Math.sin(theta) * Math.max(0.0004, radiusB[i] ?? radiusB[radiusB.length - 1] ?? 0.01);
      const p = points[i];
      positions.push(
        p.x + axisA.x * ca + axisB.x * cb,
        p.y + axisA.y * ca + axisB.y * cb,
        p.z + axisA.z * ca + axisB.z * cb,
      );
      uvs.push(j / radial, v);
      if (options.colorAt) {
        const color = options.colorAt(v, i);
        colors.push(color.r, color.g, color.b);
      }
    }
  }

  for (let i = 0; i < count - 1; i += 1) {
    for (let j = 0; j < radial; j += 1) {
      const next = (j + 1) % radial;
      const a = i * radial + j;
      const b = i * radial + next;
      const c = (i + 1) * radial + j;
      const d = (i + 1) * radial + next;
      indices.push(a, b, c, b, d, c);
    }
  }

  const addCap = (ringIndex: number, outward: boolean) => {
    const center = points[ringIndex].clone().addScaledVector(
      tangents[ringIndex],
      outward ? 0.0001 : -0.0001,
    );
    const centerIndex = positions.length / 3;
    positions.push(center.x, center.y, center.z);
    uvs.push(0.5, outward ? 1 : 0);
    if (options.colorAt) {
      const color = options.colorAt(outward ? 1 : 0, ringIndex);
      colors.push(color.r, color.g, color.b);
    }
    for (let j = 0; j < radial; j += 1) {
      const next = (j + 1) % radial;
      const a = ringIndex * radial + j;
      const b = ringIndex * radial + next;
      if (outward) indices.push(centerIndex, a, b);
      else indices.push(centerIndex, b, a);
    }
  };
  if (options.capStart !== false) addCap(0, false);
  if (options.capEnd !== false) addCap(count - 1, true);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  if (options.colorAt) {
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  }
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export interface LoftStation {
  y: number;
  rx: number;
  rzFront: number;
  rzBack: number;
  zCenter?: number;
}

export interface LoftOptions {
  radialSegments?: number;
  ySegments?: number;
  capBottom?: boolean;
  capTop?: boolean;
  deform?: (theta: number, y: number, x: number, z: number) => [number, number];
  radialScale?: (theta: number, y: number) => number;
}

function makeLoftInterpolators(stations: ReadonlyArray<LoftStation>) {
  const sorted = [...stations].sort((a, b) => a.y - b.y);
  return {
    sorted,
    rx: createProfile(sorted.map((s) => [s.y, s.rx] as const)),
    rzFront: createProfile(sorted.map((s) => [s.y, s.rzFront] as const)),
    rzBack: createProfile(sorted.map((s) => [s.y, s.rzBack] as const)),
    zCenter: createProfile(sorted.map((s) => [s.y, s.zCenter ?? 0] as const)),
  };
}

export function torsoSection(
  stations: ReadonlyArray<LoftStation>,
  x: number,
  y: number,
  front = true,
): number {
  const interp = makeLoftInterpolators(stations);
  const rx = Math.max(0.001, interp.rx(y));
  const rz = Math.max(0.001, front ? interp.rzFront(y) : interp.rzBack(y));
  const clamped = Math.max(-0.999, Math.min(0.999, x / rx));
  return interp.zCenter(y) + (front ? 1 : -1) * rz * Math.sqrt(1 - clamped * clamped);
}

export function torsoHalfWidth(stations: ReadonlyArray<LoftStation>, y: number): number {
  return Math.max(0.001, makeLoftInterpolators(stations).rx(y));
}

/**
 * Loft horizontal super-elliptical rings from bottom to top. Front is +Z,
 * back is -Z, x runs left/right. A single closed surface means no seams or
 * blocks at the torso, pelvis or hood.
 */
export function makeLoftGeometry(
  stations: ReadonlyArray<LoftStation>,
  options: LoftOptions = {},
): THREE.BufferGeometry {
  const interp = makeLoftInterpolators(stations);
  const radial = Math.max(10, options.radialSegments ?? 36);
  const rings = Math.max(2, options.ySegments ?? 28);
  const minY = interp.sorted[0].y;
  const maxY = interp.sorted[interp.sorted.length - 1].y;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r <= rings; r += 1) {
    const t = r / rings;
    const y = minY + (maxY - minY) * t;
    const rx = Math.max(0.001, interp.rx(y));
    const rzF = Math.max(0.001, interp.rzFront(y));
    const rzB = Math.max(0.001, interp.rzBack(y));
    const zc = interp.zCenter(y);
    for (let j = 0; j < radial; j += 1) {
      const theta = (j / radial) * Math.PI * 2;
      const scale = options.radialScale?.(theta, y) ?? 1;
      const sin = Math.sin(theta);
      const cos = Math.cos(theta);
      let x = sin * rx * scale;
      let z = zc + (cos >= 0 ? rzF : rzB) * cos * scale;
      if (options.deform) [x, z] = options.deform(theta, y, x, z);
      positions.push(x, y, z);
      uvs.push(j / radial, t);
    }
  }

  for (let r = 0; r < rings; r += 1) {
    for (let j = 0; j < radial; j += 1) {
      const next = (j + 1) % radial;
      const a = r * radial + j;
      const b = r * radial + next;
      const c = (r + 1) * radial + j;
      const d = (r + 1) * radial + next;
      indices.push(a, b, c, b, d, c);
    }
  }

  const addCap = (ring: number, bottom: boolean) => {
    const y = bottom ? minY : maxY;
    const centerIndex = positions.length / 3;
    positions.push(0, y, interp.zCenter(y));
    uvs.push(0.5, bottom ? 0 : 1);
    for (let j = 0; j < radial; j += 1) {
      const next = (j + 1) % radial;
      const a = ring * radial + j;
      const b = ring * radial + next;
      if (bottom) indices.push(centerIndex, b, a);
      else indices.push(centerIndex, a, b);
    }
  };
  if (options.capBottom) addCap(0, true);
  if (options.capTop) addCap(rings, false);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** A smooth parametric grid surface with finite-difference free normals. */
export function makeParametricGeometry(
  cols: number,
  rows: number,
  fn: (u: number, v: number) => Vec3,
  colorFn?: (u: number, v: number) => THREE.Color,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (let r = 0; r <= rows; r += 1) {
    const v = r / rows;
    for (let c = 0; c <= cols; c += 1) {
      const u = c / cols;
      const p = fn(u, v);
      positions.push(p[0], p[1], p[2]);
      uvs.push(u, v);
      if (colorFn) {
        const color = colorFn(u, v);
        colors.push(color.r, color.g, color.b);
      }
    }
  }
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const a = r * (cols + 1) + c;
      const b = a + 1;
      const d = a + cols + 1;
      const e = d + 1;
      indices.push(a, b, d, b, e, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  if (colorFn) geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Custom UV-ellipsoid so no part relies on THREE.SphereGeometry primitives. */
export function makeEllipsoidGeometry(
  rx: number,
  ry: number,
  rz: number,
  widthSegments = 24,
  heightSegments = 16,
  deform?: (p: THREE.Vector3, latitude: number, longitude: number) => void,
): THREE.BufferGeometry {
  const cols = Math.max(6, widthSegments);
  const rows = Math.max(4, heightSegments);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const push = (p: THREE.Vector3, u: number, v: number) => {
    positions.push(p.x, p.y, p.z);
    uvs.push(u, v);
  };
  for (let r = 0; r <= rows; r += 1) {
    const lat = -Math.PI / 2 + (r / rows) * Math.PI;
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);
    for (let c = 0; c < cols; c += 1) {
      const lon = (c / cols) * Math.PI * 2;
      const p = new THREE.Vector3(
        rx * cosLat * Math.sin(lon),
        ry * sinLat,
        rz * cosLat * Math.cos(lon),
      );
      deform?.(p, lat, lon);
      push(p, c / cols, r / rows);
    }
  }
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const next = (c + 1) % cols;
      const a = r * cols + c;
      const b = r * cols + next;
      const d = (r + 1) * cols + c;
      const e = (r + 1) * cols + next;
      // Skip the degenerate triangles at the polar rows.
      if (r > 0) indices.push(a, b, d);
      if (r < rows - 1) indices.push(b, e, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export function makeRibbedBandGeometry(
  stations: ReadonlyArray<LoftStation>,
  options: LoftOptions & { ribs?: number; ribDepth?: number } = {},
): THREE.BufferGeometry {
  const ribs = options.ribs ?? 42;
  const depth = options.ribDepth ?? 0.018;
  return makeLoftGeometry(stations, {
    ...options,
    radialSegments: options.radialSegments ?? ribs * 4,
    radialScale: (theta, y) =>
      (options.radialScale?.(theta, y) ?? 1) * (1 + depth * Math.cos(theta * ribs)),
  });
}

/** Spiral strand ridge sculpted over the solid coil bun of a hair curl. */
export function makeCurlGeometry(variant = 0): THREE.BufferGeometry {
  const turns = 1.12 + (variant % 4) * 0.1;
  const direction = variant % 2 === 0 ? 1 : -1;
  const points: Vec3[] = [];
  const count = 28;
  for (let i = 0; i <= count; i += 1) {
    const t = i / count;
    const angle = direction * (t * turns * Math.PI * 2 + variant * 0.9);
    const radius = 0.05 + 0.52 * Math.pow(t, 0.86);
    const dome = 0.24 + 0.68 * Math.sqrt(Math.max(0, 1 - Math.pow(radius / 0.8, 2)));
    const y = dome + (variant % 3) * 0.012;
    points.push([Math.cos(angle) * radius, y, Math.sin(angle) * radius]);
  }
  const sampled = sampleCatmullRom(points, 40);
  const radii = sampled.map((_, i) => {
    const t = i / (sampled.length - 1);
    const taper = 0.62 + 0.42 * Math.sin(Math.PI * Math.min(1, Math.max(0, t * 0.88 + 0.07)));
    return 0.074 * taper;
  });
  const root = new THREE.Color(0x2e1d12);
  const mid = new THREE.Color(0x5a3d26);
  const tip = new THREE.Color(0x8d6843);
  return makeSweepGeometry(sampled, radii, radii, {
    radialSegments: 7,
    initialAxis: new THREE.Vector3(0, 1, 0),
    colorAt: (u) => {
      const c = root.clone().lerp(mid, smoothHermite(Math.min(1, u * 1.5)));
      return c.lerp(tip, smoothHermite(Math.max(0, (u - 0.34) / 0.66)) * 0.95);
    },
  });
}

export function makeTubeAlongPath(
  path: ReadonlyArray<Vec3>,
  radius: number | ReadonlyArray<number>,
  samples = 28,
  radialSegments = 8,
  initialAxis?: THREE.Vector3,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(
    path.map((p) => new THREE.Vector3(...p)),
    false,
    "centripetal",
  );
  const pts = curve.getPoints(samples);
  const radii = pts.map((_, i) => {
    if (typeof radius === "number") return radius;
    const t = i / (pts.length - 1);
    const idx = t * (radius.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.min(radius.length - 1, lo + 1);
    return radius[lo] + (radius[hi] - radius[lo]) * (idx - lo);
  });
  return makeSweepGeometry(pts, radii, radii, {
    radialSegments,
    initialAxis,
  });
}

/** Elliptical footprint extrusion for thick sneaker soles. */
export function makeFootprintGeometry(
  lengthBack: number,
  lengthFront: number,
  halfWidth: number,
  bottom: number,
  top: number,
  options: { segments?: number; bevel?: number; topScale?: number; bottomScale?: number } = {},
): THREE.BufferGeometry {
  const radial = options.segments ?? 40;
  const bevel = options.bevel ?? 0.012;
  const layers: Array<{ y: number; scale: number }> = [
    { y: bottom, scale: options.bottomScale ?? 0.9 },
    { y: bottom + bevel, scale: 1 },
    { y: top - bevel, scale: 1 },
    { y: top, scale: options.topScale ?? 0.93 },
  ];
  const centerZ = (lengthFront - lengthBack) * 0.5;
  const halfLength = (lengthFront + lengthBack) * 0.5;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let l = 0; l < layers.length; l += 1) {
    const layer = layers[l];
    for (let j = 0; j < radial; j += 1) {
      const theta = (j / radial) * Math.PI * 2;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      const superCos = Math.sign(cos) * Math.pow(Math.abs(cos), 0.82);
      const superSin = Math.sign(sin) * Math.pow(Math.abs(sin), 0.82);
      const zRaw = centerZ + superCos * halfLength;
      const tZ = (zRaw - (centerZ - halfLength)) / (halfLength * 2);
      const widthShape = halfWidth * (1.05 - 0.18 * tZ + 0.09 * Math.sin(tZ * Math.PI));
      const x = superSin * widthShape * layer.scale;
      const z = centerZ + (zRaw - centerZ) * layer.scale;
      positions.push(x, layer.y, z);
      uvs.push(j / radial, l / (layers.length - 1));
    }
  }
  for (let l = 0; l < layers.length - 1; l += 1) {
    for (let j = 0; j < radial; j += 1) {
      const next = (j + 1) % radial;
      const a = l * radial + j;
      const b = l * radial + next;
      const c = (l + 1) * radial + j;
      const d = (l + 1) * radial + next;
      indices.push(a, b, c, b, d, c);
    }
  }
  const addCap = (layerIndex: number, bottomCap: boolean) => {
    const layer = layers[layerIndex];
    const centerIndex = positions.length / 3;
    positions.push(0, layer.y, centerZ);
    uvs.push(0.5, bottomCap ? 0 : 1);
    for (let j = 0; j < radial; j += 1) {
      const next = (j + 1) % radial;
      const a = layerIndex * radial + j;
      const b = layerIndex * radial + next;
      if (bottomCap) indices.push(centerIndex, b, a);
      else indices.push(centerIndex, a, b);
    }
  };
  addCap(0, true);
  addCap(layers.length - 1, false);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export function addSkinWeights(
  geometry: THREE.BufferGeometry,
  weightFn: (position: THREE.Vector3) => [number, number, number],
): void {
  const position = geometry.getAttribute("position");
  const indices = new Uint16Array(position.count * 4);
  const weights = new Float32Array(position.count * 4);
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    p.fromBufferAttribute(position, i);
    const [w0, w1, w2] = weightFn(p);
    const total = Math.max(1e-6, w0 + w1 + w2);
    indices[i * 4] = 0;
    indices[i * 4 + 1] = 1;
    indices[i * 4 + 2] = 2;
    indices[i * 4 + 3] = 0;
    weights[i * 4] = w0 / total;
    weights[i * 4 + 1] = w1 / total;
    weights[i * 4 + 2] = w2 / total;
    weights[i * 4 + 3] = 0;
  }
  geometry.setAttribute("skinIndex", new THREE.BufferAttribute(indices, 4));
  geometry.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4));
}

export function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function translateGeometryY(geometry: THREE.BufferGeometry, dy: number): THREE.BufferGeometry {
  geometry.translate(0, dy, 0);
  return geometry;
}
