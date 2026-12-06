import {
  JAMB_SYLLABUS,
  JAMB_SYLLABUS_SUBJECTS,
  type JambSyllabusSubjectId,
} from "@/lib/jamb-syllabus";
import type { JambSubject } from "@/lib/jamb-config";

export const JAMB_PLAN_DAYS = 30;
export const JAMB_PLAN_SUBJECTS = JAMB_SYLLABUS_SUBJECTS;
export type JambPlanSubject = JambSyllabusSubjectId;
export type JambPlanStatus = "active" | "paused" | "completed";

/**
 * The 30-day planner has verified daily content for five subjects only. The
 * onboarding catalogue calls Mathematics `mathematics`; the syllabus plan
 * calls it `math`. Keep the translation in one place so a focused student's
 * choices can prefill the planner without silently disappearing.
 */
const PLAN_SUBJECT_BY_JAMB_SUBJECT: Partial<Record<JambSubject, JambPlanSubject>> = {
  mathematics: "math",
  physics: "physics",
  chemistry: "chemistry",
  biology: "biology",
};

export function toJambPlanSubject(subject: JambSubject): JambPlanSubject | null {
  return PLAN_SUBJECT_BY_JAMB_SUBJECT[subject] ?? null;
}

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
  subjectProgress: Record<JambPlanSubject, number>;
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

const SUBJECT_ORDER = JAMB_SYLLABUS_SUBJECTS;

/** Keep the visible next-day pointer monotonic when older days are revisited. */
export function advanceJambPlanCurrentDay(currentDay: number, completedDay: number): number {
  return Math.max(currentDay, Math.min(completedDay + 1, JAMB_PLAN_DAYS));
}

export function normalizeJambPlanSubjects(subjects: readonly JambPlanSubject[]): JambPlanSubject[] {
  const unique = new Set(subjects);
  const selected = SUBJECT_ORDER.filter((subject) => unique.has(subject));
  if (!selected.includes("use_of_english")) selected.unshift("use_of_english");
  return selected;
}

function toPlanTopic(
  subject: JambPlanSubject,
  sectionTitle: string,
  topic: (typeof JAMB_SYLLABUS)[JambPlanSubject]["sections"][number]["topics"][number],
): JambPlanTopic {
  const outlines = topic.outline.filter(Boolean);
  return {
    id: topic.id,
    number: topic.number,
    title: topic.title,
    sectionTitle,
    subject,
    outline: outlines,
    objectives: topic.objectives?.filter(Boolean) ?? [],
    sourcePages: [...topic.sourcePages],
  };
}

export function getJambPlanTopicPool(subjects: readonly JambPlanSubject[]): JambPlanTopic[] {
  const selected = normalizeJambPlanSubjects(subjects);
  return selected.flatMap((subject) =>
    JAMB_SYLLABUS[subject].sections.flatMap((section) =>
      section.topics.map((topic) => toPlanTopic(subject, section.title, topic)),
    ),
  );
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

/**
 * Split the selected JAMB syllabus topics across exactly 30 study days.
 * The original subject/topic records are retained so AI tutor links can open
 * the correct JAMB topic and its own reviewed source outline.
 */
export function generateJamb30DayTasks(
  subjects: readonly JambPlanSubject[],
  totalDays = JAMB_PLAN_DAYS,
): JambDailyTask[] {
  if (!Number.isInteger(totalDays) || totalDays < 1 || totalDays > 120) {
    throw new RangeError("Study plan length must be between 1 and 120 days.");
  }
  const selected = normalizeJambPlanSubjects(subjects);
  if (selected.length !== 4 || !selected.includes("use_of_english")) {
    throw new Error("A JAMB study plan must contain Use of English and exactly three other subjects.");
  }

  const pool = getJambPlanTopicPool(selected);
  if (pool.length === 0) throw new Error("No JAMB syllabus topics are available for the selected subjects.");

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

function getSubjectPlanTopics(subject: JambPlanSubject): JambPlanTopic[] {
  return JAMB_SYLLABUS[subject].sections.flatMap((section) =>
    section.topics.map((topic) => toPlanTopic(subject, section.title, topic)),
  );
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
  const pool = subjectOrder.flatMap((subject) =>
    getSubjectPlanTopics(subject).filter((topic) => !coveredTopicIds.has(topic.id)),
  );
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
    const allSubjectTopics = getSubjectPlanTopics(subject);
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
    for (const subject of SUBJECT_ORDER) {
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

function isValidPlanTopic(value: unknown): value is JambPlanTopic {
  if (!isRecord(value)) return false;
  return typeof value.id === "string" && value.id.length > 0
    && typeof value.number === "string"
    && typeof value.title === "string" && value.title.length > 0
    && typeof value.sectionTitle === "string"
    && typeof value.subject === "string" && SUBJECT_ORDER.includes(value.subject as JambPlanSubject)
    && Array.isArray(value.outline) && value.outline.every((item) => typeof item === "string")
    && Array.isArray(value.objectives) && value.objectives.every((item) => typeof item === "string")
    && Array.isArray(value.sourcePages) && value.sourcePages.every((page) => Number.isInteger(page) && page > 0);
}

/** Validate remote JSON before it is rendered or merged into local study progress. */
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
    !subjects.every((subject) => typeof subject === "string" && SUBJECT_ORDER.includes(subject as JambPlanSubject)) ||
    new Set(subjects).size !== 4 ||
    !subjects.includes("use_of_english") ||
    !["active", "paused", "completed"].includes(String(session.status)) ||
    typeof startDate !== "string" || !Number.isFinite(Date.parse(startDate)) ||
    typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt)) ||
    typeof updatedAt !== "string" || !Number.isFinite(Date.parse(updatedAt)) ||
    typeof dailyGoalMinutes !== "number" || !Number.isFinite(dailyGoalMinutes) ||
    dailyGoalMinutes < 5 || dailyGoalMinutes > 480 ||
    progressSubjects.length !== 4 ||
    !progressSubjects.every((subject) => typeof subject === "string" && SUBJECT_ORDER.includes(subject as JambPlanSubject)) ||
    !progressSubjects.includes("use_of_english") ||
    typeof currentDay !== "number" || !Number.isInteger(currentDay) ||
    currentDay < 1 || currentDay > JAMB_PLAN_DAYS ||
    typeof startedAt !== "string" || !Number.isFinite(Date.parse(startedAt)) ||
    (lastStudiedAt !== undefined && (typeof lastStudiedAt !== "string" || !Number.isFinite(Date.parse(lastStudiedAt)))) ||
    typeof overallProgress !== "number" || !Number.isFinite(overallProgress) ||
    overallProgress < 0 || overallProgress > 100 ||
    !SUBJECT_ORDER.every((subject) => typeof subjectProgress[subject] === "number" &&
      Number.isFinite(subjectProgress[subject]) &&
      Number(subjectProgress[subject]) >= 0 &&
      Number(subjectProgress[subject]) <= 100) ||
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
      typeof subject === "string" && SUBJECT_ORDER.includes(subject as JambPlanSubject) &&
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
