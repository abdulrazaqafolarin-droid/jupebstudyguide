/**
 * Hand-drawn annotation geometry.
 *
 * Solvely's marks are deliberately imperfect: a short, slightly wobbly stroke
 * that lands under a word, circles an answer or crosses out a trap. We do not
 * ship a rough.js dependency; these deterministic jittered paths reproduce the
 * same feel and keep the timing model testable.
 */

import type { BoardAnnotation, BoardMarkKind } from "./whiteboard-tutor";

export const INLINE_STROKE_MS = 620;
export const IMAGE_STROKE_MS = 1_450;
export const ANNOTATION_FADE_MS = 380;
export const ANNOTATION_HOLD_MS = 1_500;

const ROUGHNESS: Record<BoardMarkKind, number> = {
  point: 0.6,
  line: 1.1,
  arrow: 1.2,
  angle: 1,
  ellipse: 1.35,
  rectangle: 1.45,
  underline: 1.25,
  highlight: 0,
  check: 1.35,
  cross: 1.4,
  bracket: 1,
  strike: 1.3,
};

/** A small deterministic PRNG so a note never jitters differently on rerender. */
function makeRandom(seed: number): () => number {
  let state = (Math.floor(Math.abs(seed)) || 1) % 2_147_483_647;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

function seedFor(annotation: BoardAnnotation, index: number): number {
  return annotation.id
    .split("")
    .reduce((total, character, position) => total + character.charCodeAt(0) * (position + 7), index * 97 + 13);
}

function jitter(random: () => number, amount: number): number {
  return (random() - 0.5) * 2 * amount;
}

function round(value: number): string {
  return value.toFixed(2);
}

export interface BuiltMarkPath {
  d: string;
  kind: "stroke" | "fill";
  delayMs: number;
  durationMs: number;
  opacity?: number;
}

export interface BuiltAnnotationMark {
  paths: BuiltMarkPath[];
  totalMs: number;
  fadeMs: number;
  holdMs: number;
}

/** Wobbly line, sampled in three segments like a quick hand stroke. */
export function roughLinePath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  roughness = 1.2,
  seed = 1,
): string {
  const random = makeRandom(seed);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy) || 1;
  const nx = -dy / length;
  const ny = dx / length;
  const points: Array<{ x: number; y: number }> = [];
  const samples = 4;
  for (let index = 0; index <= samples; index += 1) {
    const progress = index / samples;
    const bend = Math.sin(progress * Math.PI) * jitter(random, roughness);
    points.push({
      x: x1 + dx * progress + nx * bend,
      y: y1 + dy * progress + ny * bend,
    });
  }
  return points
    .map((point, index) => `${index === 0 ? "M" : "L"} ${round(point.x)} ${round(point.y)}`)
    .join(" ");
}

export function roughEllipsePath(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  roughness = 2.2,
  seed = 1,
): string {
  const random = makeRandom(seed);
  const start = -0.2;
  const end = Math.PI * 2 + 0.16;
  const steps = 34;
  const points: Array<{ x: number; y: number }> = [];
  for (let index = 0; index <= steps; index += 1) {
    const angle = start + ((end - start) * index) / steps;
    const wobble = 1 + jitter(random, roughness / Math.max(rx, ry)) * 0.05;
    points.push({
      x: cx + Math.cos(angle) * rx * wobble,
      y: cy + Math.sin(angle) * ry * wobble,
    });
  }
  return points
    .map((point, index) => `${index === 0 ? "M" : "L"} ${round(point.x)} ${round(point.y)}`)
    .join(" ");
}

