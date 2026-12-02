import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QuestionStudyNavigation } from "./QuestionStudyNavigation";

describe("QuestionStudyNavigation", () => {
  it("uses shared previous/next controls and displays answered progress", () => {
    const onPrevious = vi.fn();
    const onNext = vi.fn();
    render(
      <QuestionStudyNavigation
        onPrevious={onPrevious}
        onNext={onNext}
        progressLabel="3/10"
      />,
    );

    expect(screen.getByText("3/10")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Previous/ }));
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    expect(onPrevious).toHaveBeenCalledOnce();
    expect(onNext).toHaveBeenCalledOnce();
  });

  it("shows Submit All only when JUPEB supplies its completion action", () => {
    const onSubmit = vi.fn();
    render(
      <QuestionStudyNavigation
        onPrevious={() => undefined}
        onNext={() => undefined}
        submitLabel="Submit All"
        onSubmit={onSubmit}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Submit All" }));
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Next" })).not.toBeInTheDocument();
  });
});
