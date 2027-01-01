import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  RUTEX_GLB_URL,
  addRutexLightRig,
  applyRutexRefinements,
  createRutexMaterials,
} from "./rutex-glb-materials";

/** Part names baked into the refined GLB's JSON chunk. */
function glbMeshNames(): string[] {
  const file = path.resolve(process.cwd(), "public", path.basename(RUTEX_GLB_URL));
  const buf = readFileSync(file);
  const jsonLength = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLength).toString("utf8")) as {
    meshes: Array<{ name: string }>;
  };
  return json.meshes.map((mesh) => mesh.name);
}

describe("rutex-glb-materials", () => {
  it("has a refined material for every part baked into the refined GLB", () => {
    const names = glbMeshNames();
    expect(names.length).toBeGreaterThanOrEqual(28);
    expect(names).toContain("Hoodie_Collar");
    expect(names).toContain("Cloth_Fade");
    const materials = createRutexMaterials();
    for (const name of names) {
      expect(materials[name], `missing material for ${name}`).toBeDefined();
    }
  });

  it("swaps materials by part name and leaves unknown parts alone", () => {
    const root = new THREE.Group();
    const skin = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    skin.name = "Skin";
    const other = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    other.name = "Mystery";
    root.add(skin, other);

    expect(applyRutexRefinements(root)).toBe(1);
    const skinMaterial = skin.material as THREE.MeshPhysicalMaterial;
    expect(skinMaterial.color.getHex()).toBe(0xa9653f);
    expect(skinMaterial.side).toBe(THREE.DoubleSide);
    expect(other.material).toBeInstanceOf(THREE.MeshBasicMaterial);
  });

  it("adds the studio light rig (hemisphere + three directionals)", () => {
    const scene = new THREE.Scene();
    addRutexLightRig(scene);
    const lights = scene.children.filter((child) => (child as THREE.Light).isLight);
    expect(lights).toHaveLength(4);
    expect(lights.filter((light) => (light as THREE.DirectionalLight).isDirectionalLight)).toHaveLength(3);
  });
});