export function roughRectPath(
  x: number,
  y: number,
  width: number,
  height: number,
  roughness = 1.6,
  seed = 1,
): string {
  const random = makeRandom(seed);
  const inset = Math.min(width, height) * 0.04;
  const left = x + inset;
  const top = y + inset;
  const right = x + width - inset;
  const bottom = y + height - inset;
  const corners = [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
  const segments: string[] = [];
  corners.forEach((corner, index) => {
    const next = corners[(index + 1) % corners.length];
    const line = roughLinePath(
      corner.x,
      corner.y,
      next.x,
      next.y,
      roughness,
      seed + index * 17,
    );
    // Drop the leading M on subsequent segments so it stays one path.
    segments.push(index === 0 ? line : line.replace(/^M\s+[-\d.]+\s+[-\d.]+\s*/, ""));
  });
  const wobbleX = jitter(random, roughness);
  const wobbleY = jitter(random, roughness);
  return `${segments.join(" ")} L ${round(corners[0].x + wobbleX)} ${round(corners[0].y + wobbleY)}`;
}

export function roughArrowPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  roughness = 1.4,
  seed = 1,
): { shaft: string; head: string } {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const headLength = Math.max(7, Math.min(18, Math.hypot(x2 - x1, y2 - y1) * 0.16));
  const spread = Math.PI / 7;
  const left = {
    x: x2 - Math.cos(angle - spread) * headLength,
    y: y2 - Math.sin(angle - spread) * headLength,
  };
  const right = {
    x: x2 - Math.cos(angle + spread) * headLength,
    y: y2 - Math.sin(angle + spread) * headLength,
  };
  return {
    shaft: roughLinePath(x1, y1, x2, y2, roughness, seed),
    head: `${roughLinePath(left.x, left.y, x2, y2, roughness * 0.5, seed + 3)} ${roughLinePath(
      right.x,
      right.y,
      x2,
      y2,
      roughness * 0.5,
      seed + 5,
    ).replace(/^M\s+[-\d.]+\s+[-\d.]+\s*/, "M ")}`,
  };
}

export function roughCheckPath(x: number, y: number, size: number, seed = 1): string {
  return `${roughLinePath(x, y + size * 0.48, x + size * 0.36, y + size * 0.82, 1.1, seed)} ${roughLinePath(
    x + size * 0.36,
    y + size * 0.82,
    x + size,
    y + size * 0.12,
    1.1,
    seed + 9,
  ).replace(/^M\s+[-\d.]+\s+[-\d.]+\s*/, "M ")}`;
}

export function roughCrossPath(x: number, y: number, size: number, seed = 1): string {
  return `${roughLinePath(x, y, x + size, y + size, 1.3, seed)} ${roughLinePath(
    x + size,
    y,
    x,
    y + size,
    1.3,
    seed + 11,
  ).replace(/^M\s+[-\d.]+\s+[-\d.]+\s*/, "M ")}`;
}

export function roughPolylinePath(
  points: Array<{ x: number; y: number }>,
  width: number,
  height: number,
  roughness = 1.2,
  seed = 1,
): string {
  if (!points.length) return "";
  const pixels = points.map((point) => ({ x: point.x * width, y: point.y * height }));
  if (pixels.length === 1) {
    return `M ${round(pixels[0].x)} ${round(pixels[0].y)} l 0.01 0.01`;
  }
  let path = `M ${round(pixels[0].x)} ${round(pixels[0].y)}`;
  for (let index = 1; index < pixels.length; index += 1) {
    path += ` ${roughLinePath(
      pixels[index - 1].x,
      pixels[index - 1].y,
      pixels[index].x,
      pixels[index].y,
      roughness,
      seed + index,
    ).replace(/^M\s+[-\d.]+\s+[-\d.]+\s*/, "L ")}`;
  }
  return path;
}

function defaultRect(annotation: BoardAnnotation): { x: number; y: number; width: number; height: number } {
  return annotation.rect ?? { x: 0.06, y: 0.28, width: 0.88, height: 0.36 };
}

