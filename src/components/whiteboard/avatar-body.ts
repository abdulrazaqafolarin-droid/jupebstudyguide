import * as THREE from "three";
import {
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
import { buildHead, type HeadRig } from "./avatar-head";
import { buildArm, buildLeg, getLegRadii, LEG_CENTER_Z, type ArmRig, type LegRig } from "./avatar-limbs";
import { HEAD_CENTER_Y, HIP_Y, LOGO_ASPECT } from "./avatar-constants";

const TORSO_STATIONS: LoftStation[] = [
  { y: 0.88, rx: 0.206, rzFront: 0.143, rzBack: 0.136 },
  { y: 0.94, rx: 0.212, rzFront: 0.152, rzBack: 0.142 },
  { y: 1.02, rx: 0.216, rzFront: 0.157, rzBack: 0.146 },
  { y: 1.12, rx: 0.22, rzFront: 0.163, rzBack: 0.148 },
  { y: 1.22, rx: 0.223, rzFront: 0.166, rzBack: 0.15 },
  { y: 1.32, rx: 0.226, rzFront: 0.161, rzBack: 0.148 },
  { y: 1.4, rx: 0.228, rzFront: 0.149, rzBack: 0.144 },
  { y: 1.43, rx: 0.186, rzFront: 0.138, rzBack: 0.136 },
  { y: 1.452, rx: 0.148, rzFront: 0.123, rzBack: 0.126 },
  { y: 1.47, rx: 0.116, rzFront: 0.104, rzBack: 0.11 },
  { y: 1.486, rx: 0.09, rzFront: 0.086, rzBack: 0.093 },
  { y: 1.5, rx: 0.072, rzFront: 0.072, rzBack: 0.08 },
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
    radialSegments: 56,
    ySegments: 52,
    radialScale: (theta, y) => {
      const hemFold = 0.026 * Math.exp(-Math.pow((y - 0.965) / 0.06, 2)) * Math.sin(theta * 5 + 0.8);
      const midFold = 0.016 * Math.exp(-Math.pow((y - 1.12) / 0.14, 2)) * Math.sin(theta * 3 - 0.4);
      const chestFold = 0.01 * Math.exp(-Math.pow((y - 1.36) / 0.08, 2)) * Math.sin(theta * 4 + 1.7);
      return 1 + hemFold + midFold + chestFold;
    },
  });
  geometry.translate(0, -HIP_Y, 0);
  parent.add(new THREE.Mesh(geometry, materials.hoodie));

  // Ribbed hoodie hem.
  const hem = new THREE.Mesh(
    makeRibbedBandGeometry(
      [
        { y: 0.79, rx: 0.198, rzFront: 0.139, rzBack: 0.132 },
        { y: 0.815, rx: 0.207, rzFront: 0.146, rzBack: 0.138 },
        { y: 0.85, rx: 0.21, rzFront: 0.148, rzBack: 0.139 },
        { y: 0.88, rx: 0.208, rzFront: 0.146, rzBack: 0.137 },
        { y: 0.9, rx: 0.203, rzFront: 0.141, rzBack: 0.133 },
      ],
      { radialSegments: 176, ySegments: 12, ribs: 44, ribDepth: 0.006, capBottom: false, capTop: false },
    ),
    materials.ribbed,
  );
  hem.geometry.translate(0, -HIP_Y, 0);
  parent.add(hem);

  // Kangaroo pocket panel conforming to the torso front.
  const pocket = new THREE.Mesh(
    makeParametricGeometry(28, 18, (u, v) => {
      const y = 0.888 + v * (1.062 - 0.888);
      const halfW = 0.146 - 0.042 * v;
      const x = (u * 2 - 1) * halfW;
      return [x, y - HIP_Y, torsoSection(TORSO_STATIONS, x, y, true) + 0.007];
    }),
    materials.hoodie,
  );
  parent.add(pocket);
  for (const s of [-1, 1]) {
    const path: Vec3[] = [];
    for (let i = 0; i <= 14; i += 1) {
      const t = i / 14;
      const y = 0.891 + t * (1.058 - 0.891);
      const halfW = 0.146 - 0.042 * t;
      const x = s * halfW;
      path.push([x, y - HIP_Y, torsoSection(TORSO_STATIONS, x, y, true) + 0.0095]);
    }
    parent.add(
      new THREE.Mesh(
        makeTubeAlongPath(path, 0.0022, 24, 6, new THREE.Vector3(0, 0, 1)),
        materials.seam,
      ),
    );
  }
  const topPath: Vec3[] = [];
  for (let i = 0; i <= 12; i += 1) {
    const x = -0.104 + (i / 12) * 0.208;
    const y = 1.06;
    topPath.push([x, y - HIP_Y, torsoSection(TORSO_STATIONS, x, y, true) + 0.0095]);
  }
  parent.add(
    new THREE.Mesh(
      makeTubeAlongPath(topPath, 0.0022, 22, 6, new THREE.Vector3(0, 0, 1)),
      materials.seam,
    ),
  );
}

