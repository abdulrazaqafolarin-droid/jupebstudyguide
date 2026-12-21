import { beforeEach, describe, expect, it, vi } from "vitest";

const supabaseMocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: supabaseMocks.getSession,
      onAuthStateChange: supabaseMocks.onAuthStateChange,
    },
    rpc: supabaseMocks.rpc,
    from: supabaseMocks.from,
  },
}));

import {
  compareJambQuestionOrder,
  getJambSubjectSummaries,
  invalidateJambQuestionSearchCache,
  isJambCbtQuestionCandidate,
  searchJambQuestions,
  searchJambQuestionsGlobal,
  toSafeJambQuestionPayload,
  type JambQuestion,
} from "./jamb-question-service";

describe("JAMB question session-aware loading", () => {
  beforeEach(() => {
    supabaseMocks.getSession.mockReset();
    supabaseMocks.onAuthStateChange.mockReset();
    supabaseMocks.rpc.mockReset();
    supabaseMocks.from.mockReset();
    invalidateJambQuestionSearchCache();
    supabaseMocks.onAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    });
  });

  it("does not query or cache question coverage before a signed-in session exists", async () => {
    supabaseMocks.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });

    await expect(getJambSubjectSummaries()).rejects.toThrow(/sign-in session is unavailable/i);
    expect(supabaseMocks.rpc).not.toHaveBeenCalled();
    expect(supabaseMocks.from).not.toHaveBeenCalled();
  });

  it("loads only the requested question page through the protected JAMB RPC", async () => {
    supabaseMocks.getSession.mockResolvedValue({
      data: { session: { user: { id: "student-page" } } },
      error: null,
    });
    supabaseMocks.rpc.mockResolvedValue({
      data: {
        count: 41,
        questions: [{
          id: "jamb-physics-2024-01",
          subject: "physics",
          year: 2024,
          category: "objective",
          question: "Which quantity is measured in amperes?",
          options: [
            { label: "A", text: "Electric current" },
            { label: "B", text: "Electric charge" },
            { label: "C", text: "Voltage" },
            { label: "D", text: "Resistance" },
          ],
          course: "Electricity",
          sort_order: 1,
          image_url: null,
          image_urls: [],
          image_position: null,
          source_ref: "Physics 2024",
          source_document: null,
          source_page: 1,
          source_question_number: "1",
        }],
      },
      error: null,
    });

    const result = await searchJambQuestions({
      subject: "physics",
      year: 2024,
      offset: 20,
      limit: 20,
    });

    expect(supabaseMocks.rpc).toHaveBeenCalledWith("search_jamb_past_questions", {
      p_subject: "physics",
      p_year: 2024,
      p_search: null,
      p_offset: 20,
      p_limit: 20,
    });
    expect(supabaseMocks.from).not.toHaveBeenCalled();
    expect(result.count).toBe(41);
    expect(result.questions).toHaveLength(1);
    expect(result.questions[0]).toMatchObject({
      id: "jamb-physics-2024-01",
      subject: "physics",
      year: 2024,
      question: "Which quantity is measured in amperes?",
      topic: "Electricity",
      sourceQuestionNumber: "1",
    });
  });

  it("caches only the same authenticated user's requested page", async () => {
    supabaseMocks.getSession.mockResolvedValue({
      data: { session: { user: { id: "student-page-cache" } } },
      error: null,
    });
    supabaseMocks.rpc.mockResolvedValue({
      data: { count: 1, questions: [{
        id: "jamb-physics-2024-01",
        subject: "physics",
        year: 2024,
        category: "objective",
        question: "Which quantity is measured in amperes?",
        options: [{ label: "A", text: "Current" }],
        course: null,
        sort_order: 1,
        image_url: null,
        image_urls: [],
        image_position: null,
        source_ref: null,
        source_document: null,
        source_page: null,
        source_question_number: "1",
      }] },
      error: null,
    });

    await searchJambQuestions({ subject: "physics", year: 2024, offset: 0, limit: 20 });
    await searchJambQuestions({ subject: "physics", year: 2024, offset: 0, limit: 20 });

    expect(supabaseMocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("uses one protected cross-subject RPC for global search and caches the page", async () => {
    supabaseMocks.getSession.mockResolvedValue({
      data: { session: { user: { id: "student-global-search" } } },
      error: null,
    });
    supabaseMocks.rpc.mockResolvedValue({
      data: {
        count: 17,
        questions: [{
          id: "jamb-biology-2023-12",
          subject: "biology",
          year: 2023,
          category: "objective",
          question: "Which organelle carries out photosynthesis?",
          options: [{ label: "A", text: "Chloroplast" }],
          course: "Cell Biology",
          sort_order: 12,
          image_url: null,
          image_urls: [],
          image_position: null,
          source_ref: "Biology 2023",
          source_document: null,
          source_page: null,
          source_question_number: "12",
        }],
      },
      error: null,
    });

    const first = await searchJambQuestionsGlobal({ search: "  photosynthesis  ", limit: 60 });
    const second = await searchJambQuestionsGlobal({ search: "photosynthesis", limit: 60 });

    expect(supabaseMocks.rpc).toHaveBeenCalledTimes(1);
    expect(supabaseMocks.rpc).toHaveBeenCalledWith("search_jamb_past_questions_global", {
      p_search: "photosynthesis",
      p_offset: 0,
      p_limit: 60,
    });
    expect(supabaseMocks.from).not.toHaveBeenCalled();
    expect(first.count).toBe(17);
    expect(second.questions).toHaveLength(1);
    expect(second.questions[0]).toMatchObject({
      id: "jamb-biology-2023-12",
      subject: "biology",
      year: 2023,
      question: "Which organelle carries out photosynthesis?",
      topic: "Cell Biology",
    });
  });

  it("waits for session restoration and keeps summary caches isolated by account", async () => {
    supabaseMocks.getSession.mockResolvedValue({
      data: { session: { user: { id: "student-a" } } },
      error: null,
    });
    supabaseMocks.rpc
      .mockResolvedValueOnce({
        data: [{ subject: "physics", question_count: 10, years: [2024] }],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [{ subject: "physics", question_count: 4, years: [2023] }],
        error: null,
      });

    const firstAccount = await getJambSubjectSummaries();
    const cachedFirstAccount = await getJambSubjectSummaries();

    expect(firstAccount.find((row) => row.subject === "physics")?.count).toBe(10);
    expect(cachedFirstAccount.find((row) => row.subject === "physics")?.count).toBe(10);
    expect(supabaseMocks.rpc).toHaveBeenCalledTimes(1);

    supabaseMocks.getSession.mockResolvedValue({
      data: { session: { user: { id: "student-b" } } },
      error: null,
    });

    const secondAccount = await getJambSubjectSummaries();
    expect(secondAccount.find((row) => row.subject === "physics")?.count).toBe(4);
    expect(supabaseMocks.rpc).toHaveBeenCalledTimes(2);
  });
});

describe("compareJambQuestionOrder", () => {
  const question = (
    id: string,
    year: number,
    sourceQuestionNumber: string,
    sortOrder = 0,
  ): JambQuestion => ({
    id,
    subject: "physics",
    year,
    category: "objective",
    question: "Which option is correct?",
    options: [],
    sortOrder,
    imageUrls: [],
    sourceQuestionNumber,
  });

  it("sorts by year ascending and printed question number numerically", () => {
    const ordered = [
      question("q10", 2024, "10"),
      question("q2", 2024, "2"),
      question("q1-old", 2023, "1"),
      question("q1-new", 2024, "1"),
    ].sort(compareJambQuestionOrder);

    expect(ordered.map((item) => item.id)).toEqual(["q1-old", "q1-new", "q2", "q10"]);
  });

  it("keeps repeated printed question numbers and lettered variants adjacent", () => {
    const ordered = [
      question("q29b", 2024, "Q29b"),
      question("q30", 2024, "30"),
      question("q29", 2024, "29"),
      question("q29a", 2024, "29a"),
    ].sort(compareJambQuestionOrder);

    expect(ordered.map((item) => item.id)).toEqual(["q29", "q29a", "q29b", "q30"]);
  });

  it("preserves explicit positive admin sort order", () => {
    const ordered = [
      question("source-q3", 2024, "3", 4),
      question("source-q9", 2024, "9", 2),
      question("legacy-q2", 2024, "2", 0),
    ].sort(compareJambQuestionOrder);

    expect(ordered.map((item) => item.id)).toEqual(["source-q9", "legacy-q2", "source-q3"]);
  });
});

describe("toSafeJambQuestionPayload", () => {
  it("exposes learner-facing question content but never answer-key material", () => {
    const question = {
      id: "jamb-physics-2024-1",
      subject: "physics",
      year: 2024,
      category: "objective",
      question: "Which instrument is used to measure electric current?",
      options: [
        { label: "A", text: "Voltmeter" },
        { label: "B", text: "Ammeter" },
        { label: "C", text: "Barometer" },
        { label: "D", text: "Thermometer" },
      ],
      topic: "Measurements and units",
      sortOrder: 1,
      imageUrl: null,
      imageUrls: [],
      imagePosition: null,
      sourceReference: "Physics source · 2024 · Question 1",
      sourcePage: 1,
      sourceQuestionNumber: "1",

      // Deliberately inject fields from private/admin projections. The public
      // payload must remain an allow-list, not a spread of the source object.
      correct_answer: "B",
      correctAnswer: "B",
      explanation: "An ammeter measures electric current.",
      answer_key_verified: true,
      score: 100,
    } as unknown as JambQuestion;

    const payload = toSafeJambQuestionPayload(question);

    expect(payload).toEqual({
      id: "jamb-physics-2024-1",
      subject: "physics",
      year: 2024,
      category: "objective",
      question: "Which instrument is used to measure electric current?",
      options: [
        { label: "A", text: "Voltmeter" },
        { label: "B", text: "Ammeter" },
        { label: "C", text: "Barometer" },
        { label: "D", text: "Thermometer" },
      ],
      topic: "Measurements and units",
      imageUrl: null,
      imageUrls: [],
      imagePosition: null,
      sourceReference: "Physics source · 2024 · Question 1",
    });

    expect(payload).not.toHaveProperty("correct_answer");
    expect(payload).not.toHaveProperty("correctAnswer");
    expect(payload).not.toHaveProperty("explanation");
    expect(payload).not.toHaveProperty("answer_key_verified");
    expect(payload).not.toHaveProperty("score");
  });
});

describe("isJambCbtQuestionCandidate", () => {
  const options = [
    { label: "A", text: "First" },
    { label: "B", text: "Second" },
    { label: "C", text: "Third" },
    { label: "D", text: "Fourth" },
  ];

  it("accepts a readable four-option A-D JAMB question", () => {
    expect(isJambCbtQuestionCandidate({
      question: "Which quantity is measured in amperes?",
      options,
    })).toBe(true);
  });

  it("accepts the JSON string representation used by stored options", () => {
    expect(isJambCbtQuestionCandidate({
      question: "Which quantity is measured in amperes?",
      options: JSON.stringify(options),
    })).toBe(true);
  });

  it("accepts five-option A-E historical questions, including Use of English", () => {
    expect(isJambCbtQuestionCandidate({
      question: "Choose the word nearest in meaning to the underlined word.",
      options: [...options, { label: "E", text: "Fifth" }],
    })).toBe(true);
  });

  it("accepts the JSON string representation of five-option questions", () => {
    expect(isJambCbtQuestionCandidate({
      question: "Choose the word nearest in meaning to the underlined word.",
      options: JSON.stringify([...options, { label: "E", text: "Fifth" }]),
    })).toBe(true);
  });

  it("rejects malformed labels, blank options and short stems", () => {
    expect(isJambCbtQuestionCandidate({
      question: "Which quantity is measured in amperes?",
      options: [...options.slice(0, 2), { label: "E", text: "Third" }, options[3]],
    })).toBe(false);
    expect(isJambCbtQuestionCandidate({
      question: "Which quantity is measured in amperes?",
      options: [...options.slice(0, 3), { label: "D", text: " " }],
    })).toBe(false);
    expect(isJambCbtQuestionCandidate({ question: "Short?", options })).toBe(false);
  });
});
