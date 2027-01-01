import * as THREE from "three";
import { makeFabricBumpTexture, makeIrisTexture, makeTongueMarkTexture } from "./avatar-assets";

export interface AvatarMaterials {
  skin: THREE.MeshPhysicalMaterial;
  skinFace: THREE.MeshPhysicalMaterial;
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
  lipUpper: THREE.MeshStandardMaterial;
  lipLower: THREE.MeshStandardMaterial;
  mouthDark: THREE.MeshStandardMaterial;
  teeth: THREE.MeshStandardMaterial;
  tongue: THREE.MeshStandardMaterial;
  drawstring: THREE.MeshPhysicalMaterial;
  metal: THREE.MeshStandardMaterial;
  eyelet: THREE.MeshStandardMaterial;
  nail: THREE.MeshPhysicalMaterial;
  tongueMark: THREE.MeshStandardMaterial;
  chestLogo: THREE.MeshStandardMaterial;
  thighLogo: THREE.MeshStandardMaterial;
}

export function makeAvatarMaterials(): AvatarMaterials {
  const fabricBump = makeFabricBumpTexture();
  const irisMap = makeIrisTexture();
  const tongueMarkMap = makeTongueMarkTexture();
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
    color: 0x8d5842,
    roughness: 0.58,
    metalness: 0,
    clearcoat: 0.03,
    clearcoatRoughness: 0.6,
    sheen: 0.1,
    sheenColor: new THREE.Color(0xb2765b),
    sheenRoughness: 0.84,
  });

  // Face version of the skin material that multiplies per-vertex blush and
  // shading painted into the head geometry.
  const skinFace = skin.clone();
  skinFace.vertexColors = true;

  const skinPatch = skin.clone();
  skinPatch.side = THREE.DoubleSide;
  // Eyelid skin reads a touch deeper and warmer than the cheek plane.
  skinPatch.color = new THREE.Color(0x875340);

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
    skinFace,
    skinPatch,
    skinEarInner: new THREE.MeshPhysicalMaterial({
      color: 0x6e4030,
      roughness: 0.64,
      metalness: 0,
      sheen: 0.1,
      sheenColor: new THREE.Color(0x93604a),
      side: THREE.DoubleSide,
    }),
    skinCrease: new THREE.MeshStandardMaterial({ color: 0x6a3d2d, roughness: 0.74 }),
    hairCap: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.92,
      metalness: 0,
      side: THREE.DoubleSide,
    }),
    curl: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.94,
      metalness: 0,
      envMapIntensity: 0.38,
      side: THREE.DoubleSide,
    }),
    hoodie: clothPhysical(0xded8ce, 0.86, 0.4, 0.0011),
    hoodieShade: clothPhysical(0xd1cbc0, 0.9, 0.28, 0.001),
    ribbed: clothPhysical(0xd4cec3, 0.88, 0.32, 0.001),
    pants: clothPhysical(0xdcd6cc, 0.87, 0.36, 0.001),
    seam: new THREE.MeshStandardMaterial({ color: 0xbcb6ac, roughness: 0.9 }),
    shoeWhite: new THREE.MeshPhysicalMaterial({
      color: 0xefeee9,
      roughness: 0.54,
      metalness: 0,
      clearcoat: 0.14,
      clearcoatRoughness: 0.66,
      sheen: 0.16,
      sheenColor: new THREE.Color(0xffffff),
      sheenRoughness: 0.68,
    }),
    shoeTongue: new THREE.MeshPhysicalMaterial({
      color: 0xe7e4dd,
      roughness: 0.68,
      metalness: 0,
      sheen: 0.24,
      sheenColor: new THREE.Color(0xffffff),
      sheenRoughness: 0.72,
    }),
    sole: new THREE.MeshPhysicalMaterial({
      color: 0xf2f1ec,
      roughness: 0.68,
      metalness: 0,
      clearcoat: 0.06,
    }),
    outsole: new THREE.MeshStandardMaterial({ color: 0xcfccc5, roughness: 0.82 }),
    lace: new THREE.MeshStandardMaterial({ color: 0xf1efea, roughness: 0.88 }),
    eyeWhite: new THREE.MeshPhysicalMaterial({
      color: 0x8d7865,
      roughness: 0.55,
      metalness: 0,
      clearcoat: 0.06,
      clearcoatRoughness: 0.34,
    }),
    iris: new THREE.MeshPhysicalMaterial({
      map: irisMap ?? undefined,
      color: irisMap ? 0xffffff : 0x55331d,
      roughness: 0.24,
      metalness: 0,
      clearcoat: 0.32,
      clearcoatRoughness: 0.14,
    }),
    catchlight: new THREE.MeshBasicMaterial({ color: 0xfdf6ec, toneMapped: false }),
    brow: new THREE.MeshStandardMaterial({
      color: 0x3a2517,
      roughness: 0.86,
      metalness: 0,
      side: THREE.DoubleSide,
    }),
    lash: new THREE.MeshStandardMaterial({
      color: 0x1b100a,
      roughness: 0.76,
      metalness: 0,
    }),
    lipUpper: new THREE.MeshStandardMaterial({
      color: 0x743c2f,
      roughness: 0.68,
      metalness: 0,
      side: THREE.DoubleSide,
    }),
    lipLower: new THREE.MeshStandardMaterial({
      color: 0x87483a,
      roughness: 0.64,
      metalness: 0,
      side: THREE.DoubleSide,
    }),
    mouthDark: new THREE.MeshStandardMaterial({ color: 0x29100c, roughness: 0.84 }),
    teeth: new THREE.MeshStandardMaterial({ color: 0xe5dbcb, roughness: 0.38 }),
    tongue: new THREE.MeshStandardMaterial({ color: 0x72372f, roughness: 0.64 }),
    drawstring: clothPhysical(0xefede8, 0.82, 0.24, 0),
    metal: new THREE.MeshStandardMaterial({
      color: 0xb8b6b0,
      roughness: 0.32,
      metalness: 0.9,
    }),
    eyelet: new THREE.MeshStandardMaterial({ color: 0xd6d2ca, roughness: 0.62 }),
    nail: new THREE.MeshPhysicalMaterial({
      color: 0xb27e68,
      roughness: 0.5,
      clearcoat: 0.12,
      clearcoatRoughness: 0.45,
      sheen: 0.1,
      sheenColor: new THREE.Color(0xdab7a3),
    }),
    tongueMark: new THREE.MeshStandardMaterial({
      map: tongueMarkMap ?? undefined,
      color: 0xffffff,
      transparent: true,
      alphaTest: 0.08,
      roughness: 0.8,
      metalness: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    chestLogo: new THREE.MeshStandardMaterial(logoOptions),
    thighLogo: new THREE.MeshStandardMaterial(logoOptions),
  };
}
