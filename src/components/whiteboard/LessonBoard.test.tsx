import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { LessonBoard } from "./LessonBoard";
import type { BoardLesson } from "@/lib/whiteboard-tutor";

const board: BoardLesson = {
  title: "Projectiles",
  steps: [
    {
      kind: "concept",
      label: "The idea",
      body: "Horizontal and vertical motion are independent.",
    },
    { kind: "step", label: "Step 1", body: "Resolve the vertical motion first." },
    { kind: "answer", label: "Answer", body: "Time of flight is 2.0 s." },
  ],
  questions: [
    {
      id: "q-0",
      kind: "multiple_choice",
      afterStep: 1,
      prompt: "Which velocity stays constant?",
      options: ["Vertical", "Horizontal"],
      correctIndex: 1,
      explanation: "Gravity only changes the vertical velocity.",
    },
  ],
};

function renderBoard(overrides: Partial<ComponentProps<typeof LessonBoard>> = {}) {
  return render(
    <LessonBoard
      lesson={board}
      pageIndex={0}
      onPageChange={() => undefined}
      strokes={[]}
      tool="hand"
      color="ink"
      onAddStroke={() => undefined}
      onErase={() => undefined}
      mode="live"
      autoPlay
      {...overrides}
    />,
  );
}

describe("LessonBoard pacing and voice", () => {
  it("docks a checkpoint only after the step's voice finishes", async () => {
    let finish: () => void = () => undefined;
    const onStepSpoken = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    renderBoard({ onStepSpoken, narrationStepIndex: 0, narrationProgress: 1 });

    expect(
      await screen.findByText("Horizontal and vertical motion are independent."),
    ).toBeInTheDocument();
    // The question must not cover a step the tutor has not finished teaching.
    expect(screen.queryByText("Which velocity stays constant?")).toBeNull();
    expect(onStepSpoken).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish();
      await Promise.resolve();
    });

    expect(await screen.findByText("Which velocity stays constant?")).toBeInTheDocument();
    expect(onStepSpoken).toHaveBeenCalledTimes(1);
  });

  it("does not advance the board while the tutor is still speaking", async () => {
    vi.useFakeTimers();
    try {
      let finish: () => void = () => undefined;
      const onStepSpoken = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      );
      const onStepRevealed = vi.fn();
      renderBoard({
        lesson: { ...board, questions: undefined },
        onStepSpoken,
        onStepRevealed,
        narrationStepIndex: 0,
        narrationProgress: 1,
      });

      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByText("Horizontal and vertical motion are independent.")).toBeInTheDocument();
      expect(onStepSpoken).toHaveBeenCalledTimes(1);
      expect(onStepRevealed).not.toHaveBeenCalledWith(2);

      // A slow TTS reply or a long sentence used to let a 9s timer jump ahead.
      await act(async () => {
        vi.advanceTimersByTime(15_000);
        await Promise.resolve();
      });
      expect(onStepRevealed).not.toHaveBeenCalledWith(2);
      expect(onStepSpoken).toHaveBeenCalledTimes(1);

      await act(async () => {
        finish();
        for (let i = 0; i < 5; i += 1) await Promise.resolve();
      });
      expect(onStepRevealed).toHaveBeenCalledWith(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers a sound unlock and a skip when autoplay is blocked", () => {
    const onResumeNarration = vi.fn();
    const onSkipBlockedVoice = vi.fn();
    renderBoard({
      autoPlay: false,
      narrationStatus: "blocked",
      narrationBlocked: true,
      narrationCaption: "Let's begin. The idea.",
      onResumeNarration,
      onSkipBlockedVoice,
      onToggleNarrationPause: vi.fn(),
      onStopNarration: vi.fn(),
    });

    expect(screen.getByText("Sound is off")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Turn on sound" }));
    expect(onResumeNarration).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Skip voice" }));
    expect(onSkipBlockedVoice).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Pause the narration" })).toBeNull();
  });

  it("resumes an appended live board at the first new step", async () => {
    const appended: BoardLesson = {
      ...board,
      questions: undefined,
      steps: [
        ...board.steps,
        { kind: "tip", label: "Fix", body: "Only gravity changes vertical speed." },
      ],
    };
    renderBoard({
      lesson: appended,
      startRevealed: 4,
      playKey: "turn-2",
      onStepSpoken: () => Promise.resolve(),
      narrationStepIndex: 3,
      narrationProgress: 1,
    });

    expect(
      await screen.findByText("Horizontal and vertical motion are independent."),
    ).toBeInTheDocument();
    expect(await screen.findByText("Only gravity changes vertical speed.")).toBeInTheDocument();
  });


  it("leads a live lesson with a now-teaching rail and a raised narration bar", async () => {
    let finish: () => void = () => undefined;
    const onStepSpoken = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    renderBoard({
      onStepSpoken,
      narrationStatus: "playing",
      narrationStepIndex: 0,
      narrationProgress: 0.4,
      narrationCaption: "Let's begin. The idea.",
    });

    const guide = document.querySelector("[data-board-guide]");
    expect(guide).toHaveAttribute("data-board-guide-mode", "teaching");
    expect(guide?.textContent).toContain("Step 1 of 3 · Now teaching");
    expect(guide?.textContent).toContain("The idea");
    expect(document.querySelectorAll('[data-board-step-state="current"]')).toHaveLength(1);
    expect(screen.queryByText("Writing the next step")).toBeNull();

    // The voice bar sits above the floating tutor dock and clears the board
    // content, so controls and captions are never hidden behind the dock.
    const narrationBar = document.querySelector("[data-board-narration]");
    expect(narrationBar?.className).toContain("bottom-[4.4rem]");
    expect(narrationBar?.textContent).toContain("Step 1 of 3");
    expect(
      narrationBar?.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow"),
    ).toBe("40");

    await act(async () => {
      finish();
      await Promise.resolve();
    });

    const checkpointGuide = document.querySelector("[data-board-guide]");
    expect(checkpointGuide).toHaveAttribute("data-board-guide-mode", "checkpoint");
    expect(checkpointGuide?.textContent).toContain("Your turn · Checkpoint after step 1");
    expect(checkpointGuide?.textContent).toContain("Your turn — show what you know");
    expect(screen.getAllByText("Which velocity stays constant?")).toHaveLength(1);
  });

  it("offers Keep teaching once the live board has been fully revealed", () => {
    const onContinueLesson = vi.fn();
    renderBoard({ autoPlay: false, onContinueLesson });

    fireEvent.click(screen.getByRole("button", { name: "Keep teaching" }));
    expect(onContinueLesson).toHaveBeenCalledTimes(1);
  });
});
