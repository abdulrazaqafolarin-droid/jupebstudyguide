import type { PointerEvent as ReactPointerEvent } from "react";

/** Applies the pointer-driven 3D tilt used by the liquid-glass surfaces. */
export function updateGlassTilt(event: ReactPointerEvent<HTMLElement>) {
  if (event.pointerType !== "mouse") return;
  const bounds = event.currentTarget.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;

  const x = (event.clientX - bounds.left) / bounds.width;
  const y = (event.clientY - bounds.top) / bounds.height;

  event.currentTarget.style.setProperty("--glass-tilt-x", `${(x - 0.5) * 8}deg`);
  event.currentTarget.style.setProperty("--glass-tilt-y", `${(0.5 - y) * 7}deg`);
  event.currentTarget.style.setProperty("--glass-shine-x", `${x * 100}%`);
  event.currentTarget.style.setProperty("--glass-shine-y", `${y * 100}%`);
}

/** Returns a glass surface to its resting orientation. */
export function resetGlassTilt(event: ReactPointerEvent<HTMLElement>) {
  event.currentTarget.style.setProperty("--glass-tilt-x", "0deg");
  event.currentTarget.style.setProperty("--glass-tilt-y", "0deg");
  event.currentTarget.style.setProperty("--glass-shine-x", "50%");
  event.currentTarget.style.setProperty("--glass-shine-y", "50%");
}
