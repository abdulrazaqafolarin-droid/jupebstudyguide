import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { StudyQuestion } from "@/types/study-questions";
import type { SharedQuizMeta } from "@/lib/shared-quiz";

const { navigateMock, createCustomMock, state, toastSuccess, toastError } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  createCustomMock: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  state: {
    isJambWorkspace: false,
    bank: [] as StudyQuestion[],
    ready: true,
    dataError: null as string | null,
  },
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return {
    ...actual,
    useNavigate: () => navigateMock,
  };
});

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "owner-1" } }),
}));

vi.mock("@/contexts/ExamProgramContext", () => ({
  useExamProgram: () => ({ isJambWorkspace: state.isJambWorkspace }),
}));

vi.mock("@/data/study-questions", () => ({
  initDataLayer: vi.fn(),
  refreshData: vi.fn(async () => undefined),
  isDataReady: () => state.ready,
  getDataError: () => state.dataError,
  useQuestions: () => state.bank,
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccess,
    error: toastError,
    info: vi.fn(),
  },
}));

vi.mock("@/components/share/ShareQuizDialog", () => ({
  ShareQuizDialog: (props: {
    open: boolean;
    existingQuiz?: { title: string } | null;
  }) =>
    props.open ? (
      <div role="dialog">share-dialog:{props.existingQuiz?.title}</div>
    ) : null,
}));

vi.mock("@/lib/shared-quiz", async () => {
  const actual = await vi.importActual<typeof import("@/lib/shared-quiz")>("@/lib/shared-quiz");
  return {
    ...actual,
    createCustomSharedQuiz: (...args: unknown[]) => createCustomMock(...args),
  };
});

import CreateSharedCbtPage from "./CreateSharedCbtPage";

function studyQuestion(overrides: Partial<StudyQuestion> = {}): StudyQuestion {
  return {
    id: "q1",
    subject: "physics",
    year: 2023,
    category: "objective",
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

function bank(): StudyQuestion[] {
  const rows: StudyQuestion[] = [];
  for (let index = 0; index < 6; index += 1) {
    rows.push(studyQuestion({ id: `phy-2023-${index}`, subject: "physics", year: 2023 }));
  }
  for (let index = 0; index < 3; index += 1) {
    rows.push(studyQuestion({ id: `chem-2023-${index}`, subject: "chemistry", year: 2023 }));
  }
  for (let index = 0; index < 2; index += 1) {
    rows.push(studyQuestion({ id: `phy-2024-${index}`, subject: "physics", year: 2024 }));
  }
  // Not gradable: missing a valid answer key.
  rows.push(studyQuestion({ id: "bad-key", subject: "physics", year: 2023, correctAnswer: "" }));
  // Not objective: theory rows must never enter an objective paper.
  rows.push(studyQuestion({ id: "theory-1", subject: "physics", year: 2023, category: "theory" }));
  return rows;
}

function quizMeta(overrides: Partial<SharedQuizMeta> = {}): SharedQuizMeta {
  return {
    id: "quiz-custom-1",
    share_token: "a".repeat(64),
    owner_id: "owner-1",
    exam_program_id: "jupeb",
    subject: "physics",
    subject_label: "Physics",
    title: "Physics · 2023 CBT Practice",
    duration_minutes: 30,
    question_count: 6,
    created_at: "2026-12-18T10:00:00.000Z",
    is_closed: false,
    closed_at: null,
    archived_at: null,
    owner: { id: "owner-1", displayName: "Ada", avatarUrl: null },
    ...overrides,
  };
}

describe("CreateSharedCbtPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.isJambWorkspace = false;
    state.bank = bank();
    state.ready = true;
    state.dataError = null;
    createCustomMock.mockResolvedValue(quizMeta());
  });

  it("creates a JUPEB CBT from chosen subjects and a direct past-question year", async () => {
    render(<CreateSharedCbtPage />);

    expect(screen.getByText("11 matching gradable questions")).toBeInTheDocument();
    expect(screen.getByLabelText("Exam title")).toHaveValue("Mixed subjects CBT Practice");

    fireEvent.click(screen.getByRole("button", { name: /^physics$/i }));
    expect(screen.getByText("8 matching gradable questions")).toBeInTheDocument();
    expect(screen.getByLabelText("Exam title")).toHaveValue("Physics CBT Practice");

    fireEvent.click(screen.getByRole("button", { name: /^2023,/ }));
    expect(screen.getByText("6 matching gradable questions")).toBeInTheDocument();
    expect(screen.getByLabelText("Exam title")).toHaveValue("Physics · 2023 CBT Practice");
    expect(screen.getByRole("button", { name: "All (6)" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: /create cbt & share/i }));

    await waitFor(() => {
      expect(createCustomMock).toHaveBeenCalledTimes(1);
    });
    expect(createCustomMock).toHaveBeenCalledWith({
      examProgramId: "jupeb",
      subjects: ["physics"],
      years: [2023],
      questionCount: 6,
      durationMinutes: 30,
      title: "Physics · 2023 CBT Practice",
    });

    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "share-dialog:Physics · 2023 CBT Practice",
    );
    expect(toastSuccess).toHaveBeenCalledWith("CBT created — choose how to share it");
  });

  it("lets a JAMB user set up a mixed-subject CBT and pick from reviewed questions", { timeout: 15000 }, async () => {
    state.isJambWorkspace = true;
    state.bank = [];
    createCustomMock.mockResolvedValue(
      quizMeta({
        exam_program_id: "jamb",
        subject: "use_of_english",
        subject_label: "Use of English",
        title: "Use of English · 2023 CBT Practice",
        duration_minutes: 45,
        question_count: 20,
      }),
    );

    render(<CreateSharedCbtPage />);

    expect(screen.getByText(/JAMB questions are chosen from independently reviewed/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "1978" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2026" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^use of english$/i }));
    fireEvent.click(screen.getByRole("button", { name: "2023" }));
    fireEvent.click(screen.getByRole("button", { name: "45m" }));
    fireEvent.click(screen.getByRole("button", { name: "20" }));
    expect(screen.getByLabelText("Exam title")).toHaveValue("Use of English · 2023 CBT Practice");

    fireEvent.click(screen.getByRole("button", { name: /create cbt & share/i }));

    await waitFor(() => {
      expect(createCustomMock).toHaveBeenCalledWith({
        examProgramId: "jamb",
        subjects: ["use_of_english"],
        years: [2023],
        questionCount: 20,
        durationMinutes: 45,
        title: "Use of English · 2023 CBT Practice",
      });
    });
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "share-dialog:Use of English · 2023 CBT Practice",
    );
  });

  it("keeps the form open and shows the server's availability message when creation fails", async () => {
    const message = "Only 6 gradable JUPEB questions match this setup. Lower the question count or widen the subject/year filters.";
    createCustomMock.mockRejectedValue(new Error(message));

    render(<CreateSharedCbtPage />);
    fireEvent.click(screen.getByRole("button", { name: /^physics$/i }));
    fireEvent.click(screen.getByRole("button", { name: /create cbt & share/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(toastError).toHaveBeenCalledWith(message);
    expect(createCustomMock).toHaveBeenCalledTimes(1);
  });
});
