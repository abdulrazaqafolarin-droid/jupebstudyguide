import { afterEach, describe, expect, it } from "vitest";
import { activeNarrationRects } from "./avatar-dom";
import { rectLike } from "./avatar-director";

type FakeRect = { left: number; top: number; right: number; bottom: number };

function mockRect(element: Element, rect: FakeRect) {
  const width = rect.right - rect.left;
  const height = rect.bottom - rect.top;
  element.getBoundingClientRect = () =>
    ({
      ...rect,
      width,
      height,
      x: rect.left,
      y: rect.top,
      toJSON: () => rect,
    }) as DOMRect;
}

const originalWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
const originalHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");

function setViewport(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
}

afterEach(() => {
  document.body.innerHTML = "";
  if (originalWidth) Object.defineProperty(window, "innerWidth", originalWidth);
  if (originalHeight) Object.defineProperty(window, "innerHeight", originalHeight);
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
