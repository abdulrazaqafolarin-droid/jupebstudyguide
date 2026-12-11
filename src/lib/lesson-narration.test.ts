import { describe, expect, it } from "vitest";
import {
  buildStepNarration,
  narrationTextFromLesson,
} from "./lesson-narration";

describe("lesson narration helpers", () => {
  it("builds an excited opener for the first step", () => {
    const text = buildStepNarration(
      { kind: "concept", label: "The idea", body: "Keep velocity constant." },
      0,
      3,
    );
    expect(text.startsWith("Let's begin. [excited] The idea.")).toBe(true);
    expect(text).toContain("Keep velocity constant.");
  });

  it("builds a plain closer for the final step", () => {
    const text = buildStepNarration(
      { kind: "answer", label: "Answer", body: "v = 12 m/s" },
      2,
      3,
    );
    expect(text.startsWith("And that's the lesson.")).toBe(true);
  });

  it("strips markdown so the tutor does not read formatting", () => {
    const text = narrationTextFromLesson(
      "## Newton's law\n- **Force** equals mass times acceleration.\n\n$F = ma$",
    );
    expect(text).toBe("Newton's law Force equals mass times acceleration. F = ma");
  });
});
