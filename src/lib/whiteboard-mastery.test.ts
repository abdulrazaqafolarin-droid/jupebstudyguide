import { describe, expect, it } from "vitest";
import {
  buildWhiteboardContinuationLinks,
  buildWhiteboardMasterySnapshot,
  normalizeJambSubjectSlug,
} from "./whiteboard-mastery";
import { createSession, type WhiteboardSession } from "./whiteboard-tutor";
import type { WhiteboardLearnerMemory } from "./whiteboard-learner-memory";

const NOW = Date.UTC(2026, 11, 24, 12, 0, 0);

function dueSession(): WhiteboardSession {
  return {
    ...createSession({ title: "Circuits", subject: "Physics", examProgram: "jupeb", mode: "live", now: NOW - 10_000 }),
    id: "wb-circuits",
    stats: { lastActiveAt: NOW - 5_000, turns: 2 },
    board: {
      title: "Circuits",
      steps: [
        { kind: "concept", label: "Idea", body: "Current is conserved." },
        { kind: "equation", label: "Ohm", body: "V = IR" },
      ],
      questions: [
        {
          id: "q1",
          prompt: "What is the current?",
          options: ["2 A", "4 A"],
          correctIndex: 0,
          explanation: "I = V/R.",
          afterStep: 2,
          skill: "Ohm's law",
        },
      ],
    },
    answers: { q1: 1 },
    checkpointState: { q1: "incorrect" },
  };
}

