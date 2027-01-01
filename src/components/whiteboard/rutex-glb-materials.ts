import * as THREE from "three";

/**
 * Refined RUTEX avatar GLB (the "RUTEX build" mesh, locally healed and re-trimmed)
 * plus the material map / light rig used by both the preview harness and the app.
 */
export const RUTEX_GLB_URL = "/rutex_character_refined.glb";

export function createRutexMaterials(): Record<string, THREE.Material> {
  // The GLB is built from interlocking cut shells: render both sides so seams show
  // fabric/skin instead of dark voids.
  const DS = THREE.DoubleSide;
  const phys = (o: THREE.MeshPhysicalMaterialParameters) =>
    new THREE.MeshPhysicalMaterial({ side: DS, ...o });
  const std = (o: THREE.MeshStandardMaterialParameters) =>
    new THREE.MeshStandardMaterial({ side: DS, ...o });

  const curls = phys({
    color: 0x5a3521,
    roughness: 0.62,
    metalness: 0,
    sheen: 0.35,
    sheenColor: new THREE.Color(0x9a6a45),
    sheenRoughness: 0.6,
  });
  // Vertex-coloured alpha fade overlays (hairline / cloth seam softeners).
  const vertexFade = () =>
    phys({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      roughness: 0.84,
      metalness: 0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
  const hoodie = phys({
    color: 0xe8e3d9,
    roughness: 0.87,
    metalness: 0,
    sheen: 0.45,
    sheenColor: new THREE.Color(0xffffff),
    sheenRoughness: 0.55,
  });
  const pants = phys({
    color: 0xe4e0d8,
    roughness: 0.88,
    metalness: 0,
    sheen: 0.4,
    sheenColor: new THREE.Color(0xffffff),
    sheenRoughness: 0.6,
  });

  return {
    Skin: phys({
      color: 0xa9653f,
      roughness: 0.56,
      metalness: 0,
      clearcoat: 0.05,
      clearcoatRoughness: 0.55,
      sheen: 0.28,
      sheenColor: new THREE.Color(0xd99a76),
      sheenRoughness: 0.72,
    }),
    Hair_Curls: curls,
    Hair_Fringe: curls,
    Hair_Sides: phys({ color: 0x35201a, roughness: 0.74, metalness: 0 }),
    // Soft fade band laid over the hairline seam (vertex-coloured, alpha fades onto the skin).
    Hair_Fade: vertexFade(),
    Cloth_Fade: vertexFade(),
    Neck_Wall: phys({ color: 0xffffff, vertexColors: true, roughness: 0.62, metalness: 0 }),
    Hoodie: hoodie,
    Hoodie_Collar: hoodie,
    Hoodie_Cuff: hoodie,
    Hoodie_Patch: hoodie,
    Pants: pants,
    Shoes: phys({
      color: 0xe7e3db,
      roughness: 0.62,
      metalness: 0,
      clearcoat: 0.08,
      clearcoatRoughness: 0.6,
      sheen: 0.2,
      sheenColor: new THREE.Color(0xffffff),
      sheenRoughness: 0.7,
    }),
    Soles: std({ color: 0xd6d1c8, roughness: 0.7, metalness: 0 }),
    Soles_Rim: std({ color: 0xdcd7ce, roughness: 0.66, metalness: 0 }),
    Post: std({ color: 0x23262d, roughness: 0.42, metalness: 0.35 }),
    Eye_White: phys({
      color: 0xdad3c9,
      roughness: 0.26,
      metalness: 0,
      clearcoat: 0.35,
      clearcoatRoughness: 0.2,
    }),
    Iris: phys({
      color: 0x5c3519,
      roughness: 0.18,
      metalness: 0,
      clearcoat: 0.55,
      clearcoatRoughness: 0.1,
    }),
    Pupil: phys({
      color: 0x0a0706,
      roughness: 0.12,
      metalness: 0,
      clearcoat: 0.5,
      clearcoatRoughness: 0.1,
    }),
    Eye_Shine: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    Lash: std({ color: 0x150d09, roughness: 0.72, metalness: 0 }),
    Brows: std({ color: 0x181009, roughness: 0.72, metalness: 0 }),
    Lip_Line: std({ color: 0x5f2f21, roughness: 0.72, metalness: 0 }),
    Lower_Lip: phys({
      color: 0xa25f48,
      roughness: 0.5,
      metalness: 0,
      clearcoat: 0.06,
      clearcoatRoughness: 0.5,
    }),
    Navy: phys({
      color: 0x1e3a66,
      roughness: 0.55,
      metalness: 0,
      clearcoat: 0.2,
      clearcoatRoughness: 0.4,
    }),
    Teal: phys({
      color: 0x28b0b7,
      roughness: 0.5,
      metalness: 0,
      clearcoat: 0.2,
      clearcoatRoughness: 0.4,
    }),
    White_Trim: std({ color: 0xf4f2ee, roughness: 0.6, metalness: 0 }),
    Metal: std({ color: 0x9aa0a8, roughness: 0.3, metalness: 0.8 }),
  };
}

/** Swap in the refined RUTEX materials by part name. Returns the number of parts updated. */
export function applyRutexRefinements(root: THREE.Object3D): number {
  const mats = createRutexMaterials();
  let applied = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mats[mesh.name];
    if (mat) {
      mesh.material = mat;
      applied++;
    }
  });
  return applied;
}

/** Soft studio rig: warm key from screen-left-top, cool fill from right, warm rim from behind. */
export function addRutexLightRig(scene: THREE.Scene): void {
  scene.add(new THREE.HemisphereLight(0xfff4e6, 0xc4b4a4, 0.72));
  const key = new THREE.DirectionalLight(0xfff1de, 2.15);
  key.position.set(-2.1, 3.2, 4.2);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xcfe0ff, 0.7);
  fill.position.set(2.6, 1.2, 2.6);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffe6c8, 0.85);
  rim.position.set(2.3, 2.4, -3.2);
  scene.add(rim);
}
