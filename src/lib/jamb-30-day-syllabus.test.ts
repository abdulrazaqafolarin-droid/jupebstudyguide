import { describe, expect, it } from "vitest";
import { JAMB_SYLLABUS_SUBJECTS } from "@/lib/jamb-syllabus";
import type { JambSubject } from "@/lib/jamb-config";
import type { JambSyllabusSubject } from "@/lib/jamb-syllabus-service";
import {
  advanceJambPlanCurrentDay,
  buildJambPlanTopicPool,
  generateJamb30DayTasks,
  getPreferredJambPlanSubjects,
  isJambStudySession,
  getJambPlanTopicPool,
  getJambPlanPacing,
  getJambStudySessionProgress,
  mergeJambStudySessions,
  migrateJambStudySession,
  normalizeJambPlanSubjects,
  reorderJambStudySessionSubjects,
  toJambPlanSubject,
  type JambStudySession,
} from "@/lib/jamb-30-day-syllabus";

function catalogueSubject(
  id: JambSubject,
  topics: Array<[string, string]>,
): JambSyllabusSubject {
  return {
    id,
    label: id,
    icon: "📚",
    description: "",
    compulsory: id === "use_of_english",
    generalObjectives: [],
    sections: [{
      id: `${id}-s1`,
      title: "Section A",
      objectives: [],
      topics: topics.map(([topicId, title], index) => ({
        id: topicId,
        code: `${id}-t-1-${index + 1}`,
        title,
        content: "",
        outline: ["point one"],
        objectives: ["Explain the idea"],
        sourceRef: null,
        number: `1.${index + 1}`,
      })),
    }],
    topicCount: topics.length,
  };
}

