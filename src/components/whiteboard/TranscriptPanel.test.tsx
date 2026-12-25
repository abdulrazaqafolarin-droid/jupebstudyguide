import type { ComponentProps } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TranscriptPanel } from "./TranscriptPanel";

function renderPanel(overrides: Partial<ComponentProps<typeof TranscriptPanel>> = {}) {
  return render(
    <TranscriptPanel
      messages={[]}
      phase="streaming"
      error={null}
      collapsed={false}
      onToggle={() => undefined}
      onStop={() => undefined}
      onRetry={() => undefined}
      {...overrides}
    />,
  );
}

describe("TranscriptPanel narration controls", () => {
  it("keeps the speed control in the tutor header and cycles it there", () => {
    const onNarrationSpeed = vi.fn();
    renderPanel({
      narrationActive: true,
      narrationStatus: "playing",
      narrationSpeed: 1.25,
      onNarrationSpeed,
    });

    const panel = screen.getByRole("region", { name: "Tutor transcript" });
    expect(panel).toContainElement(
      screen.getByRole("button", { name: "Change narration speed, currently 1.25 times" }),
    );
    expect(screen.queryByRole("button", { name: "Turn on sound" })).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Change narration speed, currently 1.25 times" }),
    );
    expect(onNarrationSpeed).toHaveBeenCalledTimes(1);
  });

  it("offers a sound unlock in the header only when audio is blocked", () => {
    const onResumeNarration = vi.fn();
    renderPanel({
      narrationActive: true,
      narrationStatus: "blocked",
      onResumeNarration,
    });

    fireEvent.click(screen.getByRole("button", { name: "Turn on sound" }));
    expect(onResumeNarration).toHaveBeenCalledTimes(1);
  });
});
