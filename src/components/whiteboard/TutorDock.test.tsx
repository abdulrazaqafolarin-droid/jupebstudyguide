import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TutorDock } from "./TutorDock";

function setup(overrides: Partial<Parameters<typeof TutorDock>[0]> = {}) {
  const props = {
    tool: "hand" as const,
    onToolChange: vi.fn(),
    paused: false,
    pauseAvailable: true,
    onTogglePause: vi.fn(),
    onFollowTutor: vi.fn(),
    ...overrides,
  };
  render(<TutorDock {...props} />);
  return props;
}

describe("TutorDock", () => {
  it("keeps only scroll and circle-to-ask from the old drawing tools", () => {
    setup();
    expect(screen.getByRole("button", { name: "Scroll the board" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Circle something to ask" })).toBeInTheDocument();
    for (const removed of [
      "Pen",
      "Highlighter",
      "Eraser",
      "Undo stroke",
      "Redo stroke",
      "Clear the board",
    ]) {
      expect(screen.queryByRole("button", { name: removed })).not.toBeInTheDocument();
    }
  });

  it("switches tools", () => {
    const props = setup();
    fireEvent.click(screen.getByRole("button", { name: "Circle something to ask" }));
    expect(props.onToolChange).toHaveBeenCalledWith("lasso");
  });

  it("marks the active tool for assistive tech", () => {
    setup({ tool: "lasso" });
    expect(screen.getByRole("button", { name: "Circle something to ask" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Scroll the board" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("pauses and continues the lesson with the same control", () => {
    const props = setup();
    const pause = screen.getByRole("button", { name: "Pause the lesson" });
    expect(pause).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(pause);
    expect(props.onTogglePause).toHaveBeenCalledTimes(1);

    setup({ paused: true });
    const resume = screen.getAllByRole("button", { name: "Continue the lesson" }).at(-1);
    expect(resume).toHaveAttribute("aria-pressed", "true");
  });

  it("disables pause when no live lesson is playing", () => {
    setup({ pauseAvailable: false });
    expect(screen.getByRole("button", { name: "Pause the lesson" })).toBeDisabled();
  });

  it("springs the follow-the-tutor control out of the board view box", async () => {
    const props = setup();
    expect(screen.queryByRole("button", { name: /^Follow the tutor/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Board view and follow the tutor" }));
    const follow = await screen.findByRole("button", { name: /^Follow the tutor/ });
    fireEvent.click(follow);
    expect(props.onFollowTutor).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /^Follow the tutor/ })).not.toBeInTheDocument(),
    );
  });
});
