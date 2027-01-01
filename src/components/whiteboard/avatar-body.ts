import * as THREE from "three";
import {
  makeEllipsoidGeometry,
  makeLoftGeometry,
  makeParametricGeometry,
  makeRibbedBandGeometry,
  makeSweepGeometry,
  makeTubeAlongPath,
  sampleCatmullRom,
  torsoSection,
  type LoftStation,
  type Vec3,
} from "./avatar-geometry";
import type { AvatarMaterials } from "./avatar-materials";
import { createClothPendulum, type ClothRig } from "./avatar-cloth";
import { buildHead, type HeadRig } from "./avatar-head";
import { buildArm, buildLeg, getLegRadii, LEG_CENTER_Z, type ArmRig, type LegRig } from "./avatar-limbs";
import { HEAD_CENTER_Y, HIP_Y, LOGO_ASPECT } from "./avatar-constants";

const TORSO_STATIONS: LoftStation[] = [
  { y: 0.895, rx: 0.18, rzFront: 0.12, rzBack: 0.116 },
  { y: 0.915, rx: 0.191, rzFront: 0.135, rzBack: 0.128 },
  { y: 0.945, rx: 0.2, rzFront: 0.144, rzBack: 0.135 },
  { y: 0.975, rx: 0.203, rzFront: 0.147, rzBack: 0.137 },
  { y: 1.01, rx: 0.199, rzFront: 0.147, rzBack: 0.137 },
  { y: 1.05, rx: 0.197, rzFront: 0.15, rzBack: 0.139 },
  { y: 1.12, rx: 0.204, rzFront: 0.156, rzBack: 0.143 },
  { y: 1.2, rx: 0.216, rzFront: 0.163, rzBack: 0.148 },
  { y: 1.32, rx: 0.228, rzFront: 0.161, rzBack: 0.149 },
  { y: 1.4, rx: 0.233, rzFront: 0.149, rzBack: 0.145 },
  // Gently sloping shoulders and trapezius rising toward the neck so the hood
  // collar rests on fabric instead of floating in a deep neck opening.
  { y: 1.43, rx: 0.214, rzFront: 0.144, rzBack: 0.14 },
  { y: 1.455, rx: 0.185, rzFront: 0.135, rzBack: 0.133 },
  { y: 1.48, rx: 0.15, rzFront: 0.122, rzBack: 0.122 },
  { y: 1.505, rx: 0.116, rzFront: 0.102, rzBack: 0.106 },
  { y: 1.525, rx: 0.09, rzFront: 0.084, rzBack: 0.09 },
  { y: 1.54, rx: 0.076, rzFront: 0.074, rzBack: 0.082 },
];

