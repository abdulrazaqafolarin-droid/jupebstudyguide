import {
  JAMB_SYLLABUS,
  JAMB_SYLLABUS_SUBJECTS,
  type JambSyllabusSubjectId,
} from "@/lib/jamb-syllabus";
import { JAMB_SUBJECTS, JAMB_SUBJECT_INFO, isJambSubject, type JambSubject } from "@/lib/jamb-config";
import type { JambSyllabusSubject } from "@/lib/jamb-syllabus-service";

export const JAMB_PLAN_DAYS = 30;
export type JambPlanSubject = JambSubject;
export type JambPlanStatus = "active" | "paused" | "completed";

/**
 * Every one of the 25 catalogue subjects can anchor a plan. Topics come from
 * the database-backed syllabus catalogue; the five subjects that also exist in
 * the reviewed static file keep using it so their AI-tutor context, provenance
 * and offline behaviour stay exactly as before.
 */
const STATIC_SYLLABUS_ID_BY_PLAN_SUBJECT: Partial<Record<JambPlanSubject, JambSyllabusSubjectId>> = {
  use_of_english: "use_of_english",
  mathematics: "math",
  physics: "physics",
  chemistry: "chemistry",
  biology: "biology",
};

/** Sessions saved before the planner opened to all subjects called Mathematics "math". */
const LEGACY_PLAN_SUBJECT_IDS: Record<string, JambSubject> = {
  math: "mathematics",
};

/** English first, then the verified catalogue order (Mathematics first). */
const PLAN_SUBJECT_ORDER: JambPlanSubject[] = ["use_of_english", ...JAMB_SUBJECTS];

/**
 * Validates a plan subject id and upgrades the legacy "math" id. Returns null
 * for anything outside the JAMB catalogue.
 */
export function toJambPlanSubject(value: string): JambPlanSubject | null {
  if (isJambSubject(value)) return value;
  return LEGACY_PLAN_SUBJECT_IDS[value] ?? null;
}

/** Keeps the student's chosen order, de-duplicated and catalogue-valid. */
export function getPreferredJambPlanSubjects(
  subjects: readonly JambSubject[],
): JambPlanSubject[] {
  const mapped = subjects
    .map(toJambPlanSubject)
    .filter((subject): subject is JambPlanSubject => Boolean(subject));
  return [...new Set(mapped)];
}

export interface JambPlanTopic {
  id: string;
  number: string;
  title: string;
  sectionTitle: string;
  subject: JambPlanSubject;
  outline: string[];
  objectives: string[];
  sourcePages: number[];
}

export interface JambDailyTask {
  day: number;
  subject: JambPlanSubject;
  topics: JambPlanTopic[];
  learningObjectives: string[];
  checkpointQuestions: string[];
  notes?: string;
  completedObjectiveIndexes?: number[];
  isCompleted: boolean;
  completedAt?: string;
  masteryScore?: number;
}

export interface JambStudyProgress {
  subjects: JambPlanSubject[];
  currentDay: number;
  dailyTasks: JambDailyTask[];
  startedAt: string;
  lastStudiedAt?: string;
  overallProgress: number;
  subjectProgress: Partial<Record<JambPlanSubject, number>>;
}

export interface JambStudySession {
  id: string;
  name: string;
  subjects: JambPlanSubject[];
  status: JambPlanStatus;
  progress: JambStudyProgress;
  startDate: string;
  dailyGoalMinutes: number;
  createdAt: string;
  updatedAt: string;
}

/** Keep the visible next-day pointer monotonic when older days are revisited. */
export function advanceJambPlanCurrentDay(currentDay: number, completedDay: number): number {
  return Math.max(currentDay, Math.min(completedDay + 1, JAMB_PLAN_DAYS));
}

export type JambPlanPacingTone = "positive" | "warning" | "neutral";

export interface JambPlanPacing {
  /** The day the calendar says the student should be on (1-30). */
  scheduledDay: number;
  /** Whole days ahead (+) or behind (-) that schedule. */
  delta: number;
  label: string;
  tone: JambPlanPacingTone;
}

