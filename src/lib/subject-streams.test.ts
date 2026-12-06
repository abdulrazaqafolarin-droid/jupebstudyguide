import { describe, expect, it } from "vitest";
import {
  COMPULSORY_JAMB_SUBJECTS,
  getDominantSubjectStream,
  getStreamQuestionCounts,
  getStreamSubjectCounts,
  getStreamSubjects,
  getSubjectStream,
  getVisibleJambSubjects,
} from "./subject-streams";
import { JAMB_QUESTION_BANK_SUBJECTS } from "./jamb-config";

describe("JAMB subject streams", () => {
  it("places every optional subject in exactly one stream", () => {
    const optional = JAMB_QUESTION_BANK_SUBJECTS.filter(
      (subject) => !COMPULSORY_JAMB_SUBJECTS.includes(subject),
    );
    const seen = new Set<string>();

    for (const subject of optional) {
      const stream = getSubjectStream(subject);
      expect(seen.has(subject)).toBe(false);
      seen.add(subject);
      expect(getStreamSubjects(stream)).toContain(subject);
    }

    expect(seen.size).toBe(optional.length);
    expect(
      getStreamSubjectCounts().science +
        getStreamSubjectCounts().arts +
        getStreamSubjectCounts().commercial,
    ).toBe(optional.length);
  });

  it("keeps the verified stream sizes", () => {
    expect(getStreamSubjectCounts()).toEqual({
      science: 8,
      arts: 11,
      commercial: 5,
    });
  });

  it("pins compulsory English first in every stream", () => {
    for (const stream of ["science", "arts", "commercial"] as const) {
      const visible = getVisibleJambSubjects(stream);
      expect(visible[0]).toBe("use_of_english");
      expect(visible.filter((subject) => subject === "use_of_english")).toHaveLength(1);
      expect(visible).toHaveLength(getStreamSubjects(stream).length + 1);
    }
  });

  it("keeps the full catalogue and Mathematics-first order for all", () => {
    const all = getVisibleJambSubjects("all");
    expect(all).toEqual([...JAMB_QUESTION_BANK_SUBJECTS]);
    expect(all[0]).toBe("mathematics");
    expect(all).toHaveLength(25);
  });

  it("sums optional question counts per stream and excludes English", () => {
    const counts = getStreamQuestionCounts({
      use_of_english: 1000,
      mathematics: 10,
      physics: 20,
      literature_in_english: 30,
      economics: 40,
    });

    expect(counts.science).toBe(30);
    expect(counts.arts).toBe(30);
    expect(counts.commercial).toBe(40);
  });

  it("derives the dominant stream and keeps the first choice on a tie", () => {
    expect(getDominantSubjectStream(["physics", "chemistry", "literature_in_english"])).toBe("science");
    expect(getDominantSubjectStream(["literature_in_english", "history", "physics"])).toBe("arts");
    expect(getDominantSubjectStream(["literature_in_english", "physics"])).toBe("arts");
    expect(getDominantSubjectStream(["use_of_english"])).toBeNull();
    expect(getDominantSubjectStream([])).toBeNull();
  });
});
