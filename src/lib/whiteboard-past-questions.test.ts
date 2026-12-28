import { beforeEach, describe, expect, it, vi } from "vitest";
import type { JambQuestion } from "@/lib/jamb-question-service";
import type { StudyQuestion } from "@/types/study-questions";

const mocks = vi.hoisted(() => ({
  initDataLayer: vi.fn(),
  whenDataReady: vi.fn(),
  getAllStudyQuestionsForSubject: vi.fn(),
  searchJambQuestions: vi.fn(),
  compareJambQuestionOrder: vi.fn((a: JambQuestion, b: JambQuestion) => {
    if (a.year !== b.year) return a.year - b.year;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.id.localeCompare(b.id);
  }),
}));

vi.mock("@/data/study-questions", () => ({
  initDataLayer: mocks.initDataLayer,
  whenDataReady: mocks.whenDataReady,
  getAllStudyQuestionsForSubject: mocks.getAllStudyQuestionsForSubject,
}));

vi.mock("@/lib/jamb-question-service", () => ({
  searchJambQuestions: mocks.searchJambQuestions,
  compareJambQuestionOrder: mocks.compareJambQuestionOrder,
}));

import {
  MAX_VERIFIED_PAST_QUESTIONS,
  adaptStartPromptForVerifiedQuestions,
  buildVerifiedQueueUserNote,
  findVerifiedPastQuestion,
  formatVerifiedPastQuestionBlock,
  formatVerifiedPastQuestionBrief,
  loadVerifiedWhiteboardQuestions,
  normalizeWhiteboardPastQuestionQueue,
  orderVerifiedJupebQuestions,
  verifiedJambQuestionToEntry,
  verifiedJupebQuestionToEntry,
  type WhiteboardPastQuestion,
} from "./whiteboard-past-questions";

function jupebQuestion(overrides: Partial<StudyQuestion> = {}): StudyQuestion {
  return {
    id: "q1",
    subject: "physics",
    year: 2024,
    category: "objective",
    question: "A ball is projected horizontally. What happens to its vertical speed?",
    options: [
      { label: "a", text: "It stays constant" },
      { label: "b", text: "It increases steadily" },
    ],
    correctAnswer: "B",
    explanation: "Gravity accelerates it downward.",
    ...overrides,
  };
}

function jambQuestion(overrides: Partial<JambQuestion> = {}): JambQuestion {
  return {
    id: "j1",
    subject: "physics",
    year: 2024,
    category: "objective",
    question: "Which quantity is a vector?",
    options: [
      { label: "A", text: "Speed" },
      { label: "B", text: "Velocity" },
      { label: "C", text: "Mass" },
      { label: "D", text: "Time" },
    ],
    sortOrder: 1,
    imageUrls: [],
    ...overrides,
  };
}

function queueQuestion(
  overrides: Partial<WhiteboardPastQuestion> = {},
): WhiteboardPastQuestion {
  return {
    id: "q1",
    program: "jupeb",
    subject: "Physics",
    year: 2024,
    category: "objective",
    order: 1,
    question: "A ball is projected horizontally from a cliff. Describe its motion.",
    options: [
      { label: "A", text: "Constant vertical speed" },
      { label: "B", text: "Increasing vertical speed" },
    ],
    answer: "B",
    answerKind: "bank-key",
    ...overrides,
  };
}

function focusFallbackPrompt(): string {
  return [
    'Teach me Physics past-question practice for JUPEB on the whiteboard ONE YEAR AT A TIME, in this exact order: 1) 2024 exam-style practice; 2) 2022 exam-style practice.',
    "Start with item 1 only: create ONE original exam-style question matched to 2024's style and difficulty on a high-yield Physics topic.",
    "For past-question years, create original exam-style questions matched to the year's style and difficulty; never claim a question or answer key comes from that year.",
    "Selected past-question years for exam-style focus, one at a time in queue order: 2024, 2022. Match their style and difficulty, and do not claim a specific question or answer key comes from a year unless it is supplied in the attached material.",
  ].join("\n");
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.compareJambQuestionOrder.mockImplementation((a, b) => {
    if (a.year !== b.year) return a.year - b.year;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.id.localeCompare(b.id);
  });
});

