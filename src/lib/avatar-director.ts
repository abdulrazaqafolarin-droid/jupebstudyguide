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
 * Pick where the tutor stands for a target. On desktop with real side margins
 * it stays in the margin so it never covers the lesson. On phones it steps into
 * the nearest lower corner, small and transparent, so the lesson stays legible.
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
    return {
      x: Math.round(x),
      y: Math.round(y),
      height,
      layout: "margin",
      side: preferLeft ? "left" : "right",
    };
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
  return {
    x: Math.round(Math.min(viewport.width - edge, Math.max(edge, x))),
    y: Math.round(y),
    height,
    layout: "inside",
    side,
  };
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
    if (behavior === "listening") return "Listening on the note side";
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
