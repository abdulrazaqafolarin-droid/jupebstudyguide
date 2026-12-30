import * as THREE from "three";
import {
  makeCurlGeometry,
  makeEllipsoidGeometry,
  makeParametricGeometry,
  makeTubeAlongPath,
  smoothstep,
  type Vec3,
} from "./avatar-geometry";
import type { AvatarMaterials } from "./avatar-materials";

const HEAD_TOP = 0.196;
const HEAD_BOTTOM = 0.168;
const HEAD_SCALE = 0.98;

function headT(y: number): number {
  return Math.max(-0.999, Math.min(0.999, y / (y >= 0 ? HEAD_TOP : HEAD_BOTTOM)));
}

function faceBump(x: number, y: number): number {
  const gx = (cx: number, sx: number) => Math.exp(-Math.pow((x - cx) / sx, 2));
  const gy = (cy: number, sy: number) => Math.exp(-Math.pow((y - cy) / sy, 2));
  let bump = 0;
  // Eye sockets and brow ridge.
  for (const s of [-1, 1]) bump -= 0.0072 * gx(s * 0.071, 0.036) * gy(0.031, 0.027);
  for (const s of [-1, 1]) bump += 0.0046 * gx(s * 0.064, 0.056) * gy(0.078, 0.018);
  // Cheekbones and soft apples.
  for (const s of [-1, 1]) bump += 0.0058 * gx(s * 0.088, 0.038) * gy(-0.006, 0.036);
  for (const s of [-1, 1]) bump += 0.003 * gx(s * 0.07, 0.04) * gy(-0.09, 0.032);
  // Nose: bridge, rounded tip, alar wings and nostrils.
  bump += 0.015 * gx(0, 0.016) * gy(0.022, 0.05);
  bump += 0.057 * gx(0, 0.022) * gy(-0.039, 0.021);
  for (const s of [-1, 1]) bump += 0.024 * gx(s * 0.033, 0.017) * gy(-0.05, 0.016);
  bump += 0.012 * gx(0, 0.008) * gy(-0.054, 0.007);
  for (const s of [-1, 1]) bump -= 0.008 * gx(s * 0.021, 0.009) * gy(-0.062, 0.007);
  for (const s of [-1, 1]) bump -= 0.0024 * gx(s * 0.029, 0.007) * gy(-0.057, 0.01);
  bump -= 0.0024 * gx(0, 0.019) * gy(-0.067, 0.009);
  // Philtrum, lower lip and chin.
  bump += 0.0016 * gx(0, 0.028) * gy(-0.071, 0.013);
  bump -= 0.0024 * gx(0, 0.032) * gy(-0.106, 0.01);
  bump += 0.007 * gx(0, 0.052) * gy(-0.134, 0.032);
  // Faint smile folds beside the mouth.
  for (const s of [-1, 1]) bump += 0.0035 * gx(s * 0.066, 0.013) * gy(-0.07, 0.022);
  // Temple planes.
  for (const s of [-1, 1]) bump -= 0.0022 * gx(s * 0.124, 0.02) * gy(0.05, 0.06);
  return bump;
}

function headRadiusX(t: number): number {
  const lat = Math.pow(Math.max(0, 1 - t * t), 0.3);
  const jaw = 1 - 0.14 * smoothstep(0.15, 1.0, -t);
  const cheek = 1 + 0.013 * Math.exp(-Math.pow((t + 0.18) / 0.28, 2));
  return 0.135 * lat * jaw * cheek;
}

function headFrontRadius(t: number): number {
  const lat = Math.pow(Math.max(0, 1 - t * t), 0.38);
  const underJaw = 1 - 0.06 * Math.exp(-Math.pow((t + 0.72) / 0.3, 2));
  return 0.128 * lat * underJaw;
}

function headBackRadius(t: number): number {
  return 0.148 * Math.pow(Math.max(0, 1 - t * t), 0.38);
}

function headPoint(t: number, lon: number): Vec3 {
  const y = t * (t >= 0 ? HEAD_TOP : HEAD_BOTTOM);
  const rx = headRadiusX(t);
  const cosLon = Math.cos(lon);
  const sinLon = Math.sin(lon);
  const radiusZ = cosLon >= 0 ? headFrontRadius(t) : headBackRadius(t);
  let x = rx * sinLon;
  let z = radiusZ * cosLon;
  const frontGate = smoothstep(-0.05, 0.35, cosLon);
  if (frontGate > 0) {
    const bump = faceBump(x, y) * frontGate;
    const nx = sinLon * 0.3;
    const nz = Math.max(0.25, cosLon);
    const len = Math.hypot(nx, nz);
    x += (bump * nx) / len;
    z += (bump * nz) / len;
  }
  return [x, y, z];
}

