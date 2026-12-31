import * as THREE from "three";
import {
  addSkinWeights,
  createProfile,
  makeEllipsoidGeometry,
  makeLoftGeometry,
  makeRibbedBandGeometry,
  makeSweepGeometry,
  sampleCatmullRom,
  smoothstep,
  type LoftStation,
  type Vec3,
} from "./avatar-geometry";
import type { AvatarMaterials } from "./avatar-materials";
import { buildShoe } from "./avatar-shoe";
import {
  FOREARM,
  HIP_X,
  HIP_Y,
  LOWER_LEG,
  SHOULDER_X,
  SHOULDER_Y,
  UPPER_ARM,
  UPPER_LEG,
} from "./avatar-constants";

export interface ArmRig {
  side: -1 | 1;
  shoulder: THREE.Bone;
  elbow: THREE.Bone;
  wrist: THREE.Bone;
  mesh: THREE.SkinnedMesh;
  hand: THREE.Group;
  fingers: THREE.Group[];
  thumb: THREE.Group;
  cuff: THREE.Mesh;
}

export interface LegRig {
  side: -1 | 1;
  hip: THREE.Bone;
  knee: THREE.Bone;
  ankle: THREE.Bone;
  mesh: THREE.SkinnedMesh;
  shoe: THREE.Group;
  cuff: THREE.Mesh;
}

const armCenterX = createProfile([
  [0.832, 0.222],
  [0.87, 0.225],
  [0.92, 0.229],
  [0.98, 0.232],
  [1.045, 0.235],
  [1.105, 0.238],
  [1.16, 0.24],
  [1.23, 0.241],
  [1.3, 0.241],
  [1.355, 0.24],
  [1.39, 0.232],
  [1.405, 0.22],
  [1.42, 0.196],
  [1.432, 0.174],
  [1.44, 0.162],
]);

const armRX = createProfile([
  [0.832, 0.041],
  [0.87, 0.045],
  [0.92, 0.05],
  [0.98, 0.055],
  [1.045, 0.059],
  [1.105, 0.058],
  [1.16, 0.057],
  [1.23, 0.059],
  [1.3, 0.061],
  [1.355, 0.064],
  [1.39, 0.059],
  [1.405, 0.052],
  [1.42, 0.036],
  [1.432, 0.018],
  [1.44, 0.007],
]);

const armRZ = createProfile([
  [0.832, 0.043],
  [0.87, 0.047],
  [0.92, 0.052],
  [0.98, 0.058],
  [1.045, 0.062],
  [1.105, 0.063],
  [1.16, 0.062],
  [1.23, 0.064],
  [1.3, 0.066],
  [1.355, 0.069],
  [1.39, 0.064],
  [1.405, 0.057],
  [1.42, 0.04],
  [1.432, 0.02],
  [1.44, 0.008],
]);

const legRX = createProfile([
  [0.215, 0.039],
  [0.24, 0.04],
  [0.27, 0.044],
  [0.3, 0.051],
  [0.36, 0.06],
  [0.42, 0.064],
  [0.48, 0.066],
  [0.54, 0.068],
  [0.58, 0.07],
  [0.64, 0.075],
  [0.71, 0.082],
  [0.77, 0.085],
  [0.795, 0.085],
  [0.805, 0.082],
  [0.82, 0.072],
  [0.84, 0.06],
  [0.87, 0.052],
  [0.9, 0.048],
  [0.95, 0.046],
]);

const legRZ = createProfile([
  [0.215, 0.041],
  [0.24, 0.042],
  [0.27, 0.046],
  [0.3, 0.054],
  [0.36, 0.064],
  [0.42, 0.069],
  [0.48, 0.071],
  [0.54, 0.072],
  [0.58, 0.074],
  [0.64, 0.08],
  [0.71, 0.088],
  [0.77, 0.094],
  [0.795, 0.095],
  [0.805, 0.091],
  [0.82, 0.08],
  [0.84, 0.068],
  [0.87, 0.06],
  [0.9, 0.055],
  [0.95, 0.05],
]);

export const LEG_CENTER_Z = 0.003;