function startOfLocalDay(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

/** Parse a stored `YYYY-MM-DD` key as a local calendar day, not UTC midnight. */
function parseLocalDateKey(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return new Date(value);
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/**
 * A 30-day plan is time-bound, so "Day 5 of 30" alone does not tell a student
 * whether they are keeping up. Compare the visible progress day with the day
 * the calendar expects and phrase the gap in plain language.
 */
export function getJambPlanPacing(
  session: Pick<JambStudySession, "status" | "startDate" | "progress">,
  today = new Date(),
): JambPlanPacing {
  if (session.status === "completed") {
    return { scheduledDay: JAMB_PLAN_DAYS, delta: 0, label: "Completed", tone: "positive" };
  }
  if (session.status === "paused") {
    return { scheduledDay: session.progress.currentDay, delta: 0, label: "Paused", tone: "neutral" };
  }

  const start = startOfLocalDay(parseLocalDateKey(session.startDate));
  const now = startOfLocalDay(today);
  const dayIndex = Math.floor((now.getTime() - start.getTime()) / 86_400_000);

  if (dayIndex < 0) {
    const days = Math.abs(dayIndex);
    return {
      scheduledDay: 1,
      delta: 0,
      label: `Starts in ${days} ${days === 1 ? "day" : "days"}`,
      tone: "neutral",
    };
  }

  const scheduledDay = Math.min(JAMB_PLAN_DAYS, Math.max(1, dayIndex + 1));
  // Compare against the unclamped calendar day so a plan that ran past day 30
  // keeps reporting how far behind it is instead of flattening to "on track".
  const delta = session.progress.currentDay - (dayIndex + 1);

  if (delta > 0) {
    return {
      scheduledDay,
      delta,
      label: `${delta} ${delta === 1 ? "day" : "days"} ahead`,
      tone: "positive",
    };
  }
  if (delta < 0) {
    const behind = Math.abs(delta);
    return {
      scheduledDay,
      delta,
      label: `${behind} ${behind === 1 ? "day" : "days"} behind`,
      tone: "warning",
    };
  }
  return { scheduledDay, delta: 0, label: "On track", tone: "positive" };
}

export function normalizeJambPlanSubjects(subjects: readonly JambPlanSubject[]): JambPlanSubject[] {
  const normalized = subjects
    .map((subject) => toJambPlanSubject(subject))
    .filter((subject): subject is JambPlanSubject => Boolean(subject));
  const unique = new Set(normalized);
  const ordered = PLAN_SUBJECT_ORDER.filter((subject) => unique.has(subject));
  if (!ordered.includes("use_of_english")) ordered.unshift("use_of_english");
  return ordered;
}

function staticSubjectPlanTopics(staticId: JambSyllabusSubjectId, subject: JambPlanSubject): JambPlanTopic[] {
  return JAMB_SYLLABUS[staticId].sections.flatMap((section) =>
    section.topics.map((topic) => ({
      id: topic.id,
      number: topic.number,
      title: topic.title,
      sectionTitle: section.title,
      subject,
      outline: topic.outline.filter(Boolean),
      objectives: topic.objectives?.filter(Boolean) ?? [],
      sourcePages: [...topic.sourcePages],
    })),
  );
}

/**
 * Builds the topic pool for a plan from the database-backed syllabus
 * catalogue. The five subjects with a reviewed static syllabus keep using that
 * file (richer AI-tutor context and offline availability); every other subject
 * reads its published topics from the catalogue. Subjects missing from both
 * simply contribute no topics and are reported by the caller.
 */
export function buildJambPlanTopicPool(
  selectedSubjects: readonly JambPlanSubject[],
  catalogueSubjects: readonly JambSyllabusSubject[],
): JambPlanTopic[] {
  const selected = normalizeJambPlanSubjects(selectedSubjects);
  const catalogueBySubject = new Map(catalogueSubjects.map((subject) => [subject.id, subject]));

  return selected.flatMap((subject) => {
    const staticId = STATIC_SYLLABUS_ID_BY_PLAN_SUBJECT[subject];
    if (staticId) return staticSubjectPlanTopics(staticId, subject);
    const catalogue = catalogueBySubject.get(subject);
    if (!catalogue) return [];
    return catalogue.sections.flatMap((section) =>
      section.topics.map((topic) => ({
        id: topic.id,
        number: topic.number,
        title: topic.title,
        sectionTitle: section.title,
        subject,
        outline: topic.outline.filter(Boolean),
        objectives: topic.objectives.filter(Boolean),
        sourcePages: [] as number[],
      })),
    );
  });
}

/**
 * Topic pool from the five reviewed static syllabus subjects only. Kept for
 * the legacy offline path; the full 25-subject pool is built with
 * `buildJambPlanTopicPool` from the database-backed catalogue.
 */
export function getJambPlanTopicPool(subjects: readonly JambPlanSubject[]): JambPlanTopic[] {
  const selected = normalizeJambPlanSubjects(subjects);
  return selected.flatMap((subject) => {
    const staticId = STATIC_SYLLABUS_ID_BY_PLAN_SUBJECT[subject];
    return staticId ? staticSubjectPlanTopics(staticId, subject) : [];
  });
}

function buildLearningObjectives(topics: JambPlanTopic[]): string[] {
  return topics.flatMap((topic) => {
    const sourceObjectives = topic.objectives.length > 0
      ? topic.objectives.slice(0, 3)
      : topic.outline.slice(0, 2).map((outline) => `Understand ${outline}`);
    return [`Understand the key ideas in ${topic.title}`, ...sourceObjectives];
  });
}

function buildCheckpoints(topics: JambPlanTopic[]): string[] {
  return topics.flatMap((topic) => [
    `Can you explain ${topic.title} in your own words?`,
    topic.outline[0]
      ? `What should you know about ${topic.outline[0]}?`
      : `What are the important JAMB points in ${topic.title}?`,
  ]);
}

function buildDailyTasks(
  selected: JambPlanSubject[],
  pool: JambPlanTopic[],
  totalDays: number,
): JambDailyTask[] {
  const tasks: JambDailyTask[] = [];
  for (let day = 1; day <= totalDays; day += 1) {
    const start = Math.floor(((day - 1) * pool.length) / totalDays);
    const end = Math.floor((day * pool.length) / totalDays);
    const topics = pool.slice(start, end);
    const subject = topics[0]?.subject ?? selected[(day - 1) % selected.length];
    tasks.push({
      day,
      subject,
      topics,
      learningObjectives: topics.length > 0
        ? buildLearningObjectives(topics)
        : ["Review previous topics", "Practise JAMB past questions", "Strengthen weak areas"],
      checkpointQuestions: topics.length > 0
        ? buildCheckpoints(topics)
        : ["Can you answer questions from the topics covered this week?"],
      isCompleted: false,
    });
  }
  return tasks;
}

/**
 * Split the selected JAMB syllabus topics across exactly 30 study days.
 * Without an explicit pool the plan falls back to the five reviewed static
 * subjects. Callers that support the full 25-subject catalogue pass a pool
 * built with `buildJambPlanTopicPool`. The original subject/topic records are
 * retained so AI tutor links can open the correct JAMB topic.
 */
export function generateJamb30DayTasks(
  subjects: readonly JambPlanSubject[],
  totalDays = JAMB_PLAN_DAYS,
  topicPool?: readonly JambPlanTopic[],
): JambDailyTask[] {
  if (!Number.isInteger(totalDays) || totalDays < 1 || totalDays > 120) {
    throw new RangeError("Study plan length must be between 1 and 120 days.");
  }
  const selected = normalizeJambPlanSubjects(subjects);
  if (selected.length !== 4 || !selected.includes("use_of_english")) {
    throw new Error("A JAMB study plan must contain Use of English and exactly three other subjects.");
  }

  const pool = (topicPool ?? buildJambPlanTopicPool(selected, [])).filter(
    (topic, index, all) => selected.includes(topic.subject) &&
      all.findIndex((candidate) => candidate.id === topic.id) === index,
  );
  if (pool.length === 0) {
    throw new Error("No JAMB syllabus topics are available for the selected subjects.");
  }
  const missing = selected.filter(
    (subject) => !pool.some((topic) => topic.subject === subject),
  );
  if (missing.length > 0) {
    const labels = missing.map((subject) => JAMB_SUBJECT_INFO[subject].label);
    throw new Error(`No JAMB syllabus topics are available for: ${labels.join(", ")}.`);
  }

  return buildDailyTasks(selected, pool, totalDays);
}

/** Rebalance only the unstarted days while preserving completed/locked work. */
export function reorderJambStudySessionSubjects(
  session: JambStudySession,
  orderedSubjects: readonly JambPlanSubject[],
): JambStudySession {
  const allowed = new Set(session.subjects);
  const subjectOrder = orderedSubjects.filter((subject, index) =>
    allowed.has(subject) && orderedSubjects.indexOf(subject) === index,
  );
  for (const subject of session.subjects) {
    if (!subjectOrder.includes(subject)) subjectOrder.push(subject);
  }

  const locked = session.progress.dailyTasks.filter((task) =>
    task.isCompleted || task.day < session.progress.currentDay,
  );
  const lockedDays = new Set(locked.map((task) => task.day));
  const coveredTopicIds = new Set(locked.flatMap((task) => task.topics.map((topic) => topic.id)));

  // The session's own tasks already contain every scheduled topic, so the
  // inventory is rebuilt from them. This works for all 25 subjects without
  // re-reading the syllabus catalogue.
  const pool: JambPlanTopic[] = [];
  for (const subject of subjectOrder) {
    for (const task of session.progress.dailyTasks) {
      for (const topic of task.topics) {
        if (topic.subject !== subject || coveredTopicIds.has(topic.id)) continue;
        if (pool.some((candidate) => candidate.id === topic.id)) continue;
        pool.push(topic);
      }
    }
  }

  const remainingDays = Array.from({ length: JAMB_PLAN_DAYS }, (_, index) => index + 1)
    .filter((day) => !lockedDays.has(day));
  const topicsPerDay = Math.max(1, Math.ceil(pool.length / Math.max(1, remainingDays.length)));
  let topicIndex = 0;

  const remainingTasks: JambDailyTask[] = remainingDays.map((day) => {
    const topics = pool.slice(topicIndex, topicIndex + topicsPerDay);
    topicIndex += topics.length;
    const subject = topics[topics.length - 1]?.subject ?? subjectOrder[0];
    return {
      day,
      subject,
      topics,
      learningObjectives: topics.length > 0
        ? buildLearningObjectives(topics)
        : ["Review previous topics", "Practise JAMB past questions", "Strengthen weak areas"],
      checkpointQuestions: topics.length > 0
        ? buildCheckpoints(topics)
        : ["Can you answer questions from the topics covered this week?"],
      isCompleted: false,
    };
  });

  const dailyTasks = [...locked, ...remainingTasks].sort((a, b) => a.day - b.day);
  const completedCount = dailyTasks.filter((task) => task.isCompleted).length;
  const subjectProgress = { ...session.progress.subjectProgress };
  for (const subject of session.subjects) {
    const allSubjectTopics = session.progress.dailyTasks.flatMap((task) =>
      task.topics.filter((topic) => topic.subject === subject),
    );
    const completedTopicIds = new Set(dailyTasks
      .filter((task) => task.isCompleted)
      .flatMap((task) => task.topics
        .filter((topic) => topic.subject === subject)
        .map((topic) => topic.id)));
    subjectProgress[subject] = allSubjectTopics.length > 0
      ? (completedTopicIds.size / allSubjectTopics.length) * 100
      : 0;
  }

  return {
    ...session,
    subjects: subjectOrder,
    updatedAt: new Date().toISOString(),
    progress: {
      ...session.progress,
      subjects: subjectOrder,
      dailyTasks,
      overallProgress: (completedCount / JAMB_PLAN_DAYS) * 100,
      subjectProgress,
    },
  };
}

export function getJambStudySessionProgress(tasks: readonly JambDailyTask[]) {
  const completed = tasks.filter((task) => task.isCompleted).length;
  return {
    completedDays: completed,
    totalDays: tasks.length,
    percentage: tasks.length > 0 ? Math.round((completed / tasks.length) * 100) : 0,
  };
}

export function mergeJambStudySessions(
  localSessions: JambStudySession[],
  cloudSessions: JambStudySession[],
): JambStudySession[] {
  const byId = new Map<string, JambStudySession>();
  for (const session of cloudSessions) {
    if (session?.id) byId.set(session.id, session);
  }
  for (const session of localSessions) {
    if (!session?.id) continue;
    const cloud = byId.get(session.id);
    if (!cloud) {
      byId.set(session.id, session);
      continue;
    }

    const localIsNewer = Date.parse(session.updatedAt) >= Date.parse(cloud.updatedAt);
    const preferred = localIsNewer ? session : cloud;
    const older = localIsNewer ? cloud : session;
    const olderByDay = new Map(older.progress.dailyTasks.map((task) => [task.day, task]));
    const tasks = preferred.progress.dailyTasks.map((task) => {
      const other = olderByDay.get(task.day);
      if (!other) return task;
      if (!task.isCompleted && !other.isCompleted) {
        return {
          ...task,
          notes: task.notes ?? other.notes,
          completedObjectiveIndexes: task.completedObjectiveIndexes ?? other.completedObjectiveIndexes,
        };
      }
      const completed = task.isCompleted ? task : other;
      return {
        ...task,
        isCompleted: task.isCompleted || other.isCompleted,
        completedAt: completed.completedAt,
        masteryScore: Math.max(task.masteryScore ?? 0, other.masteryScore ?? 0) || undefined,
        notes: task.notes ?? other.notes,
        completedObjectiveIndexes: task.completedObjectiveIndexes ?? other.completedObjectiveIndexes,
      };
    });
    const completedDays = tasks.filter((task) => task.isCompleted).length;
    const studiedDates = [session.progress.lastStudiedAt, cloud.progress.lastStudiedAt]
      .filter((value): value is string => Boolean(value))
      .sort();
    const subjectProgress = { ...older.progress.subjectProgress };
    for (const subject of new Set([...session.subjects, ...cloud.subjects])) {
      subjectProgress[subject] = Math.max(
        older.progress.subjectProgress[subject] ?? 0,
        preferred.progress.subjectProgress[subject] ?? 0,
      );
    }
    const progress: JambStudyProgress = {
      ...preferred.progress,
      dailyTasks: tasks,
      currentDay: Math.max(session.progress.currentDay, cloud.progress.currentDay),
      overallProgress: tasks.length ? (completedDays / tasks.length) * 100 : 0,
      subjectProgress,
      lastStudiedAt: studiedDates[studiedDates.length - 1],
    };
    byId.set(session.id, {
      ...preferred,
      status: completedDays >= tasks.length && tasks.length > 0 ? "completed" : preferred.status,
      progress,
      createdAt: Date.parse(session.createdAt) <= Date.parse(cloud.createdAt) ? session.createdAt : cloud.createdAt,
      updatedAt: localIsNewer ? session.updatedAt : cloud.updatedAt,
    });
  }
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function isValidPlanSubject(value: unknown): value is JambPlanSubject {
  return typeof value === "string" && toJambPlanSubject(value) !== null;
}

function isValidPlanTopic(value: unknown): value is JambPlanTopic {
  if (!isRecord(value)) return false;
  return typeof value.id === "string" && value.id.length > 0
    && typeof value.number === "string"
    && typeof value.title === "string" && value.title.length > 0
    && typeof value.sectionTitle === "string"
    && isValidPlanSubject(value.subject)
    && Array.isArray(value.outline) && value.outline.every((item) => typeof item === "string")
    && Array.isArray(value.objectives) && value.objectives.every((item) => typeof item === "string")
    && Array.isArray(value.sourcePages) && value.sourcePages.every((page) => Number.isInteger(page) && page > 0);
}

/**
 * Validate remote JSON before it is rendered or merged into local study
 * progress. Legacy sessions that predate the 25-subject planner (subject id
 * "math") remain valid; `migrateJambStudySession` upgrades them afterwards.
 */
export function isJambStudySession(value: unknown): value is JambStudySession {
  if (!isRecord(value)) return false;
  const session: Record<string, unknown> = value;
  if (!isRecord(session.progress)) return false;
  const progress: Record<string, unknown> = session.progress;

  const subjects = session.subjects;
  const progressSubjects = progress.subjects;
  const subjectProgress = progress.subjectProgress;
  const dailyTasks = progress.dailyTasks;
  if (
    !Array.isArray(subjects) ||
    !Array.isArray(progressSubjects) ||
    !isRecord(subjectProgress) ||
    !Array.isArray(dailyTasks)
  ) return false;

  const startDate = session.startDate;
  const createdAt = session.createdAt;
  const updatedAt = session.updatedAt;
  const startedAt = progress.startedAt;
  const lastStudiedAt = progress.lastStudiedAt;
  const currentDay = progress.currentDay;
  const overallProgress = progress.overallProgress;
  const dailyGoalMinutes = session.dailyGoalMinutes;

  if (
    typeof session.id !== "string" || !session.id ||
    typeof session.name !== "string" ||
    subjects.length !== 4 ||
    !subjects.every(isValidPlanSubject) ||
    new Set(subjects).size !== 4 ||
    !subjects.includes("use_of_english") ||
    !["active", "paused", "completed"].includes(String(session.status)) ||
    typeof startDate !== "string" || !Number.isFinite(Date.parse(startDate)) ||
    typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt)) ||
    typeof updatedAt !== "string" || !Number.isFinite(Date.parse(updatedAt)) ||
    typeof dailyGoalMinutes !== "number" || !Number.isFinite(dailyGoalMinutes) ||
    dailyGoalMinutes < 5 || dailyGoalMinutes > 480 ||
    progressSubjects.length !== 4 ||
    !progressSubjects.every(isValidPlanSubject) ||
    !progressSubjects.includes("use_of_english") ||
    typeof currentDay !== "number" || !Number.isInteger(currentDay) ||
    currentDay < 1 || currentDay > JAMB_PLAN_DAYS ||
    typeof startedAt !== "string" || !Number.isFinite(Date.parse(startedAt)) ||
    (lastStudiedAt !== undefined && (typeof lastStudiedAt !== "string" || !Number.isFinite(Date.parse(lastStudiedAt)))) ||
    typeof overallProgress !== "number" || !Number.isFinite(overallProgress) ||
    overallProgress < 0 || overallProgress > 100 ||
    !subjects.every((subject) => {
      const stored = subjectProgress[subject as string];
      return typeof stored === "number" &&
        Number.isFinite(stored) &&
        stored >= 0 &&
        stored <= 100;
    }) ||
    dailyTasks.length !== JAMB_PLAN_DAYS
  ) return false;

  return dailyTasks.every((task, index) => {
    if (!isRecord(task)) return false;
    const day = task.day;
    const subject = task.subject;
    const completedAt = task.completedAt;
    const masteryScore = task.masteryScore;
    const objectiveCount = Array.isArray(task.learningObjectives) ? task.learningObjectives.length : -1;
    return typeof day === "number" && Number.isInteger(day) && day === index + 1 &&
      isValidPlanSubject(subject) &&
      Array.isArray(task.topics) && task.topics.every(isValidPlanTopic) &&
      Array.isArray(task.learningObjectives) && task.learningObjectives.every((item) => typeof item === "string") &&
      Array.isArray(task.checkpointQuestions) && task.checkpointQuestions.every((item) => typeof item === "string") &&
      (task.notes === undefined || (typeof task.notes === "string" && task.notes.length <= 5000)) &&
      (task.completedObjectiveIndexes === undefined || (
        Array.isArray(task.completedObjectiveIndexes) &&
        task.completedObjectiveIndexes.every((objectiveIndex) =>
          Number.isInteger(objectiveIndex) && objectiveIndex >= 0 && objectiveIndex < objectiveCount,
        ) &&
        new Set(task.completedObjectiveIndexes).size === task.completedObjectiveIndexes.length
      )) &&
      typeof task.isCompleted === "boolean" &&
      (completedAt === undefined || (typeof completedAt === "string" && Number.isFinite(Date.parse(completedAt)))) &&
      (masteryScore === undefined || (typeof masteryScore === "number" &&
        Number.isFinite(masteryScore) && masteryScore >= 0 && masteryScore <= 100));
  });
}

/**
 * Upgrades a validated legacy session in place: the old "math" subject id
 * becomes "mathematics" everywhere (subjects, progress keys and per-day
 * topics). Returns null when the record fails validation.
 */
export function migrateJambStudySession(value: unknown): JambStudySession | null {
  if (!isJambStudySession(value)) return null;
  const session = value as JambStudySession;
  if (!session.subjects.includes("math" as JambPlanSubject)) return session;

  const mapSubject = (subject: JambPlanSubject): JambPlanSubject =>
    subject === ("math" as JambPlanSubject) ? "mathematics" : subject;

  return {
    ...session,
    subjects: session.subjects.map(mapSubject),
    progress: {
      ...session.progress,
      subjects: session.progress.subjects.map(mapSubject),
      subjectProgress: Object.fromEntries(
        Object.entries(session.progress.subjectProgress).map(([subject, value]) => [
          mapSubject(subject as JambPlanSubject),
          value,
        ]),
      ),
      dailyTasks: session.progress.dailyTasks.map((task) => ({
        ...task,
        subject: mapSubject(task.subject),
        topics: task.topics.map((topic) => ({ ...topic, subject: mapSubject(topic.subject) })),
      })),
    },
  };
}