export function headFrontZ(x: number, y: number): number {
  const t = headT(y);
  const rx = Math.max(0.001, headRadiusX(t));
  const front = Math.max(0.001, headFrontRadius(t));
  const ratio = Math.max(-0.999, Math.min(0.999, x / rx));
  const cosLon = Math.sqrt(1 - ratio * ratio);
  return front * cosLon + faceBump(x, y) * Math.max(0.35, cosLon);
}

function makeHeadGeometry(): THREE.BufferGeometry {
  const cols = 132;
  const rows = 124;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const bottom = headPoint(-1, 0);
  positions.push(...bottom);
  uvs.push(0.5, 0);
  for (let r = 1; r < rows; r += 1) {
    const t = -1 + (2 * r) / rows;
    for (let c = 0; c < cols; c += 1) {
      const lon = (c / cols) * Math.PI * 2;
      const p = headPoint(t, lon);
      positions.push(...p);
      uvs.push(c / cols, r / rows);
    }
  }
  const top = headPoint(1, 0);
  const topIndex = positions.length / 3;
  positions.push(...top);
  uvs.push(0.5, 1);

  const ringStart = 1;
  for (let c = 0; c < cols; c += 1) {
    const next = (c + 1) % cols;
    indices.push(0, ringStart + next, ringStart + c);
  }
  for (let r = 0; r < rows - 2; r += 1) {
    const base = ringStart + r * cols;
    const nextBase = base + cols;
    for (let c = 0; c < cols; c += 1) {
      const next = (c + 1) % cols;
      const a = base + c;
      const b = base + next;
      const d = nextBase + c;
      const e = nextBase + next;
      indices.push(a, b, d, b, e, d);
    }
  }
  const lastRing = ringStart + (rows - 2) * cols;
  for (let c = 0; c < cols; c += 1) {
    const next = (c + 1) % cols;
    indices.push(topIndex, lastRing + c, lastRing + next);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function makeDiscGeometry(radius = 1, segments = 28): THREE.BufferGeometry {
  const positions: number[] = [0, 0, 0];
  const uvs: number[] = [0.5, 0.5];
  const indices: number[] = [];
  for (let i = 0; i < segments; i += 1) {
    const a = (i / segments) * Math.PI * 2;
    positions.push(Math.cos(a) * radius, Math.sin(a) * radius, 0);
    uvs.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
  }
  for (let i = 0; i < segments; i += 1) {
    const next = (i + 1) % segments;
    indices.push(0, 1 + i, 1 + next);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function eyeSurfaceZ(x: number, y: number, rx: number, ry: number, rz: number): number {
  const q = 1 - (x * x) / (rx * rx) - (y * y) / (ry * ry);
  return rz * Math.sqrt(Math.max(0.012, q));
}

function makeIrisCapGeometry(
  rx: number,
  ry: number,
  rz: number,
  irisRadius: number,
): THREE.BufferGeometry {
  const segments = 36;
  const rings = 5;
  const positions: number[] = [0, 0, rz + 0.0008];
  const uvs: number[] = [0.5, 0.5];
  const indices: number[] = [];
  for (let r = 1; r <= rings; r += 1) {
    const radius = (r / rings) * irisRadius;
    for (let c = 0; c < segments; c += 1) {
      const a = (c / segments) * Math.PI * 2;
      const x = Math.cos(a) * radius;
      const y = Math.sin(a) * radius;
      positions.push(x, y, eyeSurfaceZ(x, y, rx, ry, rz) + 0.001);
      uvs.push(0.5 + (x / irisRadius) * 0.5, 0.5 + (y / irisRadius) * 0.5);
    }
  }
  for (let c = 0; c < segments; c += 1) {
    const next = (c + 1) % segments;
    indices.push(0, 1 + c, 1 + next);
  }
  for (let r = 1; r < rings; r += 1) {
    const base = 1 + (r - 1) * segments;
    const nextBase = base + segments;
    for (let c = 0; c < segments; c += 1) {
      const next = (c + 1) % segments;
      indices.push(base + c, nextBase + c, base + next, base + next, nextBase + c, nextBase + next);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function lidEdgeY(u: number, rx: number, ry: number, upper: boolean): number {
  const x = u * rx * 1.06;
  const un = x / (rx * 1.06);
  if (upper) {
    return ry * (0.85 * (1 - 0.68 * un * un) + 0.02);
  }
  return ry * (-0.63 * (1 - 0.64 * un * un) - 0.012);
}

function makeLidGeometry(
  rx: number,
  ry: number,
  rz: number,
  upper: boolean,
): THREE.BufferGeometry {
  return makeParametricGeometry(28, 8, (u, v) => {
    const un = u * 2 - 1;
    const x = un * rx * 1.06;
    const edgeY = lidEdgeY(un, rx, ry, upper);
    const root = Math.sqrt(Math.max(0.0001, 1 - un * un * 0.97));
    if (upper) {
      const topY = Math.max(edgeY + 0.0004, ry * 1.02 * root);
      const y = edgeY + (topY - edgeY) * Math.pow(v, 0.9);
      const z = eyeSurfaceZ(x, y, rx * 1.03, ry * 1.03, rz) + 0.0012 + 0.0005 * v;
      return [x, y, z];
    }
    const bottomY = Math.min(edgeY - 0.0004, -ry * 1.02 * root);
    const y = bottomY + (edgeY - bottomY) * v;
    const z = eyeSurfaceZ(x, y, rx * 1.03, ry * 1.03, rz) + 0.0012 + 0.0004 * (1 - v);
    return [x, y, z];
  });
}

function makeLidRimGeometry(
  rx: number,
  ry: number,
  rz: number,
  upper: boolean,
  offset: number,
  radius: number,
): THREE.BufferGeometry {
  const path: Vec3[] = [];
  for (let i = 0; i <= 16; i += 1) {
    const un = -0.94 + (1.88 * i) / 16;
    const x = un * rx * 1.06;
    const y = lidEdgeY(un, rx, ry, upper) + (upper ? offset : -offset);
    const z = eyeSurfaceZ(x, y, rx * 1.03, ry * 1.03, rz) + 0.0028;
    path.push([x, y, z]);
  }
  return makeTubeAlongPath(path, radius, 20, 6, new THREE.Vector3(0, 1, 0));
}

export interface EyeRig {
  center: THREE.Group;
  iris: THREE.Group;
  upperLid: THREE.Group;
  lowerLid: THREE.Group;
}

export interface BrowRig {
  pivot: THREE.Group;
  baseY: number;
  baseRotationZ: number;
}

export interface MouthRig {
  group: THREE.Group;
  upperLip: THREE.Group;
  lowerLip: THREE.Group;
  interior: THREE.Mesh;
  teeth: THREE.Mesh;
  tongue: THREE.Mesh;
  crease: THREE.Mesh;
  width: number;
}

export interface HeadRig {
  root: THREE.Group;
  eyes: [EyeRig, EyeRig];
  brows: [BrowRig, BrowRig];
  mouth: MouthRig;
}

function buildEye(
  side: number,
  materials: AvatarMaterials,
  headRoot: THREE.Group,
): EyeRig {
  const rx = 0.0385;
  const ry = 0.0295;
  const rz = 0.0238;
  const ex = side * 0.0695;
  const ey = 0.03;
  const ez = 0.0925;
  const center = new THREE.Group();
  center.position.set(ex, ey, ez);
  center.rotation.z = side * 0.048;
  headRoot.add(center);

  const sclera = new THREE.Mesh(makeEllipsoidGeometry(rx, ry, rz, 30, 22), materials.eyeWhite);
  center.add(sclera);

  const iris = new THREE.Group();
  center.add(iris);
  const irisMesh = new THREE.Mesh(makeIrisCapGeometry(rx, ry, rz, 0.0285), materials.iris);
  iris.add(irisMesh);

  const glintGeo = makeDiscGeometry(1, 22);
  const mainGlint = new THREE.Mesh(glintGeo, materials.catchlight);
  mainGlint.position.set(
    -0.0125,
    0.0112,
    eyeSurfaceZ(-0.0125, 0.0112, rx, ry, rz) + 0.0018,
  );
  mainGlint.scale.set(0.005, 0.004, 1);
  iris.add(mainGlint);
  const smallGlint = new THREE.Mesh(glintGeo, materials.catchlight);
  smallGlint.position.set(
    0.0082,
    -0.0084,
    eyeSurfaceZ(0.0082, -0.0084, rx, ry, rz) + 0.0018,
  );
  smallGlint.scale.set(0.002, 0.0018, 1);
  iris.add(smallGlint);

  const upperLid = new THREE.Group();
  center.add(upperLid);
  upperLid.add(new THREE.Mesh(makeLidGeometry(rx, ry, rz, true), materials.skinPatch));
  const upperLash = new THREE.Mesh(
    makeLidRimGeometry(rx, ry, rz, true, 0, 0.0034),
    materials.lash,
  );
  upperLid.add(upperLash);
  const crease = new THREE.Mesh(
    makeLidRimGeometry(rx, ry, rz, true, 0.0105, 0.0013),
    materials.skinCrease,
  );
  upperLid.add(crease);

  const lowerLid = new THREE.Group();
  center.add(lowerLid);
  lowerLid.add(new THREE.Mesh(makeLidGeometry(rx, ry, rz, false), materials.skinPatch));
  const lowerLash = new THREE.Mesh(
    makeLidRimGeometry(rx, ry, rz, false, 0, 0.0011),
    materials.skinCrease,
  );
  lowerLid.add(lowerLash);

  return { center, iris, upperLid, lowerLid };
}

function buildBrow(
  side: number,
  materials: AvatarMaterials,
  headRoot: THREE.Group,
): BrowRig {
  const length = 0.09;
  const pivot = new THREE.Group();
  const pivotX = side * 0.069;
  const baseY = 0.094;
  const pivotZ = headFrontZ(pivotX, baseY);
  pivot.position.set(pivotX, baseY, pivotZ + 0.0015);
  const baseRotationZ = side * 0.01;
  pivot.rotation.z = baseRotationZ;
  headRoot.add(pivot);

  const geometry = makeParametricGeometry(28, 6, (u, v) => {
    const x = (u - 0.5) * length * side;
    const un = (u - 0.5) * 2; // -1 inner, +1 outer
    const taper = Math.pow(Math.max(0.001, 1 - Math.pow((u - 0.5) * 2, 2)), 0.26);
    const thickness = 0.0114 * taper * (1.05 - 0.26 * Math.max(0, un));
    const arch = 0.008 * Math.sin((1 - Math.pow(1 - u, 0.8)) * Math.PI);
    const y = arch + (v * 2 - 1) * thickness;
    const ratedX = pivotX + x;
    const ratedY = baseY + y;
    const z = headFrontZ(ratedX, ratedY) - pivotZ + 0.0032 + 0.004 * (1 - Math.pow(v * 2 - 1, 2));
    return [x, y, z];
  });
  const mesh = new THREE.Mesh(geometry, materials.brow);
  pivot.add(mesh);
  return { pivot, baseY, baseRotationZ };
}

function buildMouth(materials: AvatarMaterials, headRoot: THREE.Group): MouthRig {
  const width = 0.064;
  const mouthY = -0.084;
  const faceZ = headFrontZ(0, mouthY);
  const group = new THREE.Group();
  group.position.set(0, mouthY, faceZ + 0.003);
  headRoot.add(group);

  const localZ = (x: number, y: number) => headFrontZ(x, mouthY + y) - faceZ;
  const lineY = (x: number) => {
    const n = x / width;
    return 0.0015 + 0.0068 * n * n + 0.0065 * Math.max(0, n) * Math.max(0, n);
  };

  const makeLip = (upper: boolean) => {
    const geo = makeParametricGeometry(30, 8, (u, v) => {
      const x = (u * 2 - 1) * width;
      const nx = Math.abs(x / width);
      const taper = Math.pow(Math.max(0.001, 1 - nx * nx), 0.52);
      const thickness = (upper ? 0.0052 : 0.0128) * taper;
      const line = lineY(x);
      const vv = upper ? 1 - v : v;
      const y = upper ? line + vv * thickness : line - vv * thickness;
      const bulge =
        (upper ? 0.0003 : 0.0038) *
        Math.pow(Math.sin(vv * Math.PI), 0.85) *
        (1 - 0.2 * nx * nx);
      const z = localZ(x, y) + 0.0011 + bulge;
      return [x, y, z];
    }, undefined);
    return new THREE.Mesh(geo, upper ? materials.lipUpper : materials.lipLower);
  };
  const upperLip = new THREE.Group();
  const lowerLip = new THREE.Group();
  upperLip.add(makeLip(true));
  lowerLip.add(makeLip(false));
  group.add(upperLip, lowerLip);

  const interiorGeo = makeDiscGeometry(1, 32);
  const interior = new THREE.Mesh(interiorGeo, materials.mouthDark);
  interior.position.set(0, 0, -0.0024);
  interior.scale.set(width * 0.76, 0.0003, 1);
  group.add(interior);

  const tongue = new THREE.Mesh(interiorGeo, materials.tongue);
  tongue.position.set(0, -0.002, -0.0018);
  tongue.scale.set(width * 0.48, 0.0002, 1);
  group.add(tongue);

  const teethGeo = makeParametricGeometry(10, 2, (u, v) => [u * 2 - 1, v, 0]);
  const teeth = new THREE.Mesh(teethGeo, materials.teeth);
  teeth.position.set(0, 0.001, 0.0002);
  teeth.scale.set(width * 0.58, 0.0002, 1);
  group.add(teeth);

  const creasePath: Vec3[] = [];
  for (let i = 0; i <= 36; i += 1) {
    const u = i / 36;
    const x = (u * 2 - 1) * width * 0.98;
    const y = lineY(x);
    creasePath.push([x, y, localZ(x, y) + 0.003]);
  }
  const creaseMat = materials.mouthDark.clone();
  creaseMat.transparent = true;
  creaseMat.opacity = 0.72;
  const crease = new THREE.Mesh(
    makeTubeAlongPath(creasePath, 0.0008, 80, 6, new THREE.Vector3(0, 1, 0)),
    creaseMat,
  );
  group.add(crease);

  return { group, upperLip, lowerLip, interior, teeth, tongue, crease, width };
}

function buildEar(
  side: number,
  materials: AvatarMaterials,
  headRoot: THREE.Group,
): THREE.Group {
  const ear = new THREE.Group();
  ear.position.set(side * 0.1335, 0.008, -0.018);
  ear.rotation.y = side * 0.26;
  ear.rotation.z = side * -0.06;
  headRoot.add(ear);
  const shellGeo = makeEllipsoidGeometry(0.0225, 0.06, 0.0385, 22, 18, (p, lat) => {
    const taper = 1 - 0.18 * Math.pow(Math.abs(lat) / (Math.PI / 2), 2);
    p.x *= 0.9 + 0.1 * taper;
    p.z *= taper;
  });
  ear.add(new THREE.Mesh(shellGeo, materials.skin));
  const conchaGeo = makeEllipsoidGeometry(0.0095, 0.034, 0.022, 16, 12);
  const concha = new THREE.Mesh(conchaGeo, materials.skinEarInner);
  concha.position.set(side * 0.0185, -0.005, 0.004);
  ear.add(concha);
  const rimPath: Vec3[] = [];
  for (let i = 0; i <= 14; i += 1) {
    const a = (-0.97 + (i / 14) * 1.94) * Math.PI;
    rimPath.push([
      side * 0.022,
      Math.cos(a) * 0.047 + 0.003,
      Math.sin(a) * 0.031 + 0.002,
    ]);
  }
  const rim = new THREE.Mesh(
    makeTubeAlongPath(rimPath, 0.005, 28, 8, new THREE.Vector3(0, 0, 1)),
    materials.skin,
  );
  ear.add(rim);
  return ear;
}

function makeHairBlobGeometry(): THREE.BufferGeometry {
  const base = new THREE.Color(0x22140c);
  const mid = new THREE.Color(0x4d3420);
  const tip = new THREE.Color(0x88653f);
  return makeParametricGeometry(
    20,
    12,
    (u, v) => {
      const az = u * Math.PI * 2;
      const phi = v * Math.PI;
      const sinP = Math.sin(phi);
      const lump =
        1 +
        0.1 * Math.sin(az * 3 + phi * 2.2) +
        0.055 * Math.sin(az * 5 - 1.1 + phi) +
        0.038 * Math.sin(az * 8 + phi * 4.5) +
        0.02 * Math.sin(az * 13 - phi * 3.1);
      const y = Math.cos(phi);
      return [
        0.8 * sinP * Math.cos(az) * lump,
        0.22 + 0.68 * y,
        0.8 * sinP * Math.sin(az) * lump,
      ];
    },
    (_u, v) => {
      const c = base.clone().lerp(mid, smoothstep(1, 0.25, v) * 0.9);
      return c.lerp(tip, smoothstep(0.34, 0, v) * 0.9);
    },
  );
}

function buildHair(materials: AvatarMaterials, headRoot: THREE.Object3D): void {
  const centerY = 0.146;
  const centerZ = -0.002;
  const rx = 0.141;
  const ry = 0.13;
  const rz = 0.145;

  // Dark under-cap following the scalp, with a high clean hairline across the
  // forehead and descending at the temples toward a short fade.
  const capPoint = (theta: number, v: number): Vec3 => {
    const backness = (1 - Math.cos(theta)) / 2;
    const maxPhi = 1.48 + 0.76 * Math.pow(backness, 1.2);
    const phi = Math.max(0.001, v * maxPhi);
    const sinPhi = Math.sin(phi);
    return [
      rx * 0.97 * sinPhi * Math.sin(theta),
      centerY + ry * 0.97 * Math.cos(phi),
      centerZ + rz * 0.97 * sinPhi * Math.cos(theta),
    ];
  };
  const capColors = [new THREE.Color(0x241710), new THREE.Color(0x46301f)];
  const capGeo = makeParametricGeometry(64, 24, (u, v) => capPoint(u * Math.PI * 2, v), (_u, v) => {
    return capColors[0].clone().lerp(capColors[1], smoothstep(0.1, 0.9, v));
  });
  headRoot.add(new THREE.Mesh(capGeo, materials.hairCap));

  // Short tapered fade on the sides and back below the hairline.
  const fadeStart = 1.08;
  const fadeEnd = Math.PI * 2 - 1.08;
  const skinTone = new THREE.Color(0xb1775a);
  const stubble = new THREE.Color(0x4b3425);
  const fadeGeo = makeParametricGeometry(58, 9, (u, v) => {
    const theta = fadeStart + (fadeEnd - fadeStart) * u;
    const backness = smoothstep(0.2, 0.9, (1 - Math.cos(theta)) / 2);
    const bottomY = 0.008 + backness * 0.006;
    const topY = 0.128 + 0.014 * Math.abs(Math.sin(theta));
    const y = bottomY + (topY - bottomY) * v;
    const p = headPoint(headT(y), theta);
    const len = Math.hypot(p[0], p[2]) || 1;
    const bulge = 0.0006;
    return [p[0] + (p[0] / len) * bulge, p[1], p[2] + (p[2] / len) * bulge];
  }, (_u, v) => skinTone.clone().lerp(stubble, smoothstep(0.35, 0.95, v) * 0.88));
  headRoot.add(new THREE.Mesh(fadeGeo, materials.hairCap));

  // Crown of rounded pom-pom curls arranged in tiers from the crown down to
  // the hairline, each carrying a sculpted spiral coil on its outer face.
  const blobGeo = makeHairBlobGeometry();
  const ridgeGeos = [0, 1, 2, 3].map((v) => makeCurlGeometry(v));
  const blobBuckets: THREE.Matrix4[][] = [[], [], [], []];
  const ridgeBuckets: THREE.Matrix4[][] = [[], [], [], []];
  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const scalpCenter = new THREE.Vector3(0, centerY - 0.005, centerZ);
  const tiers: Array<{
    phi: number;
    count: number;
    radius: number;
    phase: number;
    jitter: number;
    yFilter?: (y: number, frontness: number, backness: number) => boolean;
  }> = [
    { phi: 0.12, count: 1, radius: 0.047, phase: 0.3, jitter: 0 },
    { phi: 0.4, count: 5, radius: 0.046, phase: 0.5, jitter: 0.04 },
    { phi: 0.74, count: 8, radius: 0.047, phase: 0.2, jitter: 0.055 },
    { phi: 1.05, count: 11, radius: 0.046, phase: 0.55, jitter: 0.06 },
    {
      phi: 1.3,
      count: 14,
      radius: 0.045,
      phase: 0.1,
      jitter: 0.055,
      yFilter: (y, frontness) => y > 0.158 + 0.014 * frontness,
    },
    {
      phi: 1.58,
      count: 14,
      radius: 0.043,
      phase: 0.38,
      jitter: 0.05,
      yFilter: (_y, frontness, backness) => frontness < 0.24 && backness > 0.14,
    },
    {
      phi: 1.84,
      count: 12,
      radius: 0.04,
      phase: 0.15,
      jitter: 0.05,
      yFilter: (_y, frontness, backness) => backness > 0.5 && frontness < 0.05,
    },
  ];
  let blobIndex = 0;
  for (const tier of tiers) {
    for (let k = 0; k < tier.count; k += 1) {
      const seed = tier.phi * 17.3 + k * 7.1;
      const phi = Math.max(
        0.03,
        tier.phi + Math.sin(seed * 2.3) * tier.jitter + (tier.count > 1 ? Math.cos(seed) * tier.jitter * 0.5 : 0),
      );
      const theta = tier.phase + (k / tier.count) * Math.PI * 2 + Math.sin(seed * 1.7) * (tier.count > 1 ? 0.1 : 0);
      const sinPhi = Math.sin(phi);
      const point = new THREE.Vector3(
        rx * 0.96 * sinPhi * Math.sin(theta),
        centerY + ry * 0.96 * Math.cos(phi),
        centerZ + rz * 0.96 * sinPhi * Math.cos(theta),
      );
      const frontness = Math.max(0, point.z / rz);
      const backness = Math.max(0, -point.z / rz);
      if (tier.yFilter && !tier.yFilter(point.y, frontness, backness)) continue;
      const normal = new THREE.Vector3().copy(point).sub(scalpCenter).normalize();
      const quat = new THREE.Quaternion().setFromUnitVectors(up, normal);
      const twist = new THREE.Quaternion().setFromAxisAngle(up, (blobIndex % 13) * 0.57 + theta * 0.4);
      quat.multiply(twist);
      const radius = tier.radius * (0.88 + 0.2 * (0.5 + 0.5 * Math.sin(seed * 3.7)));
      dummy.position.copy(point);
      dummy.quaternion.copy(quat);
      dummy.scale.set(radius * 1.02, radius * 0.94, radius * 1.02);
      dummy.updateMatrix();
      const bucket = blobIndex % 4;
      blobBuckets[bucket].push(dummy.matrix.clone());
      ridgeBuckets[bucket].push(dummy.matrix.clone());
      blobIndex += 1;
    }
  }
  blobBuckets.forEach((matrices, index) => {
    if (matrices.length === 0) return;
    const blobs = new THREE.InstancedMesh(blobGeo, materials.curl, matrices.length);
    matrices.forEach((matrix, i) => {
      blobs.setMatrixAt(i, matrix);
      const tint = 0.94 + ((i * 5 + index) % 5) * 0.018;
      blobs.setColorAt(i, new THREE.Color(tint, tint * 0.97, tint * 0.93));
    });
    blobs.instanceMatrix.needsUpdate = true;
    if (blobs.instanceColor) blobs.instanceColor.needsUpdate = true;
    headRoot.add(blobs);

    const ridges = new THREE.InstancedMesh(ridgeGeos[index], materials.curl, matrices.length);
    matrices.forEach((matrix, i) => {
      ridges.setMatrixAt(i, matrix);
      const tint = 0.96 + ((i * 7) % 5) * 0.014;
      ridges.setColorAt(i, new THREE.Color(tint, tint * 0.97, tint * 0.93));
    });
    ridges.instanceMatrix.needsUpdate = true;
    if (ridges.instanceColor) ridges.instanceColor.needsUpdate = true;
    headRoot.add(ridges);
  });
}

export function buildHead(materials: AvatarMaterials): HeadRig {
  const root = new THREE.Group();
  root.name = "rutex-head";
  root.scale.setScalar(HEAD_SCALE);

  const headMesh = new THREE.Mesh(makeHeadGeometry(), materials.skin);
  root.add(headMesh);
  buildEar(-1, materials, root);
  buildEar(1, materials, root);
  buildHair(materials, root);

  const eyeL = buildEye(-1, materials, root);
  const eyeR = buildEye(1, materials, root);
  const browL = buildBrow(-1, materials, root);
  const browR = buildBrow(1, materials, root);
  const mouth = buildMouth(materials, root);

  return { root, eyes: [eyeL, eyeR], brows: [browL, browR], mouth };
}