function radiiAlong(control: number[], samples: number): number[] {
  return Array.from({ length: samples }, (_, i) => {
    const t = i / Math.max(1, samples - 1);
    const idx = t * (control.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.min(control.length - 1, lo + 1);
    return control[lo] + (control[hi] - control[lo]) * (idx - lo);
  });
}

function makeRoll(path: Vec3[], radii: number[], material: THREE.Material): THREE.Mesh {
  const pts = sampleCatmullRom(path, 44);
  const rr = radiiAlong(radii, pts.length);
  const geometry = makeSweepGeometry(pts, rr, rr, {
    radialSegments: 14,
    initialAxis: new THREE.Vector3(0, 0, 1),
  });
  geometry.translate(0, -HIP_Y, 0);
  return new THREE.Mesh(geometry, material);
}

function makeTorso(materials: AvatarMaterials, parent: THREE.Object3D): void {
  const geometry = makeLoftGeometry(TORSO_STATIONS, {
    radialSegments: 64,
    ySegments: 60,
    radialScale: (theta, y) => {
      // Soft blousing swell above the snug ribbed hem, with slow diagonal
      // tension folds running down from the armpits and across the chest.
      const hemGather =
        0.011 * Math.exp(-Math.pow((y - 0.96) / 0.055, 2)) * Math.sin(theta * 5 + 0.8) +
        0.007 * Math.exp(-Math.pow((y - 0.935) / 0.04, 2)) * Math.sin(theta * 3 - 0.2);
      const waistDrape =
        0.013 * Math.exp(-Math.pow((y - 1.08) / 0.16, 2)) * Math.sin(theta * 3 - 0.4) +
        0.006 * Math.exp(-Math.pow((y - 1.02) / 0.12, 2)) * Math.cos(theta * 5 + 0.9);
      const chestFold =
        0.009 * Math.exp(-Math.pow((y - 1.35) / 0.08, 2)) * Math.sin(theta * 4 + 1.7) +
        0.007 * Math.exp(-Math.pow((y - 1.26) / 0.12, 2)) * Math.sin(theta * 2 + 0.6);
      const sideCrease =
        0.008 * Math.exp(-Math.pow((y - 1.2) / 0.13, 2)) * Math.sin(theta * 2 + 0.2);
      return 1 + hemGather + waistDrape + chestFold + sideCrease;
    },
  });
  geometry.translate(0, -HIP_Y, 0);
  parent.add(new THREE.Mesh(geometry, materials.hoodie));

  // Snug ribbed hoodie hem, gathered under the bloused body.
  const hem = new THREE.Mesh(
    makeRibbedBandGeometry(
      [
        { y: 0.854, rx: 0.188, rzFront: 0.128, rzBack: 0.121 },
        { y: 0.864, rx: 0.192, rzFront: 0.134, rzBack: 0.127 },
        { y: 0.876, rx: 0.195, rzFront: 0.138, rzBack: 0.130 },
        { y: 0.89, rx: 0.195, rzFront: 0.139, rzBack: 0.131 },
        { y: 0.9, rx: 0.195, rzFront: 0.139, rzBack: 0.131 },
        { y: 0.912, rx: 0.195, rzFront: 0.139, rzBack: 0.131 },
      ],
      { radialSegments: 240, ySegments: 14, ribs: 80, ribDepth: 0.0034, capBottom: false, capTop: false },
    ),
    materials.ribbed,
  );
  hem.geometry.translate(0, -HIP_Y, 0);
  parent.add(hem);

  // Kangaroo pocket panel conforming to the torso front, softly bowed out
  // with rounded lower corners and the side hand openings.
  const pocketHalfW = (t: number) => {
    // t: 0 bottom, 1 top opening.
    const corner = Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, t - 0.88) / 0.12, 2))) *
      Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, 0.2 - t) / 0.2, 2)));
    return (0.136 - 0.052 * t) * (0.82 + 0.18 * corner);
  };
  const pocket = new THREE.Mesh(
    makeParametricGeometry(34, 22, (u, v) => {
      const y = 0.928 + v * (1.07 - 0.928);
      const halfW = pocketHalfW(v);
      const x = (u * 2 - 1) * halfW;
      const bow = Math.sin(Math.PI * v) * (1 - 0.35 * Math.pow(u * 2 - 1, 2));
      return [x, y - HIP_Y, torsoSection(TORSO_STATIONS, x, y, true) + 0.0068 + 0.0042 * bow];
    }),
    materials.hoodie,
  );
  parent.add(pocket);
  for (const s of [-1, 1]) {
    const path: Vec3[] = [];
    for (let i = 0; i <= 18; i += 1) {
      const t = i / 18;
      const y = 0.928 + t * (1.07 - 0.928);
      const x = s * pocketHalfW(t);
      const bow = Math.sin(Math.PI * t) * (1 - 0.35);
      path.push([x, y - HIP_Y, torsoSection(TORSO_STATIONS, x, y, true) + 0.0086 + 0.0042 * bow]);
    }
    parent.add(
      new THREE.Mesh(
        makeTubeAlongPath(path, 0.0017, 26, 6, new THREE.Vector3(0, 0, 1)),
        materials.seam,
      ),
    );
  }
  const topPath: Vec3[] = [];
  for (let i = 0; i <= 14; i += 1) {
    const u = i / 14;
    const x = -0.084 + u * 0.168;
    const y = 1.07;
    const bow = Math.sin(Math.PI * 0.99) * (1 - 0.35 * Math.pow(x / 0.1, 2));
    topPath.push([x, y - HIP_Y, torsoSection(TORSO_STATIONS, x, y, true) + 0.0086 + 0.0042 * bow]);
  }
  parent.add(
    new THREE.Mesh(
      makeTubeAlongPath(topPath, 0.0017, 22, 6, new THREE.Vector3(0, 0, 1)),
      materials.seam,
    ),
  );
}

