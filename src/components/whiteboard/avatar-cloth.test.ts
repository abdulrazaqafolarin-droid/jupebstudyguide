import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createClothPendulum, updateCloth, type ClothRig } from "./avatar-cloth";

function makeRig(scale = 1): { torso: THREE.Group; cloth: ClothRig } {
  const torso = new THREE.Group();
  torso.scale.setScalar(scale);
  const stringPivot = new THREE.Group();
  const hoodPivot = new THREE.Group();
  torso.add(stringPivot, hoodPivot);
  torso.updateMatrixWorld(true);
  const anchor = new THREE.Vector3(0.03, 0.53, 0.14);
  const drawstring = createClothPendulum(stringPivot, anchor, 0.082, {
    gravityFollow: true,
    damping: 0.26,
    airDrag: 2.6,
    minX: -0.26,
    maxX: 0.016,
    maxZ: 0.12,
  });
  const hoodBack = createClothPendulum(
    hoodPivot,
    new THREE.Vector3(0, 0.62, -0.07),
    0.115,
    {
      gravityFollow: false,
      damping: 0.48,
      airDrag: 0.7,
      minX: -0.034,
      maxX: 0.034,
      maxZ: 0.034,
    },
  );
  return { torso, cloth: { drawstrings: [drawstring], hoodBack } };
}

function step(
  torso: THREE.Group,
  cloth: ClothRig,
  dt: number,
  reduced = false,
): void {
  torso.updateMatrixWorld(true);
  updateCloth(torso, cloth, dt, reduced);
}

describe("avatar cloth secondary motion", () => {
  it("hangs still when the body is at rest", () => {
    const { torso, cloth } = makeRig();
    for (let i = 0; i < 120; i += 1) step(torso, cloth, 1 / 60);
    const string = cloth.drawstrings[0];
    expect(Math.abs(string.angleX)).toBeLessThan(1e-4);
    expect(Math.abs(string.angleZ)).toBeLessThan(1e-4);
    expect(cloth.hoodBack.pivot.rotation.z).toBeCloseTo(0, 4);
  });

  it("trails opposite lateral velocity and respects collision limits", () => {
    const { torso, cloth } = makeRig();
    const string = cloth.drawstrings[0];
    step(torso, cloth, 1 / 60);
    for (let i = 0; i < 90; i += 1) {
      torso.position.x += 0.55 / 60;
      step(torso, cloth, 1 / 60);
    }
    // Moving screen-right makes both cords and the hood trail to the left.
    expect(string.angleZ).toBeLessThan(-0.04);
    expect(string.angleX).toBeGreaterThanOrEqual(string.minX - 1e-6);
    expect(string.angleX).toBeLessThanOrEqual(string.maxX + 1e-6);
    expect(Math.abs(string.angleZ)).toBeLessThanOrEqual(string.maxZ + 1e-6);
    expect(cloth.hoodBack.angleZ).toBeLessThan(-0.005);
    expect(Math.abs(cloth.hoodBack.angleZ)).toBeLessThanOrEqual(
      cloth.hoodBack.maxZ + 1e-6,
    );
  });

  it("settles back to rest once motion stops", () => {
    const { torso, cloth } = makeRig();
    const string = cloth.drawstrings[0];
    step(torso, cloth, 1 / 60);
    for (let i = 0; i < 60; i += 1) {
      torso.position.x += 0.7 / 60;
      step(torso, cloth, 1 / 60);
    }
    expect(Math.abs(string.angleZ)).toBeGreaterThan(0.02);
    for (let i = 0; i < 240; i += 1) step(torso, cloth, 1 / 60);
    expect(Math.abs(string.angleZ)).toBeLessThan(0.005);
    expect(Math.abs(cloth.hoodBack.angleZ)).toBeLessThan(0.005);
  });

  it("normalizes display scale so cloth timing is consistent at any zoom", () => {
    const run = (scale: number) => {
      const { torso, cloth } = makeRig(scale);
      const string = cloth.drawstrings[0];
      step(torso, cloth, 1 / 60);
      for (let i = 0; i < 90; i += 1) {
        torso.position.x += (0.4 * scale) / 60;
        step(torso, cloth, 1 / 60);
      }
      return string.angleZ;
    };
    const normal = run(1);
    const zoomed = run(3.2);
    expect(normal).toBeLessThan(-0.03);
    expect(Math.abs(normal - zoomed)).toBeLessThan(0.035);
  });

  it("stays stable at a 20 Hz frame step", () => {
    const { torso, cloth } = makeRig();
    const string = cloth.drawstrings[0];
    step(torso, cloth, 0.05);
    for (let i = 0; i < 40; i += 1) {
      torso.position.x += (i % 2 === 0 ? 0.06 : -0.06);
      step(torso, cloth, 0.05);
      expect(Number.isFinite(string.angleX)).toBe(true);
      expect(Number.isFinite(string.angleZ)).toBe(true);
    }
  });

  it("settles and freezes immediately under reduced motion", () => {
    const { torso, cloth } = makeRig();
    const string = cloth.drawstrings[0];
    step(torso, cloth, 1 / 60);
    for (let i = 0; i < 30; i += 1) {
      torso.position.x += 0.4 / 60;
      step(torso, cloth, 1 / 60);
    }
    expect(Math.abs(string.angleZ)).toBeGreaterThan(0.01);
    step(torso, cloth, 1 / 60, true);
    expect(string.angleZ).toBe(0);
    expect(string.angleX).toBe(0);
    expect(string.pivot.rotation.z).toBe(0);
    expect(cloth.hoodBack.pivot.rotation.x).toBe(0);
  });
});