function makeHood(materials: AvatarMaterials, parent: THREE.Object3D): void {
  // Folded hood resting behind the neck, rising toward the jawline.
  const back = makeLoftGeometry(
    [
      { y: 1.35, rx: 0.148, rzFront: 0.05, rzBack: 0.056, zCenter: -0.088 },
      { y: 1.42, rx: 0.172, rzFront: 0.062, rzBack: 0.082, zCenter: -0.072 },
      { y: 1.49, rx: 0.164, rzFront: 0.056, rzBack: 0.092, zCenter: -0.058 },
      { y: 1.53, rx: 0.142, rzFront: 0.04, rzBack: 0.084, zCenter: -0.052 },
      { y: 1.556, rx: 0.1, rzFront: 0.026, rzBack: 0.064, zCenter: -0.048 },
    ],
    { radialSegments: 36, ySegments: 26, capBottom: true, capTop: true },
  );
  back.translate(0, -HIP_Y, 0);
  parent.add(new THREE.Mesh(back, materials.hoodie));

  // Open collar: thick rolled edge sweeping from the V at the upper chest,
  // around the sides of the neck and behind it.
  parent.add(
    makeRoll(
      [
        [-0.026, 1.428, 0.152],
        [-0.06, 1.446, 0.146],
        [-0.104, 1.478, 0.114],
        [-0.14, 1.518, 0.048],
        [-0.155, 1.548, -0.022],
        [-0.115, 1.562, -0.084],
        [0, 1.568, -0.112],
        [0.115, 1.562, -0.084],
        [0.155, 1.548, -0.022],
        [0.14, 1.518, 0.048],
        [0.104, 1.478, 0.114],
        [0.06, 1.446, 0.146],
        [0.026, 1.428, 0.152],
      ],
      [0.011, 0.015, 0.019, 0.023, 0.025, 0.026, 0.027, 0.026, 0.025, 0.023, 0.019, 0.015, 0.011],
      materials.hoodie,
    ),
  );
  // Shaded inner fold peeking beneath the outer roll around the V opening.
  parent.add(
    makeRoll(
      [
        [-0.018, 1.417, 0.148],
        [-0.048, 1.435, 0.142],
        [-0.09, 1.466, 0.108],
        [-0.127, 1.508, 0.04],
        [-0.142, 1.539, -0.026],
        [-0.105, 1.552, -0.082],
        [0, 1.556, -0.104],
        [0.105, 1.552, -0.082],
        [0.142, 1.539, -0.026],
        [0.127, 1.508, 0.04],
        [0.09, 1.466, 0.108],
        [0.048, 1.435, 0.142],
        [0.018, 1.417, 0.148],
      ],
      [0.007, 0.01, 0.013, 0.016, 0.018, 0.019, 0.019, 0.019, 0.018, 0.016, 0.013, 0.01, 0.007],
      materials.hoodieShade,
    ),
  );

  for (const s of [-1, 1]) {
    const xAt = (y: number) => s * (0.03 + (1.432 - y) * 0.055);
    const zAt = (y: number) => torsoSection(TORSO_STATIONS, xAt(y), y, true) + 0.015;
    const stringPath: Vec3[] = [];
    for (const y of [1.432, 1.416, 1.4, 1.386, 1.374]) {
      stringPath.push([xAt(y), y - HIP_Y, zAt(y)]);
    }
    parent.add(
      new THREE.Mesh(
        makeTubeAlongPath(stringPath, 0.0042, 12, 8, new THREE.Vector3(0, 0, 1)),
        materials.drawstring,
      ),
    );
    const tipPath: Vec3[] = [];
    for (const y of [1.376, 1.364, 1.35]) {
      tipPath.push([xAt(y), y - HIP_Y, zAt(y) + 0.001]);
    }
    parent.add(
      new THREE.Mesh(
        makeTubeAlongPath(tipPath, [0.0054, 0.0052, 0.0044], 8, 10, new THREE.Vector3(0, 0, 1)),
        materials.metal,
      ),
    );
  }
}

