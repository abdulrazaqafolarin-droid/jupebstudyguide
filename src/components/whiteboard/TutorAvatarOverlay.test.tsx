import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import type { BoardLesson } from "@/lib/whiteboard-tutor";
import type { VoiceCallState } from "@/lib/voice-call";
import { TutorAvatarOverlay } from "./TutorAvatarOverlay";

vi.mock("./TutorAvatar3D", () => ({
  TutorAvatar3D: () => null,
}));

type FakeRect = { left: number; top: number; right: number; bottom: number };

function toDomRect(rect: FakeRect): DOMRect {
  const width = rect.right - rect.left;
  const height = rect.bottom - rect.top;
  return { ...rect, width, height, x: rect.left, y: rect.top, toJSON: () => rect } as DOMRect;
}

function mockRect(id: string, rect: FakeRect) {
  const element = document.getElementById(id);
  if (!element) throw new Error(`missing test element #${id}`);
  element.getBoundingClientRect = () => toDomRect(rect);
}

const originalRangeRect = Object.getOwnPropertyDescriptor(
  Range.prototype,
  "getBoundingClientRect",
);
const originalWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
const originalHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");

const board: BoardLesson = {
  title: "Pointing",
  steps: [
    {
      kind: "concept",
      label: "Top phrase",
      body: "Top phrase only in first step",
    },
    {
      kind: "step",
      label: "Step Two",
      body: "Key CurrentWord",
      avatar: { focus: "board", gesture: "point", target: "Top phrase" },
    },
  ],
  questions: [],
};

function buildScene() {
  document.body.innerHTML = `
    <main id="main">
      <div data-avatar-board id="board">
        <div data-avatar-board-scroll id="board-scroll">
          <div data-avatar-step data-avatar-step-index="0" id="step0">
            <div data-avatar-board-label>Top phrase</div>
            <div data-avatar-board-content id="step0-content">Top phrase only in first step</div>
          </div>
          <div data-avatar-step data-avatar-step-index="1" id="step1">
            <div data-avatar-board-label>Step Two</div>
            <div data-avatar-board-content id="step1-content">
              <span data-board-narration-unit="0">Key</span>
              <span data-board-narration-unit="1" id="active-word">CurrentWord</span>
            </div>
          </div>
        </div>
      </div>
      <div data-avatar-transcript id="transcript">
        <div data-avatar-transcript-scroll id="transcript-scroll">
          <div
            data-avatar-message
            data-avatar-message-role="assistant"
            data-avatar-message-index="0"
            id="message"
          >
            <span id="transcript-active">answerword</span>
          </div>
        </div>
      </div>
    </main>
  `;
  mockRect("main", { left: 300, top: 60, right: 1140, bottom: 860 });
  mockRect("board", { left: 300, top: 60, right: 1140, bottom: 520 });
  mockRect("board-scroll", { left: 300, top: 60, right: 1140, bottom: 520 });
  mockRect("step0", { left: 320, top: 80, right: 1120, bottom: 180 });
  mockRect("step0-content", { left: 340, top: 100, right: 1100, bottom: 170 });
  mockRect("step1", { left: 320, top: 280, right: 1120, bottom: 480 });
  mockRect("step1-content", { left: 340, top: 300, right: 1100, bottom: 460 });
  mockRect("active-word", { left: 520, top: 320, right: 650, bottom: 350 });
  mockRect("transcript", { left: 300, top: 540, right: 1140, bottom: 840 });
  mockRect("transcript-scroll", { left: 300, top: 540, right: 1140, bottom: 840 });
  mockRect("message", { left: 320, top: 560, right: 1120, bottom: 800 });
  mockRect("transcript-active", { left: 600, top: 600, right: 700, bottom: 630 });
  return document.getElementById("main")!;
}

