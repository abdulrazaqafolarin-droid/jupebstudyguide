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
