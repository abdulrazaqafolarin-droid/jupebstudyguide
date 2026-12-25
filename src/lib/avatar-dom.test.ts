import { afterEach, describe, expect, it } from "vitest";
import {
  activeBoardNarrationTarget,
  activeNarrationRects,
  activeTranscriptNarrationTarget,
  boardContentAnchor,
  boardPhraseTarget,
} from "./avatar-dom";
import { rectLike } from "./avatar-director";

type FakeRect = { left: number; top: number; right: number; bottom: number };

function toDomRect(rect: FakeRect): DOMRect {
  const width = rect.right - rect.left;
  const height = rect.bottom - rect.top;
  return {
    ...rect,
    width,
    height,
    x: rect.left,
    y: rect.top,
    toJSON: () => rect,
  } as DOMRect;
}

function mockRect(element: Element, rect: FakeRect) {
  element.getBoundingClientRect = () => toDomRect(rect);
}

function mockRangeRect(rect: FakeRect) {
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => toDomRect(rect),
  });
}

const originalWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
const originalHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
const originalRangeRect = Object.getOwnPropertyDescriptor(
  Range.prototype,
  "getBoundingClientRect",
);

function setViewport(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
}

afterEach(() => {
  document.body.innerHTML = "";
  if (originalWidth) Object.defineProperty(window, "innerWidth", originalWidth);
  if (originalHeight) Object.defineProperty(window, "innerHeight", originalHeight);
  if (originalRangeRect) {
    Object.defineProperty(Range.prototype, "getBoundingClientRect", originalRangeRect);
  } else {
    delete (Range.prototype as unknown as { getBoundingClientRect?: unknown })
      .getBoundingClientRect;
  }
});

describe("active narration rectangles", () => {
  it("collects active and upcoming transcript words and drops off-screen ones", () => {
    setViewport(1000, 800);
    document.body.innerHTML = `
      <div data-narration-paragraph>
        <span data-narration-word data-narration-active="true" id="t0">Now</span>
        <span data-narration-word id="t1">focus</span>
        <span data-narration-word id="t2">offscreen</span>
        <span data-narration-word id="t3">here</span>
      </div>
    `;
    mockRect(document.getElementById("t0")!, { left: 10, top: 20, right: 50, bottom: 40 });
    mockRect(document.getElementById("t1")!, { left: 56, top: 20, right: 110, bottom: 40 });
    mockRect(document.getElementById("t2")!, { left: 1050, top: 20, right: 1110, bottom: 40 });
    mockRect(document.getElementById("t3")!, { left: 116, top: 20, right: 150, bottom: 40 });

    expect(activeNarrationRects()).toEqual([
      rectLike({ left: 10, top: 20, right: 50, bottom: 40 }),
      rectLike({ left: 56, top: 20, right: 110, bottom: 40 }),
      rectLike({ left: 116, top: 20, right: 150, bottom: 40 }),
    ]);
  });

  it("collects active and upcoming board units from the same step, skipping off-screen words", () => {
    setViewport(1000, 800);
    document.body.innerHTML = `
      <div data-board-step-state>
        <span data-board-narration-unit="0" id="b0">Before</span>
        <span data-board-narration-unit="1" data-board-narration-active="true" id="b1">Active</span>
        <span data-board-narration-unit="2" id="b2">next</span>
        <span data-board-narration-unit="3" id="b3">words</span>
        <span data-board-narration-unit="4" id="b4">below</span>
      </div>
      <div data-board-step-state>
        <span data-board-narration-unit="1" id="other">Other step</span>
      </div>
    `;
    mockRect(document.getElementById("b0")!, { left: 100, top: 10, right: 150, bottom: 30 });
    mockRect(document.getElementById("b1")!, { left: 200, top: 100, right: 260, bottom: 124 });
    mockRect(document.getElementById("b2")!, { left: 266, top: 100, right: 300, bottom: 124 });
    mockRect(document.getElementById("b3")!, { left: 306, top: 100, right: 350, bottom: 124 });
    mockRect(document.getElementById("b4")!, { left: 200, top: 850, right: 260, bottom: 880 });
    mockRect(document.getElementById("other")!, { left: 20, top: 200, right: 80, bottom: 220 });

    expect(activeNarrationRects()).toEqual([
      rectLike({ left: 200, top: 100, right: 260, bottom: 124 }),
      rectLike({ left: 266, top: 100, right: 300, bottom: 124 }),
      rectLike({ left: 306, top: 100, right: 350, bottom: 124 }),
    ]);
  });
});

