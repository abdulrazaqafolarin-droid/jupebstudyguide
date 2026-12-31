import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { clampSpeakingEnergy, pickAvatarArm, type AvatarCommand } from "@/lib/avatar-director";
import { readSpeechPlaybackFrame } from "@/lib/speech-audio-sync";
import { updateCloth } from "./avatar-cloth";
import { applyRutexLogoTexture, buildBody } from "./avatar-body";
import { loadRutexDecalTexture, makeContactShadowTexture } from "./avatar-assets";
import {
  ANKLE_REST_Y,
  AVATAR_HEIGHT,
  FOREARM,
  HIP_X,
  HIP_Y,
  LOWER_LEG,
  SHOULDER_X,
  SHOULDER_Y,
  UPPER_ARM,
  UPPER_LEG,
} from "./avatar-constants";
import type { ArmRig } from "./avatar-limbs";
import { makeAvatarMaterials } from "./avatar-materials";

const CAMERA_Z = 6;
const CAMERA_FOV = 30;
const DOWN = new THREE.Vector3(0, -1, 0);
const ARM_Y = SHOULDER_Y - HIP_Y;
const IDLE_HIP_DROP = 0.022;

interface TutorAvatar3DProps {
  command: AvatarCommand;
  active: boolean;
  reduceMotion?: boolean;
}

type Side = -1 | 1;
type FingerMode = "point" | "open" | "relaxed" | "curl";

interface ArmGoal {
  target: THREE.Vector3;
  pole: THREE.Vector3;
  roll: number;
  flex: number;
  fingers: FingerMode;
}

function armGoal(
  target: [number, number, number],
  pole: [number, number, number],
  roll = 0,
  flex = 0,
  fingers: FingerMode = "relaxed",
): ArmGoal {
  return {
    target: new THREE.Vector3(...target),
    pole: new THREE.Vector3(...pole),
    roll,
    flex,
    fingers,
  };
}

function copyGoal(dst: ArmGoal, src: ArmGoal): void {
  dst.target.copy(src.target);
  dst.pole.copy(src.pole);
  dst.roll = src.roll;
  dst.flex = src.flex;
  dst.fingers = src.fingers;
}

function blendGoal(dst: ArmGoal, a: ArmGoal, b: ArmGoal, t: number): void {
  dst.target.lerpVectors(a.target, b.target, t);
  dst.pole.lerpVectors(a.pole, b.pole, t);
  dst.roll = a.roll + (b.roll - a.roll) * t;
  dst.flex = a.flex + (b.flex - a.flex) * t;
  dst.fingers = t > 0.5 ? b.fingers : a.fingers;
}

interface DampScalar {
  v: number;
}

interface ArmSpring {
  targetVel: THREE.Vector3;
  poleVel: THREE.Vector3;
  rollVel: DampScalar;
  flexVel: DampScalar;
}

/** Critically damped scalar spring; settles with inertia but never overshoots. */
function smoothDamp(
  current: number,
  target: number,
  velocity: DampScalar,
  smoothTime: number,
  dt: number,
): number {
  const omega = 2 / Math.max(1e-4, smoothTime);
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = current - target;
  const temp = (velocity.v + omega * change) * dt;
  velocity.v = (velocity.v - omega * temp) * exp;
  return target + (change + temp) * exp;
}

/** Critically damped vector spring using the same closed-form integrator. */
function smoothDampVec3(
  current: THREE.Vector3,
  target: THREE.Vector3,
  velocity: THREE.Vector3,
  smoothTime: number,
  dt: number,
): void {
  const omega = 2 / Math.max(1e-4, smoothTime);
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const cx = current.x - target.x;
  const cy = current.y - target.y;
  const cz = current.z - target.z;
  const tx = (velocity.x + omega * cx) * dt;
  const ty = (velocity.y + omega * cy) * dt;
  const tz = (velocity.z + omega * cz) * dt;
  velocity.x = (velocity.x - omega * tx) * exp;
  velocity.y = (velocity.y - omega * ty) * exp;
  velocity.z = (velocity.z - omega * tz) * exp;
  current.set(
    target.x + (cx + tx) * exp,
    target.y + (cy + ty) * exp,
    target.z + (cz + tz) * exp,
  );
}

const FINGER_CURLS: Record<FingerMode, [number, number, number, number]> = {
  point: [0.02, 1.22, 1.28, 1.3],
  open: [-0.06, -0.05, -0.04, -0.03],
  relaxed: [0.24, 0.3, 0.36, 0.42],
  curl: [1.0, 1.12, 1.18, 1.22],
};

const THUMB_TUCK: Record<FingerMode, number> = {
  point: 0.55,
  open: 0.05,
  relaxed: 0.42,
  curl: 0.85,
};

function FallbackAvatar({ command }: { command: AvatarCommand }) {
  return (
    <div
      className="pointer-events-none fixed z-40"
      data-tutor-avatar-fallback=""
      aria-hidden="true"
      style={{
        left: command.anchor.x,
        top: command.anchor.y,
        height: command.anchor.height,
        width: command.anchor.height * 0.62,
        transform: "translate(-50%, -100%)",
      }}
    >
      <svg viewBox="0 0 160 260" className="h-full w-full overflow-visible">
        <ellipse cx="80" cy="250" rx="54" ry="10" fill="rgba(15,23,42,0.18)" />
        <rect x="46" y="128" width="27" height="100" rx="13" fill="#efebe4" />
        <rect x="87" y="128" width="27" height="100" rx="13" fill="#efebe4" />
        <rect x="44" y="214" width="31" height="28" rx="10" fill="#f7f6f2" />
        <rect x="85" y="214" width="31" height="28" rx="10" fill="#f7f6f2" />
        <path d="M36 132 C30 104 42 74 80 70 C118 74 130 104 124 132 L126 196 C118 212 42 212 34 196 Z" fill="#f4f2ed" />
        <path d="M58 70 C68 88 92 88 102 70" fill="none" stroke="#e7e4dd" strokeWidth="8" strokeLinecap="round" />
        <rect x="62" y="112" width="36" height="22" rx="6" fill="#e7e4dd" />
        <circle cx="80" cy="124" r="8" fill="#1bb7a8" />
        <text x="80" y="128" textAnchor="middle" fontSize="10" fontWeight="900" fill="#173566">RUTEX</text>
        <path d="M38 92 C10 100 8 148 22 164" fill="none" stroke="#f4f2ed" strokeWidth="24" strokeLinecap="round" />
        <circle cx="24" cy="166" r="10" fill="#9b6544" />
        <path d="M122 92 C150 100 152 148 138 164" fill="none" stroke="#f4f2ed" strokeWidth="24" strokeLinecap="round" />
        <circle cx="136" cy="166" r="10" fill="#9b6544" />
        <ellipse cx="80" cy="42" rx="27" ry="30" fill="#9b6544" />
        <path d="M52 34 C48 8 68 0 80 0 C94 0 112 8 108 34 C102 22 94 18 80 18 C66 18 58 22 52 34 Z" fill="#3b2418" />
        <circle cx="69" cy="43" r="3.2" fill="#2a160d" />
        <circle cx="91" cy="43" r="3.2" fill="#2a160d" />
        <path d="M68 57 Q80 66 92 57" fill="none" stroke="#3e2016" strokeWidth="3" strokeLinecap="round" />
      </svg>
    </div>
  );
}

