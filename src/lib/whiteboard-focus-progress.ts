/**
 * Pure, ordered subject-focus helpers shared by the whiteboard prompt,
 * launcher and continuation flow. No dependency on the tutor/session module,
 * so both the tutor and subject-focus imports can safely use it.
 */

export const MAX_SUBJECT_FOCUS_TOPICS = 6;
export const MAX_SUBJECT_FOCUS_YEARS = 8;
export const MIN_SUBJECT_FOCUS_YEAR = 1978;
export const MAX_SUBJECT_FOCUS_YEAR = 2100;

export interface WhiteboardSubjectFocus {
  syllabusTopics: string[];
  pastQuestionYears: number[];
}

export interface NormalizeFocusOptions {
  /** Topic titles are capped to 80 chars when sent to the prompt. */
  topicLimit?: number;
}

export function normalizeSubjectFocusValues(
  topics: readonly unknown[] | null | undefined,
  years: readonly unknown[] | null | undefined,
  options: NormalizeFocusOptions = {},
): WhiteboardSubjectFocus {
  const topicLimit = options.topicLimit ?? 120;
  const cleanTopics: string[] = [];
  for (const raw of Array.isArray(topics) ? topics : []) {
    if (typeof raw !== "string") continue;
    const title = raw.replace(/\s+/g, " ").trim().slice(0, topicLimit).trim();
    if (!title || cleanTopics.some((entry) => entry.toLowerCase() === title.toLowerCase())) {
      continue;
    }
    cleanTopics.push(title);
    if (cleanTopics.length >= MAX_SUBJECT_FOCUS_TOPICS) break;
  }

  const cleanYears: number[] = [];
  for (const raw of Array.isArray(years) ? years : []) {
    const year = typeof raw === "number" ? raw : Number(raw);
    if (
      !Number.isInteger(year) ||
      year < MIN_SUBJECT_FOCUS_YEAR ||
      year > MAX_SUBJECT_FOCUS_YEAR ||
      cleanYears.includes(year)
    ) {
      continue;
    }
    cleanYears.push(year);
    if (cleanYears.length >= MAX_SUBJECT_FOCUS_YEARS) break;
  }
  cleanYears.sort((a, b) => b - a);
  return { syllabusTopics: cleanTopics, pastQuestionYears: cleanYears };
}

export interface FocusTopicItem {
  kind: "topic";
  title: string;
  /** 1-based position in the combined queue. */
  position: number;
}

export interface FocusYearItem {
  kind: "year";
  year: number;
  /** 1-based position in the combined queue. */
  position: number;
}

export interface FocusQuestionItem {
  kind: "question";
  questionId: string;
  year: number;
  /** 1-based position inside the verified questions for this year. */
  questionNumber: number;
  /** Number of verified questions for this year. */
  questionCount: number;
  /** 1-based position in the combined queue. */
  position: number;
}

/** Minimal structural shape accepted from the verified question queue. */
export interface VerifiedFocusQuestion {
  id: string;
  year: number;
  order?: number;
}

export type FocusItem = FocusTopicItem | FocusYearItem | FocusQuestionItem;

export type FocusStatus = "done" | "current" | "upcoming";

export interface FocusQueueEntry extends FocusItem {
  status: FocusStatus;
}

export interface ResolveFocusProgressOptions {
  /**
   * True when this turn is meant to teach the next queue item (an opening
   * lesson or Keep teaching). False for follow-ups and checkpoint help, which
   * stay inside the last taught item.
   */
  advancing?: boolean;
  /** Legacy fallback: a stored board with focus fields has taught one item. */
  hasBoard?: boolean;
}

export interface WhiteboardFocusProgress {
  items: FocusItem[];
  entries: FocusQueueEntry[];
  total: number;
  completed: number;
  activeIndex: number | null;
  active: FocusQueueEntry | null;
  allComplete: boolean;
  /** True only when an advancing turn still has a current item to teach. */
  canAdvance: boolean;
  afterAdvance: number;
  /** First item not marked complete (the next uncompleted queue entry). */
  next: FocusItem | null;
}

