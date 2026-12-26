import { JAMB_SYLLABUS, type JambSyllabusSubjectId } from "@/lib/jamb-syllabus";
import { STUDY_YEARS, JAMB_PAST_YEARS } from "@/types/study-questions";
import { SYLLABUSES } from "@/types/syllabus";
import { findSubjectGuide, type WhiteboardProgram } from "@/lib/whiteboard-tutor";

export interface SubjectFocusTopic {
  id: string;
  title: string;
  detail?: string;
  outline: string[];
}

export interface SubjectFocusSection {
  id: string;
  title: string;
  topics: SubjectFocusTopic[];
}

export interface SubjectSyllabusView {
  sections: SubjectFocusSection[];
  years: number[];
  /** Shown when a subject has no local syllabus outline yet. */
  note?: string;
}

export interface WhiteboardSubjectFocus {
  syllabusTopics: string[];
  pastQuestionYears: number[];
}

export const MAX_SUBJECT_FOCUS_TOPICS = 6;
export const MAX_SUBJECT_FOCUS_YEARS = 8;

const JUPEB_SUBJECT_BY_GUIDE: Record<string, "physics" | "chemistry" | "biology" | "math"> = {
  physics: "physics",
  chemistry: "chemistry",
  biology: "biology",
  mathematics: "math",
};

const JAMB_SUBJECT_BY_GUIDE: Record<string, JambSyllabusSubjectId> = {
  physics: "physics",
  chemistry: "chemistry",
  biology: "biology",
  mathematics: "math",
  english: "use_of_english",
};

/**
 * Normalize the subject focus kept on a session. Stored lessons created
 * before this feature have no fields, so every value stays optional.
 */
export function normalizeSubjectFocus(
  topics: readonly unknown[] | null | undefined,
  years: readonly unknown[] | null | undefined,
): WhiteboardSubjectFocus {
  const cleanTopics: string[] = [];
  for (const raw of Array.isArray(topics) ? topics : []) {
    if (typeof raw !== "string") continue;
    const title = raw.replace(/\s+/g, " ").trim().slice(0, 120);
    if (!title || cleanTopics.some((entry) => entry.toLowerCase() === title.toLowerCase())) {
      continue;
    }
    cleanTopics.push(title);
    if (cleanTopics.length >= MAX_SUBJECT_FOCUS_TOPICS) break;
  }

  const cleanYears: number[] = [];
  for (const raw of Array.isArray(years) ? years : []) {
    const year = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isInteger(year) || year < 1978 || year > 2100) continue;
    if (cleanYears.includes(year)) continue;
    cleanYears.push(year);
    if (cleanYears.length >= MAX_SUBJECT_FOCUS_YEARS) break;
  }
  cleanYears.sort((a, b) => b - a);

  return { syllabusTopics: cleanTopics, pastQuestionYears: cleanYears };
}

/** Resolve a guide/label/subject id to the local syllabus and past-question years. */
export function subjectSyllabusFor(
  program: WhiteboardProgram,
  subject: string | null | undefined,
): SubjectSyllabusView {
  if (!subject) return { sections: [], years: [] };
  const guide = findSubjectGuide(program, subject);
  const guideId = guide?.id ?? subject.toLowerCase();

  if (program === "jupeb") {
    const subjectKey = JUPEB_SUBJECT_BY_GUIDE[guideId];
    const topics = subjectKey ? SYLLABUSES[subjectKey] : undefined;
    if (!topics || topics.length === 0) {
      return {
        sections: [],
        years: [...STUDY_YEARS].reverse(),
        note: "A local syllabus outline for this subject is not available yet. Pick past-question years or tell your tutor what to cover.",
      };
    }
    return {
      sections: [
        {
          id: `${subjectKey}-syllabus`,
          title: guide?.label ?? subject,
          topics: topics.map((topic) => ({
            id: topic.id,
            title: topic.name,
            detail: topic.description,
            outline: topic.subtopics.slice(0, 6),
          })),
        },
      ],
      years: [...STUDY_YEARS].reverse(),
    };
  }

  const subjectKey = JAMB_SUBJECT_BY_GUIDE[guideId];
  const jambSubject = subjectKey ? JAMB_SYLLABUS[subjectKey] : undefined;
  if (!jambSubject) {
    return {
      sections: [],
      years: [...JAMB_PAST_YEARS].reverse(),
      note: "A local JAMB syllabus outline for this subject is not available yet. Pick past-question years or tell your tutor what to cover.",
    };
  }
  return {
    sections: jambSubject.sections.map((section) => ({
      id: section.id,
      title: section.title,
      topics: section.topics.map((topic) => ({
        id: topic.id,
        title: topic.title,
        detail: topic.outline.slice(0, 2).join(" · "),
        outline: topic.outline.slice(0, 6),
      })),
    })),
    years: [...JAMB_PAST_YEARS].reverse(),
  };
}

/** Build the first user prompt from the student's selected subject focus. */
export function buildSubjectFocusPrompt({
  program,
  subject,
  topics = [],
  years = [],
  request = "",
}: {
  program: WhiteboardProgram;
  subject: string | null | undefined;
  topics?: readonly string[];
  years?: readonly number[];
  request?: string;
}): string {
  const guide = findSubjectGuide(program, subject);
  const label = guide?.label ?? subject ?? "this subject";
  const exam = program === "jamb" ? "JAMB" : "JUPEB";
  const cleanRequest = request.replace(/\s+/g, " ").trim();
  const focus = normalizeSubjectFocus(topics, years);
  const view = subjectSyllabusFor(program, subject);
  const allTopics = view.sections.flatMap((section) => section.topics);
  const selectedTopics = focus.syllabusTopics
    .map((title) => allTopics.find((topic) => topic.title.toLowerCase() === title.toLowerCase()))
    .filter((topic): topic is SubjectFocusTopic => Boolean(topic));

  const pieces: string[] = [];
  if (cleanRequest) {
    pieces.push(cleanRequest);
  } else if (focus.syllabusTopics.length > 0) {
    pieces.push(
      `Teach me these ${label} topics for ${exam} on the whiteboard: ${focus.syllabusTopics
        .map((title) => `"${title}"`)
        .join(", ")}. Build the lesson around them and cover the key ideas with worked examples.`,
    );
  } else {
    pieces.push(
      `Teach me one high-yield ${label} topic for ${exam} on the whiteboard. Put the key idea, a worked example and the exam trap on the board, then explain it simply.`,
    );
  }

  const topicNotes = selectedTopics
    .map((topic) => {
      const outline = topic.outline.slice(0, 3).join("; ");
      return outline ? `"${topic.title}" (${outline})` : `"${topic.title}"`;
    })
    .join("; ");
  if (topicNotes) {
    pieces.push(`Syllabus topics to cover: ${topicNotes}.`);
  } else if (focus.syllabusTopics.length > 0) {
    pieces.push(`Syllabus topics to cover: ${focus.syllabusTopics.join("; ")}.`);
  }

  if (focus.pastQuestionYears.length > 0) {
    pieces.push(
      `Past-question years to use as exam-style focus: ${focus.pastQuestionYears.join(", ")}. Match their style and difficulty, and do not claim a specific question or answer key comes from a year unless it is supplied in the attached material.`,
    );
  }
  return pieces.join(" ");
}