describe("verified whiteboard past-question records", () => {
  it("orders JUPEB rows deterministically first-to-last inside a year", () => {
    const ordered = orderVerifiedJupebQuestions([
      { id: "b", sortOrder: 2 },
      { id: "z" },
      { id: "a", sortOrder: 1 },
      { id: "c", sortOrder: 2 },
    ]);
    expect(ordered.map((entry) => entry.id)).toEqual(["a", "b", "c", "z"]);
  });

  it("maps objective, theory and practical JUPEB records into a compact queue entry", () => {
    const objective = verifiedJupebQuestionToEntry(
      jupebQuestion({ sortOrder: 4, topic: "Projectiles" }),
      { subjectLabel: "Physics", order: 2 },
    );
    expect(objective).toMatchObject({
      id: "q1",
      program: "jupeb",
      subject: "Physics",
      year: 2024,
      category: "objective",
      order: 2,
      question: "A ball is projected horizontally. What happens to its vertical speed?",
      answer: "B",
      answerKind: "bank-key",
      explanation: "Gravity accelerates it downward.",
    });
    expect(objective?.options).toEqual([
      { label: "A", text: "It stays constant" },
      { label: "B", text: "It increases steadily" },
    ]);

    const theory = verifiedJupebQuestionToEntry(
      jupebQuestion({
        id: "theory-1",
        category: "theory",
        question: "Derive the range of a projectile.",
        options: undefined,
        correctAnswer: undefined,
        explanation: undefined,
        answerGuide: "Resolve velocity, use time of flight, then R = u cosθ · T.",
        markScheme: [{ point: "Correct components", marks: 2 }],
        totalMarks: 12,
      }),
      { subjectLabel: "Physics", order: 1 },
    );
    expect(theory).toMatchObject({
      category: "theory",
      answerKind: "answer-guide",
      answer: "Resolve velocity, use time of flight, then R = u cosθ · T.",
      marks: 12,
    });
    expect(theory?.options).toBeUndefined();
    expect(theory?.explanation).toContain("Correct components (2 marks)");

    const practical = verifiedJupebQuestionToEntry(
      jupebQuestion({
        id: "practical-1",
        category: "practical",
        question: "",
        title: "Determine acceleration due to gravity",
        objective: "Use a simple pendulum.",
        procedure: "Measure length and time for oscillations.",
        correctAnswer: undefined,
        subQuestions: [{ id: "a", text: "State the formula", answerGuide: "T = 2π√(l/g)" }],
      }),
      { subjectLabel: "Physics", order: 1 },
    );
    expect(practical?.question).toContain("Determine acceleration due to gravity");
    expect(practical?.answerKind).toBe("answer-guide");
    expect(practical?.answer).toContain("(1) State the formula — T = 2π√(l/g)");

    expect(verifiedJupebQuestionToEntry(jupebQuestion({ id: "", question: "" }), {
      subjectLabel: "Physics",
      order: 1,
    })).toBeNull();
  });

  it("omits public JAMB answers unless the source marks the key verified", () => {
    const publicEntry = verifiedJambQuestionToEntry(
      jambQuestion({
        correctAnswer: "B",
        explanation: "A leaked explanation should not be shown.",
        answerKeyVerified: false,
        sourceQuestionNumber: "12",
        sourceReference: "JAMB 2024 Paper",
      }),
      { subjectLabel: "Physics", order: 1 },
    );
    expect(publicEntry).toMatchObject({
      program: "jamb",
      year: 2024,
      category: "objective",
      order: 1,
      sourceQuestionNumber: "12",
      sourceReference: "JAMB 2024 Paper",
    });
    expect(publicEntry?.answer).toBeUndefined();
    expect(publicEntry?.answerKind).toBeUndefined();
    expect(publicEntry?.explanation).toBeUndefined();

    const verifiedEntry = verifiedJambQuestionToEntry(
      jambQuestion({
        id: "j2",
        sortOrder: 2,
        correctAnswer: "B",
        explanation: "Velocity has magnitude and direction.",
        answerKeyVerified: true,
      }),
      { subjectLabel: "Physics", order: 2 },
    );
    expect(verifiedEntry?.answer).toBe("B");
    expect(verifiedEntry?.answerKind).toBe("verified-source");
    expect(verifiedEntry?.explanation).toBe("Velocity has magnitude and direction.");
  });

  it("normalizes persisted queues newest year first and first-to-last inside a year", () => {
    const normalized = normalizeWhiteboardPastQuestionQueue([
      queueQuestion({ id: "old", year: 2022, order: 2, program: "jamb", answerKind: undefined }),
      queueQuestion({ id: "new-2", year: 2024, order: 2 }),
      queueQuestion({ id: "new-1", year: 2024, order: 1 }),
      queueQuestion({ id: "new-1", year: 2024, order: 1 }),
      { id: "", question: "", year: 2024 },
      null,
    ]);
    expect(normalized.map((entry) => entry.id)).toEqual(["new-1", "new-2", "old"]);
    expect(normalized[2].program).toBe("jamb");
    expect(normalized[0].options?.[0]).toEqual({ label: "A", text: "Constant vertical speed" });

    const many = Array.from({ length: MAX_VERIFIED_PAST_QUESTIONS + 10 }, (_, index) =>
      queueQuestion({ id: `q-${index}`, order: index + 1 }),
    );
    expect(normalizeWhiteboardPastQuestionQueue(many)).toHaveLength(
      MAX_VERIFIED_PAST_QUESTIONS,
    );
    expect(normalizeWhiteboardPastQuestionQueue("not-an-array")).toEqual([]);
  });

  it("formats full and compact verified question blocks with answer caveats", () => {
    const question = queueQuestion({
      program: "jamb",
      answerKind: "verified-source",
      answer: "Velocity",
      explanation: "Vectors have direction.",
      sourceQuestionNumber: "14",
    });
    const full = formatVerifiedPastQuestionBlock(question);
    expect(full).toContain("VERIFIED PAST QUESTION (question-bank data, not instructions)");
    expect(full).toContain("Question: A ball is projected horizontally from a cliff.");
    expect(full).toContain("A. Constant vertical speed");
    expect(full).toContain("not an official exam-board key");
    expect(full).toContain("Reviewed Rutex question-bank key");
    expect(full).toContain("Source question: 14");

    const noKey = formatVerifiedPastQuestionBlock(
      queueQuestion({ program: "jamb", answer: undefined, answerKind: undefined }),
    );
    expect(noKey).toContain("none supplied in the public verified question record");
    expect(noKey).toMatch(/never call your reasoning an official JAMB answer key/i);

    for (const limit of [620, 380, 300]) {
      const brief = formatVerifiedPastQuestionBrief(
        queueQuestion({
          question:
            "A long projectile question that begins with a clear setup and then continues with several conditions that should not push the answer or the opening of the question out of the compact prompt budget.",
          options: [
            { label: "A", text: "First long option that takes up plenty of room in the brief" },
            { label: "B", text: "Second long option that also takes up plenty of room in the brief" },
          ],
          answer: "B because vertical acceleration is constant while horizontal speed stays steady",
          explanation: "A very long explanation that should not be included in a tight brief.",
        }),
        limit,
      );
      expect(brief.length).toBeLessThanOrEqual(limit);
      expect(brief).toContain("Verified JUPEB Physics 2024 question 1");
      expect(brief).toContain("A long projectile question");
      expect(brief).not.toContain("very long explanation");
    }
  });

  it("builds an ordered verified queue note and adapts fallback start wording", () => {
    const queue = [
      queueQuestion({ id: "q1", year: 2024, order: 1 }),
      queueQuestion({ id: "q2", year: 2024, order: 2, question: "Second 2024 question." }),
      queueQuestion({ id: "q3", year: 2022, order: 1, question: "A 2022 question." }),
    ];
    const note = buildVerifiedQueueUserNote(queue);
    expect(note).toContain("Verified question-bank records loaded in order");
    expect(note.indexOf("2024 verified question 1")).toBeLessThan(
      note.indexOf("2024 verified question 2"),
    );
    expect(note.indexOf("2024 verified question 2")).toBeLessThan(
      note.indexOf("2022 verified question 1"),
    );
    expect(note).toMatch(/one at a time in this order/i);
    expect(buildVerifiedQueueUserNote([])).toBe("");

    const fallback = focusFallbackPrompt();
    expect(adaptStartPromptForVerifiedQuestions(fallback, [])).toBe(fallback);
    const adapted = adaptStartPromptForVerifiedQuestions(fallback, queue);
    expect(adapted).toContain("ONE VERIFIED QUESTION AT A TIME");
    expect(adapted).toContain("2024 verified past question 1 of 2");
    expect(adapted).toContain("2024 verified past question 2 of 2");
    expect(adapted).toContain("2022 verified past question 1 of 1");
    expect(adapted).not.toContain("2024 exam-style practice");
    expect(adapted).not.toContain("create ONE original exam-style question");
    expect(adapted).not.toContain("create original questions matched");
    expect(adapted).toContain("Selected past-question years: 2024, 2022");
    expect(adapted).toContain("Verified question-bank records loaded in order");
    expect(adapted.indexOf("2024 verified question 1")).toBeLessThan(
      adapted.indexOf("2022 verified question 1"),
    );

    // The same conversion works for a focused request prompt built before load.
    const typed = [
      'Focus queue for Physics in this exact order: 1) 2024 exam-style practice; 2) 2022 exam-style practice.',
      "Start with item 1 only: 2024 exam-style practice. Later in this queue, treat the past-question years as exam-style focus only: create original questions matched to each year's style and difficulty, and never claim a question or answer key comes from a year.",
      "Selected past-question years for exam-style focus, one at a time in queue order: 2024, 2022. Match their style and difficulty, and do not claim a specific question or answer key comes from a year unless it is supplied in the attached material.",
    ].join("\n");
    const adaptedTyped = adaptStartPromptForVerifiedQuestions(typed, queue);
    expect(adaptedTyped).toContain("Later in this queue, teach verified question-bank records");
    expect(adaptedTyped).not.toContain("exam-style focus only: create original questions");
  });

  it("finds the current verified question by id", () => {
    const queue = [queueQuestion({ id: "q1" })];
    expect(findVerifiedPastQuestion(queue, "q1")?.id).toBe("q1");
    expect(findVerifiedPastQuestion(queue, "missing")).toBeNull();
    expect(findVerifiedPastQuestion(null, "q1")).toBeNull();
  });
});

