import * as THREE from "three";
import { makeFabricBumpTexture, makeIrisTexture } from "./avatar-assets";

export interface AvatarMaterials {
  skin: THREE.MeshPhysicalMaterial;
  skinPatch: THREE.MeshPhysicalMaterial;
  skinEarInner: THREE.MeshPhysicalMaterial;
  skinCrease: THREE.MeshStandardMaterial;
  hairCap: THREE.MeshStandardMaterial;
  curl: THREE.MeshStandardMaterial;
  hoodie: THREE.MeshPhysicalMaterial;
  hoodieShade: THREE.MeshPhysicalMaterial;
  ribbed: THREE.MeshPhysicalMaterial;
  pants: THREE.MeshPhysicalMaterial;
  seam: THREE.MeshStandardMaterial;
  shoeWhite: THREE.MeshPhysicalMaterial;
  shoeTongue: THREE.MeshPhysicalMaterial;
  sole: THREE.MeshPhysicalMaterial;
  outsole: THREE.MeshStandardMaterial;
  lace: THREE.MeshStandardMaterial;
  eyeWhite: THREE.MeshPhysicalMaterial;
  iris: THREE.MeshPhysicalMaterial;
  catchlight: THREE.MeshBasicMaterial;
  brow: THREE.MeshStandardMaterial;
  lash: THREE.MeshStandardMaterial;
  lipUpper: THREE.MeshPhysicalMaterial;
  lipLower: THREE.MeshPhysicalMaterial;
  mouthDark: THREE.MeshStandardMaterial;
  teeth: THREE.MeshStandardMaterial;
  tongue: THREE.MeshStandardMaterial;
  drawstring: THREE.MeshPhysicalMaterial;
  metal: THREE.MeshStandardMaterial;
  chestLogo: THREE.MeshStandardMaterial;
  thighLogo: THREE.MeshStandardMaterial;
}

export function makeAvatarMaterials(): AvatarMaterials {
  const fabricBump = makeFabricBumpTexture();
  const irisMap = makeIrisTexture();
  const clothPhysical = (
    color: number,
    roughness: number,
    sheen: number,
    bumpScale = 0.0011,
  ) =>
    new THREE.MeshPhysicalMaterial({
      color,
      roughness,
      metalness: 0,
      sheen,
      sheenColor: new THREE.Color(0xfffaf2),
      sheenRoughness: 0.72,
      bumpMap: fabricBump ?? undefined,
      bumpScale,
    });

  const skin = new THREE.MeshPhysicalMaterial({
    color: 0xac6f4e,
    roughness: 0.52,
    metalness: 0,
    clearcoat: 0.03,
    clearcoatRoughness: 0.62,
    sheen: 0.22,
    sheenColor: new THREE.Color(0xd99d79),
    sheenRoughness: 0.85,
  });

  const skinPatch = skin.clone();
  skinPatch.side = THREE.DoubleSide;

  const logoOptions: THREE.MeshStandardMaterialParameters = {
    color: 0xffffff,
    roughness: 0.72,
    metalness: 0,
    transparent: true,
    alphaTest: 0.02,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  };

  return {
    skin,
    skinPatch,
    skinEarInner: new THREE.MeshPhysicalMaterial({
      color: 0x8b5238,
      roughness: 0.62,
      metalness: 0,
      sheen: 0.15,
      sheenColor: new THREE.Color(0xb87a5a),
    }),
    skinCrease: new THREE.MeshStandardMaterial({ color: 0x8d5840, roughness: 0.7 }),
    hairCap: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.9,
      metalness: 0,
    }),
    curl: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.82,
      metalness: 0,
    }),
    hoodie: clothPhysical(0xe8e7e2, 0.82, 0.46, 0.0012),
    hoodieShade: clothPhysical(0xdcdad4, 0.88, 0.34, 0.001),
    ribbed: clothPhysical(0xe2e0da, 0.86, 0.36, 0.0009),
    pants: clothPhysical(0xe6e5e0, 0.84, 0.4, 0.0011),
    seam: new THREE.MeshStandardMaterial({ color: 0xc6c3bc, roughness: 0.88 }),
    shoeWhite: new THREE.MeshPhysicalMaterial({
      color: 0xefeee9,
      roughness: 0.5,
      metalness: 0,
      clearcoat: 0.18,
      clearcoatRoughness: 0.62,
      sheen: 0.18,
      sheenColor: new THREE.Color(0xffffff),
      sheenRoughness: 0.65,
    }),
    shoeTongue: new THREE.MeshPhysicalMaterial({
      color: 0xebe9e4,
      roughness: 0.62,
      metalness: 0,
      sheen: 0.28,
      sheenColor: new THREE.Color(0xffffff),
      sheenRoughness: 0.7,
    }),
    sole: new THREE.MeshPhysicalMaterial({
      color: 0xf2f1ec,
      roughness: 0.66,
      metalness: 0,
      clearcoat: 0.08,
    }),
    outsole: new THREE.MeshStandardMaterial({ color: 0xd5d3cd, roughness: 0.8 }),
    lace: new THREE.MeshStandardMaterial({ color: 0xf5f3ee, roughness: 0.78 }),
    eyeWhite: new THREE.MeshPhysicalMaterial({
      color: 0xf4efe8,
      roughness: 0.22,
      metalness: 0,
      clearcoat: 0.65,
      clearcoatRoughness: 0.12,
    }),
    iris: new THREE.MeshPhysicalMaterial({
      map: irisMap ?? undefined,
      color: irisMap ? 0xffffff : 0x6b4124,
      roughness: 0.22,
      metalness: 0,
      clearcoat: 0.55,
      clearcoatRoughness: 0.08,
    }),
    catchlight: new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
    brow: new THREE.MeshStandardMaterial({
      color: 0x2a1810,
      roughness: 0.78,
      metalness: 0,
      side: THREE.DoubleSide,
    }),
    lash: new THREE.MeshStandardMaterial({
      color: 0x2a170f,
      roughness: 0.72,
      metalness: 0,
    }),
    lipUpper: new THREE.MeshPhysicalMaterial({
      color: 0xa2644c,
      roughness: 0.62,
      metalness: 0,
      sheen: 0.12,
      sheenColor: new THREE.Color(0xb87860),
      side: THREE.DoubleSide,
    }),
    lipLower: new THREE.MeshPhysicalMaterial({
      color: 0xb07159,
      roughness: 0.58,
      metalness: 0,
      sheen: 0.16,
      sheenColor: new THREE.Color(0xc4876c),
      side: THREE.DoubleSide,
    }),
    mouthDark: new THREE.MeshStandardMaterial({ color: 0x2b110d, roughness: 0.82 }),
    teeth: new THREE.MeshStandardMaterial({ color: 0xe8dece, roughness: 0.36 }),
    tongue: new THREE.MeshStandardMaterial({ color: 0x773a32, roughness: 0.62 }),
    drawstring: clothPhysical(0xefede8, 0.8, 0.25, 0),
    metal: new THREE.MeshStandardMaterial({
      color: 0xcfcdc8,
      roughness: 0.28,
      metalness: 0.85,
    }),
    chestLogo: new THREE.MeshStandardMaterial(logoOptions),
    thighLogo: new THREE.MeshStandardMaterial(logoOptions),
  };
}
