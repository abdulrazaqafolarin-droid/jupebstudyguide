import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { SubscriptionPlans } from "./SubscriptionPlans";

// The plans screen embeds the study-toolkit carousel, which navigates.
function renderPlans(props: { programId: "jupeb" | "jamb"; compact?: boolean }) {
  return render(
    <MemoryRouter>
      <SubscriptionPlans {...props} />
    </MemoryRouter>,
  );
}

describe("SubscriptionPlans", () => {
  it("shows the three published JUPEB prices and all eight study benefits", () => {
    renderPlans({ programId: "jupeb" });

    expect(screen.getByRole("heading", { name: /get more from your JUPEB preparation/i })).toBeInTheDocument();
    expect(screen.getByText("500")).toBeInTheDocument();
    expect(screen.getByText("1,000")).toBeInTheDocument();
    expect(screen.getByText("2,500")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /meet your personal AI tutor/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Everything you need to study smarter" })).toBeInTheDocument();
    expect(screen.getByText("Past-question library")).toBeInTheDocument();
    expect(screen.getByText("Snap & Solve")).toBeInTheDocument();
    expect(screen.getByText("Study progress tracking")).toBeInTheDocument();
    expect(screen.getByText("Quizzes and CBT practice")).toBeInTheDocument();
    expect(screen.getByText("Revision cards")).toBeInTheDocument();
    expect(screen.getByText("Whiteboard working")).toBeInTheDocument();
    expect(screen.getByText("Scientific calculator")).toBeInTheDocument();
    expect(screen.getByText("Friends and classmates")).toBeInTheDocument();
    expect(screen.getByText(/8 study tools included/)).toBeInTheDocument();
    expect(screen.getByText("No add-on fees for these tools")).toBeInTheDocument();
  });

  it("lets students switch the personal AI tutor example interactively", async () => {
    renderPlans({ programId: "jupeb" });

    fireEvent.click(screen.getByRole("button", { name: "Solve a question" }));
    expect(await screen.findByText("Can you walk me through this exam question?")).toBeInTheDocument();
    expect(await screen.findByText(/First, identify what the question is asking/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Help me revise" }));
    expect(await screen.findByText(/finish with a quick recall check/i)).toBeInTheDocument();
  });

  it("lets students navigate the animated feature carousel", () => {
    renderPlans({ programId: "jupeb" });

    const nextSlide = screen.getByRole("button", { name: "Go to slide 4: Quizzes and CBT practice" });
    fireEvent.click(nextSlide);
    expect(nextSlide).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Next study tool" }));
    expect(screen.getByRole("button", { name: "Go to slide 5: Revision cards" })).toHaveAttribute("aria-pressed", "true");

    expect(screen.getByRole("button", { name: "Pause slideshow" })).toBeInTheDocument();
  });

  it("creates programme-specific WhatsApp requests for the selected JAMB plans", () => {
    renderPlans({ programId: "jamb" });

    const weekly = screen.getByRole("link", { name: /get 7 days jamb \/ utme access for ₦500/i });
    const quarterly = screen.getByRole("link", { name: /get 3 months jamb \/ utme access for ₦2,500/i });

    expect(weekly.getAttribute("href")).toContain("https://wa.me/2348124504552");
    expect(weekly.getAttribute("href")).toContain(encodeURIComponent("Programme: JAMB / UTME"));
    expect(weekly.getAttribute("href")).toContain(encodeURIComponent("Plan: 7 Days (7 days)"));
    expect(quarterly.getAttribute("href")).toContain(encodeURIComponent("Price: ₦2,500"));
    expect(quarterly).toHaveAttribute("target", "_blank");
    expect(screen.getByText("Save ₦500 compared with three 1-month plans")).toBeInTheDocument();
  });

  it("supports the compact activation-screen layout without hiding plan details", () => {
    renderPlans({ programId: "jamb", compact: true });

    expect(screen.getByRole("region", { name: "JAMB / UTME subscription plans" })).toBeInTheDocument();
    expect(screen.getByText("90-day access")).toBeInTheDocument();
    expect(screen.getByText("Quizzes and CBT practice")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /meet your personal AI tutor/i })).toBeInTheDocument();
  });
});
