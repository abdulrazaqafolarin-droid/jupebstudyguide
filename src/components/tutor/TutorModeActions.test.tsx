import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TutorModeActions } from "./TutorModeActions";

describe("TutorModeActions", () => {
  it("opens the three discuss choices and sends the selected mode prompt", () => {
    const onPrompt = vi.fn();
    render(<TutorModeActions onPrompt={onPrompt} topicContext="Ohm's law" compact />);

    fireEvent.click(screen.getByRole("button", { name: "Discuss" }));
    expect(screen.getByRole("button", { name: /^Normal teacher–student discussion/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Build up on this/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Gossip discussion mode/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Gossip discussion mode/ }));
    expect(onPrompt).toHaveBeenCalledTimes(1);
    expect(onPrompt.mock.calls[0][0]).toContain("Gossip discussion mode");
    expect(onPrompt.mock.calls[0][0]).toContain("about Ohm's law");
    expect(screen.queryByRole("button", { name: /^Gossip discussion mode/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Discuss" }));
    fireEvent.click(screen.getByRole("button", { name: /^Normal teacher–student discussion/ }));
    expect(onPrompt).toHaveBeenCalledTimes(2);
    expect(onPrompt.mock.calls[1][0]).toContain("normal teacher–student discussion");

    fireEvent.click(screen.getByRole("button", { name: "Discuss" }));
    fireEvent.click(screen.getByRole("button", { name: /^Build up on this/ }));
    expect(onPrompt).toHaveBeenCalledTimes(3);
    expect(onPrompt.mock.calls[2][0]).toContain("Build up on this");
  });

  it("sends the teach-the-tutor prompt and respects disabled/compact state", () => {
    const onPrompt = vi.fn();
    const { rerender } = render(
      <TutorModeActions onPrompt={onPrompt} topicContext="Waves" compact />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Teach the tutor" }));
    expect(onPrompt).toHaveBeenCalledTimes(1);
    expect(onPrompt.mock.calls[0][0]).toContain("Teach the tutor mode");
    expect(onPrompt.mock.calls[0][0]).toContain("about Waves");

    rerender(<TutorModeActions onPrompt={onPrompt} disabled compact />);
    expect(screen.getByRole("button", { name: "Discuss" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Teach the tutor" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Discuss" }));
    expect(screen.queryByRole("button", { name: /^Gossip discussion mode/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Teach the tutor" }));
    expect(onPrompt).toHaveBeenCalledTimes(1);

    rerender(<TutorModeActions onPrompt={onPrompt} compact />);
    fireEvent.click(screen.getByRole("button", { name: "Discuss" }));
    fireEvent.click(screen.getByRole("button", { name: "Close discussion choices" }));
    expect(screen.queryByRole("button", { name: /^Gossip discussion mode/ })).toBeNull();
  });
});
