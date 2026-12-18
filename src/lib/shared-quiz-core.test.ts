import { describe, expect, it } from "vitest";
import {
  buildCanonicalSharedQuiz,
  buildQuestionStats,
  gradeExpiredSharedQuiz,
  gradeSharedQuiz,
  sanitizePublicQuestions,
} from "../../supabase/functions/_shared/shared-quiz-core";

const owner = { id: "00000000-0000-4000-8000-000000000001", displayName: "Ada", avatarUrl: null };

function rawSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    examProgramId: "jupeb",
    subject: "physics",
    subjectLabel: "Physics",
    title: "Forces",
    durationMinutes: 20,
    questions: [
      {
        id: "q1",
        prompt: "What is force?",
        options: [
          { label: "A", text: "Push or pull" },
          { label: "B", text: "Colour" },
          { label: "C", text: "Sound" },
          { label: "D", text: "Heat" },
        ],
        correctAnswer: "A",
        explanation: "Newton's definition.",
      },
      {
        id: "q2",
        prompt: "Unit of force?",
        options: [
          { label: "A", text: "Joule" },
          { label: "B", text: "Newton" },
          { label: "C", text: "Watt" },
          { label: "D", text: "Pascal" },
        ],
        correctAnswer: "B",
      },
    ],
    ...overrides,
  };
}

describe("shared quiz core", () => {
  it("builds a canonical server-owned snapshot", () => {
    const snapshot = buildCanonicalSharedQuiz(rawSnapshot(), owner);
    expect(snapshot.version).toBe(1);
    expect(snapshot.owner).toEqual(owner);
    expect(snapshot.questions).toHaveLength(2);
    expect(snapshot.questions[0].sequence).toBe(1);
    expect(snapshot.questions[1].correctAnswer).toBe("B");
  });

  it("rejects an invalid answer key", () => {
    expect(() =>
      buildCanonicalSharedQuiz(
        rawSnapshot({
          questions: [
            {
              prompt: "Invalid",
              options: [
                { label: "A", text: "1" },
                { label: "B", text: "2" },
                { label: "C", text: "3" },
                { label: "D", text: "4" },
              ],
              correctAnswer: "Z",
            },
          ],
        }),
        owner,
      ),
    ).toThrow(/valid answer key/i);
  });

  it("sanitizes public questions by removing keys and explanations", () => {
    const snapshot = buildCanonicalSharedQuiz(rawSnapshot(), owner);
    const publicQuestions = sanitizePublicQuestions(snapshot);
    expect(publicQuestions[0]).not.toHaveProperty("correctAnswer");
    expect(publicQuestions[0]).not.toHaveProperty("explanation");
    expect(publicQuestions[0].prompt).toBe("What is force?");
  });

  it("grades only valid answers and produces review data", () => {
    const snapshot = buildCanonicalSharedQuiz(rawSnapshot(), owner);
    const { result, review } = gradeSharedQuiz(snapshot, { 1: "A", 2: "C" }, 65.4);
    expect(result.score).toBe(50);
    expect(result.correct).toBe(1);
    expect(result.wrong).toBe(1);
    expect(result.answered).toBe(2);
    expect(result.time_spent_seconds).toBe(65);
    expect(review[0].is_correct).toBe(true);
    expect(review[1].selected_option).toBe("C");
    expect(review[1].correct_answer).toBe("B");
  });

  it("drops invalid answer-map entries instead of failing", () => {
    const snapshot = buildCanonicalSharedQuiz(rawSnapshot(), owner);
    const { result } = gradeSharedQuiz(snapshot, { 1: "Z", 99: "A" } as Record<string, string>, 10);
    expect(result.score).toBe(0);
    expect(result.answered).toBe(0);
  });
});

describe("shared quiz controls core", () => {
  it("grades an expired attempt at expiry time and caps the clock", () => {
    const snapshot = buildCanonicalSharedQuiz(rawSnapshot(), owner);
    const startedAtMs = 1_000_000;
    const expiresAtMs = 3_000_000;
    const { result, submittedAt } = gradeExpiredSharedQuiz(
      snapshot,
      { 1: "A", 2: "C" },
      startedAtMs,
      expiresAtMs,
      999_000_000,
    );
    expect(result.score).toBe(50);
    expect(result.answered).toBe(2);
    expect(result.time_spent_seconds).toBe(2000);
    expect(submittedAt).toBe(new Date(expiresAtMs).toISOString());
  });

  it("builds per-question accuracy across completed attempts only", () => {
    const snapshot = buildCanonicalSharedQuiz(rawSnapshot(), owner);
    const stats = buildQuestionStats(snapshot, [
      { status: "submitted", answers: { 1: "A", 2: "B" } },
      { status: "expired", answers: { 1: "B", 2: "C" } },
      { status: "in_progress", answers: { 1: "A" } },
    ]);
    expect(stats[0]).toMatchObject({ sequence: 1, answered: 2, correct: 1, wrong: 1, accuracy: 50 });
    expect(stats[1]).toMatchObject({ sequence: 2, answered: 2, correct: 1, wrong: 1, accuracy: 50 });
    expect(stats[0].correct_answer).toBe("A");
  });

  it("keeps ungraded-question stats null instead of zero", () => {
    const snapshot = buildCanonicalSharedQuiz(rawSnapshot(), owner);
    const stats = buildQuestionStats(snapshot, [
      { status: "submitted", answers: { 1: "A" } },
    ]);
    expect(stats[1].accuracy).toBeNull();
    expect(stats[1].answered).toBe(0);
  });
});
