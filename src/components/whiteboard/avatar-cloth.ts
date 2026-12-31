import * as THREE from "three";

/**
 * Lightweight secondary-motion rig for the hoodie's free cloth pieces:
 * drawstrings (weighted cords swinging from the collar) and the folded hood
 * that hangs behind the neck. Each piece is a damped pendulum driven by the
 * real world-space acceleration of its attachment point, so it only moves
 * when the body actually accelerates, turns or breathes underneath it.
 */
export interface ClothPendulum {
  pivot: THREE.Group;
  /** Attachment point in torso-local coordinates. */
  anchorLocal: THREE.Vector3;
  /** Distance from pivot to the effective tip/mass centre. */
  length: number;
  /** Whether the resting angle follows world gravity or the sculpted pose. */
  gravityFollow: boolean;
  /** Damping ratio (1 = critical, no overshoot). */
  damping: number;
  /** Aerodynamic drag gain (1/s): cords trail behind the body's velocity. */
  airDrag: number;
  /** Swing limits around local X (positive presses toward chest) and Z. */
  minX: number;
  maxX: number;
  maxZ: number;
  angleX: number;
  angleZ: number;
  velX: number;
  velZ: number;
  prevWorld: THREE.Vector3;
  prevVelocity: THREE.Vector3;
  ready: boolean;
}

export interface ClothRig {
  drawstrings: ClothPendulum[];
  hoodBack: ClothPendulum;
}

const _world = new THREE.Vector3();
const _velocity = new THREE.Vector3();
const _accel = new THREE.Vector3();
const _alocal = new THREE.Vector3();
const _vlocal = new THREE.Vector3();
const _glocal = new THREE.Vector3();
const _qTorsoInv = new THREE.Quaternion();
const _scaleAxis = new THREE.Vector3();

export function createClothPendulum(
  pivot: THREE.Group,
  anchorLocal: THREE.Vector3,
  length: number,
  options: {
    gravityFollow: boolean;
    damping: number;
    airDrag: number;
    minX: number;
    maxX: number;
    maxZ: number;
  },
): ClothPendulum {
  return {
    pivot,
    anchorLocal: anchorLocal.clone(),
    length,
    gravityFollow: options.gravityFollow,
    damping: options.damping,
    airDrag: options.airDrag,
    minX: options.minX,
    maxX: options.maxX,
    maxZ: options.maxZ,
    angleX: 0,
    angleZ: 0,
    velX: 0,
    velZ: 0,
    prevWorld: new THREE.Vector3(),
    prevVelocity: new THREE.Vector3(),
    ready: false,
  };
}

function settle(link: ClothPendulum): void {
  link.angleX = 0;
  link.angleZ = 0;
  link.velX = 0;
  link.velZ = 0;
  link.prevVelocity.set(0, 0, 0);
  link.ready = false;
  link.pivot.rotation.set(0, 0, 0);
}

function stepLink(
  link: ClothPendulum,
  torso: THREE.Object3D,
  dt: number,
  gravityLocal: THREE.Vector3,
  invScale: number,
): void {
  // World-space attachment point, derived from the current torso matrix.
  _world.copy(link.anchorLocal).applyMatrix4(torso.matrixWorld);

  if (!link.ready) {
    link.prevWorld.copy(_world);
    link.prevVelocity.set(0, 0, 0);
    link.ready = true;
    return;
  }

  // Finite-difference acceleration of the attachment point in world space.
  const invDt = 1 / Math.max(1e-3, dt);
  _velocity.copy(_world).sub(link.prevWorld).multiplyScalar(invDt);
  _accel.copy(_velocity).sub(link.prevVelocity).multiplyScalar(invDt);
  link.prevWorld.copy(_world);
  link.prevVelocity.copy(_velocity);
  // Guard against frame-hit acceleration spikes (clamped dt stays sane).
  if (_accel.lengthSq() > 625) _accel.setLength(25);

  // Express acceleration, velocity and gravity in canonical body-local metres
  // (undo the display scale so cloth timing is identical at every avatar size)
  // and in torso space, where the pivot rotates. Air drag makes free cloth
  // trail behind body velocity.
  _alocal.copy(_accel).applyQuaternion(_qTorsoInv).multiplyScalar(invScale);
  _vlocal.copy(_velocity).applyQuaternion(_qTorsoInv).multiplyScalar(invScale);
  const effectiveX = _alocal.x + link.airDrag * _vlocal.x;
  const effectiveZ = _alocal.z + link.airDrag * _vlocal.z;

  const restX = link.gravityFollow ? -gravityLocal.z : 0;
  const restZ = link.gravityFollow ? gravityLocal.x : 0;

  const omega0 = Math.sqrt(9.81 / Math.max(0.02, link.length));
  const omegaSq = omega0 * omega0;
  const dampC = 2 * link.damping * omega0;
  const invLength = 1 / Math.max(0.02, link.length);

  // Sub-stepped symplectic integration keeps the spring stable even when the
  // browser drops to a 20 Hz frame (dt is clamped to 0.05 s upstream).
  const substeps = Math.min(8, Math.max(1, Math.ceil(dt / 0.006)));
  const h = dt / substeps;
  let x = link.angleX;
  let z = link.angleZ;
  let vx = link.velX;
  let vz = link.velZ;
  for (let i = 0; i < substeps; i += 1) {
    // Body accelerates +x / +z => the hanging tip lags behind (-x / -z).
    const ax = -omegaSq * (x - restX) - dampC * vx + effectiveZ * invLength;
    const az = -omegaSq * (z - restZ) - dampC * vz - effectiveX * invLength;
    vx += ax * h;
    vz += az * h;
    x += vx * h;
    z += vz * h;
    if (x < link.minX) {
      x = link.minX;
      if (vx < 0) vx *= -0.15;
    } else if (x > link.maxX) {
      x = link.maxX;
      if (vx > 0) vx *= -0.15;
    }
    if (z < -link.maxZ) {
      z = -link.maxZ;
      if (vz < 0) vz *= -0.15;
    } else if (z > link.maxZ) {
      z = link.maxZ;
      if (vz > 0) vz *= -0.15;
    }
  }
  link.angleX = x;
  link.angleZ = z;
  link.velX = vx;
  link.velZ = vz;
  link.pivot.rotation.set(x, 0, z);
}

/**
 * Advance all cloth pendulums. Call after the torso's world transform has been
 * updated for this frame. `reduced` settles every piece and suppresses motion.
 */
export function updateCloth(
  torso: THREE.Object3D,
  cloth: ClothRig,
  dt: number,
  reduced: boolean,
): void {
  if (reduced) {
    settle(cloth.hoodBack);
    for (const link of cloth.drawstrings) settle(link);
    return;
  }

  torso.getWorldQuaternion(_qTorsoInv).invert();
  _glocal.set(0, -1, 0).applyQuaternion(_qTorsoInv);
  _scaleAxis.setFromMatrixColumn(torso.matrixWorld, 0);
  const invScale = 1 / Math.max(1e-4, _scaleAxis.length());
  stepLink(cloth.hoodBack, torso, dt, _glocal, invScale);
  for (const link of cloth.drawstrings) stepLink(link, torso, dt, _glocal, invScale);
}
