import { describe, expect, it } from "vitest";
import {
  MAX_SUBJECT_FOCUS_TOPICS,
  MAX_SUBJECT_FOCUS_YEARS,
  focusItemLabel,
  normalizeSubjectFocusValues,
  resolveWhiteboardFocusProgress,
} from "./whiteboard-focus-progress";

describe("whiteboard focus progress", () => {
  it("normalizes topic order, year order and limits once for every caller", () => {
    const focus = normalizeSubjectFocusValues(
      [" Particle Kinetics ", "particle kinetics", "", ...Array.from({ length: 8 }, (_, index) => `Topic ${index}`)],
      [2022, 2024, 2024, 1900, 2101, 2023, 2021, 2020, 2019, 2018, 2017],
    );
    expect(focus.syllabusTopics).toHaveLength(MAX_SUBJECT_FOCUS_TOPICS);
    expect(focus.syllabusTopics[0]).toBe("Particle Kinetics");
    expect(focus.pastQuestionYears).toEqual([2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017]);
    expect(focus.pastQuestionYears).toHaveLength(MAX_SUBJECT_FOCUS_YEARS);
  });

  it("starts an opening lesson on the first selected item and marks later items upcoming", () => {
    const progress = resolveWhiteboardFocusProgress(
      { syllabusTopics: ["Particle Kinetics", "Waves"], pastQuestionYears: [2024] },
      undefined,
      { advancing: true, hasBoard: false },
    );
    expect(progress.total).toBe(3);
    expect(progress.completed).toBe(0);
    expect(progress.active).toMatchObject({ kind: "topic", title: "Particle Kinetics", position: 1, status: "current" });
    expect(progress.entries.map((entry) => entry.status)).toEqual(["current", "upcoming", "upcoming"]);
    expect(progress.canAdvance).toBe(true);
    expect(progress.afterAdvance).toBe(1);
    expect(focusItemLabel(progress.entries[2])).toBe("Past-question year 2024");
  });

  it("keeps follow-ups inside the last taught item without repeating done items", () => {
    const progress = resolveWhiteboardFocusProgress(
      { syllabusTopics: ["Particle Kinetics", "Waves"], pastQuestionYears: [2024] },
      1,
      { advancing: false, hasBoard: true },
    );
    expect(progress.active).toMatchObject({ kind: "topic", title: "Particle Kinetics", position: 1, status: "current" });
    expect(progress.entries.map((entry) => entry.status)).toEqual(["current", "upcoming", "upcoming"]);
    expect(progress.canAdvance).toBe(false);
    expect(progress.afterAdvance).toBe(1);
    expect(progress.next?.title).toBe("Waves");
  });

  it("advances to the next uncompleted item for Keep teaching / continue", () => {
    const progress = resolveWhiteboardFocusProgress(
      { syllabusTopics: ["Particle Kinetics", "Waves"], pastQuestionYears: [2024] },
      1,
      { advancing: true, hasBoard: true },
    );
    expect(progress.active).toMatchObject({ kind: "topic", title: "Waves", position: 2, status: "current" });
    expect(progress.entries.map((entry) => entry.status)).toEqual(["done", "current", "upcoming"]);
    expect(progress.canAdvance).toBe(true);
    expect(progress.afterAdvance).toBe(2);

    const year = resolveWhiteboardFocusProgress(
      { syllabusTopics: ["Particle Kinetics", "Waves"], pastQuestionYears: [2024] },
      2,
      { advancing: true, hasBoard: true },
    );
    expect(year.active).toMatchObject({ kind: "year", year: 2024, position: 3, status: "current" });
    expect(year.entries.map((entry) => entry.status)).toEqual(["done", "done", "current"]);
  });

  it("reports completion after the final selected item and never advances past it", () => {
    const progress = resolveWhiteboardFocusProgress(
      { syllabusTopics: ["Particle Kinetics", "Waves"], pastQuestionYears: [2024] },
      3,
      { advancing: true, hasBoard: true },
    );
    expect(progress.allComplete).toBe(true);
    expect(progress.active).toBeNull();
    expect(progress.entries.every((entry) => entry.status === "done")).toBe(true);
    expect(progress.canAdvance).toBe(false);
    expect(progress.afterAdvance).toBe(3);
    expect(progress.next).toBeNull();
  });

  it("expands verified past-question years into ordered question queue items", () => {
    const focus = {
      syllabusTopics: ["Particle Kinetics"],
      pastQuestionYears: [2024, 2022],
      verifiedQuestions: [
        { id: "q-2024-2", year: 2024, order: 2 },
        { id: "q-2022-1", year: 2022, order: 1 },
        { id: "q-2024-1", year: 2024, order: 1 },
      ],
    };
    const opening = resolveWhiteboardFocusProgress(focus, 0, {
      advancing: true,
      hasBoard: false,
    });
    expect(opening.total).toBe(4);
    expect(opening.items.map((item) => item.kind)).toEqual([
      "topic",
      "question",
      "question",
      "question",
    ]);
    expect(opening.items[1]).toMatchObject({
      questionId: "q-2024-1",
      year: 2024,
      questionNumber: 1,
      questionCount: 2,
      position: 2,
    });
    expect(opening.items[2]).toMatchObject({
      questionId: "q-2024-2",
      questionNumber: 2,
      questionCount: 2,
    });
    expect(opening.active).toMatchObject({
      kind: "topic",
      title: "Particle Kinetics",
      status: "current",
    });
    expect(focusItemLabel(opening.items[1])).toBe("Verified 2024 past question 1 of 2");
    expect(focusItemLabel(opening.items[3])).toBe("Verified 2022 past question 1 of 1");

    const nextQuestion = resolveWhiteboardFocusProgress(focus, 1, {
      advancing: true,
      hasBoard: true,
    });
    expect(nextQuestion.active).toMatchObject({
      kind: "question",
      questionId: "q-2024-1",
      status: "current",
    });
    expect(nextQuestion.entries.map((entry) => entry.status)).toEqual([
      "done",
      "current",
      "upcoming",
      "upcoming",
    ]);
    expect(nextQuestion.afterAdvance).toBe(2);

    const followUp = resolveWhiteboardFocusProgress(focus, 2, {
      advancing: false,
      hasBoard: true,
    });
    expect(followUp.active).toMatchObject({
      kind: "question",
      questionId: "q-2024-1",
      status: "current",
    });
    expect(followUp.canAdvance).toBe(false);
    expect(followUp.next).toMatchObject({ questionId: "q-2024-2" });

    const secondQuestion = resolveWhiteboardFocusProgress(focus, 2, {
      advancing: true,
      hasBoard: true,
    });
    expect(secondQuestion.active).toMatchObject({
      kind: "question",
      questionId: "q-2024-2",
      questionNumber: 2,
    });
    expect(focusItemLabel(secondQuestion.next!)).toBe("Verified 2024 past question 2 of 2");
    const thirdQuestion = resolveWhiteboardFocusProgress(focus, 3, {
      advancing: true,
      hasBoard: true,
    });
    expect(thirdQuestion.active).toMatchObject({
      kind: "question",
      questionId: "q-2022-1",
      questionNumber: 1,
      questionCount: 1,
    });
    expect(focusItemLabel(thirdQuestion.next!)).toBe("Verified 2022 past question 1 of 1");
  });

  it("keeps a year fallback item only for selected years with no verified record", () => {
    const progress = resolveWhiteboardFocusProgress(
      {
        syllabusTopics: [],
        pastQuestionYears: [2024, 2022],
        verifiedQuestions: [{ id: "q-2024-1", year: 2024, order: 1 }],
      },
      1,
      { advancing: true, hasBoard: true },
    );
    expect(progress.items.map((item) => item.kind)).toEqual(["question", "year"]);
    expect(progress.active).toMatchObject({ kind: "year", year: 2022 });
    expect(focusItemLabel(progress.items[1])).toBe("Past-question year 2022");
  });

  it("falls back sensibly for legacy sessions and clamps corrupt progress", () => {
    const legacy = resolveWhiteboardFocusProgress(
      { syllabusTopics: ["Particle Kinetics", "Waves"] },
      undefined,
      { advancing: false, hasBoard: true },
    );
    expect(legacy.completed).toBe(1);
    expect(legacy.active?.title).toBe("Particle Kinetics");

    const clampedHigh = resolveWhiteboardFocusProgress(
      { syllabusTopics: ["Particle Kinetics", "Waves"] },
      99,
      { advancing: true, hasBoard: true },
    );
    expect(clampedHigh.completed).toBe(2);
    expect(clampedHigh.allComplete).toBe(true);

    const clampedLow = resolveWhiteboardFocusProgress(
      { syllabusTopics: ["Particle Kinetics", "Waves"] },
      -5,
      { advancing: true, hasBoard: true },
    );
    expect(clampedLow.completed).toBe(0);
    expect(clampedLow.active?.title).toBe("Particle Kinetics");

    expect(resolveWhiteboardFocusProgress({}, 2, { advancing: true }).total).toBe(0);
  });
});