function makeHood(materials: AvatarMaterials, parent: THREE.Object3D): ClothRig {
  // Folded hood resting behind the neck, rising toward the jawline. It pivots
  // from the collar so body acceleration gives the loose fabric a small lag.
  const hoodPivot = new THREE.Vector3(0, 1.515 - HIP_Y, -0.07);
  const hoodGroup = new THREE.Group();
  hoodGroup.name = "rutex-hood-back";
  hoodGroup.position.copy(hoodPivot);
  const back = makeLoftGeometry(
    [
      { y: 1.335, rx: 0.15, rzFront: 0.05, rzBack: 0.053, zCenter: -0.09 },
      { y: 1.41, rx: 0.174, rzFront: 0.06, rzBack: 0.08, zCenter: -0.075 },
      { y: 1.49, rx: 0.154, rzFront: 0.055, rzBack: 0.094, zCenter: -0.064 },
      { y: 1.54, rx: 0.122, rzFront: 0.045, rzBack: 0.086, zCenter: -0.056 },
      { y: 1.572, rx: 0.084, rzFront: 0.032, rzBack: 0.064, zCenter: -0.05 },
      { y: 1.592, rx: 0.044, rzFront: 0.018, rzBack: 0.036, zCenter: -0.048 },
    ],
    { radialSegments: 40, ySegments: 28, capBottom: true, capTop: true },
  );
  back.translate(-hoodPivot.x, -(hoodPivot.y + HIP_Y), -hoodPivot.z);
  hoodGroup.add(new THREE.Mesh(back, materials.hoodie));
  parent.add(hoodGroup);
  const hoodBack = createClothPendulum(hoodGroup, hoodPivot, 0.115, {
    gravityFollow: false,
    damping: 0.48,
    airDrag: 0.7,
    minX: -0.018,
    maxX: 0.04,
    maxZ: 0.034,
  });

  // Folded hood rim: starts at the V on the upper chest, rests low and plush
  // along the shoulders, then wraps up behind the neck toward the jawline.
  parent.add(
    makeRoll(
      [
        [-0.027, 1.466, 0.146],
        [-0.055, 1.478, 0.14],
        [-0.076, 1.494, 0.122],
        [-0.086, 1.512, 0.09],
        [-0.08, 1.532, 0.048],
        [-0.068, 1.552, 0.0],
        [-0.048, 1.572, -0.048],
        [0, 1.586, -0.088],
        [0.048, 1.572, -0.048],
        [0.068, 1.552, 0.0],
        [0.08, 1.532, 0.048],
        [0.086, 1.512, 0.09],
        [0.076, 1.494, 0.122],
        [0.055, 1.478, 0.14],
        [0.027, 1.466, 0.146],
      ],
      [0.006, 0.0082, 0.0102, 0.0112, 0.0112, 0.0112, 0.0112, 0.012, 0.0112, 0.0112, 0.0112, 0.0112, 0.0102, 0.0082, 0.006],
      materials.hoodie,
    ),
  );
  // Shaded inner fold peeking beneath the outer roll around the V opening.
  parent.add(
    makeRoll(
      [
        [-0.02, 1.457, 0.14],
        [-0.043, 1.466, 0.134],
        [-0.06, 1.482, 0.116],
        [-0.07, 1.498, 0.086],
        [-0.067, 1.518, 0.046],
        [-0.055, 1.538, 0.0],
        [-0.038, 1.556, -0.044],
        [0, 1.57, -0.084],
        [0.038, 1.556, -0.044],
        [0.055, 1.538, 0.0],
        [0.067, 1.518, 0.046],
        [0.07, 1.498, 0.086],
        [0.06, 1.482, 0.116],
        [0.043, 1.466, 0.134],
        [0.02, 1.457, 0.14],
      ],
      [0.0048, 0.006, 0.0072, 0.008, 0.008, 0.008, 0.008, 0.0088, 0.008, 0.008, 0.008, 0.008, 0.0072, 0.006, 0.0048],
      materials.hoodieShade,
    ),
  );
  // Soft hood folds spilling from the sides of the rim onto the shoulders and
  // upper chest, one broad fold with a smaller crease above it per side.
  for (const s of [-1, 1]) {
    parent.add(
      makeRoll(
        [
          [s * 0.078, 1.492, 0.114],
          [s * 0.114, 1.472, 0.096],
          [s * 0.15, 1.44, 0.06],
          [s * 0.176, 1.398, 0.026],
        ],
        [0.006, 0.014, 0.018, 0.006],
        materials.hoodie,
      ),
    );
    parent.add(
      makeRoll(
        [
          [s * 0.058, 1.496, 0.122],
          [s * 0.092, 1.478, 0.106],
          [s * 0.122, 1.45, 0.082],
        ],
        [0.004, 0.011, 0.006],
        materials.hoodieShade,
      ),
    );
  }

  const drawstrings: ClothRig["drawstrings"] = [];
  const anchorY = 1.445;
  for (const s of [-1, 1]) {
    const xAt = (y: number) => s * (0.0255 + (anchorY - y) * 0.012);
    const zAt = (y: number) => torsoSection(TORSO_STATIONS, xAt(y), y, true) + 0.016;
    const anchor = new THREE.Vector3(xAt(anchorY), anchorY - HIP_Y, zAt(anchorY));
    const pivot = new THREE.Group();
    pivot.name = s < 0 ? "rutex-drawstring-right" : "rutex-drawstring-left";
    pivot.position.copy(anchor);
    const relative = (p: Vec3): Vec3 => [
      p[0] - anchor.x,
      p[1] - anchor.y,
      p[2] - anchor.z,
    ];

    const stringPath: Vec3[] = [];
    for (const y of [anchorY, anchorY - 0.014, anchorY - 0.031, anchorY - 0.048, anchorY - 0.062]) {
      stringPath.push(relative([xAt(y), y - HIP_Y, zAt(y)]));
    }
    pivot.add(
      new THREE.Mesh(
        makeTubeAlongPath(stringPath, 0.0043, 16, 8, new THREE.Vector3(0, 0, 1)),
        materials.drawstring,
      ),
    );
    const tipPath: Vec3[] = [];
    for (const y of [1.38, 1.368, 1.355]) {
      tipPath.push(relative([xAt(y), y - HIP_Y, zAt(y) + 0.001]));
    }
    pivot.add(
      new THREE.Mesh(
        makeTubeAlongPath(tipPath, [0.0054, 0.005, 0.0042], 8, 10, new THREE.Vector3(0, 0, 1)),
        materials.metal,
      ),
    );
    // Small stitched eyelet where the cord leaves the collar.
    const eyeletRing = new THREE.Mesh(
      makeEllipsoidGeometry(0.006, 0.007, 0.0024, 14, 8),
      materials.eyelet,
    );
    eyeletRing.position.set(0, 0.001, 0.001);
    eyeletRing.rotation.x = -0.25;
    pivot.add(eyeletRing);
    parent.add(pivot);
    drawstrings.push(
      createClothPendulum(pivot, anchor, anchorY - 1.355, {
        gravityFollow: true,
        damping: 0.26,
        airDrag: 2.6,
        minX: -0.26,
        maxX: 0.016,
        maxZ: 0.12,
      }),
    );
  }
  return { drawstrings, hoodBack };
}