export function focusItemLabel(item: FocusItem): string {
  if (item.kind === "topic") return `Syllabus topic "${item.title}"`;
  if (item.kind === "year") return `Past-question year ${item.year}`;
  return `Verified ${item.year} past question ${item.questionNumber} of ${item.questionCount}`;
}

export function focusItemShortLabel(item: FocusItem): string {
  if (item.kind === "topic") return item.title;
  if (item.kind === "year") return `${item.year} past-question style`;
  return `Verified ${item.year} past question ${item.questionNumber}`;
}

export function resolveWhiteboardFocusProgress(
  focus: {
    syllabusTopics?: readonly unknown[] | null;
    pastQuestionYears?: readonly unknown[] | null;
    verifiedQuestions?: readonly VerifiedFocusQuestion[] | null;
  },
  completedValue: unknown,
  options: ResolveFocusProgressOptions = {},
): WhiteboardFocusProgress {
  const clean = normalizeSubjectFocusValues(
    focus.syllabusTopics,
    focus.pastQuestionYears,
  );
  const verified = (Array.isArray(focus.verifiedQuestions) ? focus.verifiedQuestions : [])
    .filter(
      (entry): entry is VerifiedFocusQuestion =>
        Boolean(entry) &&
        typeof entry.id === "string" &&
        entry.id.length > 0 &&
        Number.isInteger(entry.year),
    );
  const items: FocusItem[] = [
    ...clean.syllabusTopics.map(
      (title, index): FocusTopicItem => ({
        kind: "topic",
        title,
        position: index + 1,
      }),
    ),
  ];
  for (const year of clean.pastQuestionYears) {
    const yearQuestions = verified
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => entry.year === year)
      .sort((a, b) => {
        const aOrder = typeof a.entry.order === "number" && Number.isFinite(a.entry.order)
          ? a.entry.order
          : a.index + 1;
        const bOrder = typeof b.entry.order === "number" && Number.isFinite(b.entry.order)
          ? b.entry.order
          : b.index + 1;
        if (aOrder !== bOrder) return aOrder - bOrder;
        return a.entry.id.localeCompare(b.entry.id);
      })
      .map(({ entry }) => entry);
    if (yearQuestions.length > 0) {
      yearQuestions.forEach((entry, index) => {
        items.push({
          kind: "question",
          questionId: entry.id,
          year,
          questionNumber: index + 1,
          questionCount: yearQuestions.length,
          position: items.length + 1,
        });
      });
    } else {
      items.push({
        kind: "year",
        year,
        position: items.length + 1,
      });
    }
  }
  const total = items.length;
  if (total === 0) {
    return {
      items,
      entries: [],
      total: 0,
      completed: 0,
      activeIndex: null,
      active: null,
      allComplete: false,
      canAdvance: false,
      afterAdvance: 0,
      next: null,
    };
  }

  const explicit =
    typeof completedValue === "number" && Number.isInteger(completedValue)
      ? completedValue
      : null;
  const fallback = options.hasBoard ? 1 : 0;
  const completed = Math.min(total, Math.max(0, explicit ?? fallback));
  const allComplete = completed >= total;
  const advancing = options.advancing === true;
  let activeIndex: number | null = null;
  if (!allComplete) {
    activeIndex = advancing ? completed : completed > 0 ? completed - 1 : 0;
  }

  const entries: FocusQueueEntry[] = items.map((item, index) => {
    const status: FocusStatus = allComplete
      ? "done"
      : activeIndex !== null && index < activeIndex
        ? "done"
        : index === activeIndex
          ? "current"
          : "upcoming";
    return { ...item, status };
  });
  const active = activeIndex === null ? null : entries[activeIndex];
  const canAdvance = advancing && activeIndex !== null;
  return {
    items,
    entries,
    total,
    completed,
    activeIndex,
    active,
    allComplete,
    canAdvance,
    afterAdvance: canAdvance ? Math.min(total, completed + 1) : completed,
    next: items[completed] ?? null,
  };
}
