import { JAMB_SYLLABUS, type JambSyllabusSubjectId } from "@/lib/jamb-syllabus";
import { STUDY_YEARS, JAMB_PAST_YEARS } from "@/types/study-questions";
import { SYLLABUSES } from "@/types/syllabus";
import { findSubjectGuide, type WhiteboardProgram } from "@/lib/whiteboard-tutor";
import {
  MAX_SUBJECT_FOCUS_TOPICS,
  MAX_SUBJECT_FOCUS_YEARS,
  normalizeSubjectFocusValues,
  type WhiteboardSubjectFocus,
} from "@/lib/whiteboard-focus-progress";
import {
  buildVerifiedQueueUserNote,
  type WhiteboardPastQuestion,
} from "@/lib/whiteboard-past-questions";

export {
  MAX_SUBJECT_FOCUS_TOPICS,
  MAX_SUBJECT_FOCUS_YEARS,
  type WhiteboardSubjectFocus,
};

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
  return normalizeSubjectFocusValues(topics, years);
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
  verifiedQuestions = null,
}: {
  program: WhiteboardProgram;
  subject: string | null | undefined;
  topics?: readonly string[];
  years?: readonly number[];
  request?: string;
  /** Verified question-bank rows loaded for the selected years, in queue order. */
  verifiedQuestions?: readonly WhiteboardPastQuestion[] | null;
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
  const verified = [...(verifiedQuestions ?? [])]
    .filter((question) => focus.pastQuestionYears.includes(question.year))
    .sort((a, b) => {
      if (a.year !== b.year) return b.year - a.year;
      if (a.order !== b.order) return a.order - b.order;
      return a.id.localeCompare(b.id);
    });
  const verifiedByYear = new Map<number, WhiteboardPastQuestion[]>();
  for (const question of verified) {
    const list = verifiedByYear.get(question.year) ?? [];
    list.push(question);
    verifiedByYear.set(question.year, list);
  }
  const hasVerified = verified.length > 0;

  const queue = [
    ...focus.syllabusTopics.map((title) => `syllabus topic "${title}"`),
    ...focus.pastQuestionYears.flatMap((year) => {
      const yearQuestions = verifiedByYear.get(year) ?? [];
      if (!yearQuestions.length) return [`${year} exam-style practice`];
      return yearQuestions.map(
        (question, index) =>
          `${year} verified past question ${index + 1} of ${yearQuestions.length}`,
      );
    }),
  ];
  const queueLine = queue.map((entry, index) => `${index + 1}) ${entry}`).join("; ");

  const pieces: string[] = [];
  if (cleanRequest) {
    pieces.push(cleanRequest);
  } else if (focus.syllabusTopics.length > 0) {
    pieces.push(
      `Teach me my selected ${label} topics for ${exam} on the whiteboard ONE AT A TIME, in this exact order: ${queueLine}. Start with item 1 only: "${focus.syllabusTopics[0]}". Do not cover later selected topics or years yet; I will tap Keep teaching for each next item.`,
    );
  } else if (focus.pastQuestionYears.length > 0) {
    const firstYear = focus.pastQuestionYears[0];
    const firstVerifiedCount = (verifiedByYear.get(firstYear) ?? []).length;
    if (firstVerifiedCount > 0) {
      pieces.push(
        `Teach me ${label} past-question practice for ${exam} on the whiteboard ONE VERIFIED QUESTION AT A TIME, in this exact order: ${queueLine}. Start with item 1 only: the first verified ${firstYear} question from the question bank. Teach actual verified question-bank records first to last; for any year with no verified record, use clearly framed original exam-style practice only. Do not cover later items yet; I will tap Keep teaching for each next one. Never claim a question or answer key is an official exam-board paper or key.`,
      );
    } else {
      pieces.push(
        `Teach me ${label} past-question practice for ${exam} on the whiteboard ONE YEAR AT A TIME, in this exact order: ${queueLine}. Start with item 1 only: create ONE original exam-style question matched to ${focus.pastQuestionYears[0]}'s style and difficulty on a high-yield ${label} topic. Do not cover later selected years yet; I will tap Keep teaching for each next one. Never claim the question is an actual ${focus.pastQuestionYears[0]} paper or invent a recalled question or answer key.`,
      );
    }
  } else {
    pieces.push(
      `Teach me one high-yield ${label} topic for ${exam} on the whiteboard. Put the key idea, a worked example and the exam trap on the board, then explain it simply.`,
    );
  }

  if (cleanRequest && queue.length > 0) {
    const firstVerifiedCount = (verifiedByYear.get(focus.pastQuestionYears[0]) ?? []).length;
    const firstItem =
      focus.syllabusTopics.length > 0
        ? `"${focus.syllabusTopics[0]}"`
        : firstVerifiedCount > 0
          ? `${focus.pastQuestionYears[0]} verified past question 1 of ${firstVerifiedCount}`
          : `${focus.pastQuestionYears[0]} exam-style practice`;
    pieces.push(
      `Focus queue for this lesson (cover ONE item per chapter, in this exact order): ${queueLine}. Start with item 1 only (${firstItem}); use my request above as the angle for this first chapter and do not cover later selected items until I tap Keep teaching.`,
    );
    if (focus.pastQuestionYears.length > 0) {
      pieces.push(
        hasVerified
          ? "For years with verified question-bank records, teach those exact questions one by one first to last; for years without verified records, create clearly framed original exam-style questions matched to the year's style and difficulty, and never claim any question or answer key is an official board paper or key."
          : "For past-question years, create original exam-style questions matched to the year's style and difficulty; never claim a question or answer key comes from that year.",
      );
    }
  } else if (!cleanRequest && focus.pastQuestionYears.length > 0 && focus.syllabusTopics.length > 0) {
    pieces.push(
      hasVerified
        ? "Later in this queue, teach verified question-bank records for years that have them (first to last); for years without verified records, treat them as exam-style focus only with original questions matched to the year's style and difficulty. Never claim any question or answer key is an official board paper or key."
        : `Later in this queue, treat the past-question years as exam-style focus only: create original questions matched to each year's style and difficulty, and never claim a question or answer key comes from a year.`,
    );
  }

  if (verified.length > 0) {
    pieces.push(buildVerifiedQueueUserNote(verified));
  }

  const topicNotes = selectedTopics
    .map((topic) => {
      const outline = topic.outline.slice(0, 3).join("; ");
      return outline ? `"${topic.title}" (${outline})` : `"${topic.title}"`;
    })
    .join("; ");
  if (topicNotes) {
    pieces.push(
      `Syllabus outline reference for the selected topics (teach in queue order, not all at once): ${topicNotes}.`,
    );
  } else if (focus.syllabusTopics.length > 0) {
    pieces.push(`Syllabus topics in the queue: ${focus.syllabusTopics.join("; ")}.`);
  }

  if (focus.pastQuestionYears.length > 0) {
    pieces.push(
      hasVerified
        ? `Selected past-question years: ${focus.pastQuestionYears.join(", ")}. Teach the supplied verified question-bank records one by one in queue order (newest year first, first to last inside each year); use clearly framed original exam-style practice only for years with no verified record. Never claim an official board paper or official answer key, and do not claim a specific question or answer key comes from a year unless it is supplied in the attached material.`
        : `Selected past-question years for exam-style focus, one at a time in queue order: ${focus.pastQuestionYears.join(", ")}. Match their style and difficulty, and do not claim a specific question or answer key comes from a year unless it is supplied in the attached material.`,
    );
  }
  return pieces.join(" ");
}
