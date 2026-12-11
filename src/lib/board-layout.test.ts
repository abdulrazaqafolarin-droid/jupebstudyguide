import { describe, expect, it } from "vitest";
import {
  CHECKPOINT_GAP,
  estimateStepHeight,
  fitImage,
  paginateStepsByHeight,
  packColumns,
  summarizeBoard,
} from "./board-layout";
import type { BoardQuestion, BoardStep } from "./whiteboard-tutor";

const step = (label: string, body = "A short explanation of the idea."): BoardStep => ({
  kind: "step",
  label,
  body,
});

describe("board layout", () => {
  it("estimates a taller note for a visual", () => {
    const plain = estimateStepHeight(step("One"));
    const withGraph = estimateStepHeight({
      ...step("One"),
      visual: { kind: "graph", functions: [{ label: "y", expression: "x" }] },
    });
    expect(withGraph).toBeGreaterThan(plain + 200);
  });

  it("never splits a note and caps a page by height", () => {
    const steps = Array.from({ length: 8 }, (_, index) => step(`Step ${index}`));
    const pages = paginateStepsByHeight(steps, [], { maxHeight: 220 });
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.every((page) => page.steps.length >= 1)).toBe(true);
    expect(pages.flatMap((page) => page.steps)).toHaveLength(8);
  });

  it("adds a gated checkpoint to the page height", () => {
    const questions: BoardQuestion[] = [
      {
        id: "q-0",
        prompt: "Pick one",
        options: ["A", "B"],
        correctIndex: 0,
        explanation: "Because.",
        afterStep: 1,
        kind: "multiple_choice",
      },
    ];
    const pages = paginateStepsByHeight([step("One")], questions, { maxHeight: 2_000 });
    expect(pages[0].checkpointIds).toEqual(["q-0"]);
    expect(pages[0].estimatedHeight).toBeGreaterThan(estimateStepHeight(step("One")) + CHECKPOINT_GAP);
  });

  it("packs columns and fits images without upscaling", () => {
    expect(packColumns([step("One"), step("Two")], { maxHeight: 2_000 }).columns).toHaveLength(1);
    expect(fitImage(2_000, 1_000)).toEqual({ width: 528, height: 264 });
    expect(fitImage(100, 100)).toEqual({ width: 100, height: 100 });
  });

  it("summarizes a finished board", () => {
    expect(
      summarizeBoard({ title: "Projectiles", steps: [step("Idea"), step("Answer")] }),
    ).toContain("Projectiles");
  });
});
