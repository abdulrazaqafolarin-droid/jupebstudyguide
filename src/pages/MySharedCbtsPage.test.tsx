import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const { navigateMock, listMock, writeClipboardText } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  listMock: vi.fn(),
  writeClipboardText: vi.fn(async (_value: string) => true),
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return {
    ...actual,
    useNavigate: () => navigateMock,
  };
});

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "owner" } }),
}));

vi.mock("@/contexts/ExamProgramContext", () => ({
  useExamProgram: () => ({ isJambWorkspace: false }),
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
    listMySharedQuizzes: () => listMock(),
  };
});

import MySharedCbtsPage from "./MySharedCbtsPage";
import type { SharedQuizListItem } from "@/lib/shared-quiz";

function quizItem(overrides: Partial<SharedQuizListItem> = {}): SharedQuizListItem {
  return {
    quiz: {
      id: "quiz-1",
      share_token: "a".repeat(64),
      owner_id: "owner",
      exam_program_id: "jupeb",
      subject: "physics",
      subject_label: "Physics",
      title: "Forces Final",
      duration_minutes: 15,
      question_count: 10,
      created_at: "2026-12-18T10:00:00.000Z",
      is_closed: false,
      closed_at: null,
      archived_at: null,
      owner: { id: "owner", displayName: "Ada", avatarUrl: null },
    },
    summary: {
      total_attempts: 2,
      submitted: 1,
      in_progress: 1,
      average_score: 60,
      highest_score: 80,
    },
    last_activity_at: "2026-12-18T11:00:00.000Z",
    ...overrides,
  };
}

describe("MySharedCbtsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    writeClipboardText.mockResolvedValue(true);
    listMock.mockResolvedValue([quizItem()]);
  });

  it("lists shared CBTs, opens the dashboard and copies the current link", async () => {
    render(<MySharedCbtsPage />);

    expect(await screen.findByText("Forces Final")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Open 1/i })).toBeInTheDocument();
    expect(screen.getByText("1 writing now")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /view dashboard/i }));
    expect(navigateMock).toHaveBeenCalledWith(`/shared-quiz/${"a".repeat(64)}`);

    fireEvent.click(screen.getByRole("button", { name: /copy link/i }));
    await waitFor(() => {
      expect(writeClipboardText).toHaveBeenCalledWith(expect.stringContaining("/shared-quiz/"));
    });
  });

  it("shows an empty state and filters/searches existing rows", async () => {
    listMock.mockResolvedValue([
      quizItem(),
      quizItem({
        quiz: {
          ...quizItem().quiz,
          id: "quiz-2",
          share_token: "b".repeat(64),
          title: "Thermodynamics",
          is_closed: true,
          closed_at: "2026-12-18T09:00:00.000Z",
        },
      }),
    ]);

    render(<MySharedCbtsPage />);
    expect(await screen.findByText("Forces Final")).toBeInTheDocument();
    expect(screen.getByText("Thermodynamics")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /closed/i }));
    expect(screen.queryByText("Forces Final")).not.toBeInTheDocument();
    expect(screen.getByText("Thermodynamics")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /all/i }));
    fireEvent.change(screen.getByLabelText("Search shared CBTs"), { target: { value: "forces" } });
    await waitFor(() => {
      expect(screen.getByText("Forces Final")).toBeInTheDocument();
      expect(screen.queryByText("Thermodynamics")).not.toBeInTheDocument();
    });
  });

  it("shows the empty state when nothing has been shared", async () => {
    listMock.mockResolvedValue([]);
    render(<MySharedCbtsPage />);
    expect(await screen.findByText("No shared CBTs yet")).toBeInTheDocument();
  });
});
