import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SharedQuizResultsPanel } from "./SharedQuizResultsPanel";
import {
  getSharedQuizAttemptReview,
  getSharedQuizResults,
  resetSharedQuizAttempt,
  type SharedQuizAttemptReviewPayload,
  type SharedQuizResultsPayload,
} from "@/lib/shared-quiz";

const writeClipboardText = vi.hoisted(() => vi.fn(async (_value: string) => true));

vi.mock("@/components/UserAvatar", () => ({
  UserAvatar: () => <div aria-hidden="true" />,
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock("@/lib/clipboard", () => ({
  writeClipboardText,
}));

vi.mock("@/lib/shared-quiz", async () => {
  const actual = await vi.importActual<typeof import("@/lib/shared-quiz")>("@/lib/shared-quiz");
  return {
    ...actual,
    getSharedQuizResults: vi.fn(),
    resetSharedQuizAttempt: vi.fn(),
    getSharedQuizAttemptReview: vi.fn(),
  };
});

const mockedGet = vi.mocked(getSharedQuizResults);
const mockedReset = vi.mocked(resetSharedQuizAttempt);
const mockedAttemptReview = vi.mocked(getSharedQuizAttemptReview);

function attemptReview(): SharedQuizAttemptReviewPayload {
  return {
    attempt: payload().attempts[0],
    review: [
      {
        sequence: 1,
        id: "q1",
        prompt: "Which force is stronger?",
        options: [
          { label: "A", text: "Gravity" },
          { label: "B", text: "Friction" },
          { label: "C", text: "Tension" },
        ],
        imageUrl: null,
        imageUrls: [],
        imagePosition: null,
        topic: "Mechanics",
        year: 2024,
        sourceReference: null,
        selected_option: "A",
        correct_answer: "B",
        is_correct: false,
        explanation: "Friction is the stronger of the pair here.",
        explanation_images: [],
      },
      {
        sequence: 2,
        id: "q2",
        prompt: "Unit of force?",
        options: [
          { label: "A", text: "Newton" },
          { label: "B", text: "Joule" },
        ],
        imageUrl: null,
        imageUrls: [],
        imagePosition: null,
        topic: "Mechanics",
        year: 2024,
        sourceReference: null,
        selected_option: "A",
        correct_answer: "A",
        is_correct: true,
        explanation: null,
        explanation_images: [],
      },
    ],
    server_now: "2026-12-18T12:02:00.000Z",
  };
}

const quizId = "9d2a3b56-1234-4c5d-8e9f-000000000001";

function payload(): SharedQuizResultsPayload {
  return {
    quiz: {
      id: quizId,
      share_token: "a".repeat(64),
      owner_id: "owner",
      exam_program_id: "jupeb",
      subject: "physics",
      subject_label: "Physics",
      title: "Forces",
      duration_minutes: 15,
      question_count: 2,
      created_at: "2026-12-18T10:00:00.000Z",
      is_closed: false,
      closed_at: null,
      archived_at: null,
      owner: { id: "owner", displayName: "Ada", avatarUrl: null },
    },
    summary: {
      total_attempts: 2,
      submitted: 2,
      in_progress: 0,
      average_score: 60,
      highest_score: 80,
    },
    attempts: [
      {
        id: "att-1",
        attendee_id: "a",
        display_name: "Ada",
        avatar_url: null,
        status: "submitted",
        started_at: "2026-12-18T10:00:00.000Z",
        expires_at: null,
        submitted_at: "2026-12-18T10:05:00.000Z",
        answered_count: 2,
        total_questions: 2,
        score: 80,
        result: { score: 80, correct: 4, wrong: 1, ungraded: 0, total: 5, gradable: 5, answered: 5, time_spent_seconds: 300 },
      },
      {
        id: "att-2",
        attendee_id: "b",
        display_name: "Mosa",
        avatar_url: null,
        status: "expired",
        started_at: "2026-12-18T09:00:00.000Z",
        expires_at: "2026-12-18T09:15:00.000Z",
        submitted_at: "2026-12-18T09:15:00.000Z",
        answered_count: 1,
        total_questions: 2,
        score: 0,
        result: { score: 0, correct: 0, wrong: 1, ungraded: 1, total: 2, gradable: 2, answered: 1, time_spent_seconds: 900 },
      },
    ],
    question_stats: [
      {
        sequence: 1,
        id: "q1",
        prompt: "Which force is stronger?",
        topic: "Mechanics",
        year: 2024,
        correct_answer: "B",
        answered: 2,
        correct: 0,
        wrong: 2,
        accuracy: 0,
      },
      {
        sequence: 2,
        id: "q2",
        prompt: "Unit of force?",
        topic: "Mechanics",
        year: 2024,
        correct_answer: "A",
        answered: 1,
        correct: 1,
        wrong: 0,
        accuracy: 100,
      },
    ],
    server_now: "2026-12-18T12:00:00.000Z",
  };
}

describe("SharedQuizResultsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    writeClipboardText.mockResolvedValue(true);
    mockedGet.mockResolvedValue(payload());
    mockedReset.mockResolvedValue({
      reset: true,
      attempt_id: "att-1",
      quiz: payload().quiz,
      server_now: "2026-12-18T12:01:00.000Z",
    });
    mockedAttemptReview.mockResolvedValue(attemptReview());
  });

  it("renders summary, attendees and question insights", async () => {
    render(<SharedQuizResultsPanel quizId={quizId} />);
    expect((await screen.findAllByText("Ada")).length).toBeGreaterThan(0);
    expect(screen.getByText("2", { selector: ".text-xl" })).toBeInTheDocument();
    expect(screen.getByText("Average")).toBeInTheDocument();
    expect(screen.getAllByText("80%").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /question insights/i }));
    expect(await screen.findByText(/Which force is stronger/)).toBeInTheDocument();
    expect(screen.getAllByText(/Key:/).length).toBeGreaterThan(0);
  });

  it("sorts attendees by lowest score", async () => {
    render(<SharedQuizResultsPanel quizId={quizId} />);
    await screen.findAllByText("Ada");
    fireEvent.change(screen.getByLabelText("Sort attendees"), { target: { value: "lowest" } });
    await waitFor(() => {
      const resetButtons = screen
        .getAllByRole("button", { name: /reset .* attempt/i })
        .map((button) => button.getAttribute("aria-label"));
      expect(resetButtons).toEqual(["Reset Mosa's attempt", "Reset Ada's attempt"]);
    });
  });

  it("opens an attendee answer sheet with what they chose per question", async () => {
    render(<SharedQuizResultsPanel quizId={quizId} />);
    await screen.findAllByText("Ada");

    fireEvent.click(screen.getByRole("button", { name: /view ada's answers/i }));

    expect(await screen.findByText("Which force is stronger?")).toBeInTheDocument();
    expect(screen.getByText("Friction is the stronger of the pair here.")).toBeInTheDocument();
    expect(screen.getAllByText("Their answer").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Correct").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Wrong").length).toBeGreaterThan(0);
    expect(mockedAttemptReview).toHaveBeenCalledWith(
      expect.objectContaining({ attemptId: "att-1", quizId }),
    );

    fireEvent.click(screen.getByRole("button", { name: /missed 1/i }));
    expect(screen.queryByText("Unit of force?")).not.toBeInTheDocument();
    expect(screen.getByText("Which force is stronger?")).toBeInTheDocument();
  });

  it("copies a CSV and resets an attempt after confirmation", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<SharedQuizResultsPanel quizId={quizId} />);
    await screen.findAllByText("Ada");

    fireEvent.click(screen.getByRole("button", { name: /copy csv/i }));
    expect(await waitFor(() => expect(writeClipboardText).toHaveBeenCalledTimes(1))).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /reset Ada's attempt/i }));
    await waitFor(() => expect(mockedReset).toHaveBeenCalledWith({ attemptId: "att-1" }));
    await waitFor(() => expect(mockedGet).toHaveBeenCalledTimes(2));
    confirmSpy.mockRestore();
  });
});
