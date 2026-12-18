import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: invokeMock } },
}));

import { createCustomSharedQuiz } from "./shared-quiz";

const quizMeta = {
  id: "quiz-custom-1",
  share_token: "a".repeat(64),
  owner_id: "owner-1",
  exam_program_id: "jupeb" as const,
  subject: "physics",
  subject_label: "Physics",
  title: "Physics · 2023 CBT Practice",
  duration_minutes: 45,
  question_count: 15,
  created_at: "2026-12-18T10:00:00.000Z",
  is_closed: false,
  closed_at: null,
  archived_at: null,
  owner: { id: "owner-1", displayName: "Ada", avatarUrl: null },
};

describe("createCustomSharedQuiz", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("asks the server to build a filtered custom CBT snapshot", async () => {
    invokeMock.mockResolvedValue({ data: { quiz: quizMeta }, error: null });

    const quiz = await createCustomSharedQuiz({
      examProgramId: "jupeb",
      subjects: ["physics"],
      years: [2023],
      questionCount: 15,
      durationMinutes: 45,
      title: "  Physics · 2023 CBT Practice  ",
    });

    expect(quiz).toEqual(quizMeta);
    expect(invokeMock).toHaveBeenCalledWith("shared-quizzes", {
      body: {
        action: "create-custom",
        exam_program_id: "jupeb",
        subjects: ["physics"],
        years: [2023],
        question_count: 15,
        duration_minutes: 45,
        title: "Physics · 2023 CBT Practice",
      },
    });
  });

  it("sends empty subject/year filters for mixed papers and omits blank titles", async () => {
    invokeMock.mockResolvedValue({ data: { quiz: { ...quizMeta, subject: "mixed" } }, error: null });

    await createCustomSharedQuiz({
      examProgramId: "jamb",
      subjects: [],
      years: [],
      questionCount: 20,
      durationMinutes: null,
      title: "   ",
    });

    expect(invokeMock).toHaveBeenCalledWith("shared-quizzes", {
      body: {
        action: "create-custom",
        exam_program_id: "jamb",
        subjects: [],
        years: [],
        question_count: 20,
        duration_minutes: null,
      },
    });
  });

  it("surfaces the server's availability message from an error response", async () => {
    const message = "Only 4 reviewed JAMB questions match this setup.";
    invokeMock.mockResolvedValue({
      data: null,
      error: {
        message: "Edge Function returned a non-2xx status code",
        context: { json: async () => ({ error: message }) },
      },
    });

    await expect(
      createCustomSharedQuiz({
        examProgramId: "jamb",
        subjects: ["physics"],
        years: [2023],
        questionCount: 20,
        durationMinutes: 30,
      }),
    ).rejects.toThrow(message);
  });
});
