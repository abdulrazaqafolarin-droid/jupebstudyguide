/**
 * Pure layout and stage-direction helpers for the 3D whiteboard tutor.
 *
 * The avatar is a performer, not a scripted animation: these helpers turn the
 * current lesson state, DOM geometry and optional model-authored stage
 * directions into one safe command per frame. Keeping the decisions pure makes
 * the behaviour testable without WebGL and keeps the Three.js renderer focused
 * on performance and character motion.
 */

export type AvatarFocus = "board" | "transcript" | "checkpoint" | "handle" | "composer" | "both" | "student";
export type AvatarGesture =
  | "point"
  | "explain"
  | "think"
  | "celebrate"
  | "wave"
  | "write"
  | "listen"
  | "shrug"
  | "idle";
export type AvatarBehavior =
  | "idle"
  | "greeting"
  | "walking"
  | "explaining"
  | "pointing"
  | "thinking"
  | "celebrating"
  | "listening"
  | "resizing"
  | "scrolling"
  | "error";

export interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface AvatarPoint {
  x: number;
  y: number;
}

export interface AvatarTarget extends AvatarPoint {
  width: number;
  height: number;
  panel: "board" | "transcript" | "checkpoint" | "handle" | "composer";
  /** Exact phrase when the director found the words in the DOM. */
  phrase?: string;
}

export interface AvatarAnchor {
  x: number;
  y: number;
  height: number;
  layout: "margin" | "inside";
  side: "left" | "right";
}

export interface AvatarCommand {
  behavior: AvatarBehavior;
  gesture: AvatarGesture;
  focus: AvatarFocus;
  target: AvatarTarget | null;
  anchor: AvatarAnchor;
  /** 0..1 mouth / speaking energy, already smoothed by the renderer. */
  speaking: number;
  /** True while the avatar is moving the split handle. */
  resizing: boolean;
  /** True while the avatar is scrolling a panel for the student. */
  scrolling: boolean;
  /** Human-readable, real status of what the tutor is doing. */
  status: string;
  /** Optional highlight rectangle in viewport coordinates. */
  highlight: RectLike | null;
  /** Changes when the lesson or board changes, so the avatar can greet again. */
  greetKey: string;
}

export function rectLike(rect: {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width?: number;
  height?: number;
}): RectLike {
  const width = rect.width ?? Math.max(0, rect.right - rect.left);
  const height = rect.height ?? Math.max(0, rect.bottom - rect.top);
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width, height };
}

export function clampAvatarHeight(viewportHeight: number, viewportWidth: number, inside: boolean): number {
  if (inside) return Math.max(104, Math.min(148, Math.round(viewportWidth * 0.34)));
  return Math.max(176, Math.min(280, Math.round(viewportHeight * 0.27)));
}

export function clampSplitValue(value: number, min = 0.3, max = 0.78): number {
  return Math.min(max, Math.max(min, Math.round(value * 1000) / 1000));
}

/**
 * Approximate the screen rectangles the tutor occupies: body plus the status
 * pill above its head. Used only for collision avoidance with highlighted
 * words, so a slightly generous box is better than covering the next word.
 */
export function avatarFootprintRects(anchor: AvatarAnchor): RectLike[] {
  const halfWidth = Math.max(24, Math.round(anchor.height * 0.34));
  return [
    rectLike({
      left: anchor.x - halfWidth,
      right: anchor.x + halfWidth,
      top: anchor.y - anchor.height,
      bottom: anchor.y,
    }),
    rectLike({
      left: anchor.x - 104,
      right: anchor.x + 104,
      top: anchor.y - anchor.height - 38,
      bottom: anchor.y - anchor.height - 10,
    }),
  ];
}

export function avatarOverlapsRects(
  anchor: AvatarAnchor,
  avoid: ReadonlyArray<RectLike>,
  gap = 8,
): boolean {
  if (!avoid.length) return false;
  const footprints = avatarFootprintRects(anchor);
  return avoid.some((rect) =>
    footprints.some(
      (footprint) =>
        footprint.left < rect.right + gap &&
        footprint.right > rect.left - gap &&
        footprint.top < rect.bottom + gap &&
        footprint.bottom > rect.top - gap,
    ),
  );
}

