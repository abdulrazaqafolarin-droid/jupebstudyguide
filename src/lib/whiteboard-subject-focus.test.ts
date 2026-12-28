import { describe, expect, it } from "vitest";
import {
  MAX_SUBJECT_FOCUS_TOPICS,
  MAX_SUBJECT_FOCUS_YEARS,
  buildSubjectFocusPrompt,
  normalizeSubjectFocus,
  subjectSyllabusFor,
} from "./whiteboard-subject-focus";
import type { WhiteboardPastQuestion } from "./whiteboard-past-questions";

function verifiedQuestion(overrides: Partial<WhiteboardPastQuestion> = {}): WhiteboardPastQuestion {
  return {
    id: "q1",
    program: "jupeb",
    subject: "Physics",
    year: 2024,
    category: "objective",
    order: 1,
    question: "Verified question text.",
    answer: "B",
    answerKind: "bank-key",
    ...overrides,
  };
}

describe("whiteboard subject focus", () => {
  it("shows the JUPEB physics syllabus and exam years", () => {
    const view = subjectSyllabusFor("jupeb", "Physics");
    expect(view.sections).toHaveLength(1);
    expect(view.sections[0].topics.some((topic) => topic.title === "Particle Kinetics")).toBe(true);
    expect(view.note).toBeUndefined();
    expect(view.years[0]).toBe(2026);
    expect(view.years).toContain(2014);
  });

  it("maps guide aliases for maths and JAMB English", () => {
    const maths = subjectSyllabusFor("jupeb", "Maths");
    expect(maths.sections[0]?.topics.length).toBeGreaterThan(0);
    const jambMaths = subjectSyllabusFor("jamb", "Maths");
    expect(jambMaths.sections.length).toBeGreaterThan(0);
    const english = subjectSyllabusFor("jamb", "English");
    expect(english.sections.length).toBeGreaterThan(0);
    expect(english.years[0]).toBe(2026);
    expect(english.years).toContain(1978);
  });

  it("degrades gracefully when a JAMB subject has no local syllabus", () => {
    const view = subjectSyllabusFor("jamb", "Government");
    expect(view.sections).toEqual([]);
    expect(view.note).toMatch(/syllabus outline/i);
    expect(view.years[0]).toBe(2026);
  });

  it("normalizes topic titles and years for stored sessions", () => {
    const focus = normalizeSubjectFocus(
      [
        " Particle Kinetics ",
        "particle kinetics",
        "",
        ...Array.from({ length: 10 }, (_, index) => `Topic ${index}`),
      ],
      [2024, 2024, 1900, 2101, 2022, 2023, 2021, 2020, 2019, 2018, 2017],
    );
    expect(focus.syllabusTopics).toHaveLength(MAX_SUBJECT_FOCUS_TOPICS);
    expect(focus.syllabusTopics[0]).toBe("Particle Kinetics");
    expect(focus.pastQuestionYears).toEqual([2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017]);
    expect(focus.pastQuestionYears).toHaveLength(MAX_SUBJECT_FOCUS_YEARS);
  });

  it("builds a starting prompt from the selected topics, years and request", () => {
    const prompt = buildSubjectFocusPrompt({
      program: "jupeb",
      subject: "Physics",
      topics: ["Particle Kinetics"],
      years: [2024, 2022],
      request: "Help me with projectile questions",
    });
    expect(prompt).toContain("Help me with projectile questions");
    expect(prompt).toContain('"Particle Kinetics"');
    expect(prompt).toMatch(/Types of Motion/);
    expect(prompt).toContain("2024, 2022");
    expect(prompt).toMatch(/do not claim a specific question/i);
    expect(prompt).toContain("ONE item per chapter");
    expect(prompt).toContain("1) syllabus topic \"Particle Kinetics\"");
    expect(prompt).toContain("2) 2024 exam-style practice");
    expect(prompt).toContain("Start with item 1 only");
  });

  it("generates a topic-led prompt without typed text and a high-yield prompt when empty", () => {
    const topicLed = buildSubjectFocusPrompt({
      program: "jamb",
      subject: "Physics",
      topics: ["Waves"],
    });
    expect(topicLed).toContain("JAMB");
    expect(topicLed).toContain('"Waves"');
    expect(topicLed).toContain("ONE AT A TIME");
    expect(topicLed).toContain("Start with item 1 only");

    const yearsOnly = buildSubjectFocusPrompt({
      program: "jamb",
      subject: "Physics",
      years: [2024, 2022],
    });
    expect(yearsOnly).toContain("1) 2024 exam-style practice");
    expect(yearsOnly).toContain("2) 2022 exam-style practice");
    expect(yearsOnly).toContain("Start with item 1 only");
    expect(yearsOnly).toMatch(/Never claim.*actual 2024 paper/i);

    const fallback = buildSubjectFocusPrompt({
      program: "jupeb",
      subject: "Chemistry",
    });
    expect(fallback).toMatch(/high-yield/);
    expect(fallback).toContain("JUPEB");
  });

  it("uses verified questions in order and replaces fallback year wording", () => {
    const prompt = buildSubjectFocusPrompt({
      program: "jupeb",
      subject: "Physics",
      topics: ["Particle Kinetics"],
      years: [2024, 2022],
      verifiedQuestions: [
        verifiedQuestion({ id: "q-2024-2", year: 2024, order: 2, question: "Second 2024" }),
        verifiedQuestion({ id: "q-2022-1", year: 2022, order: 1, question: "First 2022" }),
        verifiedQuestion({ id: "q-2024-1", year: 2024, order: 1, question: "First 2024" }),
        verifiedQuestion({ id: "q-2020-1", year: 2020, order: 1, question: "Unselected 2020" }),
      ],
    });
    expect(prompt).toContain('1) syllabus topic "Particle Kinetics"');
    expect(prompt).toContain("2) 2024 verified past question 1 of 2");
    expect(prompt).toContain("3) 2024 verified past question 2 of 2");
    expect(prompt).toContain("4) 2022 verified past question 1 of 1");
    expect(prompt).not.toContain("2024 exam-style practice");
    expect(prompt).not.toContain("2020 verified");
    expect(prompt).toContain("Verified question-bank records loaded in order");
    expect(prompt).toContain("1) JUPEB Physics 2024 verified question 1 — First 2024");
    expect(prompt).toContain("2) JUPEB Physics 2024 verified question 2 — Second 2024");
    expect(prompt).toContain("3) JUPEB Physics 2022 verified question 1 — First 2022");
    expect(prompt).not.toContain("Selected past-question years for exam-style focus");
    expect(prompt).toContain("Selected past-question years: 2024, 2022");
    expect(prompt).toMatch(/Never claim an official board paper or official answer key/i);

    const yearsOnly = buildSubjectFocusPrompt({
      program: "jupeb",
      subject: "Physics",
      years: [2024],
      verifiedQuestions: [
        verifiedQuestion({ id: "q-2024-1", order: 1, question: "First 2024" }),
        verifiedQuestion({ id: "q-2024-2", order: 2, question: "Second 2024" }),
      ],
    });
    expect(yearsOnly).toContain("ONE VERIFIED QUESTION AT A TIME");
    expect(yearsOnly).toContain("Start with item 1 only: the first verified 2024 question");
    expect(yearsOnly).not.toContain("ONE YEAR AT A TIME");
  });
});
