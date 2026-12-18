import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Question } from "@/types/question";
import { buildJupebQuizSnapshot } from "@/lib/shared-quiz";

const createMock = vi.fn();
const shareMock = vi.fn();

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "00000000-0000-4000-8000-000000000001", email: "ada@example.com" },
  }),
}));

vi.mock("@/hooks/useFriends", () => ({
  useFriends: () => ({ friends: [], loading: false }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {},
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock("@/lib/shared-quiz", async () => {
  const actual = await vi.importActual<typeof import("@/lib/shared-quiz")>("@/lib/shared-quiz");
  return {
    ...actual,
    createSharedQuiz: (...args: unknown[]) => createMock(...args),
    buildSharedQuizUrl: () => "https://example.com/shared-quiz/token",
  };
});

import { ShareQuizDialog } from "./ShareQuizDialog";
import type { SharedQuizSnapshot } from "@/lib/shared-quiz";

const owner = { id: "00000000-0000-4000-8000-000000000001", displayName: "Ada", avatarUrl: null };

function question(overrides: Partial<Question> = {}): Question {
  return {
    id: "q1",
    subject: "physics",
    year: 2024,
    type: "mcq",
    question: "What is force?",
    options: [
      { label: "A", text: "Push or pull" },
      { label: "B", text: "Colour" },
      { label: "C", text: "Sound" },
      { label: "D", text: "Heat" },
    ],
    correctAnswer: "A",
    explanation: "Newton's definition.",
    ...overrides,
  };
}

function snapshot(): SharedQuizSnapshot {
  return buildJupebQuizSnapshot({
    title: "Forces",
    questions: [
      question({ id: "q1" }),
      question({ id: "q2", question: "Unit of force?", correctAnswer: "B" }),
      question({ id: "q3", question: "Which law?", correctAnswer: "C" }),
    ],
    durationMinutes: 30,
    owner,
  });
}

describe("ShareQuizDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: shareMock,
    });
    shareMock.mockResolvedValue(undefined);
    createMock.mockImplementation(async (snapshotArg: SharedQuizSnapshot) => ({
      id: "quiz-1",
      share_token: "a".repeat(64),
      owner_id: owner.id,
      exam_program_id: "jupeb",
      subject: snapshotArg.subject,
      subject_label: snapshotArg.subjectLabel,
      title: snapshotArg.title,
      duration_minutes: snapshotArg.durationMinutes,
      question_count: snapshotArg.questions.length,
      created_at: "2026-12-18T10:00:00.000Z",
      is_closed: false,
      closed_at: null,
      archived_at: null,
      owner: snapshotArg.owner,
    }));
  });

  it("keeps the title, timer and question subset before sharing", async () => {
    render(<ShareQuizDialog open snapshot={snapshot()} onClose={vi.fn()} programPath="/" />);

    expect(await screen.findByLabelText("Exam title")).toHaveValue("Forces");
    expect(screen.getByLabelText(/Time limit \(minutes\)/)).toHaveValue(30);
    expect(screen.getByRole("button", { name: /3\/3 included/i })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Exam title"), { target: { value: "Custom exam" } });
    fireEvent.click(screen.getByRole("button", { name: "15m" }));
    fireEvent.click(screen.getByRole("button", { name: /3\/3 included/i }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Q2/ }));
    expect(screen.getByRole("button", { name: /2\/3 included/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /share outside rutex/i }));

    await waitFor(() => {
      expect(createMock).toHaveBeenCalledTimes(1);
    });
    const configured = createMock.mock.calls[0][0] as SharedQuizSnapshot;
    expect(configured.title).toBe("Custom exam");
    expect(configured.durationMinutes).toBe(15);
    expect(configured.questions.map((item) => item.id)).toEqual(["q1", "q3"]);
    expect(configured.questions.map((item) => item.sequence)).toEqual([1, 2]);
    expect(screen.getByLabelText("Exam title")).toBeDisabled();
  });

  it("blocks sharing while the exam setup is invalid", async () => {
    render(<ShareQuizDialog open snapshot={snapshot()} onClose={vi.fn()} programPath="/" />);

    expect(await screen.findByLabelText("Exam title")).toHaveValue("Forces");
    fireEvent.change(screen.getByLabelText("Exam title"), { target: { value: "" } });
    expect(screen.getByRole("button", { name: /share outside rutex/i })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /3\/3 included/i }));
    fireEvent.click(screen.getByRole("button", { name: /clear/i }));
    expect(screen.getByRole("button", { name: /share outside rutex/i })).toBeDisabled();
    expect(screen.getByText("Keep at least one question.")).toBeInTheDocument();
  });

  it("shares a pre-built CBT without creating it again or unlocking the setup", async () => {
    const existingQuiz = {
      id: "quiz-custom-1",
      share_token: "b".repeat(64),
      owner_id: owner.id,
      exam_program_id: "jupeb" as const,
      subject: "physics",
      subject_label: "Physics",
      title: "Physics · 2023 CBT Practice",
      duration_minutes: 45,
      question_count: 20,
      created_at: "2026-12-18T10:00:00.000Z",
      is_closed: false,
      closed_at: null,
      archived_at: null,
      owner,
    };

    render(
      <ShareQuizDialog open existingQuiz={existingQuiz} onClose={vi.fn()} programPath="/" />,
    );

    expect(await screen.findByText("Physics · 2023 CBT Practice")).toBeInTheDocument();
    expect(screen.queryByLabelText("Exam title")).not.toBeInTheDocument();
    expect(screen.getByText(/title, timer and questions are locked/i)).toBeInTheDocument();
    expect(screen.getByText("20")).toBeInTheDocument();
    expect(screen.getByText("45 min")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /share outside rutex/i }));

    await waitFor(() => {
      expect(shareMock).toHaveBeenCalledTimes(1);
    });
    expect(createMock).not.toHaveBeenCalled();
    const shared = shareMock.mock.calls[0][0] as { title: string; text: string; url: string };
    expect(shared.title).toBe("Physics · 2023 CBT Practice");
    expect(shared.text).toContain("20 questions");
    expect(shared.text).toContain("45 minute timer");
    expect(shared.url).toContain("/shared-quiz/token");
    expect(await screen.findByText(/https:\/\/example\.com\/shared-quiz\/token/)).toBeInTheDocument();
  });
});
