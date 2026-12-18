import { describe, expect, it } from "vitest";
import type { Question } from "@/types/question";
import { buildJambQuizSnapshot, buildJupebQuizSnapshot, buildSharedQuizResultsCsv, configureSharedQuizSnapshot, formatSharedQuizTimeLimit, normalizeSharedQuizToken, type JambSharedQuizSourceQuestion } from "./shared-quiz";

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

describe("shared quiz setup and results CSV", () => {
  const snapshot = buildJupebQuizSnapshot({
    questions: [
      question({ id: "q1", subject: "physics" }),
      question({ id: "q2", subject: "chemistry", correctAnswer: "B" }),
      question({ id: "q3", subject: "physics", correctAnswer: "C" }),
    ],
    durationMinutes: 30,
    owner,
  });

  it("applies title, timer and question subset without touching other metadata", () => {
    const configured = configureSharedQuizSnapshot(snapshot, {
      title: "  Physics intake  ",
      durationMinutes: 45,
      selectedSequences: [1, 3],
    });
    expect(configured.title).toBe("Physics intake");
    expect(configured.durationMinutes).toBe(45);
    expect(configured.questions.map((item) => item.id)).toEqual(["q1", "q3"]);
    expect(configured.questions.map((item) => item.sequence)).toEqual([1, 2]);
  });

  it("falls back to no timer for invalid durations", () => {
    expect(configureSharedQuizSnapshot(snapshot, { durationMinutes: 0 }).durationMinutes).toBeNull();
    expect(configureSharedQuizSnapshot(snapshot, { durationMinutes: 241 }).durationMinutes).toBeNull();
    expect(configureSharedQuizSnapshot(snapshot, { durationMinutes: 90 }).durationMinutes).toBe(90);
  });

  it("builds an escaped CSV with completed and time-up statuses", () => {
    const csv = buildSharedQuizResultsCsv({
      attempts: [
        {
          id: "a1",
          attendee_id: "00000000-0000-4000-8000-000000000002",
          display_name: 'Ada, "The Grad"',
          avatar_url: null,
          status: "submitted",
          started_at: "2026-12-18T10:00:00.000Z",
          expires_at: null,
          submitted_at: "2026-12-18T10:01:00.000Z",
          answered_count: 2,
          total_questions: 2,
          score: 50,
          result: { score: 50, correct: 1, wrong: 1, ungraded: 0, total: 2, gradable: 2, answered: 2, time_spent_seconds: 60 },
        },
        {
          id: "a2",
          attendee_id: "00000000-0000-4000-8000-000000000003",
          display_name: "Mosa",
          avatar_url: null,
          status: "expired",
          started_at: "2026-12-18T10:00:00.000Z",
          expires_at: "2026-12-18T10:05:00.000Z",
          submitted_at: "2026-12-18T10:05:00.000Z",
          answered_count: 1,
          total_questions: 2,
          score: 0,
          result: null,
        },
      ],
    });
    const lines = csv.split("\n");
    expect(lines[0]).toContain("Learner");
    expect(lines[1]).toContain('Ada, ""The Grad"');
    expect(lines[1]).toContain("Submitted");
    expect(lines[2]).toContain("Time up");
    expect(lines[2]).toContain(",0,");
  });

  it("formats time limits for short, long and unlimited durations", () => {
    expect(formatSharedQuizTimeLimit(null)).toBe("No time limit");
    expect(formatSharedQuizTimeLimit(15)).toBe("15 min");
    expect(formatSharedQuizTimeLimit(60)).toBe("1h");
    expect(formatSharedQuizTimeLimit(90)).toBe("1h 30m");
  });
});