function makeNeck(materials: AvatarMaterials, parent: THREE.Object3D): void {
  const geometry = makeLoftGeometry(
    [
      { y: 1.4, rx: 0.08, rzFront: 0.068, rzBack: 0.074, zCenter: -0.014 },
      { y: 1.44, rx: 0.071, rzFront: 0.062, rzBack: 0.068, zCenter: -0.014 },
      { y: 1.49, rx: 0.064, rzFront: 0.058, rzBack: 0.064, zCenter: -0.014 },
      { y: 1.54, rx: 0.061, rzFront: 0.056, rzBack: 0.063, zCenter: -0.016 },
      { y: 1.6, rx: 0.062, rzFront: 0.057, rzBack: 0.065, zCenter: -0.01 },
    ],
    { radialSegments: 28, ySegments: 18, capBottom: true, capTop: true },
  );
  geometry.translate(0, -HIP_Y, 0);
  parent.add(new THREE.Mesh(geometry, materials.skin));
}

function makePelvis(materials: AvatarMaterials, parent: THREE.Object3D): void {
  const geometry = makeLoftGeometry(
    [
      { y: 0.812, rx: 0.07, rzFront: 0.074, rzBack: 0.078 },
      { y: 0.835, rx: 0.118, rzFront: 0.09, rzBack: 0.094 },
      { y: 0.865, rx: 0.12, rzFront: 0.09, rzBack: 0.095 },
      { y: 0.878, rx: 0.126, rzFront: 0.092, rzBack: 0.097 },
      { y: 0.892, rx: 0.14, rzFront: 0.098, rzBack: 0.102 },
      { y: 0.91, rx: 0.15, rzFront: 0.105, rzBack: 0.108 },
      { y: 0.93, rx: 0.158, rzFront: 0.108, rzBack: 0.11 },
      { y: 0.95, rx: 0.15, rzFront: 0.102, rzBack: 0.104 },
    ],
    { radialSegments: 44, ySegments: 28, capBottom: true, capTop: true },
  );
  geometry.translate(0, -HIP_Y, 0);
  parent.add(new THREE.Mesh(geometry, materials.pants));
}