/** Builds the SVG paths and timing for one annotation. */
export function buildAnnotationMark(
  annotation: BoardAnnotation,
  index: number,
  width = 320,
  height = 120,
): BuiltAnnotationMark {
  const seed = seedFor(annotation, index);
  const roughness = ROUGHNESS[annotation.kind] ?? 1.2;
  const rect = defaultRect(annotation);
  const x = rect.x * width;
  const y = rect.y * height;
  const w = rect.width * width;
  const h = rect.height * height;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const delay = Math.max(0, annotation.delayMs ?? 0);
  const strokeMs = annotation.durationMs ?? INLINE_STROKE_MS;
  const paths: BuiltMarkPath[] = [];

  const add = (d: string, durationMs: number, offsetMs = 0, opacity?: number) => {
    if (!d) return;
    paths.push({
      d,
      kind: "stroke",
      delayMs: delay + offsetMs,
      durationMs: Math.max(80, durationMs),
      ...(opacity !== undefined ? { opacity } : {}),
    });
  };

  switch (annotation.kind) {
    case "point": {
      add(roughEllipsePath(cx, cy, Math.max(4, w / 2), Math.max(4, h / 2), 1.2, seed), strokeMs);
      break;
    }
    case "line":
    case "underline":
    case "strike": {
      add(roughLinePath(x, y + h, x + w, y + h, roughness, seed), strokeMs);
      break;
    }
    case "arrow": {
      const arrow = roughArrowPath(x, y + h, x + w, y, roughness, seed);
      add(arrow.shaft, strokeMs);
      add(arrow.head, Math.max(100, strokeMs * 0.35), strokeMs * 0.55);
      break;
    }
    case "angle": {
      add(roughLinePath(x, y + h, x + w * 0.48, y, roughness, seed), strokeMs * 0.6);
      add(roughLinePath(x + w * 0.48, y, x + w, y + h, roughness, seed + 4), strokeMs * 0.6, strokeMs * 0.35);
      add(
        roughEllipsePath(cx - w * 0.1, cy, Math.max(5, w * 0.08), Math.max(5, h * 0.2), 1.1, seed + 8),
        Math.max(100, strokeMs * 0.3),
        strokeMs * 0.75,
      );
      break;
    }
    case "ellipse": {
      add(roughEllipsePath(cx, cy, w / 2, h / 2, 2.2, seed), strokeMs);
      break;
    }
    case "rectangle": {
      add(roughRectPath(x, y, w, h, 1.6, seed), strokeMs);
      break;
    }
    case "highlight": {
      paths.push({
        d: `M ${round(x)} ${round(y + h * 0.18)} L ${round(x + w)} ${round(y + h * 0.12)} L ${round(x + w)} ${round(
          y + h * 0.86,
        )} L ${round(x)} ${round(y + h * 0.9)} Z`,
        kind: "fill",
        delayMs: delay,
        durationMs: Math.max(120, strokeMs * 0.8),
        opacity: 0.28,
      });
      break;
    }
    case "check": {
      add(roughCheckPath(x + w * 0.2, y + h * 0.1, Math.min(w, h) * 0.7, seed), strokeMs);
      break;
    }
    case "cross": {
      add(roughCrossPath(x + w * 0.2, y + h * 0.2, Math.min(w, h) * 0.6, seed), strokeMs);
      break;
    }
    case "bracket": {
      add(
        `M ${round(x + w * 0.18)} ${round(y)} L ${round(x)} ${round(y)} L ${round(x)} ${round(y + h)} L ${round(
          x + w * 0.18,
        )} ${round(y + h)}`,
        strokeMs,
      );
      break;
    }
    default: {
      if (annotation.points?.length) {
        add(roughPolylinePath(annotation.points, width, height, roughness, seed), strokeMs);
      }
    }
  }

  if (!paths.length && annotation.points?.length) {
    add(roughPolylinePath(annotation.points, width, height, roughness, seed), strokeMs);
  }

  const totalMs = paths.reduce((total, path) => Math.max(total, path.delayMs + path.durationMs), 0);
  return {
    paths,
    totalMs,
    fadeMs: ANNOTATION_FADE_MS,
    holdMs: ANNOTATION_HOLD_MS,
  };
}

/** Inline annotations animate faster than image annotations. */
export function annotationDurationMs(annotation: BoardAnnotation, pathCount: number, visual = false): number {
  if (annotation.durationMs) return annotation.durationMs;
  if (visual) return Math.max(IMAGE_STROKE_MS, Math.min(1_450, 480 + pathCount * 125));
  return Math.max(100, (INLINE_STROKE_MS * annotation.target?.length || 1) / 12);
}

/** How long the whole set of marks takes before the next teaching beat. */
export function annotationsTotalMs(annotations: BoardAnnotation[], visual = false): number {
  return annotations.reduce((total, annotation, index) => {
    const mark = buildAnnotationMark(annotation, index);
    return Math.max(total, (annotation.delayMs ?? 0) + mark.totalMs + ANNOTATION_FADE_MS);
  }, visual ? IMAGE_STROKE_MS : INLINE_STROKE_MS);
}