describe("whiteboard mastery bridge", () => {
  it("normalises JAMB subject labels for continuation links", () => {
    expect(normalizeJambSubjectSlug("Maths")).toBe("mathematics");
    expect(normalizeJambSubjectSlug("Use of English")).toBe("use_of_english");
    expect(normalizeJambSubjectSlug("Further Mathematics")).toBeNull();
    expect(buildWhiteboardContinuationLinks("jamb", "Maths")).toEqual([
      expect.objectContaining({ id: "review", to: "/jamb/study?mode=review&subject=mathematics" }),
      expect.objectContaining({ id: "practice", to: "/jamb/past-questions?subject=mathematics" }),
    ]);
    expect(buildWhiteboardContinuationLinks("jupeb", "Physics").map((link) => link.to)).toEqual([
      "/past-questions",
      "/syllabus",
    ]);
  });

  it("uses only completed low-mastery tasks and ignores unfinished work", () => {
    const snapshot = buildWhiteboardMasterySnapshot({
      program: "jupeb",
      now: NOW,
      stores: {
        sessions: [
          {
            progress: {
              overallProgress: 42,
              dailyTasks: [
                {
                  isCompleted: true,
                  masteryScore: 45,
                  subject: "physics",
                  topics: [{ name: "Projectile motion" }],
                  completedAt: new Date(NOW - 5000).toISOString(),
                },
                {
                  isCompleted: false,
                  masteryScore: 5,
                  subject: "physics",
                  topics: [{ name: "Unfinished trap" }],
                },
                {
                  isCompleted: true,
                  masteryScore: 88,
                  subject: "physics",
                  topics: [{ name: "Strong topic" }],
                },
              ],
            },
          },
        ],
        missionHistory: [
          {
            subject: "chemistry",
            bestAccuracy: 20,
            topicName: "Redox titration",
            updatedAt: new Date(NOW - 4000).toISOString(),
          },
          { subject: "chemistry", bestAccuracy: null, topicName: "Ungraded trap" },
          { subject: "biology", bestAccuracy: 90, topicName: "Strong mission" },
        ],
        studyProgress: {
          a: { nextReview: new Date(NOW - 1000).toISOString() },
          b: { nextReview: new Date(NOW + 86_400_000).toISOString() },
        },
      },
    });

    expect(snapshot.hasEvidence).toBe(true);
    expect(snapshot.weakTopics).toContain("Projectile motion");
    expect(snapshot.weakTopics).toContain("Redox titration");
    expect(snapshot.weakTopics).not.toContain("Unfinished trap");
    expect(snapshot.weakTopics).not.toContain("Strong topic");
    expect(snapshot.weakTopics).not.toContain("Ungraded trap");
    expect(snapshot.weakTopics).not.toContain("Strong mission");
    expect(snapshot.completedTasks).toBe(2);
    expect(snapshot.dueReviews).toBe(1);
    expect(snapshot.syllabusPercent).toBe(42);
    expect(snapshot.promptContext).toContain("not a diagnosis");
    expect(snapshot.promptContext).toContain("Projectile motion");
    expect(snapshot.promptContext).not.toContain("Unfinished trap");
    expect(snapshot.promptContext).toContain("1 spaced-review question is due");
    expect(snapshot.promptContext).toContain("never call unfinished tasks weak");
    expect(snapshot.links.map((link) => link.to)).toEqual(["/past-questions", "/syllabus"]);
  });

  it("reads JAMB graded missions, review state and syllabus coverage", () => {
    const snapshot = buildWhiteboardMasterySnapshot({
      program: "jamb",
      subject: "Use of English",
      now: NOW,
      stores: {
        jambSessions: [
          {
            progress: {
              overallProgress: 20,
              dailyTasks: [
                {
                  isCompleted: true,
                  masteryScore: 60,
                  subject: "biology",
                  topics: [{ title: "Genetics" }],
                  completedAt: new Date(NOW - 9000).toISOString(),
                },
                {
                  isCompleted: false,
                  masteryScore: 15,
                  subject: "biology",
                  topics: [{ title: "Unfinished JAMB trap" }],
                },
              ],
            },
          },
        ],
        jambMissionHistory: [
          {
            id: "m1",
            localDate: "2026-12-23",
            subject: "biology",
            questionIds: ["q1", "q2", "q3"],
            answers: {
              q1: { selectedOption: "A", checked: true, gradable: true, isCorrect: false },
              q2: { selectedOption: "B", checked: true, gradable: true, isCorrect: true },
              q3: { selectedOption: "C", checked: true, gradable: false, isCorrect: null },
            },
            status: "completed",
            createdAt: new Date(NOW - 9000).toISOString(),
            updatedAt: new Date(NOW - 8000).toISOString(),
            completedAt: new Date(NOW - 8000).toISOString(),
          },
          {
            id: "m2",
            localDate: "2026-12-22",
            subject: "chemistry",
            questionIds: ["q1", "q2", "q3"],
            answers: {
              q1: { selectedOption: "A", checked: true, gradable: false, isCorrect: null },
            },
            status: "in_progress",
            createdAt: new Date(NOW - 9000).toISOString(),
            updatedAt: new Date(NOW - 9000).toISOString(),
            completedAt: null,
          },
        ],
        jambReviewProgress: {
          a: { nextReviewAt: NOW - 1000 },
          b: { nextReviewAt: NOW + 86_400_000 },
        },
        jambSyllabusProgress: {
          t1: { state: "completed", updatedAt: NOW },
          t2: { state: "in_progress", updatedAt: NOW },
          t3: { state: "not_started", updatedAt: NOW },
        },
      },
    });

    expect(snapshot.weakTopics).toContain("Genetics");
    expect(snapshot.weakTopics).not.toContain("Unfinished JAMB trap");
    expect(snapshot.completedTasks).toBe(1);
    expect(snapshot.dueReviews).toBe(1);
    expect(snapshot.syllabusPercent).toBe(50);
    expect(snapshot.promptContext).toContain("Genetics");
    expect(snapshot.promptContext).toContain("spaced-review question is due");
    expect(snapshot.links[0].to).toBe("/jamb/study?mode=review&subject=use_of_english");
    expect(snapshot.links[1].to).toBe("/jamb/past-questions?subject=use_of_english");
  });

  it("incorporates prior checkpoint memory and the current lesson's missed checkpoint", () => {
    const memory: WhiteboardLearnerMemory = {
      version: 1,
      skills: {
        "physics|ohms law": {
          label: "Ohm's law",
          subject: "physics",
          correct: 1,
          incorrect: 3,
          lastAt: NOW - 2000,
        },
        "physics|units": {
          label: "Units",
          subject: "physics",
          correct: 4,
          incorrect: 0,
          lastAt: NOW - 1000,
        },
      },
      recent: [],
    };
    const snapshot = buildWhiteboardMasterySnapshot({
      program: "jupeb",
      subject: "Physics",
      now: NOW,
      learnerMemory: memory,
      session: dueSession(),
      stores: {},
    });
    expect(snapshot.weakTopics).toContain("Ohm's law");
    expect(snapshot.weakTopics).not.toContain("Units");
    expect(snapshot.promptContext).toContain("Ohm's law");
    expect(snapshot.promptContext).toContain("Weighted evidence flags");
  });

  it("returns neutral neutral context with no evidence and never invents weak topics", () => {
    const snapshot = buildWhiteboardMasterySnapshot({
      program: "jupeb",
      now: NOW,
      stores: { sessions: [], missionHistory: [], studyProgress: {} },
      learnerMemory: { version: 1, skills: {}, recent: [] },
    });
    expect(snapshot.hasEvidence).toBe(false);
    expect(snapshot.weakTopics).toEqual([]);
    expect(snapshot.promptContext).toBe("");
    expect(snapshot.completedTasks).toBe(0);
    expect(snapshot.dueReviews).toBe(0);
  });

  it("reads only the signed-in account's local stores", () => {
    window.localStorage.setItem(
      "u:user-a:study-sessions",
      JSON.stringify([
        {
          progress: {
            overallProgress: 33,
            dailyTasks: [
              {
                isCompleted: true,
                masteryScore: 30,
                subject: "physics",
                topics: [{ name: "Account A weakness" }],
              },
            ],
          },
        },
      ]),
    );
    window.localStorage.setItem(
      "u:user-b:study-sessions",
      JSON.stringify([
        {
          progress: {
            overallProgress: 99,
            dailyTasks: [
              {
                isCompleted: true,
                masteryScore: 10,
                subject: "physics",
                topics: [{ name: "Account B weakness" }],
              },
            ],
          },
        },
      ]),
    );
    const snapshot = buildWhiteboardMasterySnapshot({
      userId: "user-a",
      program: "jupeb",
      now: NOW,
      learnerMemory: { version: 1, skills: {}, recent: [] },
    });
    expect(snapshot.weakTopics).toEqual(["Account A weakness"]);
    expect(snapshot.promptContext).not.toContain("Account B");
    expect(snapshot.syllabusPercent).toBe(33);
  });
});
