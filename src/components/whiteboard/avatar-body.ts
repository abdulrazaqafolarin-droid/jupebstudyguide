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
  { y: 0.88, rx: 0.234, rzFront: 0.153, rzBack: 0.145 },
  { y: 0.94, rx: 0.241, rzFront: 0.164, rzBack: 0.15 },
  { y: 1.02, rx: 0.248, rzFront: 0.171, rzBack: 0.153 },
  { y: 1.12, rx: 0.253, rzFront: 0.176, rzBack: 0.155 },
  { y: 1.22, rx: 0.257, rzFront: 0.181, rzBack: 0.157 },
  { y: 1.32, rx: 0.261, rzFront: 0.175, rzBack: 0.155 },
  { y: 1.4, rx: 0.266, rzFront: 0.161, rzBack: 0.151 },
  { y: 1.44, rx: 0.245, rzFront: 0.141, rzBack: 0.138 },
  { y: 1.47, rx: 0.192, rzFront: 0.116, rzBack: 0.121 },
  { y: 1.49, rx: 0.125, rzFront: 0.094, rzBack: 0.102 },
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
      const hemFold = 0.009 * Math.exp(-Math.pow((y - 0.965) / 0.06, 2)) * Math.sin(theta * 5 + 0.8);
      const midFold = 0.006 * Math.exp(-Math.pow((y - 1.12) / 0.14, 2)) * Math.sin(theta * 3 - 0.4);
      const chestFold = 0.004 * Math.exp(-Math.pow((y - 1.36) / 0.08, 2)) * Math.sin(theta * 4 + 1.7);
      return 1 + hemFold + midFold + chestFold;
    },
  });
  geometry.translate(0, -HIP_Y, 0);
  parent.add(new THREE.Mesh(geometry, materials.hoodie));

  // Ribbed hoodie hem.
  const hem = new THREE.Mesh(
    makeRibbedBandGeometry(
      [
        { y: 0.79, rx: 0.226, rzFront: 0.148, rzBack: 0.14 },
        { y: 0.815, rx: 0.235, rzFront: 0.155, rzBack: 0.145 },
        { y: 0.85, rx: 0.2375, rzFront: 0.157, rzBack: 0.146 },
        { y: 0.88, rx: 0.2355, rzFront: 0.155, rzBack: 0.144 },
        { y: 0.9, rx: 0.231, rzFront: 0.15, rzBack: 0.14 },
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
      const y = 0.892 + v * (1.075 - 0.892);
      const halfW = 0.174 - 0.052 * v;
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
      const y = 0.895 + t * (1.071 - 0.895);
      const halfW = 0.174 - 0.052 * t;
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
    const x = -0.122 + (i / 12) * 0.244;
    const y = 1.073;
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
  const back = makeLoftGeometry(
    [
      { y: 1.33, rx: 0.14, rzFront: 0.055, rzBack: 0.05, zCenter: -0.095 },
      { y: 1.4, rx: 0.168, rzFront: 0.068, rzBack: 0.068, zCenter: -0.078 },
      { y: 1.45, rx: 0.152, rzFront: 0.055, rzBack: 0.07, zCenter: -0.07 },
      { y: 1.49, rx: 0.118, rzFront: 0.036, rzBack: 0.062, zCenter: -0.058 },
      { y: 1.515, rx: 0.07, rzFront: 0.022, rzBack: 0.042, zCenter: -0.045 },
    ],
    { radialSegments: 36, ySegments: 24, capBottom: true, capTop: true },
  );
  back.translate(0, -HIP_Y, 0);
  parent.add(new THREE.Mesh(back, materials.hoodie));

  parent.add(
    makeRoll(
      [
        [-0.086, 1.36, 0.15],
        [-0.12, 1.398, 0.108],
        [-0.14, 1.452, 0.05],
        [-0.146, 1.492, -0.01],
        [-0.11, 1.514, -0.07],
        [0, 1.522, -0.102],
        [0.11, 1.514, -0.07],
        [0.146, 1.492, -0.01],
        [0.14, 1.452, 0.05],
        [0.12, 1.398, 0.108],
        [0.086, 1.36, 0.15],
      ],
      [0.016, 0.024, 0.03, 0.034, 0.037, 0.038, 0.037, 0.034, 0.03, 0.024, 0.016],
      materials.hoodie,
    ),
  );
  parent.add(
    makeRoll(
      [
        [-0.088, 1.35, 0.144],
        [-0.124, 1.39, 0.102],
        [-0.14, 1.44, 0.042],
        [-0.142, 1.478, -0.018],
        [-0.099, 1.5, -0.066],
        [0, 1.508, -0.088],
        [0.099, 1.5, -0.066],
        [0.142, 1.478, -0.018],
        [0.14, 1.44, 0.042],
        [0.124, 1.39, 0.102],
        [0.088, 1.35, 0.144],
      ],
      [0.012, 0.017, 0.021, 0.024, 0.026, 0.027, 0.026, 0.024, 0.021, 0.017, 0.012],
      materials.hoodieShade,
    ),
  );

  for (const s of [-1, 1]) {
    const stringPath: Vec3[] = [];
    const ys = [1.398, 1.387, 1.377, 1.368];
    for (const y of ys) {
      const x = s * (0.054 + (1.398 - y) * 0.08);
      stringPath.push([x, y - HIP_Y, torsoSection(TORSO_STATIONS, x, y, true) + 0.013]);
    }
    parent.add(
      new THREE.Mesh(
        makeTubeAlongPath(stringPath, 0.0048, 12, 8, new THREE.Vector3(0, 0, 1)),
        materials.drawstring,
      ),
    );
    const endX = s * (0.054 + (1.398 - 1.368) * 0.08);
    const tipPath: Vec3[] = [
      [endX, 1.37 - HIP_Y, torsoSection(TORSO_STATIONS, endX, 1.37, true) + 0.013],
      [endX, 1.349 - HIP_Y, torsoSection(TORSO_STATIONS, endX, 1.349, true) + 0.014],
    ];
    parent.add(
      new THREE.Mesh(
        makeTubeAlongPath(tipPath, 0.0068, 6, 10, new THREE.Vector3(0, 0, 1)),
        materials.metal,
      ),
    );
  }
}

function makeNeck(materials: AvatarMaterials, parent: THREE.Object3D): void {
  const geometry = makeLoftGeometry(
    [
      { y: 1.42, rx: 0.078, rzFront: 0.075, rzBack: 0.078, zCenter: -0.008 },
      { y: 1.47, rx: 0.071, rzFront: 0.069, rzBack: 0.072, zCenter: -0.006 },
      { y: 1.52, rx: 0.066, rzFront: 0.064, rzBack: 0.067, zCenter: -0.003 },
      { y: 1.56, rx: 0.066, rzFront: 0.065, rzBack: 0.066, zCenter: 0 },
    ],
    { radialSegments: 28, ySegments: 16, capBottom: true, capTop: true },
  );
  geometry.translate(0, -HIP_Y, 0);
  parent.add(new THREE.Mesh(geometry, materials.skin));
}

function makePelvis(materials: AvatarMaterials, parent: THREE.Object3D): void {
  const geometry = makeLoftGeometry(
    [
      { y: 0.852, rx: 0.085, rzFront: 0.095, rzBack: 0.105 },
      { y: 0.864, rx: 0.142, rzFront: 0.115, rzBack: 0.122 },
      { y: 0.88, rx: 0.18, rzFront: 0.132, rzBack: 0.138 },
      { y: 0.9, rx: 0.214, rzFront: 0.145, rzBack: 0.148 },
      { y: 0.92, rx: 0.22, rzFront: 0.148, rzBack: 0.148 },
      { y: 0.945, rx: 0.211, rzFront: 0.142, rzBack: 0.142 },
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
  const chestWidth = 0.235;
  const chestHeight = chestWidth / LOGO_ASPECT;
  const chestCenterY = 1.315;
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
