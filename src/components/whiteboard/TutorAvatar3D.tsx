import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { clampSpeakingEnergy, pickAvatarArm, type AvatarCommand } from "@/lib/avatar-director";
import { readSpeechPlaybackFrame } from "@/lib/speech-audio-sync";

const MODEL_HEIGHT = 1.92;
const CAMERA_Z = 6;
const CAMERA_FOV = 30;
const DOWN = new THREE.Vector3(0, -1, 0);

interface TutorAvatar3DProps {
  command: AvatarCommand;
  active: boolean;
  reduceMotion?: boolean;
}

interface Rig {
  root: THREE.Group;
  body: THREE.Group;
  hips: THREE.Group;
  torso: THREE.Group;
  headPivot: THREE.Group;
  head: THREE.Mesh;
  eyeGroups: THREE.Group[];
  irisGroups: THREE.Group[];
  brows: THREE.Mesh[];
  mouthOpen: THREE.Mesh;
  smile: THREE.Mesh;
  armL: THREE.Group;
  armR: THREE.Group;
  elbowL: THREE.Group;
  elbowR: THREE.Group;
  handL: THREE.Group;
  handR: THREE.Group;
  fingerL: THREE.Group[];
  fingerR: THREE.Group[];
  thumbL: THREE.Group;
  thumbR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  kneeL: THREE.Group;
  kneeR: THREE.Group;
  ankleL: THREE.Group;
  ankleR: THREE.Group;
  shadow: THREE.Mesh;
}

function standard(color: number, roughness = 0.72, metalness = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function makeLogoTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const cx = 256;
  const cy = 128;
  const radius = 82;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = "#173566";
  ctx.fillRect(cx - radius, cy - radius, radius, radius * 2);
  ctx.fillStyle = "#1bb7a8";
  ctx.fillRect(cx, cy - radius, radius, radius * 2);
  ctx.restore();
  ctx.lineWidth = 8;
  ctx.strokeStyle = "rgba(255,255,255,0.88)";
  ctx.beginPath();
  ctx.arc(cx, cy, radius - 4, 0, Math.PI * 2);
  ctx.stroke();
  ctx.font = "900 104px Arial, Helvetica, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 16;
  ctx.strokeStyle = "rgba(255,255,255,0.92)";
  ctx.strokeText("RUTEX", cx, cy + 4);
  ctx.fillStyle = "#132c58";
  ctx.fillText("RUTEX", cx, cy + 4);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function addMesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  position: [number, number, number] = [0, 0, 0],
  rotation: [number, number, number] = [0, 0, 0],
  scale: [number, number, number] = [1, 1, 1],
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(...position);
  mesh.rotation.set(...rotation);
  mesh.scale.set(...scale);
  parent.add(mesh);
  return mesh;
}

