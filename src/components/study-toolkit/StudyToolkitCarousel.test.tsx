import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StudyToolkitCarousel } from "./StudyToolkitCarousel";

// jsdom does not ship PointerEvent; testing-library then falls back to a
// plain Event and drops clientX, which makes swipe gestures untestable.
class MockPointerEvent extends MouseEvent {
  pointerType: string;

  constructor(type: string, params: PointerEventInit = {}) {
    super(type, params);
    this.pointerType = params.pointerType ?? "mouse";
  }
}

if (typeof window.PointerEvent === "undefined") {
  Object.defineProperty(window, "PointerEvent", {
    configurable: true,
    writable: true,
    value: MockPointerEvent,
  });
}

const SLIDE_NAMES = [
  "Past-question library",
  "Study progress tracking",
  "Quizzes and CBT practice",
  "Revision cards",
  "Friends and classmates",
] as const;

function slideButton(name: string) {
  return screen.getByRole("button", { name: `Go to slide ${SLIDE_NAMES.indexOf(name) + 1}: ${name}` });
}

describe("StudyToolkitCarousel", () => {
  it("renders the five study tools with home-page heading semantics", () => {
    render(
      <StudyToolkitCarousel
        headingLevel="h2"
        eyebrow="Study toolkit"
        title="More ways to prepare"
        description="Swipe or use the arrows to explore your study tools."
        ariaLabel="Study toolkit"
      />,
    );

    expect(screen.getByRole("region", { name: "Study toolkit" })).toBeInTheDocument();
    const region = screen.getByRole("region", { name: "Study toolkit" });
    // The slideshow stays fully live while the app page scrolls; the scroll
    // throttling classes are what used to make it flash.
    expect(region).toHaveClass("toolkit-live");
    expect(region).not.toHaveClass("subscription-scrolling");
    expect(region).not.toHaveClass("subscription-sliding");
    expect(screen.getByRole("heading", { level: 2, name: "More ways to prepare" })).toBeInTheDocument();
    expect(screen.getByText("Swipe or use the arrows to explore your study tools.")).toBeInTheDocument();

    for (const name of SLIDE_NAMES) {
      expect(screen.getByText(name)).toBeInTheDocument();
      expect(slideButton(name)).toBeInTheDocument();
    }
    expect(slideButton("Past-question library")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Pause slideshow" })).toBeInTheDocument();
  });

  it("moves forward and backward with the arrow controls", () => {
    render(<StudyToolkitCarousel />);

    fireEvent.click(screen.getByRole("button", { name: "Next study tool" }));
    expect(slideButton("Study progress tracking")).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Previous study tool" }));
    expect(slideButton("Past-question library")).toHaveAttribute("aria-pressed", "true");
  });

  it("moves between slides with a horizontal swipe", () => {
    render(<StudyToolkitCarousel ariaLabel="Study toolkit" />);

    const viewport = screen.getByRole("region", { name: "Study toolkit" }).querySelector(".benefits-carousel-viewport");
    expect(viewport).not.toBeNull();

    fireEvent.pointerDown(viewport as Element, { clientX: 220, clientY: 120, pointerType: "touch" });
    fireEvent.pointerUp(viewport as Element, { clientX: 120, clientY: 120, pointerType: "touch" });

    expect(slideButton("Study progress tracking")).toHaveAttribute("aria-pressed", "true");
  });
});