function avatarAvoidOverlapArea(
  anchor: AvatarAnchor,
  avoid: ReadonlyArray<RectLike>,
  gap: number,
): number {
  const footprints = avatarFootprintRects(anchor);
  let total = 0;
  for (const rect of avoid) {
    for (const footprint of footprints) {
      const width =
        Math.min(footprint.right + gap, rect.right) -
        Math.max(footprint.left - gap, rect.left);
      const height =
        Math.min(footprint.bottom + gap, rect.bottom) -
        Math.max(footprint.top - gap, rect.top);
      if (width > 0 && height > 0) total += width * height;
    }
  }
  return total;
}

function chooseAvoidingAnchor({
  base,
  avoid,
  previous,
  main,
  viewport,
  composer,
  collapsed,
  hasMargin,
}: {
  base: AvatarAnchor;
  avoid: ReadonlyArray<RectLike>;
  previous?: AvatarAnchor | null;
  main: RectLike;
  viewport: { width: number; height: number };
  composer?: RectLike | null;
  collapsed?: boolean;
  hasMargin: boolean;
}): AvatarAnchor {
  const leftMargin = main.left;
  const rightMargin = viewport.width - main.right;
  const leftX = Math.max(70, main.left - Math.min(116, Math.max(84, leftMargin * 0.58)));
  const rightX = Math.min(
    viewport.width - 70,
    main.right + Math.min(116, Math.max(84, rightMargin * 0.58)),
  );
  const otherSide: "left" | "right" = base.side === "left" ? "right" : "left";

  let best: AvatarAnchor | null = null;
  let bestOverlap = Number.POSITIVE_INFINITY;
  let bestCost = Number.POSITIVE_INFINITY;

  const consider = (candidate: AvatarAnchor) => {
    const overlap = avatarAvoidOverlapArea(candidate, avoid, 8);
    const matchesPrevious =
      previous != null &&
      previous.layout === candidate.layout &&
      previous.side === candidate.side &&
      Math.abs(previous.y - candidate.y) <= 8;
    const stay =
      previous != null
        ? Math.abs(candidate.y - previous.y) * 0.42 +
          (candidate.side === previous.side ? 0 : 34) +
          (candidate.layout === previous.layout ? 0 : 70) -
          (matchesPrevious ? 72 : 0)
        : 0;
    // Crossing the board is a bigger move than sliding vertically, so side
    // switches pay for the horizontal distance they travel as well.
    const sideSwitch =
      candidate.side === base.side ? 0 : 58 + Math.abs(candidate.x - base.x) * 0.35;
    const cost =
      Math.abs(candidate.y - base.y) +
      sideSwitch +
      (candidate.layout === base.layout ? 0 : 150) +
      (candidate.layout === base.layout && candidate.side === base.side
        ? Math.abs(candidate.x - base.x) * 0.15
        : 0) +
      stay;
    const better =
      overlap < bestOverlap || (overlap === bestOverlap && cost < bestCost);
    if (better) {
      best = candidate;
      bestOverlap = overlap;
      bestCost = cost;
    }
  };

  const yCandidatesFor = (
    height: number,
    minY: number,
    maxY: number,
    layout: AvatarAnchor["layout"],
  ): number[] => {
    const clampY = (value: number) => Math.round(Math.max(minY, Math.min(maxY, value)));
    const yCandidates = new Set<number>([
      clampY(base.y),
      clampY(minY),
      clampY(maxY),
    ]);
    if (previous?.layout === layout) yCandidates.add(clampY(previous.y));
    for (const rect of avoid) {
      // Feet baseline: body extends upward by height, with the status pill ~38px
      // above the head. Moving the feet just above or well below the active
      // word clears both rectangles.
      yCandidates.add(clampY(rect.top - 10));
      yCandidates.add(clampY(rect.bottom + 10 + height));
      yCandidates.add(clampY(rect.bottom + 10 + height + 38));
    }
    return Array.from(yCandidates);
  };

  const considerMargin = () => {
    if (!hasMargin) return;
    const height = clampAvatarHeight(viewport.height, viewport.width, false);
    const maxY = Math.min(viewport.height - 16, main.bottom - 16);
    const minY = Math.min(maxY, height + 48);
    const yCandidates = yCandidatesFor(height, minY, maxY, "margin");
    const sides: Array<"left" | "right"> = [base.side, otherSide].filter(
      (side) => (side === "left" ? leftMargin >= 132 : rightMargin >= 132) || side === base.side,
    );
    for (const side of sides) {
      const x = side === "left" ? leftX : rightX;
      const roundedX = Math.round(
        Math.min(viewport.width - 70, Math.max(70, x)),
      );
      for (const y of yCandidates) {
        consider({ x: roundedX, y, height, layout: "margin", side });
      }
    }
  };

  const considerInside = () => {
    const height = clampAvatarHeight(viewport.height, viewport.width, true);
    const halfWidth = Math.round(height * 0.34);
    const edge = halfWidth + 8;
    const inset = Math.min(54, Math.max(36, main.width * 0.1));
    const composerTop = composer?.top ?? main.bottom - (collapsed ? 56 : 76);
    const bottomLimit = Math.max(
      height + 8,
      Math.min(viewport.height - 10, main.bottom - 8, composerTop - 4),
    );
    const topLimit = Math.max(
      Math.min(bottomLimit, height * 0.55 + 8),
      Math.min(bottomLimit, main.top + height * 0.72),
    );
    const yCandidates = yCandidatesFor(height, topLimit, bottomLimit, "inside");
    const xForSide = (side: "left" | "right") => {
      const rawX = side === "left" ? main.left + inset : main.right - inset;
      return Math.round(Math.min(viewport.width - edge, Math.max(edge, rawX)));
    };
    for (const side of [base.side, otherSide]) {
      const x = xForSide(side);
      for (const y of yCandidates) {
        consider({ x, y, height, layout: "inside", side });
      }
    }
  };

  if (base.layout === "margin") {
    considerMargin();
    considerInside();
  } else {
    considerInside();
  }

  return best ?? base;
}

