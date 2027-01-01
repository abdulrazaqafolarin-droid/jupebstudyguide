import { createRoot } from "react-dom/client";
import type {
  AvatarBehavior,
  AvatarCommand,
  AvatarGesture,
} from "@/lib/avatar-director";
import { TutorAvatar3D } from "@/components/whiteboard/TutorAvatar3D";
import { RutexAvatarGLB } from "@/components/whiteboard/RutexAvatarGLB";

const params = new URLSearchParams(window.location.search);
const width = window.innerWidth;
const height = window.innerHeight;
const avatarHeight = Number(params.get("h") ?? 720);
const anchorX = params.get("x") ? Number(params.get("x")) : width / 2;
const anchorY = params.get("y") ? Number(params.get("y")) : height - 56;
const tx = params.get("tx") ? Number(params.get("tx")) : null;
const ty = params.get("ty") ? Number(params.get("ty")) : null;
const behavior = (params.get("behavior") ?? "idle") as AvatarBehavior;
const gesture = (params.get("gesture") ?? "idle") as AvatarGesture;
const speaking = Number(params.get("speak") ?? 0);
const greetKey = params.get("greet") ?? "";
const bg = params.get("bg") ?? "studio";
const side = (params.get("side") ?? "right") as "left" | "right";
const useGlb = params.get("avatar") === "glb";
const showPost = params.get("post") === "1";

if (bg === "dark") {
  document.body.style.background = "#1b1f27";
} else if (bg === "white") {
  document.body.style.background = "#f4f1ec";
} else if (bg === "photo") {
  document.body.style.background =
    "radial-gradient(circle at 50% 35%, #dfe6ee 0%, #b9c5d3 55%, #8e9cae 100%)";
}

const command: AvatarCommand = {
  behavior,
  gesture,
  focus: "student",
  target:
    tx !== null && ty !== null
      ? {
          x: tx,
          y: ty,
          width: 80,
          height: 28,
          panel: "board",
          phrase: "preview",
        }
      : null,
  anchor: {
    x: anchorX,
    y: anchorY,
    height: avatarHeight,
    layout: "margin",
    side,
  },
  speaking,
  resizing: false,
  scrolling: false,
  status: "preview",
  highlight: null,
  greetKey,
};

const root = createRoot(document.getElementById("root")!);
const render = () =>
  root.render(
    useGlb ? (
      <RutexAvatarGLB
        command={command}
        active
        reduceMotion={params.get("reduced") === "1"}
        showPost={showPost}
      />
    ) : (
      <TutorAvatar3D
        command={command}
        active
        reduceMotion={params.get("reduced") === "1"}
      />
    ),
  );
render();
if (params.get("walk") === "1") {
  const base = command.anchor.x;
  const reduce = params.get("reduced") === "1";
  window.setInterval(() => {
    const t = performance.now() / 1000;
    command.anchor = {
      ...command.anchor,
      x: reduce ? base : base + Math.sin(t * 1.1) * 130,
    };
    render();
  }, 40);
}