export function getLegRadii(worldY: number): { rx: number; rz: number } {
  return { rx: legRX(worldY), rz: legRZ(worldY) };
}

function makeFingerGeometry(length: number, radius: number): THREE.BufferGeometry {
  const pts = sampleCatmullRom(
    [
      [0, 0, 0],
      [0, -length * 0.52, 0.002],
      [0, -length, 0.004],
    ],
    10,
  );
  const ra = pts.map((_, i) => {
    const t = i / (pts.length - 1);
    return radius * (1.03 - 0.3 * t * t - 0.12 * t);
  });
  return makeSweepGeometry(pts, ra, ra, {
    radialSegments: 8,
    initialAxis: new THREE.Vector3(1, 0, 0),
  });
}

function buildHand(
  side: -1 | 1,
  materials: AvatarMaterials,
): { hand: THREE.Group; fingers: THREE.Group[]; thumb: THREE.Group } {
  const hand = new THREE.Group();
  hand.name = side > 0 ? "rutex-hand-left" : "rutex-hand-right";
  const palmStations: LoftStation[] = [
    { y: -0.084, rx: 0.036, rzFront: 0.0115, rzBack: 0.0105 },
    { y: -0.073, rx: 0.0455, rzFront: 0.0135, rzBack: 0.0125 },
    { y: -0.064, rx: 0.046, rzFront: 0.0148, rzBack: 0.0135 },
    { y: -0.048, rx: 0.043, rzFront: 0.0145, rzBack: 0.013 },
    { y: -0.022, rx: 0.038, rzFront: 0.015, rzBack: 0.015 },
    { y: 0.004, rx: 0.031, rzFront: 0.015, rzBack: 0.015 },
    { y: 0.018, rx: 0.026, rzFront: 0.0145, rzBack: 0.0145 },
  ];
  const palm = new THREE.Mesh(
    makeLoftGeometry(palmStations, { radialSegments: 26, ySegments: 18, capBottom: true, capTop: true }),
    materials.skin,
  );
  hand.add(palm);
  const innerSign = side === 1 ? -1 : 1;
  const defs = [
    { x: innerSign * 0.0335, length: 0.068, radius: 0.0094 },
    { x: innerSign * 0.0112, length: 0.076, radius: 0.0102 },
    { x: -innerSign * 0.0112, length: 0.07, radius: 0.0098 },
    { x: -innerSign * 0.0335, length: 0.056, radius: 0.0087 },
  ];
  const fingers: THREE.Group[] = [];
  for (const def of defs) {
    const pivot = new THREE.Group();
    pivot.position.set(def.x, -0.064, 0.002);
    pivot.add(new THREE.Mesh(makeFingerGeometry(def.length, def.radius), materials.skin));
    // Subtle nail on the back of each fingertip.
    const nail = new THREE.Mesh(
      makeEllipsoidGeometry(def.radius * 0.5, def.length * 0.125, def.radius * 0.2, 12, 8),
      materials.nail,
    );
    nail.position.set(0, -def.length * 0.84, 0.0034 + def.radius * 0.52);
    nail.rotation.x = -0.12;
    pivot.add(nail);
    pivot.rotation.x = -0.1;
    hand.add(pivot);
    fingers.push(pivot);
  }
  const thumb = new THREE.Group();
  thumb.position.set(innerSign * 0.043, -0.043, 0.005);
  const thumbPts = sampleCatmullRom(
    [
      [0, 0, 0],
      [innerSign * 0.008, -0.015, 0.006],
      [innerSign * 0.017, -0.035, 0.01],
    ],
    10,
  );
  const thumbRadii = thumbPts.map((_, i) => 0.0125 - 0.004 * (i / (thumbPts.length - 1)));
  thumb.add(
    new THREE.Mesh(
      makeSweepGeometry(thumbPts, thumbRadii, thumbRadii, {
        radialSegments: 12,
        initialAxis: new THREE.Vector3(0, 0, 1),
      }),
      materials.skin,
    ),
  );
  const thumbNail = new THREE.Mesh(
    makeEllipsoidGeometry(0.0048, 0.0072, 0.0021, 12, 8),
    materials.nail,
  );
  thumbNail.position.set(innerSign * 0.016, -0.032, 0.0155);
  thumbNail.rotation.z = innerSign * 0.45;
  thumb.add(thumbNail);
  hand.add(thumb);
  hand.scale.setScalar(0.9);
  return { hand, fingers, thumb };
}