/**
 * Pick where the tutor stands for a target. On desktop with real side margins
 * it stays in the margin so it never covers the lesson. On phones it steps into
 * the nearest lower corner, small and transparent, so the lesson stays legible.
 * While narration highlights words, the inside anchor shifts up/down or to the
 * other side so the tutor never sits over the word being spoken next.
 */
export function chooseAvatarAnchor({
  viewport,
  main,
  target,
  focus,
  behavior,
  handle,
  composer,
  collapsed,
  currentSide,
  sideHysteresis = 0,
  avoid,
  previous,
}: {
  viewport: { width: number; height: number };
  main: RectLike;
  target: AvatarPoint | null;
  focus: AvatarFocus;
  behavior: AvatarBehavior;
  handle?: RectLike | null;
  composer?: RectLike | null;
  collapsed?: boolean;
  currentSide?: "left" | "right";
  sideHysteresis?: number;
  /** Highlighted current/upcoming word rects the tutor must not cover. */
  avoid?: ReadonlyArray<RectLike>;
  /** Last anchor, for a small hysteresis preference while avoiding words. */
  previous?: AvatarAnchor | null;
}): AvatarAnchor {
  const centerX = main.left + main.width / 2;
  const targetX = target?.x ?? centerX + main.width * 0.2;
  let side: "left" | "right" = targetX < centerX ? "left" : "right";
  const leftMargin = main.left;
  const rightMargin = viewport.width - main.right;
  const hasMargin = leftMargin >= 132 || rightMargin >= 132;

  // Crossing the lesson to change sides is expensive (and briefly walks over
  // the board), so stay on the current side unless the target is much closer
  // to the opposite margin.
  if (hasMargin && currentSide && currentSide !== side && sideHysteresis > 0) {
    const leftX = Math.max(70, main.left - Math.min(116, Math.max(84, leftMargin * 0.58)));
    const rightX = Math.min(viewport.width - 70, main.right + Math.min(116, Math.max(84, rightMargin * 0.58)));
    const currentX = currentSide === "left" ? leftX : rightX;
    const otherX = side === "left" ? leftX : rightX;
    if (Math.abs(targetX - otherX) + sideHysteresis >= Math.abs(targetX - currentX)) {
      side = currentSide;
    }
  }

  if (behavior === "resizing" && handle) {
    const height = hasMargin
      ? clampAvatarHeight(viewport.height, viewport.width, false)
      : clampAvatarHeight(viewport.height, viewport.width, true);
    const handleCenterX = handle.left + handle.width / 2;
    const handleCenterY = handle.top + handle.height / 2;
    const offset = Math.min(96, Math.max(64, main.width * 0.12));
    const edge = Math.round(height * 0.34) + 8;
    const rawX =
      handleCenterX + offset > viewport.width - 76
        ? handleCenterX - offset
        : handleCenterX + offset;
    const x = Math.min(viewport.width - edge, Math.max(edge, rawX));
    const y = Math.max(
      main.top + height * 0.72,
      Math.min(viewport.height - 10, handleCenterY + height * 0.72),
    );
    return {
      x: Math.round(x),
      y: Math.round(y),
      height,
      layout: "inside",
      side: x < handleCenterX ? "left" : "right",
    };
  }

  if (hasMargin) {
    const height = clampAvatarHeight(viewport.height, viewport.width, false);
    const preferLeft = leftMargin >= 132 && (side === "left" || rightMargin < 132);
    const x = preferLeft
      ? Math.max(70, main.left - Math.min(116, Math.max(84, leftMargin * 0.58)))
      : Math.min(viewport.width - 70, main.right + Math.min(116, Math.max(84, rightMargin * 0.58)));
    const y = Math.min(viewport.height - 16, main.bottom - 16);
    const baseAnchor: AvatarAnchor = {
      x: Math.round(x),
      y: Math.round(y),
      height,
      layout: "margin",
      side: preferLeft ? "left" : "right",
    };
    if (!avoid?.length) return baseAnchor;
    return chooseAvoidingAnchor({
      base: baseAnchor,
      avoid,
      previous,
      main,
      viewport,
      composer,
      collapsed,
      hasMargin: true,
    });
  }

  const height = clampAvatarHeight(viewport.height, viewport.width, true);
  const halfWidth = Math.round(height * 0.34);
  const edge = halfWidth + 8;
  const inset = Math.min(54, Math.max(36, main.width * 0.1));
  const rawX = side === "left" ? main.left + inset : main.right - inset;
  const x = Math.min(viewport.width - edge, Math.max(edge, rawX));
  const composerTop = composer?.top ?? main.bottom - (collapsed ? 56 : 76);
  const y = Math.max(
    main.top + height * 0.72,
    Math.min(viewport.height - 10, main.bottom - 8, composerTop - 4),
  );
  const baseAnchor: AvatarAnchor = {
    x: Math.round(Math.min(viewport.width - edge, Math.max(edge, x))),
    y: Math.round(y),
    height,
    layout: "inside",
    side,
  };
  if (!avoid?.length) return baseAnchor;
  return chooseAvoidingAnchor({
    base: baseAnchor,
    avoid,
    previous,
    main,
    viewport,
    composer,
    collapsed,
    hasMargin: false,
  });
}

