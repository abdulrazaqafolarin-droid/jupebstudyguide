import * as THREE from "three";
import {
  makeEllipsoidGeometry,
  makeParametricGeometry,
  makeTubeAlongPath,
  smoothstep,
  type Vec3,
} from "./avatar-geometry";
import type { AvatarMaterials } from "./avatar-materials";

const HEAD_TOP = 0.205;
const HEAD_BOTTOM = 0.149;
const HEAD_SCALE = 0.98;

// Vertical landmarks of the face, in head-local space. Measured against the
// reference portrait (as fractions of the hairline-to-chin height): eyes 42%,
// brow centre ~21%, nose base 65%, mouth line ~73%, which keeps the forehead
// compact and gives the mouth room above a soft chin.
const EYE_X = 0.06;
const EYE_Y = 0.031;
const BROW_Y = 0.087;
const NOSE_Y = -0.024;
const MOUTH_Y = -0.053;
const EAR_Y = -0.016;
const HAIRLINE_Y = 0.16;

function headT(y: number): number {
  return Math.max(-0.999, Math.min(0.999, y / (y >= 0 ? HEAD_TOP : HEAD_BOTTOM)));
}

function faceBump(x: number, y: number): number {
  const gx = (cx: number, sx: number) => Math.exp(-Math.pow((x - cx) / sx, 2));
  const gy = (cy: number, sy: number) => Math.exp(-Math.pow((y - cy) / sy, 2));
  let bump = 0;
  // Soft eye sockets below a gentle brow ridge.
  for (const s of [-1, 1]) bump -= 0.0038 * gx(s * EYE_X, 0.035) * gy(EYE_Y + 0.002, 0.022);
  for (const s of [-1, 1]) bump += 0.0034 * gx(s * 0.058, 0.056) * gy(BROW_Y + 0.012, 0.018);
  // Full round cheeks and soft apples beside the mouth.
  for (const s of [-1, 1]) bump += 0.0068 * gx(s * 0.093, 0.04) * gy(-0.024, 0.037);
  for (const s of [-1, 1]) bump += 0.0025 * gx(s * 0.062, 0.038) * gy(MOUTH_Y + 0.014, 0.032);
  // Nose: a soft nasion dip between the eyes, a broad gentle dorsum, a
  // rounded button tip, alar wings and nostrils. The profile stays gentle
  // rather than beak-like.
  bump -= 0.003 * gx(0, 0.03) * gy(EYE_Y + 0.013, 0.014);
  bump += 0.0035 * gx(0, 0.014) * gy(NOSE_Y + 0.015, 0.022);
  bump += 0.0045 * gx(0, 0.012) * gy(NOSE_Y + 0.008, 0.015);
  bump += 0.017 * gx(0, 0.0165) * gy(NOSE_Y, 0.021);
  for (const s of [-1, 1]) bump += 0.0085 * gx(s * 0.0185, 0.0105) * gy(NOSE_Y - 0.004, 0.0125);
  bump += 0.0035 * gx(0, 0.0068) * gy(NOSE_Y - 0.010, 0.006);
  for (const s of [-1, 1]) bump -= 0.003 * gx(s * 0.011, 0.0056) * gy(NOSE_Y - 0.0125, 0.0046);
  for (const s of [-1, 1]) bump -= 0.001 * gx(s * 0.028, 0.007) * gy(NOSE_Y - 0.006, 0.008);
  bump -= 0.0016 * gx(0, 0.017) * gy(NOSE_Y - 0.0265, 0.0058);
  // Philtrum, lower lip fold, chin pad and the faintest smile softness.
  bump += 0.0012 * gx(0, 0.028) * gy(MOUTH_Y - 0.004, 0.01);
  bump -= 0.0012 * gx(0, 0.03) * gy(MOUTH_Y - 0.027, 0.008);
  bump += 0.006 * gx(0, 0.055) * gy(MOUTH_Y - 0.05, 0.022);
  bump += 0.0038 * gx(0, 0.034) * gy(MOUTH_Y - 0.064, 0.018);
  for (const s of [-1, 1]) bump += 0.0012 * gx(s * 0.07, 0.016) * gy(MOUTH_Y + 0.02, 0.02);
  // Temple planes.
  for (const s of [-1, 1]) bump -= 0.002 * gx(s * 0.112, 0.019) * gy(0.05, 0.06);
  return bump;
}

