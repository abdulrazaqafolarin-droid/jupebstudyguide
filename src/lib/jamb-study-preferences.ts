import { JAMB_SUBJECTS, type JambSubject } from "@/lib/jamb-config";
import {
  COMPULSORY_JAMB_SUBJECTS,
  getDominantSubjectStream,
  type SubjectStream,
} from "@/lib/subject-streams";

export type JambScienceSubject = (typeof JAMB_SUBJECTS)[number];

export type JambExamTarget = "this-session" | "next-session" | "early";

export interface JambStudyPreferences {
  subjects: JambScienceSubject[];
  examTarget: JambExamTarget;
  dailyGoalMinutes: 15 | 30 | 60;
}

export const DEFAULT_JAMB_STUDY_PREFERENCES: JambStudyPreferences = {
  subjects: [],
  examTarget: "this-session",
  dailyGoalMinutes: 30,
};

export function normalizeJambStudyPreferences(value: unknown): JambStudyPreferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) return DEFAULT_JAMB_STUDY_PREFERENCES;
  const raw = value as Record<string, unknown>;
  const subjects = Array.isArray(raw.subjects)
    ? [...new Set(raw.subjects.filter((subject): subject is JambScienceSubject =>
        typeof subject === "string" && JAMB_SUBJECTS.includes(subject as JambScienceSubject)
      ))]
    : [];
  const examTarget: JambExamTarget =
    raw.examTarget === "next-session" || raw.examTarget === "early" ? raw.examTarget : "this-session";
  const dailyGoalMinutes: 15 | 30 | 60 =
    raw.dailyGoalMinutes === 15 || raw.dailyGoalMinutes === 60 ? raw.dailyGoalMinutes : 30;
  return { subjects, examTarget, dailyGoalMinutes };
}

export function orderJambSubjectsByPreference(
  availableSubjects: readonly JambScienceSubject[],
  preferences: JambStudyPreferences,
): JambScienceSubject[] {
  const available = [...new Set(availableSubjects)];
  const preferred = preferences.subjects.filter((subject) => available.includes(subject));
  return [...preferred, ...available.filter((subject) => !preferred.includes(subject))];
}

/**
 * The student's onboarding focus, with compulsory English pinned first.
 * Returns an empty list when onboarding has not chosen any optional subjects,
 * so callers can fall back to the stream catalogue instead of showing a
 * misleading one-subject focus.
 */
export function getJambFocusSubjects(
  preferences: JambStudyPreferences,
): JambSubject[] {
  if (preferences.subjects.length === 0) return [];
  return [...new Set<JambSubject>([...COMPULSORY_JAMB_SUBJECTS, ...preferences.subjects])];
}

/** The stream most of the student's onboarding choices belong to. */
export function getJambFocusStream(
  preferences: JambStudyPreferences,
): SubjectStream | null {
  return getDominantSubjectStream(preferences.subjects);
}
