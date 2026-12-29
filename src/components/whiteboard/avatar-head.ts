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
const HEAD_BOTTOM = 0.182;
const HEAD_PIVOT_Y = 1.68;

function headT(y: number): number {
  return Math.max(-0.999, Math.min(0.999, y / (y >= 0 ? HEAD_TOP : HEAD_BOTTOM)));
}

function faceBump(x: number, y: number): number {
  const gx = (cx: number, sx: number) => Math.exp(-Math.pow((x - cx) / sx, 2));
  const gy = (cy: number, sy: number) => Math.exp(-Math.pow((y - cy) / sy, 2));
  let bump = 0;
  for (const s of [-1, 1]) bump -= 0.0065 * gx(s * 0.06, 0.033) * gy(0.012, 0.027);
  for (const s of [-1, 1]) bump += 0.0045 * gx(s * 0.058, 0.055) * gy(0.064, 0.019);
  for (const s of [-1, 1]) bump += 0.0065 * gx(s * 0.083, 0.045) * gy(-0.03, 0.04);
  bump += 0.011 * gx(0, 0.021) * gy(0.008, 0.045);
  bump += 0.034 * gx(0, 0.03) * gy(-0.058, 0.024);
  for (const s of [-1, 1]) bump += 0.014 * gx(s * 0.028, 0.018) * gy(-0.07, 0.017);
  for (const s of [-1, 1]) bump -= 0.0042 * gx(s * 0.019, 0.01) * gy(-0.083, 0.008);
  bump += 0.003 * gx(0, 0.05) * gy(-0.101, 0.026);
  bump += 0.0055 * gx(0, 0.042) * gy(-0.155, 0.03);
  for (const s of [-1, 1]) bump -= 0.003 * gx(s * 0.138, 0.028) * gy(0.07, 0.04);
  return bump;
}

function headRadiusX(t: number): number {
  const lat = Math.pow(Math.max(0, 1 - t * t), 0.37);
  const jaw = 1 - 0.075 * smoothstep(0.12, 0.97, -t);
  const cheek = 1 + 0.05 * Math.exp(-Math.pow((t + 0.3) / 0.25, 2));
  return 0.161 * lat * jaw * cheek;
}

function headFrontRadius(t: number): number {
  const lat = Math.pow(Math.max(0, 1 - t * t), 0.36);
  return 0.141 * lat * (1 - 0.03 * Math.exp(-Math.pow((t + 0.75) / 0.25, 2)));
}