export function pickAvatarArm(anchor: AvatarAnchor, target: AvatarPoint | null): "left" | "right" {
  if (!target) return "right";
  // Character faces the camera: its screen-left arm is the viewer's left.
  return target.x <= anchor.x ? "left" : "right";
}

/**
 * Return the amount a scroll container must move to reveal a target rect, or
 * null when it is already comfortably visible. Works for both the board and
 * transcript scrollers.
 */
export function scrollDeltaToReveal(
  target: RectLike,
  viewport: RectLike,
  margin = 28,
): number | null {
  if (target.height <= 0 || viewport.height <= 0) return null;
  const topBound = viewport.top + margin;
  const bottomBound = viewport.bottom - margin;
  if (target.top < topBound) return Math.round(target.top - topBound);
  if (target.bottom > bottomBound) return Math.round(target.bottom - bottomBound);
  return null;
}

export function isRectComfortablyVisible(target: RectLike, viewport: RectLike, margin = 24): boolean {
  return scrollDeltaToReveal(target, viewport, margin) === null;
}

/**
 * Decide whether the avatar should adjust the split. It never fights a student
 * drag, never acts during a checkpoint, and only moves when the change is
 * meaningful (at least 8 percentage points).
 */
export function planSplitAdjustment({
  cueSplit,
  focus,
  behavior,
  boardRect,
  transcriptRect,
  handleRect,
  workspaceRect,
  currentSplit,
  collapsed,
  lastUserSplitAt,
  now,
  reduceMotion,
  userGraceMs = 5000,
}: {
  cueSplit?: number | null;
  focus: AvatarFocus;
  behavior: AvatarBehavior;
  boardRect: RectLike | null;
  transcriptRect: RectLike | null;
  handleRect: RectLike | null;
  workspaceRect: RectLike;
  currentSplit: number;
  collapsed: boolean;
  lastUserSplitAt: number;
  now: number;
  reduceMotion: boolean;
  userGraceMs?: number;
}): number | null {
  if (reduceMotion || collapsed) return null;
  if (now - lastUserSplitAt < userGraceMs) return null;
  if (behavior === "thinking" || behavior === "error" || behavior === "greeting") return null;
  const boardShare = boardRect ? boardRect.height / Math.max(1, workspaceRect.height) : currentSplit;

  let desired: number | null = null;
  if (typeof cueSplit === "number" && Number.isFinite(cueSplit)) {
    desired = clampSplitValue(cueSplit);
  } else if (focus === "handle") {
    // A deliberate handle cue without a number means: change the balance
    // meaningfully so the student notices the board/notes share shifting.
    desired = currentSplit < 0.66 ? 0.72 : 0.52;
  } else if (focus === "board" && boardShare < 0.46) {
    desired = 0.58;
  } else if (focus === "transcript" && transcriptRect && workspaceRect.height > 0) {
    const transcriptShare = transcriptRect.height / workspaceRect.height;
    if (transcriptShare < 0.24) desired = 0.5;
  }

  if (desired === null || !handleRect) return null;
  if (Math.abs(desired - currentSplit) < 0.08) return null;
  return desired;
}

