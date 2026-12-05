import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SubscriptionPlans } from "./SubscriptionPlans";

describe("SubscriptionPlans", () => {
  it("shows the three published JUPEB prices and all six study tools", () => {
    render(<SubscriptionPlans programId="jupeb" />);

    expect(screen.getByRole("heading", { name: /get more from your JUPEB preparation/i })).toBeInTheDocument();
    expect(screen.getByText("500")).toBeInTheDocument();
    expect(screen.getByText("1,000")).toBeInTheDocument();
    expect(screen.getByText("2,500")).toBeInTheDocument();

    expect(screen.getByText("Full past-question access")).toBeInTheDocument();
    expect(screen.getByText("Personal AI tutor")).toBeInTheDocument();
    expect(screen.getByText("Study progress tracking")).toBeInTheDocument();
    expect(screen.getByText("Quizzes and CBT practice")).toBeInTheDocument();
    expect(screen.getByText("Revision cards")).toBeInTheDocument();
    expect(screen.getByText("Friends and classmates")).toBeInTheDocument();

    expect(screen.getByText("6 study tools included")).toBeInTheDocument();
    expect(screen.getByText("No add-on fees for these tools")).toBeInTheDocument();
  });

  it("switches the selected access period and updates the request", () => {
    render(<SubscriptionPlans programId="jupeb" />);

    const monthly = screen.getByRole("button", { name: /1 month/i });
    expect(monthly).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("link", { name: /get 1 month jupeb access for ₦1,000/i })).toBeInTheDocument();
    expect(screen.getByText("30-day access")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /3 months/i }));

    const quarterly = screen.getByRole("button", { name: /3 months/i });
    expect(quarterly).toHaveAttribute("aria-pressed", "true");
    expect(monthly).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("90-day access")).toBeInTheDocument();
    expect(screen.getByText("Save ₦500 compared with three 1-month plans")).toBeInTheDocument();

    const cta = screen.getByRole("link", { name: /get 3 months jupeb access for ₦2,500/i });
    expect(cta).toHaveAttribute("target", "_blank");
    expect(cta.getAttribute("href")).toContain(encodeURIComponent("Programme: JUPEB"));
    expect(cta.getAttribute("href")).toContain(encodeURIComponent("Plan: 3 Months (90 days)"));
    expect(cta.getAttribute("href")).toContain(encodeURIComponent("Price: ₦2,500"));
  });

  it("creates programme-specific WhatsApp requests for the JAMB workspace", () => {
    render(<SubscriptionPlans programId="jamb" />);

    const cta = screen.getByRole("link", { name: /get 1 month jamb \/ utme access for ₦1,000/i });
    expect(cta.getAttribute("href")).toContain("https://wa.me/2348124504552");
    expect(cta.getAttribute("href")).toContain(encodeURIComponent("Programme: JAMB / UTME"));
  });

  it("supports the compact activation-screen layout without hiding plan details", () => {
    render(<SubscriptionPlans programId="jamb" compact />);

    expect(screen.getByRole("region", { name: "JAMB / UTME subscription plans" })).toBeInTheDocument();
    expect(screen.getByText("Quizzes and CBT practice")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /3 months/i })).toBeInTheDocument();
  });
});
