/**
 * Canonical JAMB UTME subject codes. Keep this list in sync with
 * src/lib/jamb-config.ts and the published exam_configurations settings.
 */
export const JAMB_SUBJECTS = [
  "use_of_english",
  "mathematics",
  "physics",
  "chemistry",
  "biology",
  "agricultural_science",
  "geography",
  "economics",
  "commerce",
  "accounts",
  "government",
  "literature_in_english",
  "history",
  "crk",
  "irk",
  "fine_arts",
  "music",
  "french",
  "yoruba",
  "igbo",
  "hausa",
  "arabic",
  "home_economics",
  "computer_studies",
  "physical_education",
] as const;

const SUBJECT_SET = new Set<string>(JAMB_SUBJECTS);

export function isJambSubject(value: unknown): value is (typeof JAMB_SUBJECTS)[number] {
  return typeof value === "string" && SUBJECT_SET.has(value);
}
