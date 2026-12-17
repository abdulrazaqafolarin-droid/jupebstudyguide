import { describe, expect, it } from "vitest";
import type { Question } from "@/types/question";
import { buildJambQuizSnapshot, buildJupebQuizSnapshot, normalizeSharedQuizToken, type JambSharedQuizSourceQuestion } from "./shared-quiz";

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

describe("shared quiz builders", () => {
  it("keeps only gradable objective questions and resequences them", () => {
    const snapshot = buildJupebQuizSnapshot({
      questions: [
        question(),
        question({ id: "q2", correctAnswer: "TBD" }),
        question({ id: "q3", type: "essay" }),
        question({ id: "q4", correctAnswer: "B" }),
      ],
      subject: "physics",
      durationMinutes: 15,
      owner,
    });
    expect(snapshot.examProgramId).toBe("jupeb");
    expect(snapshot.durationMinutes).toBe(15);
    expect(snapshot.questions.map((item) => item.id)).toEqual(["q1", "q4"]);
    expect(snapshot.questions.map((item) => item.sequence)).toEqual([1, 2]);
    expect(snapshot.questions[0].correctAnswer).toBe("A");
  });

  it("labels a mixed-subject quiz without forcing one subject", () => {
    const snapshot = buildJupebQuizSnapshot({
      questions: [
        question(),
        question({ id: "q2", subject: "chemistry", correctAnswer: "B" }),
      ],
      durationMinutes: null,
      owner,
    });
    expect(snapshot.subject).toBe("mixed");
    expect(snapshot.subjectLabel).toBe("Mixed subjects");
    expect(snapshot.durationMinutes).toBeNull();
  });

  it("builds a JAMB snapshot only from reviewed gradable items", () => {
    const source: JambSharedQuizSourceQuestion[] = [
      {
        sequence: 1,
        question_id: "j-1",
        question_snapshot: {
          question: "2 + 2 = ?",
          options: [
            { label: "A", text: "3" },
            { label: "B", text: "4" },
            { label: "C", text: "5" },
            { label: "D", text: "6" },
          ],
          year: 2023,
        },
        gradable: true,
        correct_answer: "B",
        explanation: "Basic addition.",
      },
      {
        sequence: 2,
        question_id: "j-2",
        question_snapshot: {
          question: "Unverified",
          options: [
            { label: "A", text: "1" },
            { label: "B", text: "2" },
            { label: "C", text: "3" },
            { label: "D", text: "4" },
          ],
        },
        gradable: false,
        correct_answer: null,
      },
    ];
    const snapshot = buildJambQuizSnapshot({
      questions: source,
      subject: "mathematics",
      durationMinutes: 10,
      owner,
    });
    expect(snapshot.examProgramId).toBe("jamb");
    expect(snapshot.subjectLabel).toBe("Mathematics");
    expect(snapshot.questions).toHaveLength(1);
    expect(snapshot.questions[0].correctAnswer).toBe("B");
    expect(snapshot.questions[0].year).toBe(2023);
  });

  it("normalizes tokens", () => {
    expect(normalizeSharedQuizToken(` ${"A".repeat(64)} `)).toBe("a".repeat(64));
    expect(normalizeSharedQuizToken("short")).toBeNull();
  });
});
