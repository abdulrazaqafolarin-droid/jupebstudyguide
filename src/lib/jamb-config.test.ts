import { describe, expect, it } from "vitest";
import {
  JAMB_QUESTION_BANK_SUBJECTS,
  JAMB_SUBJECTS,
  JAMB_SUBJECT_INFO,
  isJambSubject,
} from "./jamb-config";

describe("JAMB subject catalogue", () => {
  it("exposes all 25 verified UTME subjects", () => {
    expect(JAMB_QUESTION_BANK_SUBJECTS).toHaveLength(25);
    expect(new Set(JAMB_QUESTION_BANK_SUBJECTS).size).toBe(25);
    expect(JAMB_SUBJECTS).toHaveLength(24);
    expect(JAMB_SUBJECTS).not.toContain("use_of_english");
  });

  it("keeps Use of English compulsory and every subject described", () => {
    expect(JAMB_SUBJECT_INFO.use_of_english.label).toBe("Use of English");
    expect(JAMB_SUBJECT_INFO.use_of_english.compulsory).toBe(true);
    for (const subject of JAMB_QUESTION_BANK_SUBJECTS) {
      expect(JAMB_SUBJECT_INFO[subject].label.length).toBeGreaterThan(0);
      expect(JAMB_SUBJECT_INFO[subject].icon.length).toBeGreaterThan(0);
      expect(JAMB_SUBJECT_INFO[subject].description.length).toBeGreaterThan(0);
    }
  });

  it("recognises only catalogue subjects", () => {
    expect(isJambSubject("mathematics")).toBe(true);
    expect(isJambSubject("math")).toBe(false);
    expect(isJambSubject("unknown")).toBe(false);
  });
});
