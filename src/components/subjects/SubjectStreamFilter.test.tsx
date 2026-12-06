import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SubjectStreamFilter } from "./SubjectStreamFilter";

describe("SubjectStreamFilter", () => {
  it("explains that English is compulsory and exposes all three streams", () => {
    render(<SubjectStreamFilter value="all" onChange={vi.fn()} />);

    expect(screen.getByText("Choose your stream")).toBeInTheDocument();
    expect(screen.getByText("English is compulsory in every stream.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /^Science,/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /^Art & Humanities,/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /^Commercial & Social Sciences,/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /All subjects/ })).toBeInTheDocument();
  });

  it("reports the chosen stream and the all-subjects escape hatch", () => {
    const onChange = vi.fn();
    render(<SubjectStreamFilter value="all" onChange={onChange} />);

    fireEvent.click(screen.getByRole("radio", { name: /^Science,/ }));
    expect(onChange).toHaveBeenCalledWith("science");

    fireEvent.click(screen.getByRole("button", { name: /All subjects/ }));
    expect(onChange).toHaveBeenCalledWith("all");
  });

  it("marks the active stream as checked", () => {
    render(<SubjectStreamFilter value="arts" onChange={vi.fn()} />);

    expect(screen.getByRole("radio", { name: /^Art & Humanities,/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("radio", { name: /^Science,/ })).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });

  it("moves between streams with the arrow keys", () => {
    const onChange = vi.fn();
    render(<SubjectStreamFilter value="science" onChange={onChange} />);

    fireEvent.keyDown(screen.getByRole("radio", { name: /^Science,/ }), {
      key: "ArrowRight",
    });
    expect(onChange).toHaveBeenCalledWith("arts");

    fireEvent.keyDown(screen.getByRole("radio", { name: /^Science,/ }), {
      key: "ArrowLeft",
    });
    expect(onChange).toHaveBeenCalledWith("commercial");
  });

  it("shows subject counts when question counts are not available", () => {
    render(<SubjectStreamFilter value="all" onChange={vi.fn()} />);

    expect(screen.getByText("8 subjects")).toBeInTheDocument();
    expect(screen.getByText("11 subjects")).toBeInTheDocument();
    expect(screen.getByText("5 subjects")).toBeInTheDocument();
  });

  it("shows question counts when supplied", () => {
    render(
      <SubjectStreamFilter
        value="science"
        onChange={vi.fn()}
        counts={{ science: 1200, arts: 3400, commercial: 5600 }}
      />,
    );

    expect(screen.getByText("1,200 questions")).toBeInTheDocument();
    expect(screen.getByText("3,400 questions")).toBeInTheDocument();
    expect(screen.getByText("5,600 questions")).toBeInTheDocument();
  });
});