function buildRig(): Rig {
  const skin = standard(0x8f5436, 0.56);
  const skinWarm = standard(0x9e6142, 0.54);
  const hair = standard(0x6b4228, 0.82);
  const hairDark = standard(0x392414, 0.9);
  const hoodie = standard(0xf5f3ee, 0.88);
  const hoodieShade = standard(0xe4e0d8, 0.9);
  const pants = standard(0xefebe4, 0.88);
  const shoe = standard(0xf7f6f2, 0.72);
  const sole = standard(0xd5d1c8, 0.72);
  const eyeWhite = standard(0xfbf7ee, 0.38);
  const iris = standard(0x5a351e, 0.32);
  const pupil = standard(0x120b08, 0.2);
  const brow = standard(0x2c1a11, 0.8);
  const mouthDark = standard(0x3e2016, 0.72);
  const mouthInner = standard(0x29100b, 0.86);
  const highlight = new THREE.MeshBasicMaterial({ color: 0xffffff });

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.5, 28),
    new THREE.MeshBasicMaterial({
      color: 0x0d1520,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.set(1.12, 0.56, 1);
  shadow.position.y = 0.004;
  root.add(shadow);

  const hips = new THREE.Group();
  hips.position.y = 0.86;
  body.add(hips);
  addMesh(
    hips,
    new RoundedBoxGeometry(0.34, 0.19, 0.25, 4, 0.08),
    pants,
    [0, 0.015, 0],
  );

  const makeLeg = (side: "left" | "right") => {
    const sign = side === "left" ? -1 : 1;
    const leg = new THREE.Group();
    leg.position.set(sign * 0.128, 0, 0);
    hips.add(leg);
    addMesh(
      leg,
      new THREE.CapsuleGeometry(0.102, 0.235, 6, 16),
      pants,
      [0, -0.205, 0],
    );
    const knee = new THREE.Group();
    knee.position.y = -0.4;
    leg.add(knee);
    addMesh(
      knee,
      new THREE.CapsuleGeometry(0.086, 0.23, 6, 16),
      pants,
      [0, -0.19, 0],
    );
    const ankle = new THREE.Group();
    ankle.position.y = -0.38;
    knee.add(ankle);
    addMesh(
      ankle,
      new THREE.CylinderGeometry(0.074, 0.068, 0.075, 16),
      pants,
      [0, 0.025, 0],
    );
    addMesh(
      ankle,
      new RoundedBoxGeometry(0.2, 0.12, 0.36, 5, 0.05),
      shoe,
      [0, -0.018, 0.065],
    );
    addMesh(
      ankle,
      new RoundedBoxGeometry(0.21, 0.04, 0.37, 4, 0.018),
      sole,
      [0, -0.067, 0.065],
    );
    // Chunky sneaker tongue and laces.
    addMesh(
      ankle,
      new RoundedBoxGeometry(0.105, 0.055, 0.11, 4, 0.02),
      hoodie,
      [0, 0.045, 0.025],
      [-0.24, 0, 0],
    );
    for (let i = 0; i < 4; i += 1) {
      addMesh(
        ankle,
        new RoundedBoxGeometry(0.11, 0.012, 0.018, 2, 0.006),
        hoodieShade,
        [0, 0.056, 0.045 + i * 0.045],
        [-0.24, 0, 0],
      );
    }
    return { leg, knee, ankle };
  };
  const legLeft = makeLeg("left");
  const legRight = makeLeg("right");

  const torso = new THREE.Group();
  torso.position.y = 0.08;
  hips.add(torso);
  addMesh(
    torso,
    new RoundedBoxGeometry(0.56, 0.58, 0.36, 8, 0.11),
    hoodie,
    [0, 0.18, 0],
  );
  // Ribbed hoodie hem.
  addMesh(
    torso,
    new THREE.CylinderGeometry(0.262, 0.272, 0.065, 30),
    hoodieShade,
    [0, -0.095, 0],
    [0, 0, 0],
    [1.06, 1, 0.7],
  );
  // Kangaroo pocket with a soft seam.
  addMesh(
    torso,
    new RoundedBoxGeometry(0.32, 0.12, 0.032, 4, 0.015),
    hoodieShade,
    [0, 0.045, 0.183],
  );
  addMesh(
    torso,
    new RoundedBoxGeometry(0.27, 0.012, 0.014, 3, 0.005),
    hoodie,
    [0, 0.102, 0.2],
  );
  // Hood resting behind the neck and the rolled collar.
  addMesh(
    torso,
    new THREE.SphereGeometry(0.18, 20, 14),
    hoodieShade,
    [0, 0.44, -0.125],
    [0, 0, 0],
    [1.16, 0.8, 0.86],
  );
  addMesh(
    torso,
    new THREE.TorusGeometry(0.145, 0.055, 10, 30),
    hoodie,
    [0, 0.45, -0.005],
    [Math.PI / 2, 0, 0],
    [1.04, 1, 1],
  );
  // Drawstrings.
  for (const sign of [-1, 1]) {
    addMesh(
      torso,
      new THREE.CylinderGeometry(0.0075, 0.0075, 0.18, 8),
      hoodie,
      [sign * 0.055, 0.34, 0.185],
      [0.04, 0, sign * 0.06],
    );
    addMesh(
      torso,
      new THREE.CylinderGeometry(0.013, 0.013, 0.036, 8),
      hoodieShade,
      [sign * 0.061, 0.245, 0.189],
      [0.04, 0, sign * 0.06],
    );
  }
  // RUTEX chest mark, matching the reference hoodie.
  const logoTexture = makeLogoTexture();
  if (logoTexture) {
    const logo = new THREE.Mesh(
      new THREE.PlaneGeometry(0.29, 0.145),
      new THREE.MeshBasicMaterial({
        map: logoTexture,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    logo.position.set(0, 0.325, 0.184);
    torso.add(logo);
    // Small matching mark on the left trouser leg.
    const legLogo = new THREE.Mesh(
      new THREE.PlaneGeometry(0.105, 0.052),
      new THREE.MeshBasicMaterial({
        map: logoTexture,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    legLogo.position.set(0, -0.17, 0.104);
    legLeft.leg.add(legLogo);
  }
  // Neck.
  addMesh(torso, new THREE.CylinderGeometry(0.078, 0.088, 0.16, 18), skin, [0, 0.48, 0]);

  const headPivot = new THREE.Group();
  headPivot.position.y = 0.49;
  torso.add(headPivot);

  const head = addMesh(
    headPivot,
    new THREE.SphereGeometry(0.2, 28, 22),
    skin,
    [0, 0.12, 0],
    [0, 0, 0],
    [0.94, 1.06, 0.92],
  );
  // Ears.
  for (const sign of [-1, 1]) {
    addMesh(
      headPivot,
      new THREE.SphereGeometry(0.045, 12, 10),
      skinWarm,
      [sign * 0.186, 0.12, 0],
      [0, 0, 0],
      [0.45, 0.92, 0.75],
    );
  }
  // Eyes.
  const eyeGroups: THREE.Group[] = [];
  const irisGroups: THREE.Group[] = [];
  for (const sign of [-1, 1]) {
    const eye = new THREE.Group();
    eye.position.set(sign * 0.07, 0.15, 0.164);
    headPivot.add(eye);
    eyeGroups.push(eye);
    addMesh(eye, new THREE.SphereGeometry(0.045, 20, 16), eyeWhite, [0, 0, 0], [0, 0, 0], [0.94, 0.98, 0.48]);
    const irisGroup = new THREE.Group();
    irisGroup.position.z = 0.021;
    eye.add(irisGroup);
    irisGroups.push(irisGroup);
    addMesh(irisGroup, new THREE.SphereGeometry(0.028, 16, 14), iris, [0, 0, 0], [0, 0, 0], [1, 1, 0.55]);
    addMesh(irisGroup, new THREE.SphereGeometry(0.016, 12, 10), pupil, [0, 0, 0.013], [0, 0, 0], [1, 1, 0.5]);
    addMesh(irisGroup, new THREE.SphereGeometry(0.0065, 8, 6), highlight, [0.009, 0.009, 0.019]);
    // Upper lid and lash line give the eyes a warmer, more human shape.
    addMesh(
      headPivot,
      new THREE.SphereGeometry(0.048, 16, 10),
      skinWarm,
      [sign * 0.07, 0.178, 0.163],
      [0.2, 0, 0],
      [0.98, 0.42, 0.5],
    );
    addMesh(
      headPivot,
      new RoundedBoxGeometry(0.076, 0.008, 0.015, 4, 0.004),
      brow,
      [sign * 0.07, 0.183, 0.188],
      [0, 0, sign * -0.08],
    );
  }
  // Eyebrows.
  const brows: THREE.Mesh[] = [];
  for (const sign of [-1, 1]) {
    brows.push(
      addMesh(
        headPivot,
        new RoundedBoxGeometry(0.084, 0.019, 0.024, 4, 0.009),
        brow,
        [sign * 0.071, 0.206, 0.176],
        [0, 0, sign * -0.1],
      ),
    );
  }
  // Nose.
  addMesh(
    headPivot,
    new THREE.SphereGeometry(0.031, 14, 12),
    skinWarm,
    [0, 0.098, 0.185],
    [0, 0, 0],
    [0.88, 1.08, 0.82],
  );
  // Smile line and a small speaking mouth.
  const smile = addMesh(
    headPivot,
    new THREE.TorusGeometry(0.06, 0.0085, 8, 24, Math.PI),
    mouthDark,
    [0, 0.056, 0.181],
    [0, 0, Math.PI],
    [1, 0.66, 0.82],
  );
  const mouthOpen = addMesh(
    headPivot,
    new THREE.SphereGeometry(0.04, 16, 10),
    mouthInner,
    [0, 0.048, 0.178],
    [0, 0, 0],
    [0.92, 0.002, 0.2],
  );
  // Hair: a dark under-cap and back volume with distinct curls on top so the
  // silhouette reads as tight curls instead of a smooth helmet.
  addMesh(
    headPivot,
    new THREE.SphereGeometry(0.206, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.4),
    hairDark,
    [0, 0.12, 0],
    [0, 0, 0],
    [1.01, 1.04, 1.0],
  );
  addMesh(
    headPivot,
    new THREE.SphereGeometry(0.19, 20, 14),
    hairDark,
    [0, 0.21, -0.085],
    [0, 0, 0],
    [1.04, 0.86, 0.76],
  );
  for (const sign of [-1, 1]) {
    addMesh(
      headPivot,
      new THREE.SphereGeometry(0.052, 12, 10),
      hairDark,
      [sign * 0.18, 0.17, 0.0],
      [0, 0, 0],
      [0.34, 0.68, 0.6],
    );
  }
  // Short tight curls sit directly on the under-cap so the hairline reads as
  // a textured curly cut with a lumpy silhouette, not a smooth helmet or tall buns.
  const curlCount = 58;
  const curls = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 9, 7), hair, curlCount);
  const dummy = new THREE.Object3D();
  let placedCurls = 0;
  for (let attempt = 0; placedCurls < curlCount && attempt < 1400; attempt += 1) {
    const i = attempt;
    const polar = Math.acos(1 - ((i * 0.61803398875) % 1) * 0.8);
    const azimuth = i * 2.399963 + ((i * 17) % 13) * 0.1;
    const sinPolar = Math.sin(polar);
    const x = Math.cos(azimuth) * sinPolar * 0.211;
    const z = Math.sin(azimuth) * sinPolar * 0.204 - 0.006;
    const y = 0.123 + Math.cos(polar) * 0.219;
    // Keep curls off the face and leave a clean hairline above the brows.
    if (z > 0.045 && y < 0.307) continue;
    const radius = 0.035 + ((i * 19) % 7) * 0.0028;
    dummy.position.set(x, y, z);
    dummy.rotation.set(azimuth * 0.6, polar * 0.8, azimuth * 0.3);
    dummy.scale.set(radius * (0.94 + ((i * 7) % 5) * 0.04), radius, radius * (0.94 + ((i * 11) % 4) * 0.04));
    dummy.updateMatrix();
    curls.setMatrixAt(placedCurls, dummy.matrix);
    placedCurls += 1;
  }
  curls.count = placedCurls;
  curls.instanceMatrix.needsUpdate = true;
  headPivot.add(curls);

  const makeArm = (side: "left" | "right") => {
    const sign = side === "left" ? -1 : 1;
    const arm = new THREE.Group();
    arm.position.set(sign * 0.305, 0.39, 0);
    torso.add(arm);
    addMesh(
      arm,
      new THREE.CapsuleGeometry(0.096, 0.19, 6, 16),
      hoodie,
      [0, -0.165, 0],
    );
    const elbow = new THREE.Group();
    elbow.position.y = -0.33;
    arm.add(elbow);
    addMesh(
      elbow,
      new THREE.CapsuleGeometry(0.083, 0.16, 6, 16),
      hoodie,
      [0, -0.15, 0],
    );
    addMesh(
      elbow,
      new THREE.CylinderGeometry(0.086, 0.088, 0.052, 18),
      hoodieShade,
      [0, -0.268, 0],
    );
    const hand = new THREE.Group();
    hand.position.y = -0.31;
    elbow.add(hand);
    addMesh(
      hand,
      new THREE.SphereGeometry(0.07, 16, 14),
      skin,
      [0, -0.04, 0],
      [0, 0, 0],
      [0.86, 1.0, 0.62],
    );
    const fingers: THREE.Group[] = [];
    const offsets = [-0.034, -0.0115, 0.0115, 0.034];
    offsets.forEach((x, index) => {
      const finger = new THREE.Group();
      finger.position.set(x, -0.094, index === 0 ? 0.012 : 0.004);
      hand.add(finger);
      addMesh(
        finger,
        new THREE.CapsuleGeometry(index === 0 ? 0.014 : 0.015, index === 0 ? 0.062 : 0.048, 4, 8),
        skin,
        [0, -0.038, 0],
      );
      fingers.push(finger);
    });
    const thumb = new THREE.Group();
    thumb.position.set(sign * 0.058, -0.045, 0.018);
    hand.add(thumb);
    addMesh(thumb, new THREE.CapsuleGeometry(0.016, 0.036, 4, 8), skin, [0, -0.03, 0]);
    return { arm, elbow, hand, fingers, thumb };
  };
  const armLeft = makeArm("left");
  const armRight = makeArm("right");

  // Resting pose.
  armLeft.arm.rotation.set(0.04, 0, -0.14);
  armRight.arm.rotation.set(0.04, 0, 0.14);
  armLeft.elbow.rotation.set(-0.18, 0, 0);
  armRight.elbow.rotation.set(-0.18, 0, 0);
  armLeft.thumb.rotation.z = -0.55;
  armRight.thumb.rotation.z = 0.55;

  return {
    root,
    body,
    hips,
    torso,
    headPivot,
    head,
    eyeGroups,
    irisGroups,
    brows,
    mouthOpen,
    smile,
    armL: armLeft.arm,
    armR: armRight.arm,
    elbowL: armLeft.elbow,
    elbowR: armRight.elbow,
    handL: armLeft.hand,
    handR: armRight.hand,
    fingerL: armLeft.fingers,
    fingerR: armRight.fingers,
    thumbL: armLeft.thumb,
    thumbR: armRight.thumb,
    legL: legLeft.leg,
    legR: legRight.leg,
    kneeL: legLeft.knee,
    kneeR: legRight.knee,
    ankleL: legLeft.ankle,
    ankleR: legRight.ankle,
    shadow,
  };
}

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
    renderer.toneMappingExposure = 1.06;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 30);
    camera.position.set(0, 0, CAMERA_Z);
    camera.lookAt(0, 0, 0);

    const hemi = new THREE.HemisphereLight(0xfff8ee, 0x52657a, 2.2);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff2e2, 3.1);
    key.position.set(2.4, 3.2, 4.2);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x9ad9ff, 1.25);
    fill.position.set(-2.6, 1.2, 2.4);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xb69cff, 1.55);
    rim.position.set(-1.4, 2.4, -3);
    scene.add(rim);

    const rig = buildRig();
    scene.add(rig.root);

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

    const screenToWorld = (px: number, py: number, z = 0): THREE.Vector3 => {
      const factor = (CAMERA_Z - z) / CAMERA_Z;
      return new THREE.Vector3(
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
    let blinkAmount = 1;
    let lastTime = 0;
    let placed = false;

    const q1 = new THREE.Quaternion();
    const q2 = new THREE.Quaternion();
    const q3 = new THREE.Quaternion();
    const q4 = new THREE.Quaternion();
    const q5 = new THREE.Quaternion();
    const q6 = new THREE.Quaternion();
    const e1 = new THREE.Euler();
    const e2 = new THREE.Euler();
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();
    const v3 = new THREE.Vector3();
    const v4 = new THREE.Vector3();
    const v5 = new THREE.Vector3();
    const v6 = new THREE.Vector3();
    const v7 = new THREE.Vector3();
    const v8 = new THREE.Vector3();
    const v9 = new THREE.Vector3();
    const v10 = new THREE.Vector3();
    const v11 = new THREE.Vector3();
    const irisTarget = new THREE.Vector2();

    const setArmProcedural = (
      arm: THREE.Group,
      elbow: THREE.Group,
      x: number,
      z: number,
      elbowX: number,
      elbowZ: number,
      damp: number,
      extraX = 0,
    ) => {
      e1.set(x + extraX, 0, z);
      q1.setFromEuler(e1);
      arm.quaternion.slerp(q1, damp);
      e1.set(elbowX, 0, elbowZ);
      q1.setFromEuler(e1);
      elbow.quaternion.slerp(q1, damp);
    };

    const solveArmIK = (
      side: "left" | "right",
      target: THREE.Vector3,
      damp: number,
      poleBias = 0.65,
    ) => {
      const arm = side === "left" ? rig.armL : rig.armR;
      const elbow = side === "left" ? rig.elbowL : rig.elbowR;
      const shoulder = v1.setFromMatrixPosition(arm.matrixWorld);
      const toTarget = v2.copy(target).sub(shoulder);
      const L1 = 0.33 * rig.root.scale.x;
      const L2 = 0.31 * rig.root.scale.x;
      const maxReach = L1 + L2 - 0.002;
      const minReach = Math.max(0.05, Math.abs(L1 - L2) + 0.04);
      let distance = toTarget.length();
      if (distance < 1e-5) {
        toTarget.set(0, -1, 0);
        distance = minReach;
      }
      const dir = v3.copy(toTarget).multiplyScalar(1 / distance);
      const clamped = Math.min(maxReach, Math.max(minReach, distance));
      const a = (L1 * L1 - L2 * L2 + clamped * clamped) / (2 * clamped);
      const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
      const sideSign = side === "left" ? -1 : 1;
      const pole = v4.set(sideSign * poleBias, -1.0, 0.28);
      pole.addScaledVector(dir, -pole.dot(dir));
      if (pole.lengthSq() < 1e-5) pole.set(0, -1, 0);
      pole.normalize();
      const elbowPos = v5.copy(shoulder).addScaledVector(dir, a).addScaledVector(pole, h);
      const end = v6.copy(shoulder).addScaledVector(dir, clamped);
      const upperDir = v7.copy(elbowPos).sub(shoulder).normalize();
      const foreDir = v8.copy(end).sub(elbowPos).normalize();
      rig.torso.getWorldQuaternion(q1);
      q2.copy(q1).invert();
      const upperLocal = v9.copy(upperDir).applyQuaternion(q2).normalize();
      q3.setFromUnitVectors(DOWN, upperLocal);
      q4.copy(q1).multiply(q3);
      q5.copy(q4).invert();
      const foreLocal = v10.copy(foreDir).applyQuaternion(q5).normalize();
      q6.setFromUnitVectors(DOWN, foreLocal);
      arm.quaternion.slerp(q3, damp);
      elbow.quaternion.slerp(q6, damp);
    };

    const animateFingers = (
      side: "left" | "right",
      mode: "point" | "open" | "relaxed" | "curl",
      damp: number,
    ) => {
      const fingers = side === "left" ? rig.fingerL : rig.fingerR;
      const thumb = side === "left" ? rig.thumbL : rig.thumbR;
      const sign = side === "left" ? -1 : 1;
      fingers.forEach((finger, index) => {
        let rot = -0.14;
        let scaleY = 1;
        if (mode === "point") {
          rot = index === 0 ? -0.02 : 1.02;
          scaleY = index === 0 ? 1.32 : 0.86;
        } else if (mode === "open") {
          rot = 0.02;
        } else if (mode === "curl") {
          rot = 0.78;
          scaleY = 0.92;
        }
        finger.rotation.x += (rot - finger.rotation.x) * damp;
        finger.scale.y += (scaleY - finger.scale.y) * damp;
      });
      const thumbRot =
        mode === "point" ? (sign > 0 ? 0.95 : -0.95) : mode === "open" ? (sign > 0 ? 0.8 : -0.8) : mode === "curl" ? (sign > 0 ? 0.15 : -0.15) : (sign > 0 ? 0.55 : -0.55);
      thumb.rotation.z += (thumbRot - thumb.rotation.z) * damp;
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

      const targetScale = (cmd.anchor.height * worldPerPx) / MODEL_HEIGHT;
      const targetX = (cmd.anchor.x - width / 2) * worldPerPx;
      const targetY = (height / 2 - cmd.anchor.y) * worldPerPx;
      const dx = targetX - rig.root.position.x;
      const dy = targetY - rig.root.position.y;
      const distance = Math.hypot(dx, dy);
      const maxSpeed = reduced ? 0 : cmd.behavior === "resizing" ? 6 : 1.35;
      if (!placed) {
        // Never walk in from the centre of the screen on mount; appear at the
        // director's mark and only walk for later repositioning.
        rig.root.position.x = targetX;
        rig.root.position.y = targetY;
        placed = true;
      } else if (distance > 1e-5 && maxSpeed > 0) {
        const step = Math.min(distance, maxSpeed * dt);
        rig.root.position.x += (dx / distance) * step;
        rig.root.position.y += (dy / distance) * step;
      } else if (reduced) {
        rig.root.position.x = targetX;
        rig.root.position.y = targetY;
      }
      const scaleBlend = 1 - Math.exp(-dt * 7);
      rig.root.scale.x += (targetScale - rig.root.scale.x) * scaleBlend;
      rig.root.scale.y = rig.root.scale.x;
      rig.root.scale.z = rig.root.scale.x;

      const moving = distance > 0.012;
      walkBlend += ((moving ? 1 : 0) - walkBlend) * (1 - Math.exp(-dt * 8));
      if (moving && !reduced) walkPhase += dt * (7.2 + walkBlend * 2.4);

      const targetWorld = cmd.target
        ? screenToWorld(cmd.target.x, cmd.target.y, 0.25)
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
      const isShrug =
        !greeting && (cmd.gesture === "shrug" || cmd.behavior === "error");
      const isExplaining =
        !greeting &&
        !isThinking &&
        !isCelebrating &&
        !isShrug &&
        (cmd.behavior === "explaining" ||
          cmd.gesture === "explain" ||
          (speakEnergy > 0.12 && !isPointing));

      // Base body life: breathing, weight shift, walk bounce.
      const bob = moving ? Math.abs(Math.sin(walkPhase)) * 0.018 * walkBlend : 0;
      rig.body.position.y = bob + Math.sin(t * 1.7) * 0.005;
      rig.body.rotation.x = 0;
      rig.body.rotation.z = 0;
      rig.hips.position.x = reduced ? 0 : Math.sin(t * 0.62) * 0.014;
      rig.hips.rotation.y = reduced ? 0 : Math.sin(t * 0.5) * 0.035;
      rig.torso.position.y = 0.08;
      rig.torso.rotation.x = 0.02 + pointBlend * 0.05 + (isExplaining ? 0.02 : 0);
      rig.torso.rotation.z = reduced ? 0 : Math.sin(t * 0.78) * 0.018 + pointBlend * 0.025 * (cmd.anchor.side === "left" ? -1 : 1);
      rig.torso.rotation.y = reduced ? 0 : Math.sin(t * 0.54) * 0.03;
      rig.torso.scale.y = 1 + Math.sin(t * 1.55) * 0.006;
      if (isCelebrating) {
        rig.body.position.y += Math.abs(Math.sin(t * 6.5)) * 0.035;
      }

      // Legs: planted idle stance, or a lively walk cycle.
      const swing = Math.sin(walkPhase);
      const liftL = Math.max(0, Math.sin(walkPhase + 0.55));
      const liftR = Math.max(0, Math.sin(walkPhase + Math.PI + 0.55));
      rig.legL.rotation.x = reduced ? 0 : -swing * 0.58 * walkBlend;
      rig.legR.rotation.x = reduced ? 0 : swing * 0.58 * walkBlend;
      rig.kneeL.rotation.x = reduced ? 0 : liftL * 0.62 * walkBlend;
      rig.kneeR.rotation.x = reduced ? 0 : liftR * 0.62 * walkBlend;
      rig.ankleL.rotation.x = reduced ? 0 : -Math.max(0, -swing) * 0.18 * walkBlend;
      rig.ankleR.rotation.x = reduced ? 0 : -Math.max(0, swing) * 0.18 * walkBlend;
      rig.legL.rotation.z = 0.025;
      rig.legR.rotation.z = -0.025;
      rig.shadow.scale.set(
        1.12 - walkBlend * 0.18,
        0.56 - walkBlend * 0.08,
        1,
      );

      rig.root.updateMatrixWorld(true);

      const damp = 1 - Math.exp(-dt * 11);
      const armSwing = reduced ? 0 : Math.sin(walkPhase) * 0.34 * walkBlend;

      // Default relaxed arms, with a gentle walk swing.
      const leftRestX = 0.04 - armSwing;
      const rightRestX = 0.04 + armSwing;
      setArmProcedural(rig.armL, rig.elbowL, leftRestX, -0.14, -0.18 - Math.sin(t * 1.25) * 0.025, 0, damp);
      setArmProcedural(rig.armR, rig.elbowR, rightRestX, 0.14, -0.18 + Math.sin(t * 1.25 + 0.8) * 0.025, 0, damp);
      animateFingers("left", "relaxed", damp);
      animateFingers("right", "relaxed", damp);

      if (isWaving) {
        const waveT = t * 9.5;
        e1.set(-0.16, 0.06, 2.02 + Math.sin(waveT * 0.22) * 0.07);
        q1.setFromEuler(e1);
        rig.armR.quaternion.slerp(q1, damp);
        e1.set(-0.1, 0, -0.38 + Math.sin(waveT) * 0.46);
        q1.setFromEuler(e1);
        rig.elbowR.quaternion.slerp(q1, damp);
        animateFingers("right", "open", damp);
      } else if (isCelebrating) {
        const bounce = Math.sin(t * 6.5);
        e1.set(-0.18, 0, -2.05 - bounce * 0.1);
        q1.setFromEuler(e1);
        rig.armL.quaternion.slerp(q1, damp);
        e1.set(-0.18, 0, 2.05 + bounce * 0.1);
        q1.setFromEuler(e1);
        rig.armR.quaternion.slerp(q1, damp);
        e1.set(-0.25, 0, -0.5 + bounce * 0.16);
        q1.setFromEuler(e1);
        rig.elbowL.quaternion.slerp(q1, damp);
        e1.set(-0.25, 0, 0.5 - bounce * 0.16);
        q1.setFromEuler(e1);
        rig.elbowR.quaternion.slerp(q1, damp);
        animateFingers("left", "open", damp);
        animateFingers("right", "open", damp);
      } else if (isShrug) {
        e1.set(-0.16, 0, -0.92);
        q1.setFromEuler(e1);
        rig.armL.quaternion.slerp(q1, damp);
        e1.set(-0.16, 0, 0.92);
        q1.setFromEuler(e1);
        rig.armR.quaternion.slerp(q1, damp);
        e1.set(-1.05, 0, -0.18);
        q1.setFromEuler(e1);
        rig.elbowL.quaternion.slerp(q1, damp);
        e1.set(-1.05, 0, 0.18);
        q1.setFromEuler(e1);
        rig.elbowR.quaternion.slerp(q1, damp);
        animateFingers("left", "open", damp);
        animateFingers("right", "open", damp);
      } else if (isThinking) {
        // Hand to chin, eyes thinking upward.
        rig.head.getWorldPosition(v11);
        const s = rig.root.scale.x;
        v11.x += 0.075 * s;
        v11.y -= 0.005 * s;
        v11.z += 0.19 * s;
        solveArmIK("right", v11, damp, 0.5);
        animateFingers("right", "curl", damp);
      } else if (isExplaining && !isPointing) {
        const energy = 0.4 + speakEnergy * 0.6;
        const waveL = Math.sin(t * 2.7) * energy;
        const waveR = Math.sin(t * 2.7 + 1.4) * energy;
        const bendL = Math.sin(t * 3.25 + 0.4) * energy;
        const bendR = Math.sin(t * 3.25 + 1.9) * energy;
        setArmProcedural(
          rig.armL,
          rig.elbowL,
          -0.34 - 0.13 * waveL,
          -0.28 - 0.1 * waveR,
          -0.98 - 0.28 * bendL,
          -0.06 * bendL,
          damp,
        );
        setArmProcedural(
          rig.armR,
          rig.elbowR,
          -0.34 + 0.13 * waveR,
          0.28 + 0.1 * waveL,
          -0.98 - 0.28 * bendR,
          0.06 * bendR,
          damp,
        );
        animateFingers("left", "open", damp);
        animateFingers("right", "open", damp);
      }

      if (isPointing && targetWorld) {
        const armSide = pickAvatarArm(cmd.anchor, cmd.target);
        solveArmIK(armSide, targetWorld, damp, isResizing ? 0.5 : 0.7);
        const other = armSide === "left" ? "right" : "left";
        if (other === "left") {
          setArmProcedural(rig.armL, rig.elbowL, 0.06 - armSwing, -0.18, -0.48, 0, damp);
          animateFingers("left", "relaxed", damp);
        } else {
          setArmProcedural(rig.armR, rig.elbowR, 0.06 + armSwing, 0.18, -0.48, 0, damp);
          animateFingers("right", "relaxed", damp);
        }
        animateFingers(armSide, isResizing ? "open" : "point", damp);
        rig.root.updateMatrixWorld(true);
        const hand = armSide === "left" ? rig.handL : rig.handR;
        hand.getWorldPosition(v11);
        pointerPositions[0] = v11.x;
        pointerPositions[1] = v11.y;
        pointerPositions[2] = v11.z;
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

      if (!(isPointing && targetWorld) && isThinking) {
        // Left arm rests while the right hand thinks.
        setArmProcedural(rig.armL, rig.elbowL, 0.05 - armSwing, -0.16, -0.28, 0, damp);
        animateFingers("left", "relaxed", damp);
      }

      // Head look: follow the target, the student, or a thoughtful gaze.
      rig.headPivot.getWorldPosition(v1);
      const look = targetWorld
        ? v2.copy(targetWorld)
        : isThinking
          ? v2.set(rig.root.position.x - 0.35, rig.root.position.y + 0.7, 2.2)
          : v2.set(
              rig.root.position.x + (reduced ? 0 : Math.sin(t * 0.28) * 0.25),
              rig.root.position.y + 0.62,
              2.6,
            );
      if (isResizing && targetWorld) look.copy(targetWorld);
      const toLook = v3.copy(look).sub(v1);
      rig.torso.getWorldQuaternion(q1);
      q2.copy(q1).invert();
      const localLook = v4.copy(toLook).applyQuaternion(q2).normalize();
      let yaw = THREE.MathUtils.clamp(Math.atan2(localLook.x, Math.max(0.2, localLook.z)), -0.55, 0.55);
      let pitch = THREE.MathUtils.clamp(-Math.atan2(localLook.y, Math.hypot(localLook.x, localLook.z)), -0.36, 0.42);
      if (isThinking) {
        pitch = -0.24;
        yaw = -0.28;
      }
      if (isWaving) yaw += 0.06;
      if (!reduced) {
        pitch += Math.sin(t * 1.25) * 0.018;
        yaw += Math.sin(t * 0.72) * 0.02;
        if (isListening) {
          // Attentive tilt and a soft, slow listening nod.
          pitch += 0.02 + Math.sin(t * 1.45) * 0.012;
          yaw += Math.sin(t * 0.9) * 0.01;
        }
        if (speechFrame.active) {
          // Tiny head accents driven by the actual vowel shape/loudness.
          pitch += (speechFrame.openness - 0.35) * 0.028;
          yaw += (speechFrame.width - 0.45) * 0.022;
        }
      }
      const roll = reduced
        ? 0
        : isWaving
          ? 0.075
          : isThinking
            ? 0.09
            : isShrug
              ? 0.07
              : isListening
                ? 0.045
                : Math.sin(t * 0.84) * 0.018;
      e1.set(pitch, yaw, roll);
      q1.setFromEuler(e1);
      rig.headPivot.quaternion.slerp(q1, 1 - Math.exp(-dt * 7));

      // Iris tracking and blinking.
      irisTarget.set(
        THREE.MathUtils.clamp(localLook.x * 0.04, -0.012, 0.012),
        THREE.MathUtils.clamp(localLook.y * 0.04, -0.008, 0.008),
      );
      rig.irisGroups.forEach((irisGroup) => {
        irisGroup.position.x += (irisTarget.x - irisGroup.position.x) * damp;
        irisGroup.position.y += (irisTarget.y - irisGroup.position.y) * damp;
      });
      if (!reduced) {
        if (t > nextBlinkAt) {
          blinkUntil = t + 0.13;
          nextBlinkAt = t + 3.1 + Math.random() * 2.6;
        }
        const blinking = t < blinkUntil;
        blinkAmount += ((blinking ? 0.12 : 1) - blinkAmount) * (1 - Math.exp(-dt * 30));
      } else {
        blinkAmount = 1;
      }
      rig.eyeGroups.forEach((eye) => {
        eye.scale.y = blinkAmount;
      });

      // Brows carry the expression: attentively raised while listening, one
      // lifted in thought, and moving gently with real speech accents.
      const browLift = isListening
        ? 0.009
        : isWaving || isCelebrating
          ? 0.006
          : isShrug
            ? 0.008
            : speechFrame.active
              ? 0.0015 + speechFrame.energy * 0.005
              : 0;
      const browDamp = 1 - Math.exp(-dt * 11);
      rig.brows.forEach((brow, index) => {
        const sign = index === 0 ? -1 : 1;
        const thinkingLift = isThinking ? (sign > 0 ? 0.009 : 0.002) : 0;
        const targetY = 0.206 + (isThinking ? thinkingLift : browLift);
        brow.position.y += (targetY - brow.position.y) * browDamp;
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
        const targetTilt = sign * (-0.1 + tilt);
        brow.rotation.z += (targetTilt - brow.rotation.z) * browDamp;
      });

      // Mouth: video-accurate to the tutor's generated voice. Openness comes
      // from voiced RMS, width from spectral shape (wide vs rounded vowels).
      // There is deliberately no timer or oscillator: any pause/interrupt
      // yields a rest frame and snaps the mouth closed immediately.
      const mouthActive = speechFrame.active && speechFrame.openness > 0.02;
      if (mouthActive) {
        const openRate = speechFrame.openness > speechOpen ? 44 : 27;
        speechOpen += (speechFrame.openness - speechOpen) * (1 - Math.exp(-dt * openRate));
        speechWidth += (speechFrame.width - speechWidth) * (1 - Math.exp(-dt * 30));
      } else {
        speechOpen = 0;
        speechWidth = 0.5;
      }
      const mouthDamp = mouthActive ? 1 - Math.exp(-dt * 42) : 1;
      rig.mouthOpen.scale.y += (0.002 + speechOpen * 0.03 - rig.mouthOpen.scale.y) * mouthDamp;
      rig.mouthOpen.scale.x += (0.79 + speechWidth * 0.26 - rig.mouthOpen.scale.x) * mouthDamp;
      rig.mouthOpen.scale.z += (0.17 + speechWidth * 0.05 - rig.mouthOpen.scale.z) * mouthDamp;
      rig.mouthOpen.position.y += (0.048 - speechOpen * 0.009 - rig.mouthOpen.position.y) * mouthDamp;
      const baseSmile =
        isWaving || isCelebrating
          ? 1.14
          : isListening
            ? 1.08
            : isThinking
              ? 0.86
              : isShrug
                ? 0.88
                : 1;
      const smileDamp = 1 - Math.exp(-dt * 14);
      rig.smile.scale.x += (baseSmile * (1 - speechOpen * 0.36) - rig.smile.scale.x) * smileDamp;
      rig.smile.scale.y += (0.66 * (1 - speechOpen * 0.2) - rig.smile.scale.y) * smileDamp;
      rig.smile.position.y += (0.056 - speechOpen * 0.006 - rig.smile.position.y) * smileDamp;
    };

    const loop = () => {
      raf = window.requestAnimationFrame(loop);
      const dt = Math.min(0.05, Math.max(0.001, clock.getDelta()));
      lastTime = elapsed;
      update(dt);
      renderer.render(scene, camera);
    };
    loop();

    return () => {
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
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          for (const material of materials) {
            const record = material as THREE.MeshStandardMaterial & { map?: THREE.Texture | null };
            record.map?.dispose();
            material.dispose();
          }
        }
      });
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