export function buildArm(
  side: -1 | 1,
  materials: AvatarMaterials,
  parent: THREE.Object3D,
): ArmRig {
  const shoulderLocalY = SHOULDER_Y - HIP_Y;
  const points: THREE.Vector3[] = [];
  const rxs: number[] = [];
  const rzs: number[] = [];
  const rings = 56;
  for (let i = 0; i < rings; i += 1) {
    const t = i / (rings - 1);
    const worldY = 1.44 - t * (1.44 - 0.832);
    points.push(new THREE.Vector3(side * armCenterX(worldY), worldY - HIP_Y, 0.002));
    const fold =
      1 +
      0.085 * Math.exp(-Math.pow((worldY - 1.08) / 0.065, 2)) * Math.sin(i * 0.58 + (side > 0 ? 0 : 1.1)) +
      0.052 * Math.exp(-Math.pow((worldY - 1.36) / 0.065, 2)) * Math.sin(i * 0.62 + 0.4) +
      0.04 * Math.exp(-Math.pow((worldY - 0.9) / 0.052, 2)) * Math.sin(i * 0.82 + 0.7) +
      0.028 * Math.exp(-Math.pow((worldY - 0.95) / 0.03, 2)) * Math.sin(i * 1.02 + side * 0.6);
    const asym = 1 + 0.04 * Math.exp(-Math.pow((worldY - 1.1) / 0.09, 2)) * Math.cos(i * 0.35 + side);
    rxs.push(armRX(worldY) * fold * asym);
    rzs.push(armRZ(worldY) * fold / asym);
  }
  const geometry = makeSweepGeometry(points, rxs, rzs, {
    radialSegments: 26,
    initialAxis: new THREE.Vector3(1, 0, 0),
  });
  addSkinWeights(geometry, (p) => {
    const s = shoulderLocalY - p.y;
    const w1 = smoothstep(UPPER_ARM - 0.07, UPPER_ARM + 0.07, s);
    const w2 = smoothstep(UPPER_ARM + FOREARM - 0.04, UPPER_ARM + FOREARM + 0.006, s) * 0.65;
    const w0 = 1 - w1;
    return [w0 * (1 - w2), w1 * (1 - w2), w2];
  });

  const shoulder = new THREE.Bone();
  shoulder.position.set(side * SHOULDER_X, shoulderLocalY, 0);
  const elbow = new THREE.Bone();
  elbow.position.set(0, -UPPER_ARM, 0);
  shoulder.add(elbow);
  const wrist = new THREE.Bone();
  wrist.position.set(0, -FOREARM, 0);
  elbow.add(wrist);
  parent.add(shoulder);

  const mesh = new THREE.SkinnedMesh(geometry, materials.hoodie);
  mesh.frustumCulled = false;
  parent.add(mesh);

  const cuff = new THREE.Mesh(
    makeRibbedBandGeometry(
      [
        { y: -0.012, rx: 0.044, rzFront: 0.046, rzBack: 0.046 },
        { y: 0.012, rx: 0.047, rzFront: 0.05, rzBack: 0.05 },
        { y: 0.046, rx: 0.051, rzFront: 0.055, rzBack: 0.055 },
      ],
      { radialSegments: 136, ySegments: 12, ribs: 34, ribDepth: 0.007, capBottom: false, capTop: false },
    ),
    materials.ribbed,
  );
  cuff.position.set(side * 0.007, 0, 0.002);
  wrist.add(cuff);

  const { hand, fingers, thumb } = buildHand(side, materials);
  wrist.add(hand);

  return { side, shoulder, elbow, wrist, mesh, hand, fingers, thumb, cuff };
}

