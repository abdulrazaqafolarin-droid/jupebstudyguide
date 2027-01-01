import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clampSpeakingEnergy, type AvatarCommand } from "@/lib/avatar-director";
import { makeContactShadowTexture } from "./avatar-assets";
import { TutorAvatar3D } from "./TutorAvatar3D";
import {
  RUTEX_GLB_URL,
  addRutexLightRig,
  applyRutexRefinements,
} from "./rutex-glb-materials";

const CAMERA_Z = 6;
const CAMERA_FOV = 30;

export interface RutexAvatarGLBProps {
  command: AvatarCommand;
  active: boolean;
  reduceMotion?: boolean;
  /** Show the street post prop the character leans beside. */
  showPost?: boolean;
}

function disposeObjectTree(root: THREE.Object3D) {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of list) {
      const record = material as THREE.MeshStandardMaterial;
      record.map?.dispose();
      record.bumpMap?.dispose();
      material.dispose();
    }
  });
}

/**
 * Screen-space tutor overlay rendered from the refined RUTEX GLB.
 *
 * Placement (anchor px/height -> world position/scale), yaw toward the focused
 * board target and the director's behaviour vocabulary mirror TutorAvatar3D.
 * The GLB has a baked relaxed stance, so life comes from breathing, weight
 * shift, gliding between anchors, listening nods, thinking tilt, explain lean
 * and small celebrate/greet hops. Falls back to the procedural avatar (and its
 * SVG fallback) when WebGL or the GLB is unavailable.
 */
