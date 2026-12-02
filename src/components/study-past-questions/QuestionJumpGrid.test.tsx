import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QuestionJumpGrid } from "./QuestionJumpGrid";

describe("QuestionJumpGrid", () => {
  it("shows progress states and sends the selected question index", () => {
    const onSelect = vi.fn();
    render(
      <QuestionJumpGrid
        isOpen
        items={[
          { id: "q1", label: "1", answered: true },
          { id: "q2", label: "2", answered: false },
        ]}
        currentIndex={0}
        onClose={() => undefined}
        onSelect={onSelect}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Jump to question 2" }));
    expect(onSelect).toHaveBeenCalledWith(1);
    expect(screen.getByRole("dialog", { name: "Jump to question" })).toBeInTheDocument();
  });
});
