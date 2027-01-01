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

/**
 * Sample a finger centerline and radius at normalised length `t`. The line
 * bows gently toward the palm (+z here, since finger curl rotates toward -z)
 * and the radius swells over both knuckles before doming into the pad. Shared
 * with nail placement so nails stay seated on the bent fingertip.
 */
function fingerAt(length: number, radius: number, t: number) {
  const y = -length * t;
  const z = length * (0.045 * t + 0.075 * t * t);
  const knuckle =
    1 +
    0.055 * Math.exp(-Math.pow((t - 0.33) / 0.085, 2)) +
    0.04 * Math.exp(-Math.pow((t - 0.66) / 0.08, 2));
  const taper = 1.03 - 0.27 * t * t - 0.1 * t;
  const dome = 1 - 0.85 * Math.pow(smoothstep(0.87, 1, t), 1.5);
  return { y, z, r: radius * taper * knuckle * dome };
}

function makeFingerGeometry(length: number, radius: number): THREE.BufferGeometry {
  const samples = 16;
  const pts: THREE.Vector3[] = [];
  const ra: number[] = [];
  for (let i = 0; i < samples; i += 1) {
    const t = i / (samples - 1);
    const { y, z, r } = fingerAt(length, radius, t);
    pts.push(new THREE.Vector3(0, y, z));
    ra.push(r);
  }
  return makeSweepGeometry(pts, ra, ra, {
    radialSegments: 14,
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
    { y: -0.084, rx: 0.036, rzFront: 0.013, rzBack: 0.012 },
    { y: -0.073, rx: 0.0455, rzFront: 0.0155, rzBack: 0.0142 },
    { y: -0.064, rx: 0.046, rzFront: 0.017, rzBack: 0.0155 },
    { y: -0.048, rx: 0.043, rzFront: 0.0166, rzBack: 0.015 },
    { y: -0.022, rx: 0.038, rzFront: 0.0168, rzBack: 0.0166 },
    { y: 0.004, rx: 0.031, rzFront: 0.0162, rzBack: 0.016 },
    { y: 0.018, rx: 0.026, rzFront: 0.0152, rzBack: 0.0152 },
  ];
  const palm = new THREE.Mesh(
    makeLoftGeometry(palmStations, { radialSegments: 26, ySegments: 18, capBottom: true, capTop: true }),
    materials.skin,
  );
  hand.add(palm);
  const innerSign = side === 1 ? -1 : 1;
  // Thenar and hypothenar pads fill the palm hollow so the hand reads as a
  // soft anatomical volume instead of a flat paddle.
  const thenar = new THREE.Mesh(makeEllipsoidGeometry(0.021, 0.03, 0.0115, 18, 12), materials.skin);
  thenar.position.set(innerSign * 0.024, -0.049, -0.0065);
  thenar.rotation.z = -innerSign * 0.3;
  hand.add(thenar);
  const hypothenar = new THREE.Mesh(makeEllipsoidGeometry(0.015, 0.026, 0.0105, 16, 10), materials.skin);
  hypothenar.position.set(-innerSign * 0.027, -0.055, -0.004);
  hypothenar.rotation.z = innerSign * 0.16;
  hand.add(hypothenar);
  const defs = [
    { x: innerSign * 0.034, length: 0.068, radius: 0.0102 },
    { x: innerSign * 0.0114, length: 0.076, radius: 0.011 },
    { x: -innerSign * 0.0114, length: 0.07, radius: 0.0106 },
    { x: -innerSign * 0.034, length: 0.056, radius: 0.0094 },
  ];
  const fingers: THREE.Group[] = [];
  for (const def of defs) {
    const pivot = new THREE.Group();
    pivot.position.set(def.x, -0.064, 0.002);
    pivot.add(new THREE.Mesh(makeFingerGeometry(def.length, def.radius), materials.skin));
    // Subtle nail on the back of each fingertip, following the bent pad.
    const nailT = 0.85;
    const tip = fingerAt(def.length, def.radius, nailT);
    const tilt = Math.atan(0.045 + 0.15 * nailT);
    const nail = new THREE.Mesh(
      makeEllipsoidGeometry(def.radius * 0.52, def.length * 0.12, def.radius * 0.19, 12, 8),
      materials.nail,
    );
    nail.position.set(0, tip.y, tip.z + tip.r * 0.92);
    nail.rotation.x = -tilt;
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
      [innerSign * 0.006, -0.014, 0.0045],
      [innerSign * 0.013, -0.026, 0.008],
      [innerSign * 0.019, -0.036, 0.0098],
    ],
    14,
  );
  const thumbRadii = thumbPts.map((_, i) => {
    const t = i / (thumbPts.length - 1);
    const knuckle = 1 + 0.055 * Math.exp(-Math.pow((t - 0.48) / 0.14, 2));
    const dome = 1 - 0.78 * Math.pow(smoothstep(0.85, 1, t), 1.4);
    return (0.0142 - 0.0044 * t) * knuckle * dome;
  });
  thumb.add(
    new THREE.Mesh(
      makeSweepGeometry(thumbPts, thumbRadii, thumbRadii, {
        radialSegments: 14,
        initialAxis: new THREE.Vector3(0, 0, 1),
      }),
      materials.skin,
    ),
  );
  const thumbNail = new THREE.Mesh(
    makeEllipsoidGeometry(0.005, 0.0076, 0.0022, 12, 8),
    materials.nail,
  );
  thumbNail.position.set(innerSign * 0.0138, -0.0272, 0.0162);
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
      0.034 * Math.exp(-Math.pow((worldY - 1.08) / 0.065, 2)) * Math.sin(i * 0.58 + (side > 0 ? 0 : 1.1)) +
      0.022 * Math.exp(-Math.pow((worldY - 1.36) / 0.065, 2)) * Math.sin(i * 0.62 + 0.4) +
      0.02 * Math.exp(-Math.pow((worldY - 0.9) / 0.052, 2)) * Math.sin(i * 0.82 + 0.7) +
      0.012 * Math.exp(-Math.pow((worldY - 0.95) / 0.03, 2)) * Math.sin(i * 1.02 + side * 0.6);
    const asym = 1 + 0.016 * Math.exp(-Math.pow((worldY - 1.1) / 0.09, 2)) * Math.cos(i * 0.35 + side);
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
      0.022 * Math.exp(-Math.pow((worldY - 0.545) / 0.08, 2)) * Math.sin(i * 0.56 + (side > 0 ? 0.4 : 1.5)) +
      0.02 * Math.exp(-Math.pow((worldY - 0.335) / 0.075, 2)) * Math.sin(i * 0.72 + 0.4) +
      0.009 * Math.exp(-Math.pow((worldY - 0.385) / 0.04, 2)) * Math.sin(i * 1.08 + side * 0.7) +
      0.011 * Math.exp(-Math.pow((worldY - 0.315) / 0.04, 2)) * Math.sin(i * 0.94 + 1.4) +
      0.015 * Math.exp(-Math.pow((worldY - 0.755) / 0.09, 2)) * Math.sin(i * 0.45 + 1.3) +
      0.011 * Math.exp(-Math.pow((worldY - 0.86) / 0.06, 2)) * Math.sin(i * 0.68 + side * 0.5));
    const asym =
      1 + foldMask * (
      0.014 * Math.exp(-Math.pow((worldY - 0.335) / 0.12, 2)) * Math.cos(i * 0.55 + side * 0.8) +
      0.008 * Math.exp(-Math.pow((worldY - 0.55) / 0.09, 2)) * Math.cos(i * 0.5 + side * 0.4));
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

  // Snug jogger cuff gathered over the shoe collar. It hangs from the knee
  // (shin-aligned) rather than the ankle bone, so a pitched or turned foot
  // never swings the trouser hem out like a flap; the sneaker collar simply
  // peeks out beneath it.
  const cuff = new THREE.Mesh(
    makeRibbedBandGeometry(
      [
        { y: 0.036, rx: 0.05, rzFront: 0.054, rzBack: 0.052, zCenter: -0.009 },
        { y: 0.054, rx: 0.052, rzFront: 0.056, rzBack: 0.054, zCenter: -0.007 },
        { y: 0.078, rx: 0.051, rzFront: 0.055, rzBack: 0.053, zCenter: -0.004 },
        { y: 0.102, rx: 0.052, rzFront: 0.056, rzBack: 0.054, zCenter: -0.001 },
        { y: 0.124, rx: 0.054, rzFront: 0.058, rzBack: 0.056, zCenter: 0.001 },
      ],
      { radialSegments: 120, ySegments: 12, ribs: 30, ribDepth: 0.0055, capBottom: false, capTop: false },
    ),
    materials.ribbed,
  );
  cuff.position.set(0, -LOWER_LEG, 0);
  knee.add(cuff);

  const shoe = buildShoe(materials, side);
  ankle.add(shoe);

  return { side, hip, knee, ankle, mesh, shoe, cuff };
}


