import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import type { Question } from "@/types/question";

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "review-user" }, loading: false }),
}));

vi.mock("./Flashcard", () => ({
  Flashcard: ({
    question,
    onAnswer,
  }: {
    question: Question;
    onAnswer: (quality: number) => void;
  }) => (
    <div>
      <p>{question.question}</p>
      <button type="button" onClick={() => onAnswer(1)}>
        did not know
      </button>
      <button type="button" onClick={() => onAnswer(5)}>
        knew it
      </button>
    </div>
  ),
}));

import { DueReview } from "./DueReview";

const STORAGE_KEY = "u:review-user:study-progress";
const DAY = 86_400_000;

function question(id: string, text: string, subject: Question["subject"] = "physics"): Question {
  return {
    id,
    subject,
    year: 2024,
    type: "mcq",
    topic: "Revision",
    question: text,
    options: [
      { label: "A", text: "One" },
      { label: "B", text: "Two" },
    ],
    correctAnswer: "A",
    explanation: "Because.",
  };
}

function storedProgress(id: string, nextReview: number) {
  return {
    questionId: id,
    lastReviewed: new Date(nextReview - DAY).toISOString(),
    nextReview: new Date(nextReview).toISOString(),
    repetitions: 1,
    easeFactor: 2.5,
    interval: 1,
    isLearned: false,
  };
}

describe("DueReview", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("starts with only scheduled, overdue questions and ignores new material", async () => {
    const now = Date.now();
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        due: storedProgress("due", now - DAY),
        later: storedProgress("later", now + DAY),
      }),
    );

    render(
      <DueReview
        questions={[
          question("due", "Due question"),
          question("later", "Future question"),
          question("new", "New question", "chemistry"),
        ]}
        onBack={() => {}}
      />,
    );

    expect(await screen.findByText("Due question")).toBeInTheDocument();
    expect(screen.queryByText("Future question")).not.toBeInTheDocument();
    expect(screen.queryByText("New question")).not.toBeInTheDocument();
    expect(screen.getByText("1 / 1")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  });

  it("explains new work when nothing is due", async () => {
    render(
      <DueReview
        questions={[question("a", "Alpha"), question("b", "Beta")]}
        onBack={() => {}}
      />,
    );

    expect(await screen.findByText("Nothing due right now")).toBeInTheDocument();
    expect(screen.getByText(/2 questions are still new/i)).toBeInTheDocument();
  });

  it("rebuilds the deck when the question bank arrives after the schedules", async () => {
    const now = Date.now();
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ due: storedProgress("due", now - DAY) }),
    );

    const { rerender } = render(<DueReview questions={[]} onBack={() => {}} />);

    expect(await screen.findByText("Nothing due right now")).toBeInTheDocument();

    rerender(<DueReview questions={[question("due", "Due question")]} onBack={() => {}} />);

    expect(await screen.findByText("Due question")).toBeInTheDocument();
  });

  it("records a successful review and completes the session", async () => {
    const now = Date.now();
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ due: storedProgress("due", now - DAY) }),
    );

    render(
      <DueReview questions={[question("due", "Due question")]} onBack={() => {}} />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "knew it" }));

    expect(await screen.findByText("All caught up")).toBeInTheDocument();
    expect(screen.getByText(/You recalled 1 of 1 card/i)).toBeInTheDocument();

    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    expect(new Date(stored.due.nextReview).getTime()).toBeGreaterThan(now + DAY / 2);
  });

  it("offers missed cards again in the same session", async () => {
    const now = Date.now();
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ due: storedProgress("due", now - DAY) }),
    );

    render(
      <DueReview questions={[question("due", "Due question")]} onBack={() => {}} />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "did not know" }));

    expect(await screen.findByText("Review round complete")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /review 1 missed/i }));

    expect(screen.getByText("Due question")).toBeInTheDocument();
    expect(screen.getByText("1 / 1")).toBeInTheDocument();
  });
});
