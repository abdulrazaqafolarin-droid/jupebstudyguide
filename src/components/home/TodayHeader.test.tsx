import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Wand2 } from "lucide-react";

import { TodayHeader } from "./TodayHeader";

const baseProps = {
  badge: "JUPEB 2026",
  titleLead: "Master your",
  titleHighlight: "A-Levels",
  subtitle: "Focused practice for the subjects that matter.",
  streak: {
    current: 4,
    longest: 9,
    totalDays: 31,
    studiedToday: true,
  },
};

describe("TodayHeader", () => {
  it("renders the workspace badge, headline and subtitle in one hero", () => {
    render(<TodayHeader {...baseProps} ctas={[]} />);

    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByText("JUPEB 2026")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Master yourA-Levels");
    expect(
      screen.getByText("Focused practice for the subjects that matter."),
    ).toBeInTheDocument();
  });

  it("surfaces the streak compactly so today's work stays above the fold", () => {
    render(<TodayHeader {...baseProps} ctas={[]} />);

    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.getByText("days")).toBeInTheDocument();
  });

  it("renders every call to action and reports the one the student taps", () => {
    const start = vi.fn();
    const review = vi.fn();

    render(
      <TodayHeader
        {...baseProps}
        ctas={[
          { label: "Start practising", onClick: start, icon: Wand2 },
          { label: "Review saved questions", onClick: review, variant: "outline-primary" },
        ]}
      />,
    );

    const primary = screen.getByRole("button", { name: "Start practising" });
    const secondary = screen.getByRole("button", { name: "Review saved questions" });
    expect(primary).toHaveClass("glow-gold");
    expect(secondary).toHaveClass("border-primary/40");

    fireEvent.click(primary);
    fireEvent.click(secondary);

    expect(start).toHaveBeenCalledTimes(1);
    expect(review).toHaveBeenCalledTimes(1);
  });

  it("keeps the hero shorter than a full viewport", () => {
    render(<TodayHeader {...baseProps} ctas={[]} />);

    expect(screen.getByRole("banner").className).toContain("min-h-[46vh]");
  });
});