export function TutorAvatar3D({ command, active, reduceMotion = false }: TutorAvatar3DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const commandRef = useRef(command);
  const reduceMotionRef = useRef(reduceMotion);
  const [fallback, setFallback] = useState(false);
  commandRef.current = command;
  reduceMotionRef.current = reduceMotion;

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (typeof window === "undefined" || !("WebGLRenderingContext" in window)) {
      setFallback(true);
      return;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: "low-power",
      });
    } catch {
      setFallback(true);
      return;
    }
    if (!renderer.getContext()) {
      setFallback(true);
      return;
    }
    setFallback(false);

    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 30);
    camera.position.set(0, 0, CAMERA_Z);
    camera.lookAt(0, 0, 0);

    // Soft studio reflections for the glossy eyes, hair and sneaker leather.
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnvironment = new RoomEnvironment();
    const environmentTarget = pmrem.fromScene(roomEnvironment, 0.04);
    scene.environment = environmentTarget.texture;
    scene.environmentIntensity = 0.36;
    roomEnvironment.dispose();
    pmrem.dispose();

    // Lights: warm key from camera-right / above, cool fill from the left,
    // and a soft violet rim so the white hoodie keeps modelling on both edges.
    const hemi = new THREE.HemisphereLight(0xfff5e8, 0x8794a8, 0.6);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xfff0dc, 2.2);
    keyLight.position.set(2.0, 3.4, 4.2);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xd7e4f2, 0.85);
    fillLight.position.set(-2.8, 1.4, 2.8);
    scene.add(fillLight);
    const rimLight = new THREE.DirectionalLight(0xcdb8ff, 1.15);
    rimLight.position.set(1.4, 2.5, -3.0);
    scene.add(rimLight);

    const materials = makeAvatarMaterials();
    const rig = buildBody(materials);
    scene.add(rig.root);

    let decalTexture: THREE.CanvasTexture | null = null;
    let disposed = false;
    void loadRutexDecalTexture(renderer).then((decal) => {
      if (!decal) return;
      if (disposed) {
        decal.texture.dispose();
        return;
      }
      decalTexture = decal.texture;
      applyRutexLogoTexture(rig, decal.texture, decal.aspect);
    });

    // Two layered radial contact shadows ground the sneakers on the page.
    const shadowTexture = makeContactShadowTexture();
    const makeShadow = (opacity: number, width: number, depth: number, x: number, z: number) => {
      const material = new THREE.MeshBasicMaterial({
        map: shadowTexture ?? undefined,
        color: shadowTexture ? 0xffffff : 0x0d1520,
        transparent: true,
        opacity: shadowTexture ? opacity : opacity * 0.5,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, 0.0025, z);
      mesh.scale.set(width, depth, 1);
      mesh.renderOrder = -1;
      rig.root.add(mesh);
      return mesh;
    };
    const shadowWide = makeShadow(0.72, 0.66, 0.5, 0.025, 0.045);
    const shadowCore = makeShadow(0.44, 0.44, 0.32, 0.03, 0.07);

    // A thin pointer ray connects the tutor's hand to the exact words it is
    // teaching, so pointing stays unambiguous even when the target is far
    // across the board.
    const pointerPositions = new Float32Array(6);
    const pointerGeometry = new THREE.BufferGeometry();
    pointerGeometry.setAttribute("position", new THREE.BufferAttribute(pointerPositions, 3));
    const pointerMaterial = new THREE.LineBasicMaterial({
      color: 0xf6b24b,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
    });
    const pointerRay = new THREE.Line(pointerGeometry, pointerMaterial);
    pointerRay.frustumCulled = false;
    pointerRay.renderOrder = 4;
    pointerRay.visible = false;
    scene.add(pointerRay);

    let width = 1;
    let height = 1;
    let worldPerPx = 0.003;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, Math.round(rect.width || window.innerWidth));
      height = Math.max(1, Math.round(rect.height || window.innerHeight));
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.55));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      worldPerPx =
        (2 * CAMERA_Z * Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2))) / height;
    };
    resize();
    window.addEventListener("resize", resize);
    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    resizeObserver?.observe(canvas);

    const screenToWorld = (
      px: number,
      py: number,
      z = 0,
      out = new THREE.Vector3(),
    ): THREE.Vector3 => {
      const factor = (CAMERA_Z - z) / CAMERA_Z;
      return out.set(
        (px - width / 2) * worldPerPx * factor,
        (height / 2 - py) * worldPerPx * factor,
        z,
      );
    };

    const clock = new THREE.Clock();
    let raf = 0;
    let elapsed = 0;
    let walkPhase = 0;
    let walkBlend = 0;
    let speakEnergy = 0;
    let speechOpen = 0;
    let speechWidth = 0.5;
    let pointBlend = 0;
    let greetStart = -10;
    let lastGreetKey = "";
    let nextBlinkAt = 2.2;
    let blinkUntil = 0;
    let eyeOpen = 1;
    let feetPlanted = false;
    let lastPlantX = 0;
    let lastPlantY = 0;
    let lastPlantScale = 1;
    let placed = false;

    // Scratch objects, allocated once per mounted avatar.
    const q1 = new THREE.Quaternion();
    const q2 = new THREE.Quaternion();
    const q3 = new THREE.Quaternion();
    const q4 = new THREE.Quaternion();
    const q5 = new THREE.Quaternion();
    const e1 = new THREE.Euler();
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();
    const v3 = new THREE.Vector3();
    const v4 = new THREE.Vector3();
    const v5 = new THREE.Vector3();
    const v6 = new THREE.Vector3();
    const v7 = new THREE.Vector3();
    const targetWorldVec = new THREE.Vector3();
    const irisTarget = new THREE.Vector2();

    // ---------------------------------------------------------------- IK
    const dirTmp = new THREE.Vector3();
    const perpTmp = new THREE.Vector3();
    const jointTmp = new THREE.Vector3();
    const endTmp = new THREE.Vector3();

    const solveLimb = (
      origin: THREE.Vector3,
      target: THREE.Vector3,
      pole: THREE.Vector3,
      l1: number,
      l2: number,
    ) => {
      dirTmp.subVectors(target, origin);
      let dist = dirTmp.length();
      if (dist < 1e-5) {
        dirTmp.set(0, -1, 0);
        dist = 1e-5;
      }
      dirTmp.multiplyScalar(1 / dist);
      const d = THREE.MathUtils.clamp(
        dist,
        Math.max(0.02, Math.abs(l1 - l2) + 0.02),
        l1 + l2 - 0.004,
      );
      const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
      const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
      perpTmp.copy(pole).addScaledVector(dirTmp, -pole.dot(dirTmp));
      if (perpTmp.lengthSq() < 1e-6) {
        perpTmp.set(0, 0, 1).addScaledVector(dirTmp, -dirTmp.z);
      }
      if (perpTmp.lengthSq() < 1e-6) perpTmp.set(1, 0, 0);
      perpTmp.normalize();
      jointTmp.copy(origin).addScaledVector(dirTmp, a).addScaledVector(perpTmp, h);
      endTmp.copy(origin).addScaledVector(dirTmp, d);
    };

    const shoulderOrigin = new THREE.Vector3();
    const upperDir = new THREE.Vector3();
    const foreDir = new THREE.Vector3();
    const qUpper = new THREE.Quaternion();
    const qFore = new THREE.Quaternion();
    const qInv = new THREE.Quaternion();
    const solvedShoulder = new THREE.Quaternion();
    const solvedElbow = new THREE.Quaternion();

    const solveArm = (
      side: Side,
      arm: ArmRig,
      target: THREE.Vector3,
      pole: THREE.Vector3,
    ) => {
      shoulderOrigin.set(side * SHOULDER_X, ARM_Y, 0);
      solveLimb(shoulderOrigin, target, pole, UPPER_ARM, FOREARM);
      upperDir.subVectors(jointTmp, shoulderOrigin).normalize();
      foreDir.subVectors(endTmp, jointTmp).normalize();
      qUpper.setFromUnitVectors(DOWN, upperDir);
      solvedShoulder.copy(qUpper);
      qInv.copy(qUpper).invert();
      foreDir.applyQuaternion(qInv);
      qFore.setFromUnitVectors(DOWN, foreDir);
      solvedElbow.copy(qFore);
      arm.shoulder.quaternion.copy(solvedShoulder);
      arm.elbow.quaternion.copy(solvedElbow);
      arm.wrist.quaternion.identity();
    };

    const hipsPosRoot = new THREE.Vector3();
    const hipsQuatRoot = new THREE.Quaternion();
    const hipJointRoot = new THREE.Vector3();
    const hipDirRoot = new THREE.Vector3();
    const shinDirRoot = new THREE.Vector3();
    const qHip = new THREE.Quaternion();
    const qKnee = new THREE.Quaternion();
    const qParent = new THREE.Quaternion();
    const solvedAnkle = new THREE.Quaternion();

    const solveLeg = (
      side: Side,
      targetRoot: THREE.Vector3,
      footRoot: THREE.Quaternion,
      poleRoot: THREE.Vector3,
    ) => {
      const leg = rig.legs[side === 1 ? "1" : "-1"];
      hipsPosRoot.copy(rig.hips.position);
      hipsPosRoot.x += rig.body.position.x;
      hipsPosRoot.y += rig.body.position.y;
      hipsQuatRoot.copy(rig.hips.quaternion);
      hipJointRoot.set(side * HIP_X, 0, 0).applyQuaternion(hipsQuatRoot).add(hipsPosRoot);
      solveLimb(hipJointRoot, targetRoot, poleRoot, UPPER_LEG, LOWER_LEG);
      hipDirRoot.subVectors(jointTmp, hipJointRoot).normalize();
      shinDirRoot.subVectors(endTmp, jointTmp).normalize();
      hipDirRoot.applyQuaternion(qInv.copy(hipsQuatRoot).invert());
      qHip.setFromUnitVectors(DOWN, hipDirRoot);
      qParent.copy(hipsQuatRoot).multiply(qHip);
      shinDirRoot.applyQuaternion(qInv.copy(qParent).invert());
      qKnee.setFromUnitVectors(DOWN, shinDirRoot);
      solvedAnkle.copy(qParent).multiply(qKnee).invert().multiply(footRoot);
      leg.hip.quaternion.copy(qHip);
      leg.knee.quaternion.copy(qKnee);
      leg.ankle.quaternion.copy(solvedAnkle);
    };

    // ------------------------------------------------------------- poses
    // All arm goals are expressed in torso space (origin at the hip joint
    // height), where the shoulder joints sit at (+-SHOULDER_X, ARM_Y, 0).
    // Reference cross: the right arm (screen left) folds on top toward screen
    // right, while the left arm tucks beneath it toward screen left.
    const idleTop = armGoal([0.051, 0.309, 0.256], [-1.0, -0.82, 0.12], -0.14, 0.0, "curl");
    const idleUnder = armGoal([-0.103, 0.351, 0.192], [1.0, -0.82, 0.1], -0.12, 0.0, "relaxed");
    const bellyFold = armGoal([0.01, 0.2, 0.23], [1.0, -0.6, 0.05], -0.3, 0.04, "relaxed");
    const walkPlusGoal = armGoal([0.265, -0.015, 0.03], [0.55, -0.15, -0.85], 0, 0, "relaxed");
    const walkMinusGoal = armGoal([-0.265, -0.015, 0.03], [-0.55, -0.15, -0.85], 0, 0, "relaxed");

    const goalDesired: Record<"1" | "-1", ArmGoal> = {
      "1": armGoal([0, 0, 0], [0, -1, 0]),
      "-1": armGoal([0, 0, 0], [0, -1, 0]),
    };
    const armSmooth: Record<"1" | "-1", ArmGoal> = {
      "1": armGoal([0, 0, 0], [0, -1, 0]),
      "-1": armGoal([0, 0, 0], [0, -1, 0]),
    };
    const armSpring: Record<"1" | "-1", ArmSpring> = {
      "1": {
        targetVel: new THREE.Vector3(),
        poleVel: new THREE.Vector3(),
        rollVel: { v: 0 },
        flexVel: { v: 0 },
      },
      "-1": {
        targetVel: new THREE.Vector3(),
        poleVel: new THREE.Vector3(),
        rollVel: { v: 0 },
        flexVel: { v: 0 },
      },
    };
    const armInit: Record<"1" | "-1", boolean> = { "1": false, "-1": false };
    const fingerInit: Record<"1" | "-1", boolean> = { "1": false, "-1": false };
    const handEuler = new THREE.Euler(0, 0, 0, "YXZ");

    // Feet are solved in root space so they stay planted while the hips sway.
    const idleFootPlusPos = new THREE.Vector3(0.155, ANKLE_REST_Y + 0.078, 0.104);
    const idleFootPlusQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(0.62, 0.58, 0.14, "YXZ"),
    );
    const idleFootMinusPos = new THREE.Vector3(0.015, ANKLE_REST_Y, 0.014);
    const idleFootMinusQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(0.0, -0.22, 0.0, "YXZ"),
    );
    const idlePolePlus = new THREE.Vector3(0.18, 0, 1);
    const idlePoleMinus = new THREE.Vector3(-0.85, 0, 0.6);
    const legSmoothPos: Record<"1" | "-1", THREE.Vector3> = {
      "1": new THREE.Vector3(),
      "-1": new THREE.Vector3(),
    };
    const legSmoothQuat: Record<"1" | "-1", THREE.Quaternion> = {
      "1": new THREE.Quaternion(),
      "-1": new THREE.Quaternion(),
    };
    const legPoleSmooth: Record<"1" | "-1", THREE.Vector3> = {
      "1": idlePolePlus.clone(),
      "-1": idlePoleMinus.clone(),
    };
    const legInit: Record<"1" | "-1", boolean> = { "1": false, "-1": false };
    const plantedFootPos: Record<"1" | "-1", THREE.Vector3> = {
      "1": new THREE.Vector3(),
      "-1": new THREE.Vector3(),
    };
    const plantedFootQuat: Record<"1" | "-1", THREE.Quaternion> = {
      "1": new THREE.Quaternion(),
      "-1": new THREE.Quaternion(),
    };
    const desiredLegPos = new THREE.Vector3();
    const desiredLegQuat = new THREE.Quaternion();
    const walkFootQuat = new THREE.Quaternion();
    const desiredPole = new THREE.Vector3();
    const footEuler = new THREE.Euler(0, 0, 0, "YXZ");

    const buildWave = (goal: ArmGoal, t: number) => {
      const w = Math.sin(t * 9.5);
      goal.target.set(-0.41 + w * 0.05, 0.745 + Math.sin(t * 4.75) * 0.016, 0.17);
      goal.pole.set(-0.72 + w * 0.1, -0.74, 0.2);
      goal.roll = 0.15;
      goal.flex = 0.05;
      goal.fingers = "open";
    };
    const buildThink = (goal: ArmGoal) => {
      goal.target.set(-0.088, 0.56, 0.238);
      goal.pole.set(-0.95, -0.55, 0.25);
      goal.roll = 1.05;
      goal.flex = -0.45;
      goal.fingers = "curl";
    };
    const buildCelebrate = (goal: ArmGoal, side: Side, t: number) => {
      const bounce = Math.sin(t * 6.5);
      goal.target.set(side * (0.37 + bounce * 0.02), 0.8 + bounce * 0.03, 0.16);
      goal.pole.set(side * 0.85, -0.25, 0.2);
      goal.roll = -0.15;
      goal.flex = 0.05;
      goal.fingers = "open";
    };
    const buildShrug = (goal: ArmGoal, side: Side, t: number) => {
      goal.target.set(side * 0.4, 0.335 + Math.sin(t * 3) * 0.008, 0.24);
      goal.pole.set(side * 0.9, -0.55, 0.05);
      goal.roll = 1.15;
      goal.flex = 0;
      goal.fingers = "open";
    };
    const buildExplain = (goal: ArmGoal, side: Side, t: number, energy: number) => {
      const phase = side > 0 ? 0 : 1.1;
      const e = 0.45 + 0.55 * energy;
      const w1 = Math.sin(t * 3.1 + phase);
      const w2 = Math.cos(t * 2.5 + phase);
      goal.target.set(
        side * (0.235 + 0.042 * w1 * e),
        0.335 + 0.05 * w2 * e,
        0.305 + 0.022 * w1,
      );
      goal.pole.set(side * 0.85, -0.5, 0.06);
      goal.roll = 0.95;
      goal.flex = 0.08;
      goal.fingers = "open";
    };

    const update = (dt: number) => {
      elapsed += dt;
      const t = elapsed;
      const cmd = commandRef.current;
      const reduced = reduceMotionRef.current;
      // Real playback-derived speech sample. The bus returns resting values
      // whenever audio is paused, interrupted, muted, ended or undecodable.
      const speechFrame = readSpeechPlaybackFrame();

      if (cmd.greetKey && cmd.greetKey !== lastGreetKey) {
        lastGreetKey = cmd.greetKey;
        greetStart = t;
      } else if (greetStart < 0) {
        greetStart = t;
      }
      const greeting = !reduced && t - greetStart < 2.35;

      const targetScale = (cmd.anchor.height * worldPerPx) / AVATAR_HEIGHT;
      const targetX = (cmd.anchor.x - width / 2) * worldPerPx;
      const targetY = (height / 2 - cmd.anchor.y) * worldPerPx;
      const dx = targetX - rig.root.position.x;
      const dy = targetY - rig.root.position.y;
      const distance = Math.hypot(dx, dy);
      const maxSpeed = reduced ? 0 : cmd.behavior === "resizing" ? 6 : 1.35;
      let movedSpeed = 0;
      if (!placed) {
        // Never walk in from the centre of the screen on mount; appear at the
        // director's mark and only walk for later repositioning.
        rig.root.position.x = targetX;
        rig.root.position.y = targetY;
        rig.root.scale.setScalar(targetScale);
        placed = true;
      } else if (distance > 1e-5 && maxSpeed > 0) {
        // Ease out of the last stride instead of stamping the brakes at speed.
        const arrive = THREE.MathUtils.smoothstep(distance, 0, 0.2);
        const speed = maxSpeed * (0.3 + 0.7 * arrive);
        const step = Math.min(distance, speed * dt);
        rig.root.position.x += (dx / distance) * step;
        rig.root.position.y += (dy / distance) * step;
        movedSpeed = step / dt;
      } else if (reduced) {
        rig.root.position.x = targetX;
        rig.root.position.y = targetY;
      }
      const scaleBlend = 1 - Math.exp(-dt * 7);
      const fittedScale = rig.root.scale.x + (targetScale - rig.root.scale.x) * scaleBlend;
      rig.root.scale.setScalar(fittedScale);

      const moving = movedSpeed > 0.02;
      walkBlend += ((moving ? 1 : 0) - walkBlend) * (1 - Math.exp(-dt * 8));
      if (moving && !reduced) {
        // Match stride cadence to ground speed so the feet stop skating:
        // one stance covers two step amplitudes (0.30 root units) per half cycle.
        const strideLength = 0.3 * Math.max(0.2, fittedScale);
        const cadence = THREE.MathUtils.clamp(
          (Math.PI * movedSpeed) / strideLength,
          3.0,
          16.5,
        );
        walkPhase += dt * cadence;
      }

      const targetWorld = cmd.target
        ? screenToWorld(cmd.target.x, cmd.target.y, 0.25, targetWorldVec)
        : null;
      let yawTarget = 0;
      if (targetWorld) {
        yawTarget = THREE.MathUtils.clamp(
          Math.atan2(targetWorld.x - rig.root.position.x, 2.5),
          -0.34,
          0.34,
        );
      }
      if (moving && walkBlend > 0.35 && Math.abs(dx) > 1e-4) {
        yawTarget = THREE.MathUtils.clamp(Math.atan2(dx, 2.8), -0.22, 0.22);
      }
      rig.root.rotation.y += (yawTarget - rig.root.rotation.y) * (1 - Math.exp(-dt * 5));

      speakEnergy +=
        (clampSpeakingEnergy(cmd.speaking) - speakEnergy) * (1 - Math.exp(-dt * 12));

      const isResizing = cmd.behavior === "resizing";
      const isPointing =
        Boolean(targetWorld) &&
        !greeting &&
        (cmd.behavior === "pointing" ||
          cmd.behavior === "scrolling" ||
          isResizing ||
          cmd.gesture === "point" ||
          cmd.gesture === "write");
      pointBlend += ((isPointing ? 1 : 0) - pointBlend) * (1 - Math.exp(-dt * 9));
      const isThinking = !greeting && (cmd.behavior === "thinking" || cmd.gesture === "think");
      const isCelebrating =
        !greeting && (cmd.behavior === "celebrating" || cmd.gesture === "celebrate");
      const isWaving = greeting || (!reduced && cmd.gesture === "wave");
      const isListening =
        !greeting &&
        !isThinking &&
        !isCelebrating &&
        (cmd.behavior === "listening" || cmd.gesture === "listen");
      const isShrug = !greeting && (cmd.gesture === "shrug" || cmd.behavior === "error");
      const isExplaining =
        !greeting &&
        !isThinking &&
        !isCelebrating &&
        !isShrug &&
        !isPointing &&
        (cmd.behavior === "explaining" ||
          cmd.gesture === "explain" ||
          (speakEnergy > 0.12 && !reduced));

      // Base body life: breathing, weight shift, walk bounce and the slouch
      // of the reference stance (weight on the supporting leg).
      const idleWeight = 1 - walkBlend;
      const breathe = reduced ? 0 : Math.sin(t * 1.6);
      // Walking rises over the planted stance leg and sinks in double support.
      const bob = (1 - Math.abs(Math.sin(walkPhase))) * 0.014 * walkBlend;
      const swayX = reduced ? 0 : Math.sin(t * 0.62) * 0.008 * idleWeight;
      const stanceShift = reduced ? 0 : Math.cos(walkPhase) * 0.012 * walkBlend;
      rig.body.position.set(
        0,
        bob + (reduced ? 0 : Math.sin(t * 1.7) * 0.0022),
        0,
      );
      rig.hips.position.set(
        0.038 * idleWeight + swayX + stanceShift,
        HIP_Y - IDLE_HIP_DROP,
        0,
      );
      const pelvisYaw = reduced
        ? 0
        : Math.sin(t * 0.5) * 0.032 * idleWeight + Math.sin(walkPhase) * 0.055 * walkBlend;
      rig.hips.rotation.set(0, pelvisYaw, 0);
      rig.torso.position.set(-0.011, 0, 0);
      rig.torso.rotation.set(
        0.018 + pointBlend * 0.045 + (isExplaining ? 0.015 : 0) - walkBlend * 0.02,
        (reduced ? 0 : Math.sin(t * 0.54) * 0.028) -
          (isExplaining ? 0.035 : 0) -
          (reduced ? 0 : Math.sin(walkPhase) * 0.045 * walkBlend),
        0.024 * idleWeight +
          (reduced ? 0 : Math.sin(t * 0.78) * 0.012) +
          pointBlend * 0.02 * (cmd.anchor.side === "left" ? -1 : 1) -
          (reduced ? 0 : Math.cos(walkPhase) * 0.01 * walkBlend),
      );
      rig.torso.scale.set(1, 1 + breathe * 0.0045, 1);
      if (isCelebrating) {
        rig.body.position.y += Math.abs(Math.sin(t * 6.5)) * 0.028;
      }

      rig.root.updateMatrixWorld(true);
      updateCloth(rig.torso, rig.cloth, dt, reduced);

      // Feet live on world footprints. While standing, yawing/pivoting the
      // body does not drag or twist the sneakers across the floor. While
      // walking, footprints ride along with root translation and scale while
      // keeping their planted world orientation, then freeze at the new spot.
      rig.root.getWorldQuaternion(q5);
      const plantFeet = (worldOrientation: boolean) => {
        for (const side of [1, -1] as Side[]) {
          const key = side === 1 ? "1" : "-1";
          const idlePos = side === 1 ? idleFootPlusPos : idleFootMinusPos;
          const idleQuat = side === 1 ? idleFootPlusQuat : idleFootMinusQuat;
          plantedFootPos[key].copy(idlePos).applyMatrix4(rig.root.matrixWorld);
          if (worldOrientation) {
            plantedFootQuat[key].copy(q5).multiply(idleQuat);
          }
        }
        feetPlanted = true;
      };
      if (!feetPlanted) {
        plantFeet(true);
      } else if (reduced) {
        plantFeet(true);
      } else {
        const rootX = rig.root.position.x;
        const rootY = rig.root.position.y;
        const rootScale = rig.root.scale.x;
        const scaleRatio = rootScale / Math.max(1e-4, lastPlantScale);
        const stepping = moving || walkBlend > 0.001;
        const rescaled = Math.abs(scaleRatio - 1) > 1e-5;
        if (stepping || rescaled) {
          for (const side of [1, -1] as Side[]) {
            const key = side === 1 ? "1" : "-1";
            const p = plantedFootPos[key];
            p.set(
              rootX + (p.x - (stepping ? lastPlantX : rootX)) * scaleRatio,
              rootY + (p.y - (stepping ? lastPlantY : rootY)) * scaleRatio,
              p.z * scaleRatio,
            );
          }
        }
      }
      lastPlantX = rig.root.position.x;
      lastPlantY = rig.root.position.y;
      lastPlantScale = rig.root.scale.x;
      const rootWorldInvQuat = q4.copy(q5).invert();

      // ------------------------------------------------------------ legs
      const legAlpha = 1 - Math.exp(-dt * 13);
      const swingFootPole = v7;
      for (const side of [1, -1] as Side[]) {
        const key = side === 1 ? "1" : "-1";
        const idlePos = v6.copy(plantedFootPos[key]);
        rig.root.worldToLocal(idlePos);
        const idleQuat = q3.copy(rootWorldInvQuat).multiply(plantedFootQuat[key]);
        const idlePole = side === 1 ? idlePolePlus : idlePoleMinus;
        // Opposite arm/leg phase: when an arm swings forward, its same-side
        // leg is in the back half of the stance. Lift only on the forward swing.
        const legPhase = walkPhase + (side === 1 ? Math.PI : 0);
        const swing = Math.sin(legPhase);
        const lift = Math.max(0, Math.sin(legPhase + Math.PI / 2));
        const wb = walkBlend;
        if (wb > 0.001) {
          const walkPosX = side * 0.085;
          const walkPosY = ANKLE_REST_Y + lift * 0.085 * wb;
          const walkPosZ = swing * 0.15 * wb;
          desiredLegPos.set(walkPosX, walkPosY, walkPosZ).lerp(idlePos, 1 - wb);
          const pitch = (-0.18 * swing - 0.22 * Math.max(0, -swing)) * wb;
          footEuler.set(pitch, side * 0.06, 0, "YXZ");
          walkFootQuat.setFromEuler(footEuler);
          desiredLegQuat.slerpQuaternions(idleQuat, walkFootQuat, wb);
          desiredPole
            .lerpVectors(idlePole, swingFootPole.set(side * 0.12, 0, 1), wb)
            .normalize();
        } else {
          desiredLegPos.copy(idlePos);
          desiredLegQuat.copy(idleQuat);
          desiredPole.copy(idlePole);
        }
        if (!legInit[key]) {
          legSmoothPos[key].copy(desiredLegPos);
          legSmoothQuat[key].copy(desiredLegQuat);
          legPoleSmooth[key].copy(desiredPole);
          legInit[key] = true;
        } else {
          legSmoothPos[key].lerp(desiredLegPos, legAlpha);
          legSmoothQuat[key].slerp(desiredLegQuat, legAlpha);
          legPoleSmooth[key].lerp(desiredPole, legAlpha).normalize();
        }
        solveLeg(side, legSmoothPos[key], legSmoothQuat[key], legPoleSmooth[key]);
      }

      // ------------------------------------------------------------ arms
      const walkSwing = Math.sin(walkPhase) * walkBlend * 0.13;
      if (walkBlend > 0.001) {
        walkPlusGoal.target.set(0.265, -0.015 + Math.abs(walkSwing) * 0.1, 0.03 + walkSwing);
        walkMinusGoal.target.set(-0.265, -0.015 + Math.abs(walkSwing) * 0.1, 0.03 - walkSwing);
      }
      const pointSide: Side =
        pickAvatarArm(cmd.anchor, cmd.target) === "left" ? -1 : 1;
      const fingerAlpha = 1 - Math.exp(-dt * 16);

      for (const side of [1, -1] as Side[]) {
        const key = side === 1 ? "1" : "-1";
        const goal = goalDesired[key];
        const arm = rig.arms[key];
        if (side === 1) {
          copyGoal(goal, idleUnder);
          if (walkBlend > 0.001) blendGoal(goal, idleUnder, walkPlusGoal, walkBlend);
        } else {
          copyGoal(goal, idleTop);
          if (walkBlend > 0.001) blendGoal(goal, idleTop, walkMinusGoal, walkBlend);
        }

        if (isWaving) {
          if (side === 1) copyGoal(goal, bellyFold);
          else buildWave(goal, t);
        } else if (isCelebrating) {
          buildCelebrate(goal, side, t);
        } else if (isShrug) {
          buildShrug(goal, side, t);
        } else if (isThinking) {
          if (side === 1) copyGoal(goal, bellyFold);
          else buildThink(goal);
        } else if (isPointing && targetWorld && side === pointSide) {
          v1.copy(targetWorld);
          rig.torso.worldToLocal(v1);
          goal.target.copy(v1);
          goal.pole.set(side * 0.6, -0.85, 0.12);
          goal.roll = 0;
          goal.flex = 0;
          goal.fingers = isResizing ? "open" : "point";
        } else if (isExplaining) {
          buildExplain(goal, side, t, speakEnergy);
        }

        const smooth = armSmooth[key];
        const spring = armSpring[key];
        if (!armInit[key]) {
          copyGoal(smooth, goal);
          spring.targetVel.set(0, 0, 0);
          spring.poleVel.set(0, 0, 0);
          spring.rollVel.v = 0;
          spring.flexVel.v = 0;
          armInit[key] = true;
        } else {
          // Weighted, critically damped pose blending: arms accelerate into a
          // new gesture and settle without overshooting or snapping.
          smoothDampVec3(smooth.target, goal.target, spring.targetVel, 0.08, dt);
          smoothDampVec3(smooth.pole, goal.pole, spring.poleVel, 0.08, dt);
          smooth.roll = smoothDamp(smooth.roll, goal.roll, spring.rollVel, 0.09, dt);
          smooth.flex = smoothDamp(smooth.flex, goal.flex, spring.flexVel, 0.09, dt);
          if (smooth.pole.lengthSq() < 1e-6) smooth.pole.copy(goal.pole);
          smooth.pole.normalize();
        }
        solveArm(side, arm, smooth.target, smooth.pole);
        handEuler.set(smooth.flex, smooth.roll, 0, "YXZ");
        arm.hand.quaternion.setFromEuler(handEuler);

        const curls = FINGER_CURLS[goal.fingers];
        if (!fingerInit[key]) {
          arm.fingers.forEach((finger, index) => {
            finger.rotation.x = curls[index];
            finger.rotation.z = 0;
          });
          arm.thumb.rotation.z = side * THUMB_TUCK[goal.fingers];
          fingerInit[key] = true;
        } else {
          arm.fingers.forEach((finger, index) => {
            finger.rotation.x += (curls[index] - finger.rotation.x) * fingerAlpha;
            finger.rotation.z += (0 - finger.rotation.z) * fingerAlpha;
          });
          const thumbTarget = side * THUMB_TUCK[goal.fingers];
          arm.thumb.rotation.z += (thumbTarget - arm.thumb.rotation.z) * fingerAlpha;
        }
      }

      // ------------------------------------------------------------ head
      rig.head.root.getWorldPosition(v1);
      const look = targetWorld
        ? v2.copy(targetWorld)
        : isThinking
          ? v2.set(v1.x - 0.35, v1.y + 0.12, 2.2)
          : v2.set(
              v1.x + (reduced ? 0 : Math.sin(t * 0.28) * 0.25),
              v1.y - 0.02,
              2.6,
            );
      if (isResizing && targetWorld) look.copy(targetWorld);
      if (isWaving) {
        look.x += -0.25 * (1 - pointBlend);
      }
      const toLook = v3.copy(look).sub(v1).normalize();
      rig.torso.getWorldQuaternion(q1);
      q2.copy(q1).invert();
      const localLook = v4.copy(toLook).applyQuaternion(q2).normalize();
      let yaw = THREE.MathUtils.clamp(
        Math.atan2(localLook.x, Math.max(0.2, localLook.z)),
        -0.55,
        0.55,
      );
      let pitch = THREE.MathUtils.clamp(
        -Math.atan2(localLook.y, Math.hypot(localLook.x, localLook.z)),
        -0.36,
        0.42,
      );
      if (isThinking) {
        pitch = -0.24;
        yaw = -0.28;
      }
      if (isWaving) yaw += 0.06;
      if (!reduced) {
        pitch += Math.sin(t * 1.25) * 0.016;
        yaw += Math.sin(t * 0.72) * 0.018;
        if (isListening) {
          // Attentive tilt and a soft, slow listening nod.
          pitch += 0.02 + Math.sin(t * 1.45) * 0.012;
          yaw += Math.sin(t * 0.9) * 0.01;
        }
        if (speechFrame.active) {
          // Tiny head accents driven by the actual vowel shape/loudness.
          pitch += (speechFrame.openness - 0.35) * 0.026;
          yaw += (speechFrame.width - 0.45) * 0.02;
        }
      }
      const baseTilt = 0.052 * (1 - walkBlend);
      const roll = reduced
        ? baseTilt
        : isWaving
          ? 0.075
          : isThinking
            ? 0.07
            : isShrug
              ? 0.06
              : isListening
                ? baseTilt + 0.03
                : baseTilt + Math.sin(t * 0.84) * 0.016;
      e1.set(pitch, yaw, roll);
      q1.setFromEuler(e1);
      rig.head.root.quaternion.slerp(q1, 1 - Math.exp(-dt * 7));

      // Irises follow the residual gaze in head space; eyelids blink on a
      // relaxed natural cadence.
      q2.copy(rig.head.root.quaternion).invert();
      const residual = v5.copy(localLook).applyQuaternion(q2).normalize();
      const gazeYaw = THREE.MathUtils.clamp(
        Math.atan2(residual.x, Math.max(0.15, residual.z)),
        -0.6,
        0.6,
      );
      const gazePitch = THREE.MathUtils.clamp(
        Math.atan2(residual.y, Math.hypot(residual.x, residual.z)),
        -0.5,
        0.5,
      );
      const irisDamp = 1 - Math.exp(-dt * 14);
      irisTarget.set(gazeYaw * 0.52, -gazePitch * 0.42);
      for (const eye of rig.head.eyes) {
        eye.iris.rotation.y += (irisTarget.x - eye.iris.rotation.y) * irisDamp;
        eye.iris.rotation.x += (irisTarget.y - eye.iris.rotation.x) * irisDamp;
      }
      if (!reduced) {
        if (t > nextBlinkAt) {
          blinkUntil = t + 0.13;
          nextBlinkAt = t + 3.1 + Math.random() * 2.6;
        }
        const blinking = t < blinkUntil;
        eyeOpen += ((blinking ? 0.06 : 1) - eyeOpen) * (1 - Math.exp(-dt * 30));
      } else {
        eyeOpen = 1;
      }
      const eyeClose = 1 - eyeOpen;
      for (const eye of rig.head.eyes) {
        eye.upperLid.rotation.x = eyeClose * 1.05;
        eye.lowerLid.rotation.x = -eyeClose * 0.32;
      }

      // Brows carry the expression: attentively raised while listening, one
      // lifted in thought, and moving gently with real speech accents.
      const browLift = isListening
        ? 0.007
        : isWaving || isCelebrating
          ? 0.005
          : isShrug
            ? 0.008
            : speechFrame.active
              ? 0.0015 + speechFrame.energy * 0.005
              : 0;
      const browDamp = 1 - Math.exp(-dt * 11);
      rig.head.brows.forEach((brow, index) => {
        const side = index === 0 ? -1 : 1;
        const thinkingLift = isThinking ? (side > 0 ? 0.009 : 0.002) : 0;
        const targetY = brow.baseY + (isThinking ? thinkingLift : browLift);
        brow.pivot.position.y += (targetY - brow.pivot.position.y) * browDamp;
        const tilt = isListening
          ? -0.02
          : isThinking
            ? 0.035
            : isWaving || isCelebrating
              ? 0.02
              : isShrug
                ? -0.03
                : speechFrame.active
                  ? (speechFrame.width - 0.45) * 0.025
                  : 0;
        const targetTilt = brow.baseRotationZ + side * tilt;
        brow.pivot.rotation.z += (targetTilt - brow.pivot.rotation.z) * browDamp;
      });

      // Mouth: driven only by actual TTS playback frames (never a timer).
      const mouthActive = speechFrame.active && speechFrame.openness > 0.02;
      if (mouthActive) {
        const openRate = speechFrame.openness > speechOpen ? 44 : 27;
        speechOpen += (speechFrame.openness - speechOpen) * (1 - Math.exp(-dt * openRate));
        speechWidth += (speechFrame.width - speechWidth) * (1 - Math.exp(-dt * 30));
      } else {
        // Let the lips settle shut instead of popping closed on the last frame.
        speechOpen += (0 - speechOpen) * (1 - Math.exp(-dt * 24));
        speechWidth += (0.5 - speechWidth) * (1 - Math.exp(-dt * 16));
        if (speechOpen < 0.0004) speechOpen = 0;
      }
      const mouth = rig.head.mouth;
      const mouthDamp = 1 - Math.exp(-dt * (mouthActive ? 40 : 24));
      const lerpTo = (current: number, target: number) =>
        current + (target - current) * mouthDamp;
      mouth.upperLip.position.y = lerpTo(mouth.upperLip.position.y, speechOpen * 0.0068);
      mouth.lowerLip.position.y = lerpTo(mouth.lowerLip.position.y, -speechOpen * 0.0128);
      mouth.interior.scale.y = lerpTo(mouth.interior.scale.y, 0.0003 + speechOpen * 0.017);
      mouth.interior.position.y = lerpTo(mouth.interior.position.y, -0.0006 - speechOpen * 0.0034);
      mouth.interior.scale.x = mouth.width * 0.78 * (0.86 + 0.24 * speechWidth);
      mouth.tongue.scale.y = lerpTo(mouth.tongue.scale.y, 0.0002 + speechOpen * 0.007);
      mouth.tongue.position.y = lerpTo(mouth.tongue.position.y, -0.0008 - speechOpen * 0.0056);
      mouth.tongue.scale.x = mouth.width * 0.5 * (0.86 + 0.2 * speechWidth);
      mouth.teeth.scale.y = lerpTo(mouth.teeth.scale.y, 0.0002 + speechOpen * 0.0032);
      mouth.teeth.position.y = lerpTo(mouth.teeth.position.y, 0.0006 + speechOpen * 0.002);
      mouth.teeth.scale.x = mouth.width * 0.6 * (0.8 + 0.28 * speechWidth);
      const baseSmile =
        isWaving || isCelebrating
          ? 1.1
          : isListening
            ? 1.06
            : isThinking
              ? 0.92
              : isShrug
                ? 0.94
                : 1;
      const smileDamp = 1 - Math.exp(-dt * 14);
      const smileTarget = baseSmile * (1 - speechOpen * 0.16);
      mouth.group.scale.x += (smileTarget - mouth.group.scale.x) * smileDamp;

      // -------------------------------------------------- pointer & shadow
      if (isPointing && targetWorld) {
        rig.root.updateMatrixWorld(true);
        const arm = rig.arms[pointSide === 1 ? "1" : "-1"];
        arm.hand.localToWorld(v1.set(0, -0.12, 0));
        pointerPositions[0] = v1.x;
        pointerPositions[1] = v1.y;
        pointerPositions[2] = v1.z;
        pointerPositions[3] = targetWorld.x;
        pointerPositions[4] = targetWorld.y;
        pointerPositions[5] = targetWorld.z;
        pointerGeometry.attributes.position.needsUpdate = true;
        pointerRay.visible = pointBlend > 0.04;
        pointerMaterial.opacity = pointBlend * (0.36 + 0.12 * Math.sin(t * 6.5));
      } else {
        pointerRay.visible = false;
        pointerMaterial.opacity = 0;
      }
      shadowWide.scale.set(0.66 * (1 - walkBlend * 0.1), 0.5 * (1 - walkBlend * 0.08), 1);
      shadowCore.scale.set(0.44 * (1 - walkBlend * 0.08), 0.32 * (1 - walkBlend * 0.06), 1);
    };

    const loop = () => {
      raf = window.requestAnimationFrame(loop);
      const dt = Math.min(0.05, Math.max(0.001, clock.getDelta()));
      update(dt);
      renderer.render(scene, camera);
    };
    loop();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      resizeObserver?.disconnect();
      scene.traverse((object) => {
        if (
          object instanceof THREE.Mesh ||
          object instanceof THREE.InstancedMesh ||
          object instanceof THREE.Line
        ) {
          object.geometry.dispose();
          const list = Array.isArray(object.material) ? object.material : [object.material];
          for (const material of list) {
            const record = material as THREE.MeshStandardMaterial;
            record.map?.dispose();
            record.bumpMap?.dispose();
            material.dispose();
          }
        }
      });
      for (const skeleton of rig.skeletons) skeleton.dispose();
      decalTexture?.dispose();
      for (const material of Object.values(materials)) material.dispose();
      environmentTarget.dispose();
      scene.environment = null;
      renderer.dispose();
    };
  }, [active]);

  if (fallback) return <FallbackAvatar command={command} />;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-tutor-avatar-canvas=""
      className="pointer-events-none fixed inset-0 h-full w-full"
    />
  );
}