function headBackRadius(t: number): number {
  return 0.159 * Math.pow(Math.max(0, 1 - t * t), 0.37);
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
  const cols = 128;
  const rows = 118;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  // Bottom chin pole.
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
  const segments = 32;
  const rings = 4;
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
    return ry * (0.64 * (1 - 0.72 * un * un) + 0.02);
  }
  return ry * (-0.6 * (1 - 0.62 * un * un) - 0.015);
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
    // Outer rim follows the sclera contour so the lid tapers into the socket
    // instead of leaving a rectangular patch edge on the face.
    const root = Math.sqrt(Math.max(0.0001, 1 - un * un * 0.97));
    if (upper) {
      const topY = Math.max(edgeY + 0.0004, ry * 1.04 * root);
      const y = edgeY + (topY - edgeY) * Math.pow(v, 0.9);
      const z = eyeSurfaceZ(x, y, rx * 1.03, ry * 1.03, rz) + 0.0012 + 0.0005 * v;
      return [x, y, z];
    }
    const bottomY = Math.min(edgeY - 0.0004, -ry * 1.04 * root);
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
  for (let i = 0; i <= 14; i += 1) {
    const un = -0.94 + (1.88 * i) / 14;
    const x = un * rx * 1.06;
    const y = lidEdgeY(un, rx, ry, upper) + (upper ? offset : -offset);
    const z = eyeSurfaceZ(x, y, rx * 1.03, ry * 1.03, rz) + 0.0026;
    path.push([x, y, z]);
  }
  return makeTubeAlongPath(path, radius, 18, 6, new THREE.Vector3(0, 1, 0));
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
  const rx = 0.033;
  const ry = 0.0295;
  const rz = 0.026;
  const ex = side * 0.063;
  const ey = 0.012;
  const ez = 0.114;
  const center = new THREE.Group();
  center.position.set(ex, ey, ez);
  headRoot.add(center);

  const sclera = new THREE.Mesh(makeEllipsoidGeometry(rx, ry, rz, 28, 20), materials.eyeWhite);
  center.add(sclera);

  const iris = new THREE.Group();
  center.add(iris);
  const irisMesh = new THREE.Mesh(makeIrisCapGeometry(rx, ry, rz, 0.0232), materials.iris);
  iris.add(irisMesh);

  const glintGeo = makeDiscGeometry(1, 20);
  const mainGlint = new THREE.Mesh(glintGeo, materials.catchlight);
  mainGlint.position.set(
    -0.0098,
    0.0088,
    eyeSurfaceZ(-0.0098, 0.0088, rx, ry, rz) + 0.0015,
  );
  mainGlint.scale.set(0.005, 0.004, 1);
  iris.add(mainGlint);
  const smallGlint = new THREE.Mesh(glintGeo, materials.catchlight);
  smallGlint.position.set(
    0.0055,
    -0.006,
    eyeSurfaceZ(0.0055, -0.006, rx, ry, rz) + 0.0015,
  );
  smallGlint.scale.set(0.0019, 0.0016, 1);
  iris.add(smallGlint);

  const upperLid = new THREE.Group();
  center.add(upperLid);
  upperLid.add(new THREE.Mesh(makeLidGeometry(rx, ry, rz, true), materials.skinPatch));
  const upperLash = new THREE.Mesh(
    makeLidRimGeometry(rx, ry, rz, true, 0, 0.0029),
    materials.lash,
  );
  upperLid.add(upperLash);
  const crease = new THREE.Mesh(
    makeLidRimGeometry(rx, ry, rz, true, 0.0086, 0.0011),
    materials.skinCrease,
  );
  upperLid.add(crease);

  const lowerLid = new THREE.Group();
  center.add(lowerLid);
  lowerLid.add(new THREE.Mesh(makeLidGeometry(rx, ry, rz, false), materials.skinPatch));
  const lowerLash = new THREE.Mesh(
    makeLidRimGeometry(rx, ry, rz, false, 0, 0.0013),
    materials.lash,
  );
  lowerLid.add(lowerLash);

  return { center, iris, upperLid, lowerLid };
}

function buildBrow(
  side: number,
  materials: AvatarMaterials,
  headRoot: THREE.Group,
): BrowRig {
  const length = 0.08;
  const pivot = new THREE.Group();
  const pivotX = side * 0.063;
  const baseY = 0.067;
  const pivotZ = headFrontZ(pivotX, baseY);
  pivot.position.set(pivotX, baseY, pivotZ + 0.0015);
  const baseRotationZ = side * 0.035;
  pivot.rotation.z = baseRotationZ;
  headRoot.add(pivot);

  const geometry = makeParametricGeometry(26, 6, (u, v) => {
    const x = (u - 0.5) * length * side;
    const un = (u - 0.5) * 2; // -1 inner, +1 outer
    const taper = Math.pow(Math.max(0.001, 1 - Math.pow((u - 0.5) * 2, 2)), 0.24);
    const thickness = 0.0096 * taper * (1.04 - 0.1 * un);
    const arch = 0.0026 * Math.sin(u * Math.PI);
    const y = arch + (v * 2 - 1) * thickness;
    const ratedX = pivotX + x;
    const ratedY = baseY + y;
    const z = headFrontZ(ratedX, ratedY) - pivotZ + 0.0035 + 0.0042 * (1 - Math.pow(v * 2 - 1, 2));
    return [x, y, z];
  });
  const mesh = new THREE.Mesh(geometry, materials.brow);
  pivot.add(mesh);
  return { pivot, baseY, baseRotationZ };
}