function makeNeck(materials: AvatarMaterials, parent: THREE.Object3D): void {
  const geometry = makeLoftGeometry(
    [
      { y: 1.4, rx: 0.078, rzFront: 0.066, rzBack: 0.072, zCenter: -0.014 },
      { y: 1.44, rx: 0.068, rzFront: 0.06, rzBack: 0.066, zCenter: -0.014 },
      { y: 1.49, rx: 0.061, rzFront: 0.055, rzBack: 0.062, zCenter: -0.014 },
      { y: 1.54, rx: 0.058, rzFront: 0.053, rzBack: 0.061, zCenter: -0.016 },
      { y: 1.6, rx: 0.06, rzFront: 0.055, rzBack: 0.063, zCenter: -0.01 },
    ],
    { radialSegments: 28, ySegments: 18, capBottom: true, capTop: true },
  );
  geometry.translate(0, -HIP_Y, 0);
  parent.add(new THREE.Mesh(geometry, materials.skin));
}

function makePelvis(materials: AvatarMaterials, parent: THREE.Object3D): void {
  const geometry = makeLoftGeometry(
    [
      { y: 0.852, rx: 0.08, rzFront: 0.09, rzBack: 0.1 },
      { y: 0.864, rx: 0.132, rzFront: 0.108, rzBack: 0.115 },
      { y: 0.88, rx: 0.168, rzFront: 0.124, rzBack: 0.13 },
      { y: 0.9, rx: 0.196, rzFront: 0.136, rzBack: 0.14 },
      { y: 0.92, rx: 0.202, rzFront: 0.139, rzBack: 0.14 },
      { y: 0.945, rx: 0.196, rzFront: 0.134, rzBack: 0.135 },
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
  makeHood(materials, torso);
  makeNeck(materials, torso);

  // Chest logo decal conforming to the hoodie chest and preserving aspect.
  const chestWidth = 0.218;
  const chestHeight = chestWidth / LOGO_ASPECT;
  const chestCenterY = 1.305;
  const chestLogo = new THREE.Mesh(
    makeParametricGeometry(26, 18, (u, v) => {
      const x = (u * 2 - 1) * (chestWidth * 0.5);
      const y = chestCenterY + (v * 2 - 1) * (chestHeight * 0.5);
      return [x, y - HIP_Y, torsoSection(TORSO_STATIONS, x, y, true) + 0.0065];
    }),
    materials.chestLogo,
  );
  chestLogo.visible = false;
  chestLogo.renderOrder = 3;
  torso.add(chestLogo);

  const head = buildHead(materials);
  head.root.position.set(0, HEAD_CENTER_Y - HIP_Y, 0);
  torso.add(head.root);

  const armLeft = buildArm(1, materials, torso);
  const armRight = buildArm(-1, materials, torso);
  const legLeft = buildLeg(1, materials, hips);
  const legRight = buildLeg(-1, materials, hips);

  // Small RUTEX decal on the character's left thigh (viewer's right).
  const thighWidth = 0.072;
  const thighHeight = thighWidth / LOGO_ASPECT;
  const thighLocalCenterX = 0.011;
  const thighLocalCenterY = 0.73 - HIP_Y;
  const thighLogo = new THREE.Mesh(
    makeParametricGeometry(18, 14, (u, v) => {
      const x = thighLocalCenterX + (u * 2 - 1) * (thighWidth * 0.5);
      const y = thighLocalCenterY + (v * 2 - 1) * (thighHeight * 0.5);
      const worldY = y + HIP_Y;
      const radii = getLegRadii(worldY);
      const ratio = Math.max(-0.98, Math.min(0.98, x / (radii.rx * 0.96)));
      const z = LEG_CENTER_Z + radii.rz * Math.sqrt(1 - ratio * ratio) + 0.0028;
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
