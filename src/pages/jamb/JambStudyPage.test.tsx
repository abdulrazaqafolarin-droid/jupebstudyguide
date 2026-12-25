import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import JambStudyPage from "./JambStudyPage";
import { searchJambQuestions } from "@/lib/jamb-question-service";

const questions = [
  {
    id: "q-due",
    subject: "physics",
    year: 2023,
    category: "objective",
    question: "Which quantity is a vector?",
    options: [
      { label: "A", text: "Speed" },
      { label: "B", text: "Velocity" },
    ],
    sortOrder: 1,
    imageUrls: [],
  },
  {
    id: "q-later",
    subject: "physics",
    year: 2022,
    category: "objective",
    question: "What is the SI unit of force?",
    options: [
      { label: "A", text: "Joule" },
      { label: "B", text: "Newton" },
    ],
    sortOrder: 2,
    imageUrls: [],
  },
] as const;

vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useSearchParams: () => [new URLSearchParams("mode=review&subject=physics")],
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: vi.fn() } },
}));

vi.mock("@/components/WorkspacePageHeader", () => ({
  WorkspacePageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

vi.mock("@/components/QuestionImage", () => ({ QuestionImage: () => null }));
vi.mock("@/components/QuestionMath", () => ({
  QuestionMath: ({ content }: { content: string }) => <span>{content}</span>,
}));
vi.mock("@/components/ExplanationImages", () => ({ ExplanationImages: () => null }));
vi.mock("@/components/StudyFlashcardSurface", () => ({
  StudyFlashcardSurface: ({ children }: { children?: import("react").ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("@/components/AITutor", () => ({ AITutor: () => null }));
vi.mock("@/components/SelectableSubjectCard", () => ({ SelectableSubjectCard: () => null }));
vi.mock("@/components/subjects/SubjectStreamFilter", () => ({
  SubjectStreamFilter: () => null,
}));

vi.mock("@/hooks/useJambBookmarks", () => ({
  useJambBookmarks: () => ({ bookmarks: [], toggle: vi.fn(), isReady: true }),
}));

vi.mock("@/hooks/useJambPracticeProgress", () => ({
  useJambPracticeProgress: () => ({
    savedAnswers: {},
    saveAnswer: vi.fn(),
    recordAnswerFeedback: vi.fn(),
  }),
}));

vi.mock("@/hooks/useJambReviewProgress", () => ({
  useJambReviewProgress: () => ({
    rateQuestion: vi.fn(),
    dueQuestionIds: (ids: string[]) => ids.filter((id) => id === "q-due"),
    getStats: () => ({ total: 2, studied: 1, mastered: 0, due: 1 }),
    isReady: true,
    reset: vi.fn(),
  }),
}));

vi.mock("@/hooks/useSubjectStream", () => ({
  useSubjectStream: () => ({ stream: "all", setStream: vi.fn() }),
}));

vi.mock("@/lib/jamb-question-service", () => ({
  JambSchemaUnavailableError: class extends Error {},
  getJambSubjectSummaries: vi.fn(async () => [
    { subject: "physics", count: 2, years: [2022, 2023] },
  ]),
  getJambQuestionYearSummaries: vi.fn(async () => ({
    years: [2022, 2023],
    counts: { 2022: 1, 2023: 1 },
  })),
  searchJambQuestions: vi.fn(async () => ({ questions, count: questions.length })),
}));

describe("JambStudyPage mastery deep links", () => {
  it("opens the full subject bank straight into due-question review mode", async () => {
    localStorage.clear();
    vi.clearAllMocks();
    render(<JambStudyPage />);

    expect(await screen.findByText("Which quantity is a vector?")).toBeInTheDocument();
    expect(searchJambQuestions).toHaveBeenCalledWith({
      subject: "physics",
      year: null,
      offset: 0,
      limit: 30,
    });
    expect(screen.queryByText("Choose a year")).toBeNull();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Review Due/ })).toHaveClass("bg-primary");
    });
    expect(screen.queryByText("What is the SI unit of force?")).toBeNull();
    expect(screen.getByRole("button", { name: /Learn All/ })).not.toHaveClass("bg-primary");
  });
});