function buildMouth(materials: AvatarMaterials, headRoot: THREE.Group): MouthRig {
  const width = 0.05;
  const mouthY = -0.118;
  const faceZ = headFrontZ(0, mouthY);
  const group = new THREE.Group();
  group.position.set(0, mouthY, faceZ + 0.004);
  headRoot.add(group);

  const localZ = (x: number, y: number) => headFrontZ(x, mouthY + y) - faceZ;
  const lineY = (x: number) => {
    const n = x / width;
    return 0.0038 * n * n + 0.0024 * Math.max(0, n) * Math.max(0, n);
  };

  const makeLip = (upper: boolean) => {
    const geo = makeParametricGeometry(26, 8, (u, v) => {
      const x = (u * 2 - 1) * width;
      const nx = Math.abs(x / width);
      const taper = Math.pow(Math.max(0.001, 1 - nx * nx), 0.55);
      const thickness = (upper ? 0.008 : 0.0112) * taper;
      const line = lineY(x);
      const edge = upper ? line : line;
      const y = upper
        ? edge + v * thickness
        : edge - v * thickness;
      const bulge = (upper ? 0.0026 : 0.0042) * Math.pow(Math.sin(v * Math.PI), 0.85) * (1 - 0.2 * nx * nx);
      const z = localZ(x, y) + 0.0026 + bulge + (upper ? 0.0002 : 0);
      return [x, y, z];
    }, undefined);
    const mesh = new THREE.Mesh(geo, upper ? materials.lipUpper : materials.lipLower);
    return mesh;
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
  for (let i = 0; i <= 32; i += 1) {
    const u = i / 32;
    const x = (u * 2 - 1) * width * 0.95;
    const y = lineY(x);
    creasePath.push([x, y, localZ(x, y) + 0.0045]);
  }
  const creaseMat = materials.mouthDark.clone();
  creaseMat.transparent = true;
  const crease = new THREE.Mesh(
    makeTubeAlongPath(creasePath, 0.0009, 64, 6, new THREE.Vector3(0, 1, 0)),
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
  ear.position.set(side * 0.158, 0.003, -0.004);
  ear.rotation.y = side * 0.3;
  ear.rotation.z = side * -0.08;
  headRoot.add(ear);
  const shellGeo = makeEllipsoidGeometry(0.023, 0.048, 0.033, 20, 16, (p, lat) => {
    const taper = 1 - 0.16 * Math.pow(Math.abs(lat) / (Math.PI / 2), 2);
    p.x *= 0.9 + 0.1 * taper;
    p.z *= taper;
  });
  ear.add(new THREE.Mesh(shellGeo, materials.skin));
  const conchaGeo = makeEllipsoidGeometry(0.0075, 0.026, 0.017, 16, 12);
  const concha = new THREE.Mesh(conchaGeo, materials.skinEarInner);
  concha.position.set(side * 0.0185, -0.004, 0.003);
  ear.add(concha);
  const rimPath: Vec3[] = [];
  for (let i = 0; i <= 12; i += 1) {
    const a = (-0.95 + (i / 12) * 2.0) * Math.PI;
    rimPath.push([
      side * 0.0195,
      Math.cos(a) * 0.039 + 0.002,
      Math.sin(a) * 0.027 + 0.002,
    ]);
  }
  const rim = new THREE.Mesh(
    makeTubeAlongPath(rimPath, 0.0042, 26, 8, new THREE.Vector3(0, 0, 1)),
    materials.skin,
  );
  ear.add(rim);
  return ear;
}

function buildHair(materials: AvatarMaterials, headRoot: THREE.Object3D): void {
  const centerY = 0.11;
  const centerZ = -0.006;
  const rx = 0.166;
  const ry = 0.144;
  const rz = 0.158;

  // Dark under-cap following the scalp: clean hairline at the forehead,
  // dipping at the temples and down toward the nape at the back.
  const capPoint = (theta: number, v: number): Vec3 => {
    const backness = (1 - Math.cos(theta)) / 2;
    const maxPhi = 1.5 + 1.0 * Math.pow(backness, 1.25);
    const phi = Math.max(0.001, v * maxPhi);
    const sinPhi = Math.sin(phi);
    return [
      rx * sinPhi * Math.sin(theta),
      centerY + ry * Math.cos(phi),
      centerZ + rz * sinPhi * Math.cos(theta),
    ];
  };
  const capColors = [new THREE.Color(0x2a1a11), new THREE.Color(0x543923)];
  const capGeo = makeParametricGeometry(60, 24, (u, v) => capPoint(u * Math.PI * 2, v), (_u, v) => {
    return capColors[0].clone().lerp(capColors[1], smoothstep(0.1, 0.9, v));
  });
  headRoot.add(new THREE.Mesh(capGeo, materials.hairCap));

  // Short faded sides and back: a thin stubble shell that blends from skin
  // tone at the ear line up into the hair cap.
  const fadeStart = 1.09;
  const fadeEnd = Math.PI * 2 - 1.09;
  const skinTone = new THREE.Color(0xab6f4e);
  const stubble = new THREE.Color(0x33221a);
  const fadeGeo = makeParametricGeometry(58, 9, (u, v) => {
    const theta = fadeStart + (fadeEnd - fadeStart) * u;
    const backness = smoothstep(0.2, 0.9, (1 - Math.cos(theta)) / 2);
    const bottomY = 0.004 + backness * 0.004;
    const topY = 0.13 + 0.016 * Math.abs(Math.sin(theta));
    const y = bottomY + (topY - bottomY) * v;
    const p = headPoint(headT(y), theta);
    const len = Math.hypot(p[0], p[2]) || 1;
    const bulge = 0.0009;
    return [p[0] + (p[0] / len) * bulge, p[1], p[2] + (p[2] / len) * bulge];
  }, (_u, v) => skinTone.clone().lerp(stubble, smoothstep(0.06, 0.55, v)));
  headRoot.add(new THREE.Mesh(fadeGeo, materials.hairCap));

  // Dense rounded top curls: four coil variants instanced over the crown.
  const variantGeos = [0, 1, 2, 3].map((v) => makeCurlGeometry(v));
  const buckets: THREE.Matrix4[][] = [[], [], [], []];
  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const scalpCenter = new THREE.Vector3(0, centerY - 0.01, centerZ);
  const total = 64;
  let placed = 0;
  for (let i = 0; placed < total && i < total * 8; i += 1) {
    const u = Math.max(0, (i + 0.5) / total - 0.36);
    const cosPolar = 1 - u * 0.88;
    const polar = Math.acos(Math.max(-1, Math.min(1, cosPolar)));
    const azimuth = i * 2.399963;
    const sinPolar = Math.sin(polar);
    const point = new THREE.Vector3(
      rx * 0.95 * sinPolar * Math.cos(azimuth),
      centerY + ry * 0.95 * cosPolar,
      centerZ + rz * 0.95 * sinPolar * Math.sin(azimuth),
    );
    const frontness = Math.max(0, point.z / rz);
    const minY = 0.13 + 0.036 * frontness;
    if (point.y < minY) continue;
    const normal = new THREE.Vector3().copy(point).sub(scalpCenter).normalize();
    const quat = new THREE.Quaternion().setFromUnitVectors(up, normal);
    const twist = new THREE.Quaternion().setFromAxisAngle(up, (i % 11) * 0.58 + azimuth * 0.35);
    quat.multiply(twist);
    const radius = 0.046 + ((i * 13) % 7) * 0.0024;
    dummy.position.copy(point);
    dummy.quaternion.copy(quat);
    dummy.scale.setScalar(radius);
    dummy.updateMatrix();
    buckets[i % 4].push(dummy.matrix.clone());
    placed += 1;
  }
  buckets.forEach((matrices, index) => {
    const instanced = new THREE.InstancedMesh(variantGeos[index], materials.curl, matrices.length);
    matrices.forEach((matrix, i) => {
      instanced.setMatrixAt(i, matrix);
      const tint = 0.96 + ((i * 7) % 5) * 0.015;
      instanced.setColorAt(i, new THREE.Color(tint, tint * 0.97, tint * 0.93));
    });
    instanced.instanceMatrix.needsUpdate = true;
    if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
    headRoot.add(instanced);
  });
}

export function buildHead(materials: AvatarMaterials): HeadRig {
  const root = new THREE.Group();
  root.name = "rutex-head";
  root.scale.setScalar(1.06);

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

  // Fallback nose accent / philtrum shading is sculpted into the face mesh;
  // small soft nostril marks add definition under the nose tip.
  const nostrilGeo = makeEllipsoidGeometry(0.0046, 0.0027, 0.0036, 12, 8);
  const nostrilMat = new THREE.MeshStandardMaterial({ color: 0x3b1f15, roughness: 0.82 });
  for (const s of [-1, 1]) {
    const nx = s * 0.019;
    const ny = -0.082;
    const nostril = new THREE.Mesh(nostrilGeo, nostrilMat);
    nostril.position.set(nx, ny, headFrontZ(nx, ny) + 0.0015);
    nostril.rotation.z = s * 0.25;
    root.add(nostril);
  }

  return {
    root,
    eyes: [eyeL, eyeR],
    brows: [browL, browR],
    mouth,
  };
}

export const HEAD_PIVOT_HEIGHT = HEAD_PIVOT_Y;