export function avatarStatusText({
  behavior,
  focus,
  stepLabel,
  targetPhrase,
  stepNumber,
  checkpoint,
  mode,
  error,
}: {
  behavior: AvatarBehavior;
  focus: AvatarFocus;
  stepLabel?: string | null;
  targetPhrase?: string | null;
  stepNumber?: number | null;
  checkpoint?: boolean;
  mode?: "live" | "notes";
  error?: boolean;
}): string {
  if (error) return "Let's try that again.";
  if (behavior === "resizing") return "Making room on the board";
  if (behavior === "scrolling") {
    return focus === "transcript" ? "Scrolling the explanation into view" : "Bringing the next step into view";
  }
  if (behavior === "thinking") return "Thinking it through…";
  if (behavior === "greeting") return "Hi — I'm Rutex. Let's learn this together.";
  if (checkpoint || focus === "checkpoint") return "Your turn — try this checkpoint";
  if (behavior === "celebrating") return "That's it — you've got it";
  if (behavior === "error") return "Let me show you that again";
  if (behavior === "listening") return "Listening — ask me anything";
  if (behavior === "idle") return "Ready — ask me anything";
  if (focus === "transcript") {
    if (behavior === "pointing" && targetPhrase) {
      return `Pointing at “${truncateStatus(targetPhrase, 26)}” in the notes`;
    }
    return "Explaining from the tutor note";
  }
  if (focus === "handle") return "Adjusting the split";
  if (focus === "board" || behavior === "pointing" || behavior === "explaining") {
    const label = stepLabel?.trim();
    if (targetPhrase) return `Pointing at “${truncateStatus(targetPhrase, 28)}”`;
    if (label) return `Pointing at “${truncateStatus(label, 28)}”`;
    if (stepNumber) return `Teaching step ${stepNumber}`;
    return mode === "live" ? "Teaching from the board" : "Showing you the board";
  }
  return "Ready — ask me anything";
}

function truncateStatus(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export function clampSpeakingEnergy(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}