describe("JAMB 30-day syllabus plan", () => {
  it("validates plan subjects and upgrades the legacy mathematics id", () => {
    expect(toJambPlanSubject("mathematics")).toBe("mathematics");
    expect(toJambPlanSubject("math")).toBe("mathematics");
    expect(toJambPlanSubject("literature_in_english")).toBe("literature_in_english");
    expect(toJambPlanSubject("government")).toBe("government");
    expect(toJambPlanSubject("unknown_subject")).toBeNull();
    expect(getPreferredJambPlanSubjects([
      "literature_in_english", "government", "economics", "government",
    ])).toEqual(["literature_in_english", "government", "economics"]);
  });

  it("keeps Use of English compulsory and normalizes subjects without duplicates", () => {
    expect(normalizeJambPlanSubjects(["physics", "chemistry", "biology"])).toEqual([
      "use_of_english", "chemistry", "physics", "biology",
    ]);
    expect(normalizeJambPlanSubjects(["use_of_english", "physics", "physics", "math"] as unknown as JambSubject[])).toEqual([
      "use_of_english", "mathematics", "physics",
    ]);
  });

  it("plans 30 days for any three catalogue subjects from the database syllabus", () => {
    const catalogue = [
      catalogueSubject("literature_in_english", [["lit-1", "Poetry"], ["lit-2", "Drama"]]),
      catalogueSubject("government", [["gov-1", "Constitutions"]]),
      catalogueSubject("economics", [["eco-1", "Markets"]]),
    ];
    const subjects = ["use_of_english", "literature_in_english", "government", "economics"] as const;
    const pool = buildJambPlanTopicPool(subjects, catalogue);

    expect(pool[0].subject).toBe("use_of_english");
    // Pool order follows the verified catalogue order (economics before government).
    expect(pool.filter((topic) => topic.subject !== "use_of_english").map((topic) => topic.id))
      .toEqual(["lit-1", "lit-2", "eco-1", "gov-1"]);
    const tasks = generateJamb30DayTasks(subjects, 30, pool);
    expect(tasks).toHaveLength(30);
    expect(tasks.every((task) => (subjects as readonly string[]).includes(task.subject))).toBe(true);
    expect(tasks.some((task) => task.topics.some((topic) => topic.title === "Poetry"))).toBe(true);
  });

  it("keeps the five static subjects available without a catalogue", () => {
    const pool = buildJambPlanTopicPool(
      ["use_of_english", "mathematics", "physics", "chemistry"],
      [],
    );
    expect(pool.length).toBeGreaterThan(0);
    expect(pool.every((topic) =>
      ["use_of_english", "mathematics", "physics", "chemistry"].includes(topic.subject),
    )).toBe(true);
  });

  it("refuses to plan a subject that has no syllabus topics", () => {
    expect(() => generateJamb30DayTasks([
      "use_of_english", "literature_in_english", "government", "economics",
    ])).toThrow();
    const catalogue = [catalogueSubject("literature_in_english", [["lit-1", "Poetry"]])];
    expect(() => generateJamb30DayTasks(
      ["use_of_english", "literature_in_english", "government", "economics"],
      30,
      buildJambPlanTopicPool(["use_of_english", "literature_in_english", "government", "economics"], catalogue),
    )).toThrow(/Government/);
  });

  it("builds exactly 30 days from the selected JAMB subjects", () => {
    const subjects = ["use_of_english", "physics", "chemistry", "biology"] as const;
    const tasks = generateJamb30DayTasks(subjects);
    const expectedTopics = getJambPlanTopicPool(subjects);

    expect(tasks).toHaveLength(30);
    expect(tasks.map((task) => task.day)).toEqual(Array.from({ length: 30 }, (_, index) => index + 1));
    expect(tasks.every((task) => !task.isCompleted)).toBe(true);
    expect(tasks.flatMap((task) => task.topics).map((topic) => topic.id)).toEqual(
      expectedTopics.map((topic) => topic.id),
    );
  });

  it("does not silently accept more than three optional subjects", () => {
    const allPlanSubjects = JAMB_SYLLABUS_SUBJECTS
      .map((subject) => toJambPlanSubject(subject))
      .filter((subject): subject is JambSubject => Boolean(subject));
    expect(() => generateJamb30DayTasks(allPlanSubjects)).toThrow(
      "A JAMB study plan must contain Use of English and exactly three other subjects.",
    );
  });

  it("rejects an invalid plan length", () => {
    expect(() => generateJamb30DayTasks(["physics", "chemistry", "biology"], 0)).toThrow(
      "Study plan length must be between 1 and 120 days.",
    );
  });

  it("reports completed-day progress accurately", () => {
    const tasks = generateJamb30DayTasks(["physics", "chemistry", "biology"]);
    expect(getJambStudySessionProgress(tasks)).toEqual({
      completedDays: 0, totalDays: 30, percentage: 0,
    });
    const partiallyComplete = tasks.map((task) => task.day <= 3 ? { ...task, isCompleted: true } : task);
    expect(getJambStudySessionProgress(partiallyComplete)).toEqual({
      completedDays: 3, totalDays: 30, percentage: 10,
    });
  });

  it("never moves the current day backwards when an earlier day is revisited", () => {
    expect(advanceJambPlanCurrentDay(1, 1)).toBe(2);
    expect(advanceJambPlanCurrentDay(5, 2)).toBe(5);
    expect(advanceJambPlanCurrentDay(30, 30)).toBe(30);
  });

  it("merges completed days from local and cloud without duplicating sessions", () => {
    const tasks = generateJamb30DayTasks(["physics", "chemistry", "biology"]);
    const base: JambStudySession = {
      id: "session-1",
      name: "My JAMB plan",
      subjects: ["use_of_english", "physics", "chemistry", "biology"],
      status: "active",
      startDate: "2026-11-28",
      dailyGoalMinutes: 30,
      createdAt: "2026-11-28T08:00:00.000Z",
      updatedAt: "2026-11-28T08:00:00.000Z",
      progress: {
        subjects: ["use_of_english", "physics", "chemistry", "biology"],
        currentDay: 1,
        dailyTasks: tasks,
        startedAt: "2026-11-28T08:00:00.000Z",
        overallProgress: 0,
        subjectProgress: {
          use_of_english: 0, physics: 0, chemistry: 0, biology: 0,
        },
      },
    };
    const local = {
      ...base,
      updatedAt: "2026-11-28T09:00:00.000Z",
      progress: {
        ...base.progress,
        dailyTasks: base.progress.dailyTasks.map((task) => task.day === 1
          ? { ...task, isCompleted: true, masteryScore: 100, completedAt: "2026-11-28T09:00:00.000Z" }
          : task),
      },
    };
    const cloud = { ...base, updatedAt: "2026-11-28T08:30:00.000Z" };

    const merged = mergeJambStudySessions([local], [cloud]);
    expect(merged).toHaveLength(1);
    expect(merged[0].progress.dailyTasks[0].isCompleted).toBe(true);
    expect(merged[0].progress.overallProgress).toBeCloseTo(100 / 30);
  });

  it("reorders only remaining days and preserves completed day content", () => {
    const subjects = ["use_of_english", "physics", "chemistry", "biology"] as const;
    const tasks = generateJamb30DayTasks(subjects);
    const firstDay = {
      ...tasks[0],
      isCompleted: true,
      completedAt: "2026-11-28T09:00:00.000Z",
      masteryScore: 100,
    };
    const session: JambStudySession = {
      id: "priority-plan",
      name: "Priority plan",
      subjects: [...subjects],
      status: "active",
      startDate: "2026-11-28",
      dailyGoalMinutes: 45,
      createdAt: "2026-11-28T08:00:00.000Z",
      updatedAt: "2026-11-28T09:00:00.000Z",
      progress: {
        subjects: [...subjects],
        currentDay: 2,
        dailyTasks: [firstDay, ...tasks.slice(1)],
        startedAt: "2026-11-28T08:00:00.000Z",
        overallProgress: 100 / 30,
        subjectProgress: {
          use_of_english: 0, physics: 0, chemistry: 0, biology: 0,
        },
      },
    };

    const reordered = reorderJambStudySessionSubjects(
      session,
      ["biology", "chemistry", "physics", "use_of_english"],
    );

    expect(reordered.subjects).toEqual(["biology", "chemistry", "physics", "use_of_english"]);
    expect(reordered.progress.dailyTasks[0]).toEqual(firstDay);
    expect(reordered.progress.dailyTasks[1].topics[0].subject).toBe("biology");
    expect(reordered.progress.dailyTasks).toHaveLength(30);
    const originalTopicIds = tasks.flatMap((task) => task.topics.map((topic) => topic.id)).sort();
    const reorderedTopicIds = reordered.progress.dailyTasks.flatMap((task) => task.topics.map((topic) => topic.id)).sort();
    expect(reorderedTopicIds).toEqual(originalTopicIds);
  });

  it("accepts a complete valid JAMB session and rejects malformed remote records", () => {
    const subjects = ["use_of_english", "physics", "chemistry", "biology"] as const;
    const tasks = generateJamb30DayTasks(subjects);
    const session: JambStudySession = {
      id: "validated-plan",
      name: "Validated plan",
      subjects: [...subjects],
      status: "active",
      startDate: "2026-11-28",
      dailyGoalMinutes: 60,
      createdAt: "2026-11-28T08:00:00.000Z",
      updatedAt: "2026-11-28T08:00:00.000Z",
      progress: {
        subjects: [...subjects],
        currentDay: 1,
        dailyTasks: tasks,
        startedAt: "2026-11-28T08:00:00.000Z",
        overallProgress: 0,
        subjectProgress: {
          use_of_english: 0, physics: 0, chemistry: 0, biology: 0,
        },
      },
    };
    expect(isJambStudySession(session)).toBe(true);
    const savedStudentWork = {
      ...session,
      progress: {
        ...session.progress,
        dailyTasks: tasks.map((task, index) => index === 0
          ? { ...task, notes: "Revise the key definitions.", completedObjectiveIndexes: [0, 1] }
          : task),
      },
    };
    expect(isJambStudySession(savedStudentWork)).toBe(true);
    expect(isJambStudySession({
      ...savedStudentWork,
      progress: {
        ...savedStudentWork.progress,
        dailyTasks: savedStudentWork.progress.dailyTasks.map((task, index) => index === 0
          ? { ...task, completedObjectiveIndexes: [task.learningObjectives.length] }
          : task),
      },
    })).toBe(false);
    expect(isJambStudySession({
      ...savedStudentWork,
      progress: {
        ...savedStudentWork.progress,
        dailyTasks: savedStudentWork.progress.dailyTasks.map((task, index) => index === 0
          ? { ...task, notes: "x".repeat(5001) }
          : task),
      },
    })).toBe(false);
    expect(isJambStudySession({ ...session, subjects: ["physics"] })).toBe(false);
    expect(isJambStudySession({ ...session, progress: { ...session.progress, dailyTasks: [] } })).toBe(false);
  });

  it("accepts and migrates legacy sessions that stored Mathematics as math", () => {
    const tasks = generateJamb30DayTasks(["use_of_english", "mathematics", "physics", "chemistry"]);
    const legacyTasks = tasks.map((task) => ({
      ...task,
      subject: task.subject === "mathematics" ? "math" as const : task.subject,
      topics: task.topics.map((topic) => ({
        ...topic,
        subject: topic.subject === "mathematics" ? "math" as const : topic.subject,
      })),
    }));
    const legacy = {
      id: "legacy-plan",
      name: "Legacy plan",
      subjects: ["use_of_english", "math", "physics", "chemistry"],
      status: "active",
      startDate: "2026-11-28",
      dailyGoalMinutes: 30,
      createdAt: "2026-11-28T08:00:00.000Z",
      updatedAt: "2026-11-28T08:00:00.000Z",
      progress: {
        subjects: ["use_of_english", "math", "physics", "chemistry"],
        currentDay: 1,
        dailyTasks: legacyTasks,
        startedAt: "2026-11-28T08:00:00.000Z",
        overallProgress: 0,
        subjectProgress: {
          use_of_english: 0, math: 0, physics: 0, chemistry: 0,
        } as unknown as JambStudySession["progress"]["subjectProgress"],
      },
    };

    expect(isJambStudySession(legacy)).toBe(true);
    const migrated = migrateJambStudySession(legacy);
    expect(migrated).not.toBeNull();
    expect(migrated?.subjects).toEqual(["use_of_english", "mathematics", "physics", "chemistry"]);
    expect(migrated?.progress.subjects).toEqual(["use_of_english", "mathematics", "physics", "chemistry"]);
    expect(migrated?.progress.subjectProgress.mathematics).toBe(0);
    expect((migrated?.progress.subjectProgress as { math?: number }).math).toBeUndefined();
    expect(migrated?.progress.dailyTasks.some((task) => task.subject === "mathematics")).toBe(true);
    expect(migrated?.progress.dailyTasks.some((task) => task.subject === ("math" as never))).toBe(false);
    expect(migrateJambStudySession({ subjects: "physics" })).toBeNull();
  });

  it("compares the visible day with the calendar schedule", () => {
    const plan = (currentDay: number, status: JambStudySession["status"] = "active") => ({
      status,
      startDate: "2026-12-01",
      progress: { currentDay } as JambStudySession["progress"],
    });
    const onTheFifthDay = new Date(2026, 11, 5);

    expect(getJambPlanPacing(plan(5), onTheFifthDay)).toMatchObject({
      scheduledDay: 5,
      delta: 0,
      label: "On track",
      tone: "positive",
    });
    expect(getJambPlanPacing(plan(7), onTheFifthDay)).toMatchObject({
      scheduledDay: 5,
      delta: 2,
      label: "2 days ahead",
    });
    expect(getJambPlanPacing(plan(3), onTheFifthDay)).toMatchObject({
      scheduledDay: 5,
      delta: -2,
      label: "2 days behind",
      tone: "warning",
    });
    expect(getJambPlanPacing(plan(1), new Date(2026, 10, 29))).toMatchObject({
      scheduledDay: 1,
      label: "Starts in 2 days",
      tone: "neutral",
    });
    expect(getJambPlanPacing(plan(28), new Date(2027, 0, 5))).toMatchObject({
      scheduledDay: 30,
      delta: -8,
      label: "8 days behind",
      tone: "warning",
    });
    expect(getJambPlanPacing(plan(5, "completed"), onTheFifthDay).label).toBe("Completed");
    expect(getJambPlanPacing(plan(5, "paused"), onTheFifthDay).label).toBe("Paused");
  });
});
