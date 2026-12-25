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

function findBoardText(text: string) {
  return screen.findByText(
    (_, element) =>
      element?.tagName === "P" &&
      element.textContent?.replace(/\s+/g, " ").trim() === text,
  );
}

function getBoardText(text: string) {
  return screen.getByText(
    (_, element) =>
      element?.tagName === "P" &&
      element.textContent?.replace(/\s+/g, " ").trim() === text,
  );
}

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
      await findBoardText("Horizontal and vertical motion are independent."),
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
      expect(getBoardText("Horizontal and vertical motion are independent.")).toBeInTheDocument();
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
      await findBoardText("Horizontal and vertical motion are independent."),
    ).toBeInTheDocument();
    expect(await findBoardText("Only gravity changes vertical speed.")).toBeInTheDocument();
  });

  it("keeps the board stage free of the old narration bar and guide rail", async () => {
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
    });

    expect(document.querySelector("[data-board-guide]")).toBeNull();
    expect(document.querySelector("[data-board-narration]")).toBeNull();
    expect(screen.queryByText("Step 1 of 3 · Now teaching")).toBeNull();
    expect(screen.queryByRole("button", { name: "Pause the narration" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Stop the narration" })).toBeNull();
    expect(document.querySelectorAll('[data-board-step-state="current"]')).toHaveLength(1);
    expect(screen.queryByText("Writing the next step")).toBeNull();

    await act(async () => {
      finish();
      await Promise.resolve();
    });

    // Checkpoints still dock into the board flow after the step finishes.
    expect(document.querySelector("[data-board-guide]")).toBeNull();
    expect(document.querySelector("[data-board-narration]")).toBeNull();
    expect(screen.getAllByText("Which velocity stays constant?")).toHaveLength(1);
  });

  it("offers Keep teaching once the live board has been fully revealed", () => {
    const onContinueLesson = vi.fn();
    renderBoard({ autoPlay: false, onContinueLesson });

    fireEvent.click(screen.getByRole("button", { name: "Keep teaching" }));
    expect(onContinueLesson).toHaveBeenCalledTimes(1);
  });

  it("highlights the board word being read only during a board narration beat", () => {
    renderBoard({
      autoPlay: false,
      onStepSpoken: () => Promise.resolve(),
      narrationStatus: "playing",
      narrationStepIndex: 0,
      narrationProgress: 0.62,
    });

    const active = document.querySelector<HTMLElement>(
      '[data-board-narration-active="true"]',
    );
    expect(active).not.toBeNull();
    expect(active?.textContent).toBe("vertical");
    expect(active?.getAttribute("data-board-narration-unit")).toBe("2");
    expect(getBoardText("Horizontal and vertical motion are independent.")).toBeInTheDocument();
  });

  it("leaves board text as plain DOM when narration is not on a board beat", () => {
    renderBoard({ autoPlay: false });

    expect(getBoardText("Horizontal and vertical motion are independent.")).toBeInTheDocument();
    expect(document.querySelector("[data-board-narration-unit]")).toBeNull();
    expect(document.querySelector("[data-board-narration-active]")).toBeNull();
  });

  it("keeps board controls in one tray that closes on outside click and Escape", () => {
    renderBoard({
      autoPlay: false,
      onExport: vi.fn(),
      onOpenSettings: vi.fn(),
    });

    const expand = screen.getByRole("button", { name: "Expand board tools" });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("group", { name: "Board tools" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Zoom in" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Lesson settings" })).toBeNull();

    fireEvent.click(expand);
    const tray = screen.getByRole("group", { name: "Board tools" });
    expect(tray).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export lesson as PDF" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lesson settings" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Minimize board tools" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("group", { name: "Board tools" })).toBeNull();
    expect(screen.getByRole("button", { name: "Expand board tools" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );

    fireEvent.click(screen.getByRole("button", { name: "Expand board tools" }));
    expect(screen.getByRole("group", { name: "Board tools" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Board tools" })).toBeNull();
    expect(screen.getByRole("button", { name: "Expand board tools" })).toHaveFocus();
  });
});
