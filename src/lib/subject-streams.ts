import {
  JAMB_QUESTION_BANK_SUBJECTS,
  JAMB_SUBJECT_INFO,
  type JambSubject,
} from "./jamb-config";

/**
 * The three study streams students recognise from senior secondary school.
 * English is compulsory and is pinned separately in every stream.
 */
export type SubjectStream = "science" | "arts" | "commercial";
export type SubjectStreamFilterValue = SubjectStream | "all";

export const COMPULSORY_JAMB_SUBJECTS: JambSubject[] = ["use_of_english"];

export interface SubjectStreamMeta {
  id: SubjectStream;
  label: string;
  shortLabel: string;
  description: string;
  activeClassName: string;
  iconClassName: string;
  hoverClassName: string;
}

export const SUBJECT_STREAM_META: SubjectStreamMeta[] = [
  {
    id: "science",
    label: "Science",
    shortLabel: "Science",
    description: "Physics, Chemistry, Biology and more",
    activeClassName: "border-chemistry/50 bg-chemistry/10 text-chemistry",
    iconClassName: "bg-chemistry/10 text-chemistry",
    hoverClassName: "hover:border-chemistry/40 hover:bg-chemistry/5",
  },
  {
    id: "arts",
    label: "Art & Humanities",
    shortLabel: "Art & Humanities",
    description: "Literature, History, Languages and more",
    activeClassName: "border-math/50 bg-math/10 text-math",
    iconClassName: "bg-math/10 text-math",
    hoverClassName: "hover:border-math/40 hover:bg-math/5",
  },
  {
    id: "commercial",
    label: "Commercial & Social Sciences",
    shortLabel: "Commercial & Social",
    description: "Economics, Government, Commerce and more",
    activeClassName: "border-physics/50 bg-physics/10 text-physics",
    iconClassName: "bg-physics/10 text-physics",
    hoverClassName: "hover:border-physics/40 hover:bg-physics/5",
  },
];

const SUBJECT_STREAM_META_BY_ID = new Map(
  SUBJECT_STREAM_META.map((meta) => [meta.id, meta]),
);

const COMPULSORY_SET = new Set<JambSubject>(COMPULSORY_JAMB_SUBJECTS);

/**
 * Maps the existing subject `tone` onto the three student-facing streams.
 * `language` subjects sit in Art & Humanities; English is handled separately
 * as the compulsory subject.
 */
export function getSubjectStream(subject: JambSubject): SubjectStream {
  const tone = JAMB_SUBJECT_INFO[subject].tone;
  switch (tone) {
    case "science":
    case "vocational":
      return "science";
    case "social":
      return "commercial";
    case "arts":
    case "language":
      return "arts";
  }
}

export function isSubjectStream(value: string): value is SubjectStream {
  return value === "science" || value === "arts" || value === "commercial";
}

export function getSubjectStreamMeta(stream: SubjectStream): SubjectStreamMeta {
  return SUBJECT_STREAM_META_BY_ID.get(stream) ?? SUBJECT_STREAM_META[0];
}

export function getStreamLabel(stream: SubjectStream): string {
  return getSubjectStreamMeta(stream).label;
}

/** Optional subjects belonging to a stream, in the verified catalogue order. */
export function getStreamSubjects(stream: SubjectStream): JambSubject[] {
  return JAMB_QUESTION_BANK_SUBJECTS.filter(
    (subject) => !COMPULSORY_SET.has(subject) && getSubjectStream(subject) === stream,
  );
}

/**
 * Subjects shown for a stream: compulsory English first, then the stream's
 * optional subjects. `all` keeps the verified catalogue order so Mathematics
 * stays first, as required by the existing question-bank contract.
 */
export function getVisibleJambSubjects(
  value: SubjectStreamFilterValue,
): JambSubject[] {
  if (value === "all") {
    return [...JAMB_QUESTION_BANK_SUBJECTS];
  }
  return [...COMPULSORY_JAMB_SUBJECTS, ...getStreamSubjects(value)];
}

export function getStreamSubjectCounts(): Record<SubjectStream, number> {
  const counts: Record<SubjectStream, number> = {
    science: 0,
    arts: 0,
    commercial: 0,
  };
  for (const subject of JAMB_QUESTION_BANK_SUBJECTS) {
    if (COMPULSORY_SET.has(subject)) continue;
    counts[getSubjectStream(subject)] += 1;
  }
  return counts;
}

/**
 * Sums question counts for each stream. Compulsory English is excluded so the
 * three stream cards describe the optional subjects a student is choosing
 * between; English is shown separately as compulsory.
 */
export function getStreamQuestionCounts(
  countsBySubject: Partial<Record<JambSubject, number>>,
): Record<SubjectStream, number> {
  const counts: Record<SubjectStream, number> = {
    science: 0,
    arts: 0,
    commercial: 0,
  };
  for (const subject of JAMB_QUESTION_BANK_SUBJECTS) {
    if (COMPULSORY_SET.has(subject)) continue;
    counts[getSubjectStream(subject)] += countsBySubject[subject] ?? 0;
  }
  return counts;
}