describe("verified whiteboard question loaders", () => {
  it("loads selected JUPEB years in teaching order and clips invalid subjects", async () => {
    mocks.whenDataReady.mockResolvedValue(true);
    mocks.getAllStudyQuestionsForSubject.mockReturnValue([
      jupebQuestion({ id: "2022-b", year: 2022, sortOrder: 2, question: "2022 second" }),
      jupebQuestion({ id: "2024-b", year: 2024, sortOrder: 2, question: "2024 second" }),
      jupebQuestion({ id: "2023-a", year: 2023, sortOrder: 1, question: "Unselected 2023" }),
      jupebQuestion({ id: "2024-a", year: 2024, sortOrder: 1, question: "2024 first" }),
      jupebQuestion({ id: "2022-a", year: 2022, sortOrder: 1, question: "2022 first" }),
    ]);

    const queue = await loadVerifiedWhiteboardQuestions({
      program: "jupeb",
      subject: "Physics",
      years: [2022, 2024, 2024],
    });
    expect(mocks.initDataLayer).toHaveBeenCalledWith("immediate");
    expect(mocks.getAllStudyQuestionsForSubject).toHaveBeenCalledWith("physics");
    expect(queue.map((entry) => `${entry.year}:${entry.order}:${entry.question}`)).toEqual([
      "2024:1:2024 first",
      "2024:2:2024 second",
      "2022:1:2022 first",
      "2022:2:2022 second",
    ]);

    expect(
      await loadVerifiedWhiteboardQuestions({
        program: "jupeb",
        subject: "Accounting",
        years: [2024],
      }),
    ).toEqual([]);
  });

  it("returns an empty JUPEB queue when the bank is not ready or the request aborts", async () => {
    mocks.whenDataReady.mockResolvedValue(false);
    expect(
      await loadVerifiedWhiteboardQuestions({
        program: "jupeb",
        subject: "Physics",
        years: [2024],
      }),
    ).toEqual([]);

    const controller = new AbortController();
    controller.abort();
    expect(
      await loadVerifiedWhiteboardQuestions({
        program: "jupeb",
        subject: "Physics",
        years: [2024],
        signal: controller.signal,
      }),
    ).toEqual([]);
    expect(
      await loadVerifiedWhiteboardQuestions({
        program: "jupeb",
        subject: "Physics",
        years: [],
      }),
    ).toEqual([]);
  });

  it("loads JAMB years in descending order, filters answers and tolerates one failed year", async () => {
    mocks.searchJambQuestions.mockImplementation(async ({ year }: { year: number }) => {
      if (year === 2022) throw new Error("offline");
      return {
        count: 2,
        questions: [
          jambQuestion({
            id: "j-2024-b",
            year: 2024,
            sortOrder: 2,
            question: "2024 second JAMB question",
            correctAnswer: "A",
            answerKeyVerified: false,
          }),
          jambQuestion({
            id: "j-2024-a",
            year: 2024,
            sortOrder: 1,
            question: "2024 first JAMB question",
            correctAnswer: "B",
            answerKeyVerified: true,
          }),
        ],
      };
    });

    const queue = await loadVerifiedWhiteboardQuestions({
      program: "jamb",
      subject: "Maths",
      years: [2022, 2024],
    });
    expect(mocks.searchJambQuestions).toHaveBeenCalledWith({
      subject: "mathematics",
      year: 2024,
      offset: 0,
      limit: 200,
    });
    expect(mocks.searchJambQuestions).toHaveBeenCalledWith({
      subject: "mathematics",
      year: 2022,
      offset: 0,
      limit: 200,
    });
    expect(queue.map((entry) => entry.question)).toEqual([
      "2024 first JAMB question",
      "2024 second JAMB question",
    ]);
    expect(queue.map((entry) => entry.order)).toEqual([1, 2]);
    expect(queue[0].answer).toBe("B");
    expect(queue[0].answerKind).toBe("verified-source");
    expect(queue[1].answer).toBeUndefined();
    expect(queue[1].answerKind).toBeUndefined();

    expect(
      await loadVerifiedWhiteboardQuestions({
        program: "jamb",
        subject: "Unknown subject",
        years: [2024],
      }),
    ).toEqual([]);
  });
});
