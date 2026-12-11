import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { useWritingProgress } from "./useWritingProgress";

function Probe({
  active = true,
  durationMs = 1_000,
  external = null as number | null,
  paused = false,
}: {
  active?: boolean;
  durationMs?: number;
  external?: number | null;
  paused?: boolean;
}) {
  const { progress, finished } = useWritingProgress(active, durationMs, external, false, paused);
  return (
    <span data-testid="probe" data-progress={progress} data-finished={finished ? "1" : "0"} />
  );
}

function readProbe() {
  const node = document.querySelector('[data-testid="probe"]');
  return {
    progress: Number(node?.getAttribute("data-progress") ?? "0"),
    finished: node?.getAttribute("data-finished") === "1",
  };
}

/** Drives the chalk clock forward by running animation frames on fake timers. */
function runFrames(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe("useWritingProgress", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reveals the text over the writing duration", () => {
    render(<Probe durationMs={1_000} />);
    expect(readProbe().progress).toBe(0);

    runFrames(500);
    const halfway = readProbe().progress;
    expect(halfway).toBeGreaterThan(0.3);
    expect(halfway).toBeLessThan(0.8);

    runFrames(800);
    expect(readProbe().finished).toBe(true);
  });

  it("freezes mid-word while paused and continues from the same point", () => {
    const { rerender } = render(<Probe durationMs={1_000} />);
    runFrames(400);
    const frozen = readProbe().progress;
    expect(frozen).toBeGreaterThan(0.2);

    rerender(<Probe durationMs={1_000} paused />);
    runFrames(2_000);
    // Paused: nothing moves, not even a grapheme.
    expect(readProbe().progress).toBe(frozen);

    rerender(<Probe durationMs={1_000} paused={false} />);
    runFrames(400);
    const resumed = readProbe().progress;
    expect(resumed).toBeGreaterThan(frozen);
    expect(resumed).toBeLessThan(1);
  });

  it("lets narration progress pull the reveal forward, never below the clock", () => {
    const { rerender } = render(<Probe external={0.6} />);
    expect(readProbe().progress).toBeCloseTo(0.6, 5);

    // The clock is still near zero, so a smaller narration reading still wins
    // over the local clock while the voice leads.
    rerender(<Probe external={0.1} />);
    expect(readProbe().progress).toBeCloseTo(0.1, 5);

    rerender(<Probe external={0.9} />);
    expect(readProbe().progress).toBeCloseTo(0.9, 5);

    // A finished narration marks the note finished even before the clock does.
    expect(readProbe().finished).toBe(false);
    rerender(<Probe external={1} />);
    expect(readProbe().finished).toBe(true);
  });

  it("stays empty when inactive and clears once it becomes inactive again", () => {
    const { rerender } = render(<Probe active={false} />);
    runFrames(600);
    expect(readProbe().progress).toBe(0);

    rerender(<Probe active />);
    runFrames(600);
    expect(readProbe().progress).toBeGreaterThan(0.3);

    rerender(<Probe active={false} />);
    expect(readProbe().progress).toBe(0);
  });

  it("shows the whole text at once when motion is reduced", () => {
    function ReducedProbe() {
      const { progress, finished } = useWritingProgress(true, 5_000, null, true, false);
      return (
        <span data-testid="probe" data-progress={progress} data-finished={finished ? "1" : "0"} />
      );
    }
    render(<ReducedProbe />);
    expect(readProbe()).toEqual({ progress: 1, finished: true });
  });
});
