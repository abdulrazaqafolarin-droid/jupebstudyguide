import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { SpokenTranscript } from "./SpokenTranscript";

describe("SpokenTranscript guided reveal", () => {
  it("unfolds one step at a time with matching board labels", () => {
    render(
      <SpokenTranscript
        text={"One two.\n\nThree four.\n\nFive six."}
        activeParagraph={0}
        active
        progress={0.5}
        revealThroughParagraph={0}
        stepLabels={["The idea", "Next", "Answer"]}
      />,
    );

    expect(screen.getByText("Step 1 of 3 · The idea")).toBeInTheDocument();
    expect(document.querySelectorAll("[data-spoken-transcript] p")).toHaveLength(1);
    expect(screen.queryByText("Three four.")).toBeNull();
    expect(screen.getByText(/2 more steps will appear here/)).toBeInTheDocument();
    expect(
      document.querySelector('[data-narration-paragraph-state="current"]'),
    ).toBeTruthy();
  });

  it("shows the full script with step headings when guidance is released", () => {
    render(
      <SpokenTranscript
        text={"One two.\n\nThree four."}
        activeParagraph={null}
        active={false}
        progress={null}
        revealThroughParagraph={null}
        stepLabels={["Idea", "Answer"]}
      />,
    );

    expect(document.querySelectorAll("[data-spoken-transcript] p")).toHaveLength(2);
    expect(screen.getByText("Step 2 of 2 · Answer")).toBeInTheDocument();
    expect(screen.queryByText(/more steps? will appear/)).toBeNull();
  });

  it("renders readable headings, bullets and inline styles with aligned word tokens", () => {
    const text = [
      "## Key idea",
      "**Force** equals mass times acceleration.",
      "",
      "- First point",
      "- Second point with *emphasis*",
      "",
      "1. Solve one step.",
      "2. Check the answer.",
    ].join("\n");
    render(
      <SpokenTranscript
        text={text}
        activeParagraph={0}
        active
        progress={0.55}
        revealThroughParagraph={null}
      />,
    );

    expect(document.querySelectorAll("[data-spoken-transcript] p")).toHaveLength(3);
    expect(screen.getByText("Key").parentElement).toHaveClass("font-semibold");
    expect(screen.getByText("Force")).toHaveClass("font-semibold");
    expect(screen.getByText("emphasis")).toHaveClass("italic");
    // Bullet glyphs are decoration, not spoken tokens; ordered numbers are.
    expect(screen.queryByText("-")).toBeNull();
    expect(screen.getAllByText("•", { exact: true })).toHaveLength(2);
    expect(screen.getAllByText("1.", { exact: true })).toHaveLength(1);
    const words = Array.from(document.querySelectorAll("[data-narration-word]")).map(
      (node) => node.textContent,
    );
    expect(words).toEqual([
      "Key",
      "idea",
      "Force",
      "equals",
      "mass",
      "times",
      "acceleration.",
      "First",
      "point",
      "Second",
      "point",
      "with",
      "emphasis",
      "1.",
      "Solve",
      "one",
      "step.",
      "2.",
      "Check",
      "the",
      "answer.",
    ]);
    expect(document.querySelectorAll("[data-narration-active='true']")).toHaveLength(1);
  });
});