export interface BodyRig {
  root: THREE.Group;
  body: THREE.Group;
  hips: THREE.Group;
  torso: THREE.Group;
  head: HeadRig;
  arms: Record<"-1" | "1", ArmRig>;
  legs: Record<"-1" | "1", LegRig>;
  chestLogo: THREE.Mesh;
  thighLogo: THREE.Mesh;
  cloth: ClothRig;
  skeletons: THREE.Skeleton[];
}

export function buildBody(materials: AvatarMaterials): BodyRig {
  const root = new THREE.Group();
  root.name = "rutex-avatar";
  const body = new THREE.Group();
  root.add(body);
  const hips = new THREE.Group();
  hips.position.set(0, HIP_Y, 0);
  body.add(hips);
  const torso = new THREE.Group();
  hips.add(torso);

  makePelvis(materials, hips);
  makeTorso(materials, torso);
  const cloth = makeHood(materials, torso);
  makeNeck(materials, torso);

  // Chest logo decal conforming to the hoodie chest and preserving aspect.
  const chestWidth = 0.201;
  const chestHeight = chestWidth / LOGO_ASPECT;
  const chestCenterX = 0.002;
  const chestCenterY = 1.3085;
  const chestLogo = new THREE.Mesh(
    makeParametricGeometry(26, 18, (u, v) => {
      const x = chestCenterX + (u * 2 - 1) * (chestWidth * 0.5);
      const y = chestCenterY + (v * 2 - 1) * (chestHeight * 0.5);
      return [x, y - HIP_Y, torsoSection(TORSO_STATIONS, x, y, true) + 0.0065];
    }),
    materials.chestLogo,
  );
  chestLogo.visible = false;
  chestLogo.renderOrder = 3;
  torso.add(chestLogo);

  const head = buildHead(materials);
  head.root.position.set(-0.011, HEAD_CENTER_Y - HIP_Y, 0);
  torso.add(head.root);

  const armLeft = buildArm(1, materials, torso);
  const armRight = buildArm(-1, materials, torso);
  const legLeft = buildLeg(1, materials, hips);
  const legRight = buildLeg(-1, materials, hips);

  // Small RUTEX decal on the character's left thigh (viewer's right).
  const thighWidth = 0.098;
  const thighHeight = thighWidth / LOGO_ASPECT;
  const thighLocalCenterX = 0.026;
  const thighLocalCenterY = 0.648 - HIP_Y;
  const thighLogo = new THREE.Mesh(
    makeParametricGeometry(18, 14, (u, v) => {
      const x = thighLocalCenterX + (u * 2 - 1) * (thighWidth * 0.5);
      const y = thighLocalCenterY + (v * 2 - 1) * (thighHeight * 0.5);
      const worldY = y + HIP_Y;
      const radii = getLegRadii(worldY);
      const ratio = Math.max(-0.98, Math.min(0.98, x / (radii.rx * 0.96)));
      const z = LEG_CENTER_Z + radii.rz * Math.sqrt(1 - ratio * ratio) + 0.0034;
      return [x, y, z];
    }),
    materials.thighLogo,
  );
  thighLogo.visible = false;
  thighLogo.renderOrder = 3;
  legLeft.hip.add(thighLogo);

  const skeletons: THREE.Skeleton[] = [];
  root.updateMatrixWorld(true);
  const bind = (mesh: THREE.SkinnedMesh, bones: THREE.Bone[]) => {
    const skeleton = new THREE.Skeleton(bones);
    mesh.bind(skeleton);
    skeletons.push(skeleton);
  };
  bind(armLeft.mesh, [armLeft.shoulder, armLeft.elbow, armLeft.wrist]);
  bind(armRight.mesh, [armRight.shoulder, armRight.elbow, armRight.wrist]);
  bind(legLeft.mesh, [legLeft.hip, legLeft.knee, legLeft.ankle]);
  bind(legRight.mesh, [legRight.hip, legRight.knee, legRight.ankle]);

  return {
    root,
    body,
    hips,
    torso,
    head,
    arms: { "-1": armRight, "1": armLeft },
    legs: { "-1": legRight, "1": legLeft },
    chestLogo,
    thighLogo,
    cloth,
    skeletons,
  };
}

export function applyRutexLogoTexture(
  rig: BodyRig,
  texture: THREE.Texture,
  aspect: number,
): void {
  const ratio = aspect / LOGO_ASPECT;
  for (const mesh of [rig.chestLogo, rig.thighLogo]) {
    const material = mesh.material as THREE.MeshStandardMaterial;
    material.map = texture;
    material.needsUpdate = true;
    mesh.visible = true;
    mesh.scale.x = ratio;
  }
}
