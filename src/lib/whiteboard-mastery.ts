import type { WhiteboardProgram, WhiteboardSession } from "@/lib/whiteboard-tutor";
import {
  findWeakCheckpoint,
  normalizeWhiteboardLearnerMemory,
  type WhiteboardLearnerMemory,
} from "@/lib/whiteboard-learner-memory";
import { getJambMissionSummary } from "@/lib/jamb-daily-mission";
import { JAMB_QUESTION_BANK_SUBJECTS } from "@/lib/jamb-config";

/**
 * Shared mastery bridge for the Whiteboard Tutor.
 *
 * Reads account-scoped study evidence (JUPEB and JAMB local stores) plus
 * whiteboard checkpoint memory and turns it into (1) a compact prompt context
 * and (2) real continuation links for spaced review and past-question practice.
 * Only completed tasks and graded work can flag weakness; unfinished tasks are
 * never treated as negative evidence, and a single score never claims mastery.
 */

export interface WhiteboardContinuationLink {
  id: "review" | "practice" | "syllabus";
  label: string;
  to: string;
  hint: string;
}

export interface WhiteboardMasterySnapshot {
  program: WhiteboardProgram;
  hasEvidence: boolean;
  weakTopics: string[];
  dueReviews: number;
  completedTasks: number;
  syllabusPercent: number | null;
  promptContext: string;
  links: WhiteboardContinuationLink[];
}

export interface WhiteboardMasteryStores {
  /** JUPEB 30-day study sessions (`study-sessions`). */
  sessions?: unknown;
  /** JUPEB graded daily mission history (`daily-mission-history`). */
  missionHistory?: unknown;
  /** JUPEB per-question review dates (`study-progress`). */
  studyProgress?: unknown;
  /** JAMB 30-day study sessions (`jamb-30-day-study-sessions-v1`). */
  jambSessions?: unknown;
  /** JAMB practice answers (`jamb-practice-answers`). */
  jambPracticeAnswers?: unknown;
  /** JAMB spaced-review state (`jamb-review-progress`). */
  jambReviewProgress?: unknown;
  /** JAMB syllabus topic state map (`jamb-syllabus-progress-v1`). */
  jambSyllabusProgress?: unknown;
  /** JAMB graded mission history (`jamb-daily-mission-history`). */
  jambMissionHistory?: unknown;
}

export interface BuildWhiteboardMasteryOptions {
  userId?: string | null;
  program: WhiteboardProgram;
  /** Active subject or lesson topic, used for normalised practice links. */
  subject?: string | null;
  learnerMemory?: WhiteboardLearnerMemory | null;
  /** Current session; checkpoint mistakes count as fresh evidence. */
  session?: WhiteboardSession | null;
  now?: number;
  /** Injectable stores for unit tests; otherwise read from localStorage. */
  stores?: WhiteboardMasteryStores;
}