function headRadiusX(t: number): number {
  const lat = Math.pow(Math.max(0, 1 - t * t), 0.3);
  // Tapered lower face with softly full cheeks under the eyes and a gently
  // narrower, rounded jaw, matching the reference oval rather than a ball.
  const jaw = 1 - 0.23 * smoothstep(-0.05, 0.9, -t);
  const cheek = 1 + 0.013 * Math.exp(-Math.pow((t + 0.16) / 0.3, 2));
  return 0.128 * lat * jaw * cheek;
}

function headFrontRadius(t: number): number {
  const lat = Math.pow(Math.max(0, 1 - t * t), 0.4);
  const underJaw = 1 - 0.045 * Math.exp(-Math.pow((t + 0.74) / 0.3, 2));
  return 0.132 * lat * underJaw;
}

function headBackRadius(t: number): number {
  return 0.149 * Math.pow(Math.max(0, 1 - t * t), 0.4);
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
  // Exponent below 0.5 flattens the facial plane toward the temples, so the
  // eyes sit in a broad face rather than bulging off a steeply curved egg.
  const cosLon = Math.pow(1 - ratio * ratio, 0.34);
  return front * cosLon + faceBump(x, y) * Math.max(0.35, Math.sqrt(1 - ratio * ratio));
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
  // Painterly skin tinting: rosy cheeks and nose, a touch of warmth around
  // the eyes, and slightly lighter forehead/bridge, all multiplied over the
  // skin material so the face reads alive instead of single-tone plastic.
  const colors: number[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    const front = smoothstep(0.0, 0.075, z);
    const g = (cx: number, sx: number, cy: number, sy: number) =>
      Math.exp(-Math.pow((x - cx) / sx, 2) - Math.pow((y - cy) / sy, 2));
    let r = 1;
    let gr = 1;
    let b = 1;
    // Warm blush on the apples of the cheeks.
    const blush =
      (g(0.082, 0.05, -0.036, 0.036) + g(-0.082, 0.05, -0.036, 0.036)) * front;
    r += 0.115 * blush;
    gr -= 0.085 * blush;
    b -= 0.075 * blush;
    // Ruddy tip and wings of the nose.
    const nose = g(0, 0.036, NOSE_Y - 0.002, 0.028) * front;
    r += 0.04 * nose;
    gr -= 0.04 * nose;
    b -= 0.04 * nose;
    // Soft warmth in the hollows around the eyes.
    const eyeWarm =
      (g(EYE_X, 0.042, EYE_Y + 0.004, 0.028) + g(-EYE_X, 0.042, EYE_Y + 0.004, 0.028)) * front;
    gr -= 0.02 * eyeWarm;
    b -= 0.025 * eyeWarm;
    // Slightly brighter forehead and chin highlight planes.
    const lightPlane =
      (g(0, 0.075, 0.098, 0.05) +
        0.9 * g(0, 0.04, -0.105, 0.025) +
        0.3 * g(0, 0.011, NOSE_Y + 0.007, 0.022)) * front;
    r += 0.045 * lightPlane;
    gr += 0.035 * lightPlane;
    b += 0.02 * lightPlane;
    // Alar grooves and the shadow beneath the nose tip give the sculpted
    // nose more front-view definition than geometry alone.
    const alar =
      (g(0.031, 0.009, NOSE_Y - 0.006, 0.012) + g(-0.031, 0.009, NOSE_Y - 0.006, 0.012)) * front;
    const underTip = g(0, 0.019, NOSE_Y - 0.019, 0.0065) * front;
    // Soft occlusion toward the jaw edge and under the chin.
    const jawShade = smoothstep(-0.02, -0.07, y) * smoothstep(0.01, 0.07, Math.abs(x)) * 0.45;
    const underChin = smoothstep(-0.09, -0.16, y);
    const shade = 1 - 0.06 * jawShade - 0.05 * underChin - 0.14 * alar - 0.13 * underTip;
    colors.push(r * shade, gr * shade * 0.985, b * shade * 0.975);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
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
  const almond = Math.pow(Math.max(0, 1 - un * un), 0.6);
  if (upper) {
    // Relaxed almond upper lid resting right on the top of the iris.
    return ry * (0.72 * almond + 0.014 * (1 - un * un));
  }
  return ry * (-0.42 * almond - 0.014 * (1 - un * un));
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
      const topY = Math.max(edgeY + 0.0004, ry * 0.93 * root);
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
  const rx = 0.048;
  const ry = 0.03;
  const rz = 0.0195;
  const ex = side * EYE_X;
  const ey = EYE_Y + side * 0.0009;
  const ez = 0.0985;
  const center = new THREE.Group();
  center.position.set(ex, ey, ez);
  center.rotation.z = side * 0.012;
  // Yaw the eye to follow the curvature of the cheek so the outer corner
  // never bulges off the temple in profile.
  center.rotation.y = side * 0.38;
  headRoot.add(center);

  const sclera = new THREE.Mesh(makeEllipsoidGeometry(rx, ry, rz, 30, 22), materials.eyeWhite);
  center.add(sclera);

  const iris = new THREE.Group();
  center.add(iris);
  const irisMesh = new THREE.Mesh(makeIrisCapGeometry(rx, ry, rz, 0.0225), materials.iris);
  iris.add(irisMesh);

  const glintGeo = makeDiscGeometry(1, 22);
  const mainGlint = new THREE.Mesh(glintGeo, materials.catchlight);
  mainGlint.position.set(
    -0.0086,
    0.0072,
    eyeSurfaceZ(-0.0086, 0.0072, rx, ry, rz) + 0.0018,
  );
  mainGlint.scale.set(0.003, 0.0024, 1);
  iris.add(mainGlint);
  const smallGlint = new THREE.Mesh(glintGeo, materials.catchlight);
  smallGlint.position.set(
    0.0058,
    -0.0056,
    eyeSurfaceZ(0.0058, -0.0056, rx, ry, rz) + 0.0018,
  );
  smallGlint.scale.set(0.0012, 0.001, 1);
  iris.add(smallGlint);

  const upperLid = new THREE.Group();
  center.add(upperLid);
  upperLid.add(new THREE.Mesh(makeLidGeometry(rx, ry, rz, true), materials.skinPatch));
  const upperLash = new THREE.Mesh(
    makeLidRimGeometry(rx, ry, rz, true, 0, 0.0019),
    materials.lash,
  );
  upperLid.add(upperLash);

  const lowerLid = new THREE.Group();
  center.add(lowerLid);
  lowerLid.add(new THREE.Mesh(makeLidGeometry(rx, ry, rz, false), materials.skinPatch));

  return { center, iris, upperLid, lowerLid };
}

function buildBrow(
  side: number,
  materials: AvatarMaterials,
  headRoot: THREE.Group,
): BrowRig {
  const length = 0.09;
  const pivot = new THREE.Group();
  const pivotX = side * 0.0625;
  const baseY = BROW_Y + side * 0.0008;
  const pivotZ = headFrontZ(pivotX, baseY);
  pivot.position.set(pivotX, baseY, pivotZ + 0.001);
  const baseRotationZ = 0;
  pivot.rotation.z = baseRotationZ;
  headRoot.add(pivot);

  const geometry = makeParametricGeometry(30, 7, (u, v) => {
    const x = (u - 0.5) * length * side;
    const un = (u - 0.5) * 2; // -1 inner, +1 outer
    // Soft natural brows: rounded full inner body, a gentle arch peaking past
    // the middle, and a slim tail that settles toward the temple.
    const taper = 1 - (un < 0 ? 0.3 : 0.86) * Math.pow(Math.abs(un), 2.2);
    const thickness = 0.0132 * taper * (1.02 - 0.1 * Math.max(0, un));
    // Inner ends sit higher with a soft peak early on, then the tail falls
    // toward the temple, matching the reference's confident slant.
    const arch =
      0.0016 +
      0.0024 * Math.sin(Math.PI * Math.pow(u, 0.85)) -
      0.0058 * Math.pow(u, 1.7);
    const y = arch + (v * 2 - 1) * thickness;
    const ratedX = pivotX + x;
    const ratedY = baseY + y;
    const z = headFrontZ(ratedX, ratedY) - pivotZ + 0.001 + 0.0018 * (1 - Math.pow(v * 2 - 1, 2));
    return [x, y, z];
  });
  const mesh = new THREE.Mesh(geometry, materials.brow);
  pivot.add(mesh);
  return { pivot, baseY, baseRotationZ };
}

function buildMouth(materials: AvatarMaterials, headRoot: THREE.Group): MouthRig {
  const width = 0.058;
  const mouthY = MOUTH_Y;
  const shiftX = 0.003;
  const faceZ = headFrontZ(shiftX, mouthY);
  const group = new THREE.Group();
  group.position.set(shiftX, mouthY, faceZ + 0.003);
  headRoot.add(group);

  const localZ = (x: number, y: number) => headFrontZ(x + shiftX, mouthY + y) - faceZ;
  const lineY = (x: number) => {
    const n = x / width;
    // Easy closed smile measured from the reference: the right corner sits
    // just below centre and the left corner lifts clearly, giving a warm,
    // slightly lopsided half-smile.
    return -0.008 + 0.0025 * n + 0.004 * n * n;
  };
  const baseLine = lineY(0);

  const makeLip = (upper: boolean) => {
    const geo = makeParametricGeometry(30, 8, (u, v) => {
      const x = (u * 2 - 1) * width;
      const nx = Math.abs(x / width);
      const taper = Math.pow(Math.max(0.001, 1 - nx * nx), upper ? 0.52 : 0.66);
      const bowDip = upper ? 1 - 0.16 * Math.exp(-Math.pow(nx / 0.34, 2)) : 1;
      const thickness = (upper ? 0.0068 : 0.0124) * taper * bowDip;
      const line = lineY(x);
      const vv = upper ? 1 - v : v;
      const y = upper ? line + vv * thickness : line - vv * thickness;
      const bulge =
        (upper ? 0.0005 : 0.003) *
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
  interior.position.set(0, baseLine, -0.0024);
  interior.scale.set(width * 0.76, 0.0003, 1);
  group.add(interior);

  const tongue = new THREE.Mesh(interiorGeo, materials.tongue);
  tongue.position.set(0, baseLine - 0.002, -0.0018);
  tongue.scale.set(width * 0.48, 0.0002, 1);
  group.add(tongue);

  const teethGeo = makeParametricGeometry(10, 2, (u, v) => [u * 2 - 1, v, 0]);
  const teeth = new THREE.Mesh(teethGeo, materials.teeth);
  teeth.position.set(0, baseLine + 0.001, 0.0002);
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
  creaseMat.opacity = 0.46;
  const crease = new THREE.Mesh(
    makeTubeAlongPath(creasePath, 0.0005, 80, 6, new THREE.Vector3(0, 1, 0)),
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
  ear.position.set(side * 0.129, EAR_Y + side * 0.002, -0.008);
  ear.rotation.y = side * 0.32;
  ear.rotation.z = side * -0.06;
  ear.rotation.x = -0.06;
  headRoot.add(ear);

  const RX = 0.0135;
  const RY = 0.048;
  const RZ = 0.031;
  // Shell: fuller upper bowl tapering into a soft lobe, top leaning back.
  const shellGeo = makeEllipsoidGeometry(RX, RY, RZ, 26, 20, (p, lat) => {
    const ln = Math.max(-1, Math.min(1, lat / (Math.PI / 2)));
    const bottom = Math.max(0, -ln);
    const top = Math.max(0, ln);
    const taper = 1 - 0.26 * Math.pow(bottom, 1.35) + 0.05 * top;
    p.z *= taper;
    p.x *= 0.86 + 0.14 * (1 - Math.abs(ln));
    p.z += -0.005 * top + 0.004 * bottom;
  });
  ear.add(new THREE.Mesh(shellGeo, materials.skin));

  // Concha bowl: a soft shaded patch hugging the outer face of the shell.
  const conchaGeo = makeParametricGeometry(26, 10, (u, v) => {
    const a = u * Math.PI * 2;
    const r = Math.sqrt(v);
    const zc = 0.002 + Math.cos(a) * r * 0.0135;
    const yc = -0.002 + Math.sin(a) * r * 0.0215;
    const q = Math.max(0.04, 1 - Math.pow(zc / RZ, 2) - Math.pow(yc / RY, 2));
    const x = side * (RX * Math.sqrt(q) * 1.012 + 0.0004);
    return [x, yc, zc];
  });
  ear.add(new THREE.Mesh(conchaGeo, materials.skinEarInner));

  // Helix: a soft ridge sweeping from the upper front, over the top, down the
  // back rim and into the lobe, hugging the shell contour.
  const rimPath: Vec3[] = [];
  for (let i = 0; i <= 18; i += 1) {
    const t = i / 18;
    const a = (0.02 - 1.1 * t) * Math.PI;
    const yn = Math.cos(a);
    const zn = Math.sin(a);
    const taper = 1 - 0.26 * Math.pow(Math.max(0, -yn), 1.35) + 0.05 * Math.max(0, yn);
    const ry0 = yn * 0.86;
    const rz0 = zn * 0.8 * taper;
    const rx0 = Math.sqrt(Math.max(0.04, 1 - ry0 * ry0 - rz0 * rz0));
    rimPath.push([
      side * RX * 0.88 * rx0,
      ry0 * RY + 0.002,
      rz0 * RZ - 0.001,
    ]);
  }
  const rimRadii = rimPath.map((_, i) => {
    const t = i / (rimPath.length - 1);
    return 0.0012 + 0.0018 * Math.pow(Math.sin(Math.PI * t), 0.55);
  });
  const rim = new THREE.Mesh(
    makeTubeAlongPath(rimPath, rimRadii, 26, 7, new THREE.Vector3(0, 0, 1)),
    materials.skin,
  );
  ear.add(rim);

  // Tragus: small bump guarding the canal entrance.
  const tragus = new THREE.Mesh(
    makeEllipsoidGeometry(0.0042, 0.0085, 0.0052, 12, 10),
    materials.skin,
  );
  tragus.position.set(side * 0.0102, -0.007, 0.0215);
  ear.add(tragus);
  return ear;
}

function makeHairBlobGeometry(variant = 0): THREE.BufferGeometry {
  const base = new THREE.Color(0x150c07);
  const mid = new THREE.Color(0x311d10);
  const tip = new THREE.Color(0x5f3b23);
  return makeParametricGeometry(
    26,
    16,
    (u, v) => {
      const az = u * Math.PI * 2;
      const phi = v * Math.PI;
      const sinP = Math.sin(phi);
      const y = Math.cos(phi);
      // Coiled clump: a plump body cut by a deep spiral strand groove and
      // gently irregular lobes so each curl catches its own highlight.
      const swirl = Math.sin(phi * 5.8 + az * 2.0 + variant * 1.7);
      const lobe =
        1 +
        0.06 * Math.sin(az * 3 + phi * 2.4 + variant * 0.8) +
        0.03 * Math.sin(az * 5 - phi * 3.1 + variant * 1.3) +
        0.008 * Math.sin(az * 8 + phi * 5.2 + variant * 1.9);
      const groove =
        0.052 *
        Math.sign(swirl) *
        Math.pow(Math.abs(swirl), 0.72) *
        Math.pow(Math.max(0, sinP), 0.6);
      // Fine coil strands wound along the same spiral as the main groove.
      const strand = Math.sin(phi * 15 + az * 5.2 + variant * 2.1);
      const fiber = 0.034 * strand * Math.pow(Math.max(0, sinP), 0.7);
      const bump = lobe + groove + fiber;
      const navel = 0.028 * Math.exp(-Math.pow(sinP / 0.22, 2)) * Math.exp(-Math.pow(phi / 0.34, 2));
      return [
        0.8 * sinP * Math.cos(az) * bump,
        (variant % 2 === 0 ? 0.24 + 0.66 * y : 0.29 + 0.61 * y) - navel,
        0.8 * sinP * Math.sin(az) * bump,
      ];
    },
    (u, v) => {
      const az = u * Math.PI * 2;
      const phi = v * Math.PI;
      const swirl = Math.sin(phi * 5.8 + az * 2.0 + variant * 1.7);
      const c = base.clone().lerp(mid, smoothstep(1, 0.3, v) * 0.94);
      const colored = c.lerp(tip, smoothstep(0.36, 0, v) * 0.82);
      return colored.multiplyScalar(0.85 + 0.15 * swirl);
    },
  );
}

function buildHair(materials: AvatarMaterials, headRoot: THREE.Object3D): void {
  const centerY = 0.15;
  const centerZ = -0.002;
  // High-top silhouette: taller on the crown, tighter on the sides so the
  // skin fade reads between the coil belt and the ears. The shell sits a
  // touch wider than the cap so the denser, smaller curls keep their volume.
  const rx = 0.148;
  const ry = 0.162;
  const shell = 0.965;
  // Slightly deeper than the crown ellipsoid so the cap clears the back of
  // the skull all the way down to the coil belt.
  const rz = 0.155;
  const rzBack = 0.166;

  // Dark under-cap hugging the scalp beneath the coil belt. It stops high
  // enough at the temples, sides and back that its rim is always buried
  // inside the surrounding clusters.
  const capPoint = (theta: number, v: number): Vec3 => {
    const backness = (1 - Math.cos(theta)) / 2;
    const maxPhi = 1.56 + 0.62 * backness;
    const phi = Math.max(0.001, v * maxPhi);
    const sinPhi = Math.sin(phi);
    const backnessZ = Math.max(0, -Math.cos(theta));
    return [
      rx * 0.95 * sinPhi * Math.sin(theta),
      centerY + ry * 0.95 * Math.cos(phi),
      centerZ + (rz + (rzBack - rz) * backnessZ) * 0.95 * sinPhi * Math.cos(theta),
    ];
  };
  const capColors = [new THREE.Color(0x150c07), new THREE.Color(0x2c1b11)];
  const capGeo = makeParametricGeometry(64, 26, (u, v) => capPoint(u * Math.PI * 2, v), (_u, v) => {
    return capColors[0].clone().lerp(capColors[1], smoothstep(0.1, 0.9, v));
  });
  headRoot.add(new THREE.Mesh(capGeo, materials.hairCap));

  // Short skin fade wrapping the sides and nape beneath the coil belt. It
  // sits as clean stubble tucked under the curls and dissolves into skin just
  // above the ear line and nape, feathering softly at both lateral ends.
  const fadeStart = 1.4;
  const fadeEnd = Math.PI * 2 - 1.4;
  const skinTone = new THREE.Color(0x8d5842);
  const stubble = new THREE.Color(0x3a2418);
  const fadeGeo = makeParametricGeometry(64, 18, (u, v) => {
    const theta = fadeStart + (fadeEnd - fadeStart) * u;
    const b = smoothstep(0.35, 0.95, (1 - Math.cos(theta)) / 2);
    const bottomY = 0.038 - 0.042 * b;
    const topY = 0.135 - 0.065 * b;
    const y = bottomY + (topY - bottomY) * v;
    const p = headPoint(headT(y), theta);
    const len = Math.hypot(p[0], p[2]) || 1;
    const bulge = 0.0005;
    return [p[0] + (p[0] / len) * bulge, p[1], p[2] + (p[2] / len) * bulge];
  }, (u, v) => {
    const side = smoothstep(0, 0.04, u) * smoothstep(0, 0.04, 1 - u);
    const down = smoothstep(0.0, 0.7, v);
    return skinTone.clone().lerp(stubble, down * side);
  });
  headRoot.add(new THREE.Mesh(fadeGeo, materials.hairCap));

  // Dense crown of plump coil clusters arranged in overlapping rings, from
  // the crown down the forehead hairline, temples, sides and nape. Explicit
  // angular spans keep every ring evenly populated around the head.
  const blobGeos = [0, 1, 2, 3].map((v) => makeHairBlobGeometry(v));
  const blobBuckets: THREE.Matrix4[][] = [[], [], [], []];
  const tintBuckets: number[][] = [[], [], [], []];
  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const scalpCenter = new THREE.Vector3(0, centerY - 0.005, centerZ);
  const TAU = Math.PI * 2;
  const TIERS: Array<{
    phi: number;
    radius: number;
    jitter: number;
    spans: Array<[number, number, number]>;
  }> = [
    { phi: 0.08, radius: 0.03, jitter: 0, spans: [[0, TAU, 1]] },
    { phi: 0.3, radius: 0.029, jitter: 0.03, spans: [[0, TAU, 10]] },
    { phi: 0.55, radius: 0.028, jitter: 0.04, spans: [[0, TAU, 15]] },
    { phi: 0.8, radius: 0.027, jitter: 0.045, spans: [[0, TAU, 21]] },
    { phi: 1.03, radius: 0.026, jitter: 0.045, spans: [[0, TAU, 26]] },
    { phi: 1.24, radius: 0.0245, jitter: 0.04, spans: [[0, TAU, 30]] },
    // Fringe along the forehead hairline.
    { phi: 1.4, radius: 0.0235, jitter: 0.032, spans: [[-1.8, 1.8, 20]] },
    // Coil belt: temples, sides and back, five staggered rings.
    { phi: 1.56, radius: 0.023, jitter: 0.034, spans: [[-Math.PI, -0.46, 23], [0.46, Math.PI, 23]] },
    { phi: 1.72, radius: 0.0225, jitter: 0.032, spans: [[-Math.PI, -0.72, 23], [0.72, Math.PI, 23]] },
    { phi: 1.88, radius: 0.022, jitter: 0.03, spans: [[-Math.PI, -0.95, 22], [0.95, Math.PI, 22]] },
    { phi: 2.04, radius: 0.0215, jitter: 0.028, spans: [[-Math.PI, -1.25, 16], [1.25, Math.PI, 16]] },
    { phi: 2.2, radius: 0.021, jitter: 0.026, spans: [[-Math.PI, -1.55, 12], [1.55, Math.PI, 12]] },
  ];
  let blobIndex = 0;
  for (const tier of TIERS) {
    for (const span of tier.spans) {
      const [from, to, count] = span;
      for (let k = 0; k < count; k += 1) {
        const seed = tier.phi * 17.3 + k * 7.1 + from * 3.7;
        const u = count > 1 ? (k + 0.5) / count : 0.5;
        const phi = Math.max(
          0.03,
          tier.phi + Math.sin(seed * 2.3) * tier.jitter + (count > 1 ? Math.cos(seed) * tier.jitter * 0.5 : 0),
        );
        let theta = from + (to - from) * u + Math.sin(seed * 1.7) * (count > 1 ? 0.05 : 0);
        while (theta >= Math.PI) theta -= TAU;
        while (theta < -Math.PI) theta += TAU;
        const sinPhi = Math.sin(phi);
        const point = new THREE.Vector3(
          rx * shell * sinPhi * Math.sin(theta),
          centerY + ry * shell * Math.cos(phi),
          centerZ + rz * shell * sinPhi * Math.cos(theta),
        );
        const normal = new THREE.Vector3().copy(point).sub(scalpCenter).normalize();
        const quat = new THREE.Quaternion().setFromUnitVectors(up, normal);
        const twist = new THREE.Quaternion().setFromAxisAngle(up, (blobIndex % 13) * 0.57 + theta * 0.4);
        quat.multiply(twist);
        const radius = tier.radius * (0.7 + 0.56 * (0.5 + 0.5 * Math.sin(seed * 3.7)));
        // Push each curl a little in or out along the scalp normal so the
        // silhouette breaks into distinct clumps instead of a smooth helmet.
        point.addScaledVector(normal, Math.sin(seed * 5.3) * 0.008);
        dummy.position.copy(point);
        dummy.quaternion.copy(quat);
        // Flattened along the scalp normal and slightly irregular per clump so
        // curls nest together like coiled hair rather than glossy spheres.
        const sx = radius * (0.98 + 0.1 * Math.sin(seed * 2.1));
        const sy = radius * (0.86 + 0.08 * Math.cos(seed * 1.3));
        const sz = radius * (0.96 + 0.1 * Math.cos(seed * 2.9));
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        const bucket = blobIndex % 4;
        blobBuckets[bucket].push(dummy.matrix.clone());
        // Subtle warm lift on the upper clusters; lower clusters stay deep.
        const sun = 0.82 + 0.2 * Math.max(0, (point.y - 0.14) / 0.1) + ((blobIndex % 5) - 2) * 0.02;
        tintBuckets[bucket].push(sun);
        blobIndex += 1;
      }
    }
  }
  blobBuckets.forEach((matrices, index) => {
    if (matrices.length === 0) return;
    const blobs = new THREE.InstancedMesh(blobGeos[index], materials.curl, matrices.length);
    matrices.forEach((matrix, i) => {
      blobs.setMatrixAt(i, matrix);
      const tint = tintBuckets[index][i];
      blobs.setColorAt(i, new THREE.Color(tint, tint * 0.93, tint * 0.85));
    });
    blobs.instanceMatrix.needsUpdate = true;
    if (blobs.instanceColor) blobs.instanceColor.needsUpdate = true;
    headRoot.add(blobs);
  });
}

export function buildHead(materials: AvatarMaterials): HeadRig {
  const root = new THREE.Group();
  root.name = "rutex-head";
  root.scale.setScalar(HEAD_SCALE);

  const headMesh = new THREE.Mesh(makeHeadGeometry(), materials.skinFace);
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
