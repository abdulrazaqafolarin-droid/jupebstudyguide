/**
 * Dev-only studio harness for the procedural RUTEX avatar.
 *
 * Renders the same materials, rig, lights, tone mapping and environment as
 * `TutorAvatar3D` but with a static, orbitable camera so every angle (front,
 * profile, three-quarter, back) can be inspected and compared against the
 * reference sheet.
 *
 * URL params:
 *   yaw=0      rotate the avatar around Y (degrees)
 *   camYaw=0   orbit the camera horizontally (degrees)
 *   pitch=0    camera elevation (degrees)
 *   dist=5.2   camera distance from the look-at point
 *   ty=1.0     look-at height in world metres (feet at 0, head ~1.70)
 *   tx=0 tz=0  look-at lateral / depth offset
 *   fov=30     vertical field of view
 *   pose=relaxed|rest|point|open|curl   finger pose
 *   decal=1    load the real RUTEX chest/thigh decal
 *   shadow=1   contact shadows under the sneakers
 *   hud=1      on-screen parameter readout
 */
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  applyRutexLogoTexture,
  buildBody,
} from "@/components/whiteboard/avatar-body";
import {
  loadRutexDecalTexture,
  makeContactShadowTexture,
} from "@/components/whiteboard/avatar-assets";
import { makeAvatarMaterials } from "@/components/whiteboard/avatar-materials";

const params = new URLSearchParams(window.location.search);
const num = (key: string, fallback: number) => {
  const raw = params.get(key);
  if (raw === null || raw === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
};

const state = {
  yaw: num("yaw", 0),
  camYaw: num("camYaw", 0),
  pitch: num("pitch", 0),
  dist: num("dist", 5.2),
  tx: num("tx", 0),
  ty: num("ty", 1.0),
  tz: num("tz", 0),
  fov: num("fov", 30),
  pose: params.get("pose") ?? "relaxed",
  decal: params.get("decal") !== "0",
  shadow: params.get("shadow") !== "0",
  hud: params.get("hud") !== "0",
};

const root = document.getElementById("root")!;
const hud = document.getElementById("hud") as HTMLDivElement;
hud.style.display = state.hud ? "block" : "none";

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
root.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(state.fov, 1, 0.05, 60);

const pmrem = new THREE.PMREMGenerator(renderer);
const roomEnvironment = new RoomEnvironment();
scene.environment = pmrem.fromScene(roomEnvironment, 0.04).texture;
scene.environmentIntensity = 0.36;
roomEnvironment.dispose();
pmrem.dispose();

// Identical light rig to TutorAvatar3D so studio screenshots match the app.
scene.add(new THREE.HemisphereLight(0xfff5e8, 0x8794a8, 0.6));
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

const FINGER_POSES: Record<string, { curls: [number, number, number, number]; thumb: number }> = {
  rest: { curls: [-0.1, -0.1, -0.1, -0.1], thumb: 0 },
  point: { curls: [0.02, 1.22, 1.28, 1.3], thumb: 0.55 },
  open: { curls: [-0.06, -0.05, -0.04, -0.03], thumb: 0.05 },
  relaxed: { curls: [0.24, 0.3, 0.36, 0.42], thumb: 0.42 },
  curl: { curls: [1.0, 1.12, 1.18, 1.22], thumb: 0.85 },
};
const fingerPose = FINGER_POSES[state.pose] ?? FINGER_POSES.relaxed;
for (const key of ["-1", "1"] as const) {
  const arm = rig.arms[key];
  arm.fingers.forEach((finger, index) => {
    finger.rotation.x = fingerPose.curls[index];
  });
  arm.thumb.rotation.z = arm.side * fingerPose.thumb;
}

if (state.shadow) {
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
  };
  makeShadow(0.72, 0.66, 0.5, 0.025, 0.045);
  makeShadow(0.44, 0.44, 0.32, 0.03, 0.07);
}

if (state.decal) {
  void loadRutexDecalTexture(renderer).then((decal) => {
    if (!decal) return;
    applyRutexLogoTexture(rig, decal.texture, decal.aspect);
    render();
  });
}

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.fov = state.fov;
  camera.updateProjectionMatrix();
}

function render() {
  rig.root.rotation.y = THREE.MathUtils.degToRad(state.yaw);
  const target = new THREE.Vector3(state.tx, state.ty, state.tz);
  const camYaw = THREE.MathUtils.degToRad(state.camYaw);
  const pitch = THREE.MathUtils.degToRad(state.pitch);
  camera.position.set(
    target.x + state.dist * Math.sin(camYaw) * Math.cos(pitch),
    target.y + state.dist * Math.sin(pitch),
    target.z + state.dist * Math.cos(camYaw) * Math.cos(pitch),
  );
  camera.lookAt(target);
  renderer.render(scene, camera);
  hud.textContent =
    `yaw ${state.yaw.toFixed(0)}  camYaw ${state.camYaw.toFixed(0)}  pitch ${state.pitch.toFixed(0)}\n` +
    `dist ${state.dist.toFixed(2)}  target (${state.tx.toFixed(2)}, ${state.ty.toFixed(2)}, ${state.tz.toFixed(2)})  fov ${state.fov.toFixed(0)}\n` +
    `pose ${state.pose}`;
}

window.addEventListener("resize", () => {
  resize();
  render();
});

// Drag to orbit (camYaw / pitch) and wheel to dolly; Shift+drag turns the avatar.
let dragging = false;
let lastX = 0;
let lastY = 0;
renderer.domElement.addEventListener("pointerdown", (event) => {
  dragging = true;
  lastX = event.clientX;
  lastY = event.clientY;
  renderer.domElement.setPointerCapture(event.pointerId);
});
renderer.domElement.addEventListener("pointermove", (event) => {
  if (!dragging) return;
  const dx = event.clientX - lastX;
  const dy = event.clientY - lastY;
  lastX = event.clientX;
  lastY = event.clientY;
  if (event.shiftKey) {
    state.yaw = (state.yaw + dx * 0.4) % 360;
  } else {
    state.camYaw = (state.camYaw - dx * 0.4) % 360;
    state.pitch = THREE.MathUtils.clamp(state.pitch + dy * 0.3, -60, 75);
  }
  render();
});
renderer.domElement.addEventListener("pointerup", (event) => {
  dragging = false;
  renderer.domElement.releasePointerCapture(event.pointerId);
});
renderer.domElement.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    state.dist = THREE.MathUtils.clamp(state.dist * Math.exp(event.deltaY * 0.0012), 0.25, 14);
    render();
  },
  { passive: false },
);

resize();
render();
