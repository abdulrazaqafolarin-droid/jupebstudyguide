import { describe, expect, it } from "vitest";
import {
  avatarStatusText,
  chooseAvatarAnchor,
  clampSplitValue,
  isRectComfortablyVisible,
  pickAvatarArm,
  planSplitAdjustment,
  rectLike,
  scrollDeltaToReveal,
} from "./avatar-director";

const workspace = rectLike({ left: 12, top: 60, right: 378, bottom: 820 });

describe("avatar layout director", () => {
  it("clamps and rounds split fractions to the board bounds", () => {
    expect(clampSplitValue(0.1)).toBe(0.3);
    expect(clampSplitValue(0.99)).toBe(0.78);
    expect(clampSplitValue(0.61234)).toBe(0.612);
  });

  it("stands in the desktop margin on the side of the target", () => {
    const anchor = chooseAvatarAnchor({
      viewport: { width: 1440, height: 900 },
      main: rectLike({ left: 336, top: 70, right: 1104, bottom: 860 }),
      target: { x: 420, y: 300 },
      focus: "board",
      behavior: "pointing",
    });
    expect(anchor.layout).toBe("margin");
    expect(anchor.side).toBe("left");
    expect(anchor.x).toBeLessThan(336);
    expect(anchor.height).toBeGreaterThanOrEqual(176);
    expect(anchor.height).toBeLessThanOrEqual(280);
    expect(anchor.y).toBeLessThanOrEqual(860);
  });

  it("does not cross the lesson for a small target-side change", () => {
    const main = rectLike({ left: 336, top: 70, right: 1104, bottom: 860 });
    const anchor = chooseAvatarAnchor({
      viewport: { width: 1440, height: 900 },
      main,
      target: { x: 640, y: 300 },
      focus: "board",
      behavior: "pointing",
      currentSide: "right",
      sideHysteresis: 520,
    });
    expect(anchor.side).toBe("right");
    const centerLeft = chooseAvatarAnchor({
      viewport: { width: 1440, height: 900 },
      main,
      target: { x: 506, y: 300 },
      focus: "board",
      behavior: "pointing",
      currentSide: "right",
      sideHysteresis: 520,
    });
    expect(centerLeft.side).toBe("right");
    const farLeft = chooseAvatarAnchor({
      viewport: { width: 1440, height: 900 },
      main,
      target: { x: 360, y: 300 },
      focus: "board",
      behavior: "pointing",
      currentSide: "right",
      sideHysteresis: 520,
    });
    expect(farLeft.side).toBe("left");
  });

  it("tucks into the nearest lower corner above the composer on phones", () => {
    const anchor = chooseAvatarAnchor({
      viewport: { width: 390, height: 844 },
      main: workspace,
      target: { x: 220, y: 320 },
      focus: "board",
      behavior: "pointing",
      composer: rectLike({ left: 12, top: 760, right: 378, bottom: 812 }),
    });
    expect(anchor.layout).toBe("inside");
    expect(anchor.side).toBe("right");
    expect(anchor.x).toBeGreaterThan(300);
    expect(anchor.x).toBeLessThan(378);
    expect(anchor.y).toBeLessThanOrEqual(756);
    expect(anchor.height).toBeGreaterThanOrEqual(104);
    expect(anchor.height).toBeLessThanOrEqual(148);
  });

  it("steps up to the split handle when resizing", () => {
    const handle = rectLike({ left: 12, top: 500, right: 378, bottom: 524 });
    const anchor = chooseAvatarAnchor({
      viewport: { width: 390, height: 844 },
      main: workspace,
      target: { x: 195, y: 512 },
      focus: "handle",
      behavior: "resizing",
      handle,
      composer: rectLike({ left: 12, top: 760, right: 378, bottom: 812 }),
    });
    expect(anchor.layout).toBe("inside");
    expect(anchor.y).toBeGreaterThan(handle.top);
    expect(anchor.y).toBeLessThan(handle.top + anchor.height);
  });

  it("chooses the arm on the target's side of the standing spot", () => {
    const rightAnchor = chooseAvatarAnchor({
      viewport: { width: 1440, height: 900 },
      main: rectLike({ left: 336, top: 70, right: 1104, bottom: 860 }),
      target: { x: 900, y: 300 },
      focus: "board",
      behavior: "pointing",
    });
    expect(rightAnchor.side).toBe("right");
    expect(pickAvatarArm(rightAnchor, { x: 900, y: 300 })).toBe("left");

    const leftAnchor = chooseAvatarAnchor({
      viewport: { width: 1440, height: 900 },
      main: rectLike({ left: 336, top: 70, right: 1104, bottom: 860 }),
      target: { x: 360, y: 300 },
      focus: "board",
      behavior: "pointing",
    });
    expect(leftAnchor.side).toBe("left");
    expect(pickAvatarArm(leftAnchor, { x: 360, y: 300 })).toBe("right");
  });
});