describe("avatar attention targets", () => {
  it("reads the exact active board unit without MathML duplicates", () => {
    document.body.innerHTML = `
      <div data-board-step-state>
        <span data-board-narration-unit="0" id="before">Before</span>
        <span data-board-narration-active="true" data-board-narration-unit="1" id="active">
          Active <span class="katex-mathml">ACTIVE duplicate</span>
        </span>
      </div>
    `;
    mockRect(document.getElementById("active")!, { left: 200, top: 100, right: 280, bottom: 124 });

    const boardBeat = activeBoardNarrationTarget();
    expect(boardBeat?.element).toBe(document.getElementById("active"));
    expect(boardBeat?.rect).toEqual(rectLike({ left: 200, top: 100, right: 280, bottom: 124 }));
    expect(boardBeat?.phrase).toBe("Active");
  });

  it("reads the exact active transcript word", () => {
    document.body.innerHTML = `
      <div data-avatar-transcript>
        <span data-narration-active="true" id="word">explained</span>
      </div>
    `;
    const word = document.getElementById("word")!;
    mockRect(word, { left: 420, top: 610, right: 510, bottom: 632 });

    const transcriptBeat = activeTranscriptNarrationTarget(
      document.querySelector("[data-avatar-transcript]")!,
    );
    expect(transcriptBeat?.element).toBe(word);
    expect(transcriptBeat?.rect).toEqual(
      rectLike({ left: 420, top: 610, right: 510, bottom: 632 }),
    );
    expect(transcriptBeat?.phrase).toBe("explained");
  });

  it("searches only teaching content, never the step label or another surface", () => {
    document.body.innerHTML = `
      <div data-avatar-step id="step">
        <div data-avatar-board-label><span>Label only top phrase</span></div>
        <div data-avatar-board-content id="content"><p>Top phrase is explained in this step.</p></div>
        <div data-avatar-board-formula id="formula">R = V / I</div>
        <div data-avatar-board-visual id="visual"><span>Graph title</span></div>
      </div>
    `;
    const step = document.getElementById("step")!;
    const content = document.getElementById("content")!;
    mockRect(content, { left: 340, top: 320, right: 1100, bottom: 460 });
    mockRangeRect({ left: 360, top: 350, right: 500, bottom: 370 });

    const phraseTarget = boardPhraseTarget(step, "Top phrase");
    expect(phraseTarget?.element).toBe(content);
    expect(phraseTarget?.rect).toEqual(
      rectLike({ left: 360, top: 350, right: 500, bottom: 370 }),
    );
    expect(phraseTarget?.phrase).toBe("Top phrase");
    expect(boardPhraseTarget(step, "Label only")).toBeNull();
    const anchor = boardContentAnchor(step);
    expect(anchor?.element).toBe(content);
    expect(anchor?.rect).toEqual(rectLike({ left: 340, top: 320, right: 1100, bottom: 460 }));
    expect(anchor?.phrase).toBeNull();
  });

  it("falls through to the formula or visual when the body has no rendered text", () => {
    document.body.innerHTML = `
      <div data-avatar-step id="step">
        <div data-avatar-board-content id="content"></div>
        <div data-avatar-board-formula id="formula">R = V / I</div>
      </div>
    `;
    const step = document.getElementById("step")!;
    const content = document.getElementById("content")!;
    const formula = document.getElementById("formula")!;
    mockRect(content, { left: 0, top: 0, right: 0, bottom: 0 });
    mockRect(formula, { left: 380, top: 250, right: 700, bottom: 290 });

    const anchor = boardContentAnchor(step);
    expect(anchor?.element).toBe(formula);
    expect(anchor?.rect).toEqual(rectLike({ left: 380, top: 250, right: 700, bottom: 290 }));
    expect(anchor?.phrase).toBeNull();
  });
});