export function buildLeg(
  side: -1 | 1,
  materials: AvatarMaterials,
  parent: THREE.Object3D,
): LegRig {
  const points: THREE.Vector3[] = [];
  const rxs: number[] = [];
  const rzs: number[] = [];
  const rings = 72;
  for (let i = 0; i < rings; i += 1) {
    const t = i / (rings - 1);
    const worldY = 0.95 - t * (0.95 - 0.24);
    points.push(new THREE.Vector3(side * HIP_X, worldY - HIP_Y, LEG_CENTER_Z));
    const foldMask = smoothstep(0.245, 0.3, worldY);
    const fold =
      1 + foldMask * (
      0.062 * Math.exp(-Math.pow((worldY - 0.545) / 0.08, 2)) * Math.sin(i * 0.56 + (side > 0 ? 0.4 : 1.5)) +
      0.062 * Math.exp(-Math.pow((worldY - 0.335) / 0.075, 2)) * Math.sin(i * 0.72 + 0.4) +
      0.022 * Math.exp(-Math.pow((worldY - 0.385) / 0.04, 2)) * Math.sin(i * 1.08 + side * 0.7) +
      0.026 * Math.exp(-Math.pow((worldY - 0.315) / 0.04, 2)) * Math.sin(i * 0.94 + 1.4) +
      0.035 * Math.exp(-Math.pow((worldY - 0.755) / 0.09, 2)) * Math.sin(i * 0.45 + 1.3) +
      0.025 * Math.exp(-Math.pow((worldY - 0.86) / 0.06, 2)) * Math.sin(i * 0.68 + side * 0.5));
    const asym =
      1 + foldMask * (
      0.035 * Math.exp(-Math.pow((worldY - 0.335) / 0.12, 2)) * Math.cos(i * 0.55 + side * 0.8) +
      0.02 * Math.exp(-Math.pow((worldY - 0.55) / 0.09, 2)) * Math.cos(i * 0.5 + side * 0.4));
    rxs.push(legRX(worldY) * fold * asym);
    rzs.push(legRZ(worldY) * fold / asym);
  }
  const geometry = makeSweepGeometry(points, rxs, rzs, {
    radialSegments: 34,
    initialAxis: new THREE.Vector3(1, 0, 0),
  });
  addSkinWeights(geometry, (p) => {
    const s = -p.y;
    const w1 = smoothstep(UPPER_LEG - 0.07, UPPER_LEG + 0.07, s);
    const w2 = smoothstep(UPPER_LEG + LOWER_LEG - 0.05, UPPER_LEG + LOWER_LEG + 0.02, s) * 0.85;
    const w0 = 1 - w1;
    return [w0 * (1 - w2), w1 * (1 - w2), w2];
  });

  const hip = new THREE.Bone();
  hip.position.set(side * HIP_X, 0, 0);
  const knee = new THREE.Bone();
  knee.position.set(0, -UPPER_LEG, 0);
  hip.add(knee);
  const ankle = new THREE.Bone();
  ankle.position.set(0, -LOWER_LEG, 0);
  knee.add(ankle);
  parent.add(hip);

  const mesh = new THREE.SkinnedMesh(geometry, materials.pants);
  mesh.frustumCulled = false;
  parent.add(mesh);

  const cuff = new THREE.Mesh(
    makeRibbedBandGeometry(
      [
        { y: 0.032, rx: 0.047, rzFront: 0.049, rzBack: 0.049, zCenter: LEG_CENTER_Z },
        { y: 0.054, rx: 0.049, rzFront: 0.051, rzBack: 0.051, zCenter: LEG_CENTER_Z },
        { y: 0.078, rx: 0.049, rzFront: 0.051, rzBack: 0.051, zCenter: LEG_CENTER_Z },
        { y: 0.098, rx: 0.047, rzFront: 0.049, rzBack: 0.049, zCenter: LEG_CENTER_Z },
      ],
      { radialSegments: 128, ySegments: 10, ribs: 34, ribDepth: 0.0024, capBottom: false, capTop: false },
    ),
    materials.ribbed,
  );
  ankle.add(cuff);

  const shoe = buildShoe(materials, side);
  ankle.add(shoe);

  return { side, hip, knee, ankle, mesh, shoe, cuff };
}