describe("avatar scroll and split planning", () => {
  it("computes the scroll delta needed to reveal a target", () => {
    const viewport = rectLike({ left: 0, top: 100, right: 400, bottom: 500 });
    const below = rectLike({ left: 20, top: 520, right: 320, bottom: 580 });
    const above = rectLike({ left: 20, top: 20, right: 320, bottom: 70 });
    const inside = rectLike({ left: 20, top: 180, right: 320, bottom: 260 });
    expect(scrollDeltaToReveal(below, viewport, 24)).toBe(104);
    expect(scrollDeltaToReveal(above, viewport, 24)).toBe(-104);
    expect(scrollDeltaToReveal(inside, viewport, 24)).toBeNull();
    expect(isRectComfortablyVisible(inside, viewport)).toBe(true);
  });

  it("only adjusts the split when the change is meaningful and safe", () => {
    const main = rectLike({ left: 12, top: 60, right: 378, bottom: 820 });
    const board = rectLike({ left: 12, top: 60, right: 378, bottom: 530 });
    const transcript = rectLike({ left: 12, top: 554, right: 378, bottom: 820 });
    const handle = rectLike({ left: 12, top: 530, right: 378, bottom: 554 });
    const base = {
      focus: "board" as const,
      behavior: "explaining" as const,
      boardRect: board,
      transcriptRect: transcript,
      handleRect: handle,
      workspaceRect: main,
      currentSplit: 0.62,
      collapsed: false,
      lastUserSplitAt: 0,
      now: 20_000,
      reduceMotion: false,
    };
    expect(planSplitAdjustment({ ...base, cueSplit: 0.5 })).toBe(0.5);
    expect(planSplitAdjustment({ ...base, cueSplit: 0.58 })).toBeNull();
    expect(planSplitAdjustment({ ...base, cueSplit: 0.5, lastUserSplitAt: 18_000 })).toBeNull();
    expect(planSplitAdjustment({ ...base, cueSplit: 0.5, collapsed: true })).toBeNull();
    expect(planSplitAdjustment({ ...base, cueSplit: 0.5, reduceMotion: true })).toBeNull();
    expect(planSplitAdjustment({ ...base, focus: "handle" })).toBe(0.72);
    expect(
      planSplitAdjustment({
        ...base,
        currentSplit: 0.72,
        focus: "handle",
      }),
    ).toBe(0.52);
  });
});

describe("avatar status copy", () => {
  it("describes exact board and transcript pointing", () => {
    expect(
      avatarStatusText({
        behavior: "pointing",
        focus: "board",
        stepLabel: "Formula",
        targetPhrase: "vertical displacement",
      }),
    ).toBe("Pointing at “vertical displacement”");
    expect(
      avatarStatusText({
        behavior: "pointing",
        focus: "transcript",
        targetPhrase: "gravity acts downwards",
      }),
    ).toBe("Pointing at “gravity acts downwards” in the notes");
    expect(
      avatarStatusText({
        behavior: "pointing",
        focus: "checkpoint",
        checkpoint: true,
      }),
    ).toBe("Your turn — try this checkpoint");
  });

  it("describes resizing, scrolling and idle states", () => {
    expect(avatarStatusText({ behavior: "resizing", focus: "handle" })).toBe(
      "Making room on the board",
    );
    expect(
      avatarStatusText({ behavior: "scrolling", focus: "transcript" }),
    ).toBe("Scrolling the explanation into view");
    expect(avatarStatusText({ behavior: "idle", focus: "board" })).toBe(
      "Ready — ask me anything",
    );
    expect(avatarStatusText({ behavior: "thinking", focus: "transcript" })).toBe(
      "Thinking it through…",
    );
  });
});