export function RutexAvatarGLB({
  command,
  active,
  reduceMotion = false,
  showPost = false,
}: RutexAvatarGLBProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const commandRef = useRef(command);
  const reduceMotionRef = useRef(reduceMotion);
  const showPostRef = useRef(showPost);
  const [fallback, setFallback] = useState(false);
  commandRef.current = command;
  reduceMotionRef.current = reduceMotion;
  showPostRef.current = showPost;

  useEffect(() => {
    if (!active || fallback) return;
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
    renderer.toneMappingExposure = 1.04;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 30);
    camera.position.set(0, 0, CAMERA_Z);
    camera.lookAt(0, 0, 0);
    addRutexLightRig(scene);

    // root: screen placement + yaw. body: breathing / lean / hops about the feet.
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    scene.add(root);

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
      root.add(mesh);
      return mesh;
    };
    const shadowWide = makeShadow(0.72, 0.66, 0.5, 0.025, 0.045);
    const shadowCore = makeShadow(0.44, 0.44, 0.32, 0.03, 0.07);

    let disposed = false;
    let modelHeight = 1.96;
    // The refined GLB's feet sit at y=-1 and its crown near y=0.96. Centre it on
    // the anchor line with the soles on the root origin.
    const loader = new GLTFLoader();
    loader.load(
      RUTEX_GLB_URL,
      (gltf) => {
        if (disposed) {
          disposeObjectTree(gltf.scene);
          return;
        }
        const model = gltf.scene;
        applyRutexRefinements(model);
        model.updateMatrixWorld(true);
        const bounds = new THREE.Box3();
        const partBounds = new THREE.Box3();
        model.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          if (mesh.name === "Post") {
            mesh.visible = showPostRef.current;
            return;
          }
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
          if (mesh.geometry.boundingBox) {
            partBounds.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
            bounds.union(partBounds);
          }
        });
        if (!bounds.isEmpty()) {
          const center = bounds.getCenter(new THREE.Vector3());
          const size = bounds.getSize(new THREE.Vector3());
          modelHeight = Math.max(0.1, size.y);
          model.position.set(-center.x, -bounds.min.y, -center.z);
        }
        body.add(model);
      },
      undefined,
      () => {
        if (!disposed) setFallback(true);
      },
    );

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

    const clock = new THREE.Clock();
    let raf = 0;
    let elapsed = 0;
    let placed = false;
    let walkPhase = 0;
    let walkBlend = 0;
    let speakEnergy = 0;
    let pointBlend = 0;
    let greetStart = -10;
    let lastGreetKey = "";
    let tiltX = 0.012;
    let tiltZ = 0;
    const shadowWideMaterial = shadowWide.material as THREE.MeshBasicMaterial;
    const shadowCoreMaterial = shadowCore.material as THREE.MeshBasicMaterial;
    const targetWorldVec = new THREE.Vector3();

    const update = (dt: number) => {
      elapsed += dt;
      const t = elapsed;
      const cmd = commandRef.current;
      const reduced = reduceMotionRef.current;

      if (cmd.greetKey && cmd.greetKey !== lastGreetKey) {
        lastGreetKey = cmd.greetKey;
        greetStart = t;
      } else if (greetStart < 0) {
        greetStart = t;
      }
      const greetAge = t - greetStart;
      const greeting = !reduced && greetAge < 2.35;

      // Same anchor semantics as the procedural rig: anchor.y is the ground
      // point under the feet, anchor.height is the on-screen avatar height.
      const targetScale = (cmd.anchor.height * worldPerPx) / modelHeight;
      const targetX = (cmd.anchor.x - width / 2) * worldPerPx;
      const targetY = (height / 2 - cmd.anchor.y) * worldPerPx;
      const dx = targetX - root.position.x;
      const dy = targetY - root.position.y;
      const distance = Math.hypot(dx, dy);
      const maxSpeed = reduced ? 0 : cmd.behavior === "resizing" ? 6 : 1.35;
      let movedSpeed = 0;
      if (!placed) {
        // Appear directly on the director's mark; glide only on later moves.
        root.position.set(targetX, targetY, 0);
        root.scale.setScalar(targetScale);
        placed = true;
      } else if (distance > 1e-5 && maxSpeed > 0) {
        const arrive = THREE.MathUtils.smoothstep(distance, 0, 0.2);
        const speed = maxSpeed * (0.3 + 0.7 * arrive);
        const step = Math.min(distance, speed * dt);
        root.position.x += (dx / distance) * step;
        root.position.y += (dy / distance) * step;
        movedSpeed = step / dt;
      } else if (reduced) {
        root.position.x = targetX;
        root.position.y = targetY;
      }
      const fittedScale = root.scale.x + (targetScale - root.scale.x) * (1 - Math.exp(-dt * 7));
      root.scale.setScalar(fittedScale);

      const moving = movedSpeed > 0.02;
      walkBlend += ((moving ? 1 : 0) - walkBlend) * (1 - Math.exp(-dt * 8));
      let bob = 0;
      if (moving && !reduced) {
        const strideLength = 0.3 * Math.max(0.2, fittedScale);
        const cadence = THREE.MathUtils.clamp(
          (Math.PI * movedSpeed) / strideLength,
          3.0,
          16.5,
        );
        walkPhase += dt * cadence;
        bob = (1 - Math.abs(Math.sin(walkPhase))) * 0.028 * walkBlend;
      }

      // Yaw toward the focused target, into the glide, or a greet wiggle.
      const targetWorld = cmd.target
        ? targetWorldVec.set(
            ((cmd.target.x - width / 2) * worldPerPx * (CAMERA_Z - 0.25)) / CAMERA_Z,
            ((height / 2 - cmd.target.y) * worldPerPx * (CAMERA_Z - 0.25)) / CAMERA_Z,
            0.25,
          )
        : null;
      let yawTarget = 0;
      if (targetWorld) {
        yawTarget = THREE.MathUtils.clamp(
          Math.atan2(targetWorld.x - root.position.x, 2.5),
          -0.34,
          0.34,
        );
      }
      if (moving && walkBlend > 0.35 && Math.abs(dx) > 1e-4) {
        yawTarget = THREE.MathUtils.clamp(Math.atan2(dx, 2.8), -0.22, 0.22);
      }
      if (greeting) {
        const fade = 1 - THREE.MathUtils.smoothstep(greetAge, 0.2, 2.35);
        yawTarget += Math.sin(greetAge * 6.2) * 0.085 * fade;
      }
      root.rotation.y += (yawTarget - root.rotation.y) * (1 - Math.exp(-dt * 5));

      speakEnergy +=
        (clampSpeakingEnergy(cmd.speaking) - speakEnergy) * (1 - Math.exp(-dt * 12));

      const isResizing = cmd.behavior === "resizing";
      const isPointing =
        Boolean(cmd.target) &&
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

      // Body language about the feet: the baked stance stays intact, life comes
      // from breathing, weight shift, listening nods, thinking tilt and hops.
      const breathe = reduced ? 0 : Math.sin(t * 1.6);
      let hop = 0;
      if (isCelebrating && !reduced) hop += Math.abs(Math.sin(t * 6.5)) * 0.03;
      if (greeting) {
        const fade = 1 - THREE.MathUtils.smoothstep(greetAge, 0.15, 2.35);
        hop += Math.abs(Math.sin(greetAge * 7.4)) * 0.032 * fade;
      }
      if (isListening && !reduced) hop += Math.abs(Math.sin(t * 1.45)) * 0.004;
      if (isExplaining && !reduced) {
        hop += Math.abs(Math.sin(t * 2.7)) * 0.011 * (0.35 + 0.65 * speakEnergy);
      }
      const swayX = reduced ? 0 : Math.sin(t * 0.62) * 0.007 * (1 - walkBlend);
      body.position.set(
        swayX,
        bob + hop + (reduced ? 0 : Math.sin(t * 1.7) * 0.002),
        0,
      );
      const tiltZTarget = reduced
        ? 0
        : (isThinking ? 0.06 : isListening ? 0.03 : 0) +
          Math.sin(t * 0.78) * 0.011 +
          pointBlend * 0.018 * (cmd.anchor.side === "left" ? -1 : 1);
      const tiltXTarget =
        0.012 +
        pointBlend * 0.035 +
        (isExplaining ? 0.024 + speakEnergy * 0.012 : 0) +
        (isListening ? 0.02 : 0) +
        (isShrug ? -0.02 : 0) +
        walkBlend * 0.05 +
        (reduced ? 0 : Math.sin(t * 0.54) * 0.006);
      const tiltBlend = 1 - Math.exp(-dt * 8);
      tiltZ += (tiltZTarget - tiltZ) * tiltBlend;
      tiltX += (tiltXTarget - tiltX) * tiltBlend;
      body.rotation.set(
        tiltX,
        reduced ? 0 : Math.sin(t * 0.5) * 0.024 * (1 - walkBlend),
        tiltZ,
      );
      body.scale.set(1, 1 + breathe * 0.0042, 1);

      // Airborne hops soften and shrink the contact shadow a touch.
      const lift = Math.min(1, (hop / 0.032) * 0.35);
      shadowWide.scale.set(0.66 * (1 - walkBlend * 0.1) * (1 - lift * 0.08), 0.5 * (1 - walkBlend * 0.08) * (1 - lift * 0.08), 1);
      shadowCore.scale.set(0.44 * (1 - walkBlend * 0.08) * (1 - lift * 0.1), 0.32 * (1 - walkBlend * 0.06) * (1 - lift * 0.1), 1);
      shadowWideMaterial.opacity = 0.72 * (1 - lift);
      shadowCoreMaterial.opacity = 0.44 * (1 - lift);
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
      disposeObjectTree(scene);
      shadowTexture?.dispose();
      renderer.dispose();
    };
  }, [active, fallback]);

  if (fallback) {
    return <TutorAvatar3D command={command} active={active} reduceMotion={reduceMotion} />;
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-rutex-avatar-glb=""
      className="pointer-events-none fixed inset-0 h-full w-full"
    />
  );
}