const WEAK_THRESHOLD = 70;
const MAX_WEAK_TOPICS = 5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cleanLabel(value: unknown, max = 64): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function timestampOf(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string" || !value.trim()) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function prettySubject(value: unknown): string {
  const text = cleanLabel(value, 48);
  if (!text) return "";
  return text.replace(/[_-]+/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function readAccountStore(userId: string | null | undefined, key: string): unknown {
  if (!userId || typeof window === "undefined") return undefined;
  try {
    const raw = window.localStorage.getItem(`u:${userId}:${key}`);
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function readWhiteboardMasteryStores(
  userId: string | null | undefined,
): WhiteboardMasteryStores {
  return {
    sessions: readAccountStore(userId, "study-sessions"),
    missionHistory: readAccountStore(userId, "daily-mission-history"),
    studyProgress: readAccountStore(userId, "study-progress"),
    jambSessions: readAccountStore(userId, "jamb-30-day-study-sessions-v1"),
    jambPracticeAnswers: readAccountStore(userId, "jamb-practice-answers"),
    jambReviewProgress: readAccountStore(userId, "jamb-review-progress"),
    jambSyllabusProgress: readAccountStore(userId, "jamb-syllabus-progress-v1"),
    jambMissionHistory: readAccountStore(userId, "jamb-daily-mission-history"),
  };
}

const JAMB_SLUG_ALIASES: Record<string, string> = {
  math: "mathematics",
  maths: "mathematics",
  mathematics: "mathematics",
  english: "use_of_english",
  english_language: "use_of_english",
  use_of_english: "use_of_english",
  literature: "literature_in_english",
  literature_in_english: "literature_in_english",
  agric: "agricultural_science",
  agricultural_science: "agricultural_science",
  account: "accounts",
  accounts: "accounts",
  accounting: "accounts",
  principles_of_accounts: "accounts",
  computer_science: "computer_studies",
  computer_studies: "computer_studies",
  pe: "physical_education",
  physical_education: "physical_education",
  home_economics: "home_economics",
  fine_art: "fine_arts",
  fine_arts: "fine_arts",
  crk: "crk",
  irk: "irk",
};

const JAMB_SUBJECT_SET = new Set<string>(JAMB_QUESTION_BANK_SUBJECTS);

/** Normalise any label (math, Use of English, `use_of_english`) to a JAMB slug. */
export function normalizeJambSubjectSlug(subject: string | null | undefined): string | null {
  const raw = cleanLabel(subject, 64).toLowerCase();
  if (!raw) return null;
  const key = raw.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const alias = JAMB_SLUG_ALIASES[key] ?? key;
  if (JAMB_SUBJECT_SET.has(alias)) return alias;
  if (JAMB_SUBJECT_SET.has(key)) return key;
  return null;
}

export function buildWhiteboardContinuationLinks(
  program: WhiteboardProgram,
  subject?: string | null,
  fallbackSubject?: string | null,
): WhiteboardContinuationLink[] {
  if (program === "jamb") {
    const slug =
      normalizeJambSubjectSlug(subject) ??
      normalizeJambSubjectSlug(fallbackSubject) ??
      "physics";
    const encoded = encodeURIComponent(slug);
    return [
      {
        id: "review",
        label: "Review due questions",
        to: `/jamb/study?mode=review&subject=${encoded}`,
        hint: "Open JAMB Study in spaced-review mode for due questions.",
      },
      {
        id: "practice",
        label: "Practise past questions",
        to: `/jamb/past-questions?subject=${encoded}`,
        hint: "Open this subject's reviewed JAMB past questions.",
      },
    ];
  }
  return [
    {
      id: "practice",
      label: "Practise past questions",
      to: "/past-questions",
      hint: "Apply the idea to JUPEB past questions.",
    },
    {
      id: "syllabus",
      label: "Track syllabus progress",
      to: "/syllabus",
      hint: "Return to your JUPEB study plan and review schedule.",
    },
  ];
}

interface WeakSignal {
  label: string;
  subject: string | null;
  weight: number;
  at: number;
  order: number;
}

function topicLabels(topics: unknown): string[] {
  return arrayOf(topics)
    .map((topic) => {
      if (!isRecord(topic)) return "";
      return cleanLabel(topic.name ?? topic.title ?? topic.topic ?? topic.subject);
    })
    .filter(Boolean);
}

export function buildWhiteboardMasterySnapshot(
  options: BuildWhiteboardMasteryOptions,
): WhiteboardMasterySnapshot {
  const now = options.now ?? Date.now();
  const stores = options.stores ?? readWhiteboardMasteryStores(options.userId);
  const weak = new Map<string, WeakSignal>();
  let order = 0;
  let completedTasks = 0;
  let dueReviews = 0;
  let syllabusPercent: number | null = null;
  let reviewedQuestionRecords = 0;

  const addWeak = (
    rawLabel: unknown,
    rawSubject: unknown,
    weight: number,
    at = 0,
  ) => {
    const label = cleanLabel(rawLabel);
    if (!label) return;
    const subject = cleanLabel(rawSubject, 48) || null;
    const key = `${(subject ?? "").toLowerCase()}|${label.toLowerCase()}`;
    const existing = weak.get(key);
    if (existing) {
      existing.weight += Math.max(1, weight);
      existing.at = Math.max(existing.at, at);
      return;
    }
    weak.set(key, {
      label,
      subject,
      weight: Math.max(1, weight),
      at,
      order: order++,
    });
  };

  const collectTaskWeakness = (
    task: Record<string, unknown>,
    fallbackTopics?: unknown,
  ) => {
    if (task.isCompleted !== true) return; // unfinished work is never negative evidence
    completedTasks += 1;
    const mastery = finiteNumber(task.masteryScore);
    if (mastery === null || mastery >= WEAK_THRESHOLD) return;
    const subject = cleanLabel(task.subject, 48) || null;
    let labels = topicLabels(task.topics);
    if (!labels.length && fallbackTopics) labels = topicLabels(fallbackTopics);
    if (!labels.length && subject) labels = [prettySubject(subject)];
    const at = timestampOf(task.completedAt);
    for (const label of labels) {
      addWeak(label, subject, WEAK_THRESHOLD - mastery, at);
    }
  };

  if (options.program === "jupeb") {
    for (const rawSession of arrayOf(stores.sessions)) {
      if (!isRecord(rawSession)) continue;
      const progress = isRecord(rawSession.progress) ? rawSession.progress : null;
      if (!progress) continue;
      const overall = finiteNumber(progress.overallProgress);
      if (overall !== null && overall >= 0 && overall <= 100) {
        syllabusPercent = Math.max(syllabusPercent ?? 0, Math.round(overall));
      }
      for (const rawTask of arrayOf(progress.dailyTasks)) {
        if (isRecord(rawTask)) collectTaskWeakness(rawTask);
      }
    }

    for (const rawMission of arrayOf(stores.missionHistory)) {
      if (!isRecord(rawMission)) continue;
      const best = finiteNumber(rawMission.bestAccuracy);
      if (best === null) continue; // ungraded mission
      if (best >= WEAK_THRESHOLD) continue;
      const subject = cleanLabel(rawMission.subject, 48) || null;
      const label =
        cleanLabel(rawMission.topicName) ||
        cleanLabel(rawMission.lessonTitle) ||
        prettySubject(subject);
      addWeak(label, subject, WEAK_THRESHOLD - best, timestampOf(rawMission.updatedAt));
    }

    if (isRecord(stores.studyProgress)) {
      for (const entry of Object.values(stores.studyProgress)) {
        if (!isRecord(entry)) continue;
        reviewedQuestionRecords += 1;
        const next = timestampOf(entry.nextReview);
        if (next > 0 && next <= now) dueReviews += 1;
      }
    }
  } else {
    for (const rawSession of arrayOf(stores.jambSessions)) {
      if (!isRecord(rawSession)) continue;
      const progress = isRecord(rawSession.progress) ? rawSession.progress : null;
      if (!progress) continue;
      const overall = finiteNumber(progress.overallProgress);
      if (overall !== null && overall >= 0 && overall <= 100) {
        syllabusPercent = Math.max(syllabusPercent ?? 0, Math.round(overall));
      }
      for (const rawTask of arrayOf(progress.dailyTasks)) {
        if (isRecord(rawTask)) collectTaskWeakness(rawTask);
      }
    }

    for (const rawMission of arrayOf(stores.jambMissionHistory)) {
      if (!isRecord(rawMission)) continue;
      let accuracy: number | null = null;
      let gradable = 0;
      try {
        const summary = getJambMissionSummary(rawMission as never);
        accuracy = summary.accuracy;
        gradable = summary.gradableQuestions;
      } catch {
        continue;
      }
      if (accuracy === null || gradable === 0) continue;
      if (accuracy >= WEAK_THRESHOLD) continue;
      const subject = cleanLabel(rawMission.subject, 48) || null;
      addWeak(
        prettySubject(subject),
        subject,
        WEAK_THRESHOLD - accuracy,
        timestampOf(rawMission.updatedAt),
      );
    }

    if (isRecord(stores.jambReviewProgress)) {
      for (const entry of Object.values(stores.jambReviewProgress)) {
        if (!isRecord(entry)) continue;
        reviewedQuestionRecords += 1;
        const next = finiteNumber(entry.nextReviewAt);
        if (next !== null && next <= now) dueReviews += 1;
      }
    }

    if (isRecord(stores.jambSyllabusProgress)) {
      let completed = 0;
      let tracked = 0;
      for (const entry of Object.values(stores.jambSyllabusProgress)) {
        if (!isRecord(entry)) continue;
        if (entry.state !== "completed" && entry.state !== "in_progress") continue;
        tracked += 1;
        if (entry.state === "completed") completed += 1;
      }
      if (tracked > 0) {
        const trackedPercent = Math.round((completed / tracked) * 100);
        syllabusPercent = syllabusPercent === null
          ? trackedPercent
          : Math.max(syllabusPercent, trackedPercent);
      }
    }
  }

  // Whiteboard checkpoint evidence from previous lessons and this lesson.
  const memory = normalizeWhiteboardLearnerMemory(options.learnerMemory);
  for (const stat of Object.values(memory.skills)) {
    if (stat.incorrect <= 0) continue;
    const total = Math.max(1, stat.correct + stat.incorrect);
    addWeak(stat.label, stat.subject, Math.round((stat.incorrect / total) * 100), stat.lastAt);
  }
  if (options.session) {
    const lessonWeak = findWeakCheckpoint(options.session);
    if (lessonWeak) {
      addWeak(lessonWeak.label, options.session.subject, 65, options.session.stats?.lastActiveAt ?? 0);
    }
  }

  const rankedWeak = [...weak.values()].sort((a, b) =>
    b.weight - a.weight || b.at - a.at || a.order - b.order,
  );
  const weakTopics = rankedWeak.slice(0, MAX_WEAK_TOPICS).map((entry) => entry.label);
  const primaryWeakSubject = rankedWeak.find((entry) => entry.subject)?.subject ?? null;

  const lines: string[] = [];
  if (weakTopics.length > 0) {
    lines.push(
      `Weighted evidence flags these for verification before assuming mastery (not a diagnosis): ${weakTopics.join("; ")}.`,
    );
  }
  if (dueReviews > 0) {
    lines.push(
      `${dueReviews} spaced-review question${dueReviews === 1 ? " is" : "s are"} due now.`,
    );
  } else if (reviewedQuestionRecords > 0) {
    lines.push("No reviewed question is currently due in spaced review.");
  }
  if (completedTasks > 0) {
    lines.push(
      `${completedTasks} study task${completedTasks === 1 ? " is" : "s are"} completed on record${
        syllabusPercent !== null ? `; overall syllabus progress is about ${syllabusPercent}%` : ""
      }.`,
    );
  } else if (syllabusPercent !== null) {
    lines.push(
      `Overall syllabus progress is about ${syllabusPercent}% — that is coverage, not proof of mastery.`,
    );
  }
  if (lines.length > 0) {
    lines.push(
      "Use this only as weighted background to choose diagnostic depth and next practice. One score never proves mastery or weakness; verify with a fresh question, never read stored data aloud, and never call unfinished tasks weak.",
    );
  }

  return {
    program: options.program,
    hasEvidence: lines.length > 0,
    weakTopics,
    dueReviews,
    completedTasks,
    syllabusPercent,
    promptContext: lines.join("\n"),
    links: buildWhiteboardContinuationLinks(
      options.program,
      options.subject ?? primaryWeakSubject,
      primaryWeakSubject,
    ),
  };
}