function renderOverlay({
  narrationSource,
  narrationStepIndex,
  main,
  voiceCallState,
  narrationActive = true,
  narrationStatus = "playing",
}: {
  narrationSource: "board" | "transcript" | null;
  narrationStepIndex: number | null;
  main: HTMLElement;
  voiceCallState?: VoiceCallState;
  narrationActive?: boolean;
  narrationStatus?: "idle" | "loading" | "playing" | "paused" | "blocked" | "error";
}) {
  const mainRef = { current: main };
  return render(
    <TutorAvatarOverlay
      active
      visible
      sessionId="session-1"
      mode="live"
      phase="ready"
      board={board}
      messages={[]}
      busy={false}
      error={null}
      collapsed={false}
      narrationActive={narrationActive}
      narrationStatus={narrationStatus}
      narrationProgress={0.52}
      narrationStepIndex={narrationStepIndex}
      narrationCaption={null}
      narrationSource={narrationSource}
      checkpointActive={false}
      revealedCount={2}
      pageIndex={0}
      splitFraction={0.55}
      splitDragging={false}
      mainRef={mainRef}
      reduceMotion={false}
      voiceCallState={voiceCallState}
      onSplitChange={() => {}}
      onSetCollapsed={() => {}}
      onHide={() => {}}
    />,
  );
}

beforeEach(() => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => toDomRect({ left: 360, top: 120, right: 450, bottom: 140 }),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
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

describe("3D tutor attention targeting", () => {
  it("points at the exact active board word instead of the step cue or top step", () => {
    const main = buildScene();
    document.getElementById("active-word")?.setAttribute("data-board-narration-active", "true");

    renderOverlay({ narrationSource: "board", narrationStepIndex: 1, main });

    const overlay = document.querySelector<HTMLElement>("[data-tutor-avatar-overlay]");
    expect(overlay?.getAttribute("data-avatar-target")).toBe("board:CurrentWord");
    expect(overlay?.getAttribute("data-avatar-status")).toContain("CurrentWord");
    expect(overlay?.getAttribute("data-avatar-behavior")).toBe("pointing");
    const ring = document.querySelector<HTMLElement>("[data-avatar-focus-ring]");
    expect(ring?.style.opacity).toBe("1");
  });

  it("does not let a cue phrase borrow a match from the top step", () => {
    const main = buildScene();

    renderOverlay({ narrationSource: "transcript", narrationStepIndex: 1, main });

    const overlay = document.querySelector<HTMLElement>("[data-tutor-avatar-overlay]");
    expect(overlay?.getAttribute("data-avatar-target")).toBe("board:");
    expect(overlay?.getAttribute("data-avatar-status")).not.toContain("Top phrase");
    expect(overlay?.getAttribute("data-avatar-status")).toContain("Step Two");
    expect(overlay?.getAttribute("data-avatar-behavior")).toBe("pointing");
    const ring = document.querySelector<HTMLElement>("[data-avatar-focus-ring]");
    expect(ring?.style.opacity).toBe("0");
  });

  it("faces the student with a listening expression when a call listens over paused narration", () => {
    const main = buildScene();
    document.getElementById("active-word")?.setAttribute("data-board-narration-active", "true");

    renderOverlay({
      narrationSource: "board",
      narrationStepIndex: 1,
      main,
      narrationActive: true,
      narrationStatus: "paused",
      voiceCallState: "listening",
    });

    const overlay = document.querySelector<HTMLElement>("[data-tutor-avatar-overlay]");
    expect(overlay?.getAttribute("data-avatar-behavior")).toBe("listening");
    expect(overlay?.getAttribute("data-avatar-voice-call")).toBe("listening");
    expect(overlay?.getAttribute("data-avatar-status")).toMatch(/listening/i);
  });

  it("points at the active transcript word when the voice answers without a step narration", () => {
    const main = buildScene();
    document.getElementById("transcript-active")?.setAttribute("data-narration-active", "true");

    renderOverlay({ narrationSource: null, narrationStepIndex: null, main });

    const overlay = document.querySelector<HTMLElement>("[data-tutor-avatar-overlay]");
    expect(overlay?.getAttribute("data-avatar-target")).toBe("transcript:answerword");
    expect(overlay?.getAttribute("data-avatar-status")).toContain("answerword");
    expect(overlay?.getAttribute("data-avatar-focus")).toBe("transcript");
    const ring = document.querySelector<HTMLElement>("[data-avatar-focus-ring]");
    expect(ring?.style.opacity).toBe("1");
  });
});
