import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SubjectCardGrid } from "./SubjectCardGrid";

describe("SubjectCardGrid programme-specific items", () => {
  it("renders and selects JAMB's Use of English item without changing JUPEB's Subject type", () => {
    const onSelect = vi.fn();
    render(
      <SubjectCardGrid<"use_of_english">
        items={[{
          subject: "use_of_english",
          label: "Use of English",
          icon: "📘",
          description: "Comprehension, lexis and structure",
        }]}
        counts={{ use_of_english: 14 }}
        onSelect={onSelect}
      />,
    );

    expect(screen.getByText("14 questions")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Use of English/ }));
    expect(onSelect).toHaveBeenCalledWith("use_of_english");
  });
});
