import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QuestionOptions } from "./QuestionOptions";

const options = [
  { label: "A", text: "First answer" },
  { label: "B", text: "Second answer" },
];

describe("QuestionOptions", () => {
  it("keeps an unanswered choice neutral and reports the selected option", () => {
    const onSelect = vi.fn();
    render(<QuestionOptions options={options} onSelect={onSelect} />);

    fireEvent.click(screen.getByText("Second answer"));
    expect(onSelect).toHaveBeenCalledWith("B");
    expect(screen.getByText("Second answer").closest("button")).toHaveAttribute("aria-pressed", "false");
  });

  it("shows correctness only when verified feedback is supplied", () => {
    render(
      <QuestionOptions
        options={options}
        selectedOption="B"
        feedback={{ gradable: true, isCorrect: false, correctOption: "A" }}
        onSelect={() => undefined}
      />,
    );

    expect(screen.getByText("Correct").closest("button")).toHaveClass("border-green-500/50");
    expect(screen.getByText("Wrong").closest("button")).toHaveClass("border-red-500/50");
  });

  it("does not reveal correctness when the supplied key is not gradable", () => {
    render(
      <QuestionOptions
        options={options}
        selectedOption="B"
        feedback={{ gradable: false }}
        onSelect={() => undefined}
      />,
    );

    expect(screen.queryByText("Correct")).not.toBeInTheDocument();
    expect(screen.queryByText("Wrong")).not.toBeInTheDocument();
    expect(screen.getByText("Second answer").closest("button")).toHaveClass("border-primary/50");
  });
});
