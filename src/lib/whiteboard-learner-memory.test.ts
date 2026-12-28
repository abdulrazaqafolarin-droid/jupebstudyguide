import { describe, expect, it } from "vitest";
import {
  buildContinueLessonPrompt,
  buildLearnerMemoryBlock,
  emptyWhiteboardLearnerMemory,
  findWeakCheckpoint,
  normalizeWhiteboardLearnerMemory,
  recordWhiteboardCheckpoint,
  rememberWhiteboardLesson,
  type WhiteboardLearnerMemory,
} from "./whiteboard-learner-memory";
import { createSession, type BoardQuestion, type WhiteboardSession } from "./whiteboard-tutor";

const ohmQuestion: BoardQuestion = {
  id: "q-ohm",
  kind: "multiple_choice",
  prompt: "If voltage doubles at fixed resistance, what happens to current?",
  options: ["It halves", "It stays the same", "It doubles", "It becomes zero"],
  correctIndex: 2,
  explanation: "I = V/R, so doubling V doubles I.",
  afterStep: 2,
  skill: "Ohm's law proportionality",
  difficulty: "medium",
  hint: "Look at the ratio V/I.",
};

function sessionWith(overrides: Partial<WhiteboardSession> = {}): WhiteboardSession {
  return {
    ...createSession({
      title: "Ohm's law",
      subject: "Physics",
      examProgram: "jupeb",
      mode: "live",
      now: 1,
    }),
    board: {
      title: "Ohm's law",
      steps: [],
      questions: [ohmQuestion],
    },
    ...overrides,
  };
}

describe("whiteboard learner memory", () => {
  it("records checkpoint evidence by skill and builds a compact background block", () => {
    let memory = emptyWhiteboardLearnerMemory();
    memory = recordWhiteboardCheckpoint(memory, {
      skill: ohmQuestion.skill,
      lessonTitle: "Ohm's law",
      subject: "Physics",
      mode: "live",
      correct: false,
      at: 100,
    });
    memory = recordWhiteboardCheckpoint(memory, {
      skill: ohmQuestion.skill,
      lessonTitle: "Ohm's law",
      subject: "Physics",
      mode: "live",
      correct: true,
      at: 200,
    });

    const block = buildLearnerMemoryBlock(memory);
    expect(block).toContain("Ohm's law proportionality (Physics): 1/2 correct, needs reinforcement");
    expect(block).toContain("Recheck with a fresh example when relevant: Ohm's law proportionality");
    expect(block).toContain("Recently studied: Ohm's law (Physics)");
    expect(block).not.toContain(ohmQuestion.prompt);

    const restored = normalizeWhiteboardLearnerMemory(JSON.parse(JSON.stringify(memory)));
    expect(buildLearnerMemoryBlock(restored)).toBe(block);
  });

  it("repairs malformed storage and deduplicates restored skill rows", () => {
    const normalized = normalizeWhiteboardLearnerMemory({
      version: 99,
      skills: {
        a: { label: "Sign conventions", subject: "Physics", correct: 2, incorrect: 1, lastAt: "bad" },
        b: { label: "sign conventions", subject: "physics", correct: 1, incorrect: 0, lastAt: 500 },
        broken: { label: "", correct: 4 },
        zero: { label: "Never scored", correct: 0, incorrect: 0 },
      },
      recent: [
        { title: "Lenses", subject: "Physics", mode: "live", at: 100 },
        { title: "", at: 900 },
        { title: "Lenses", subject: "physics", mode: "notes", at: 300 },
      ],
    });

    const rows = Object.values(normalized.skills);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ label: "Sign conventions", correct: 3, incorrect: 1 });
    expect(rows[0].lastAt).toBe(500);
    expect(normalized.recent).toHaveLength(1);
    expect(normalized.recent[0]).toMatchObject({ title: "Lenses", mode: "notes", at: 300 });
  });

  it("falls back to the lesson title when a checkpoint has no skill label", () => {
    let memory = emptyWhiteboardLearnerMemory();
    memory = recordWhiteboardCheckpoint(memory, {
      skill: "   ",
      lessonTitle: "Projectile motion",
      subject: "Physics",
      correct: false,
      at: 50,
    });
    expect(buildLearnerMemoryBlock(memory)).toContain("Projectile motion (Physics): 0/1 correct, not yet correct");
  });

  it("keeps recent lessons unique and bounded", () => {
    let memory: WhiteboardLearnerMemory = emptyWhiteboardLearnerMemory();
    for (let index = 0; index < 9; index += 1) {
      memory = rememberWhiteboardLesson(memory, {
        title: `Lesson ${index}`,
        subject: "Chemistry",
        mode: "live",
        at: 100 + index,
      });
    }
    memory = rememberWhiteboardLesson(memory, {
      title: "Lesson 4",
      subject: "Chemistry",
      mode: "live",
      at: 500,
    });

    expect(memory.recent).toHaveLength(6);
    expect(memory.recent[0].title).toBe("Lesson 4");
    expect(new Set(memory.recent.map((lesson) => lesson.title)).size).toBe(6);
  });

  it("finds a missed checkpoint ahead of a skipped one and ignores correct answers", () => {
    const second: BoardQuestion = {
      ...ohmQuestion,
      id: "q-skip",
      skill: "Current in series circuits",
    };
    const third: BoardQuestion = {
      ...ohmQuestion,
      id: "q-wrong",
      skill: "Resistance ratio",
      prompt: "What happens to current if resistance doubles at fixed voltage?",
      options: ["It doubles", "It halves", "It stays the same", "It becomes zero"],
      correctIndex: 1,
    };
    const session = sessionWith({
      board: { title: "Ohm's law", steps: [], questions: [ohmQuestion, second, third] },
      checkpointState: { "q-ohm": "correct", "q-skip": "skipped", "q-wrong": "incorrect" },
      answers: { "q-ohm": 2, "q-wrong": 0 },
    });

    const weak = findWeakCheckpoint(session);
    expect(weak?.question.id).toBe("q-wrong");
    expect(weak?.label).toBe("Resistance ratio");
    expect(weak?.chosen).toBe("It doubles");
    expect(weak?.correctAnswer).toBe("It halves");
  });

  it("builds a targeted next prompt for a wrong checkpoint, a skipped one, and a clean lesson", () => {
    const wrong = buildContinueLessonPrompt(
      sessionWith({ checkpointState: { "q-ohm": "incorrect" }, answers: { "q-ohm": 0 } }),
    );
    expect(wrong).toContain("repair the checkpoint I got wrong");
    expect(wrong).toContain('I answered "It halves"; the correct answer is "It doubles"');
    expect(wrong).toContain("Name my misconception");
    expect(wrong).toContain("continue with the next high-yield idea");

    const skipped = buildContinueLessonPrompt(
      sessionWith({ checkpointState: { "q-ohm": "skipped" } }),
    );
    expect(skipped).toContain("revisit the checkpoint I skipped");
    expect(skipped).toContain("one fresh example and one new check question");

    const clean = buildContinueLessonPrompt(
      sessionWith({ checkpointState: { "q-ohm": "correct" }, answers: { "q-ohm": 2 } }),
    );
    expect(clean).toContain("Keep teaching. Continue with the next high-yield idea");
    expect(clean).not.toContain("repair the checkpoint");
    expect(clean).not.toContain("revisit the checkpoint");
  });

  it("advances through selected focus items one by one and keeps weak-checkpoint repair", () => {
    const focus = {
      syllabusTopics: ["Particle Kinetics", "Waves"],
      pastQuestionYears: [2024],
    };
    const nextTopic = buildContinueLessonPrompt(
      sessionWith({
        settings: { ...focus, focusCompleted: 1 },
      }),
    );
    expect(nextTopic).toContain(
      'Continue with the next selected syllabus topic ONLY: "Waves".',
    );
    expect(nextTopic).toMatch(/do not cover later selected items yet/i);
    expect(nextTopic).not.toContain("Particle Kinetics");

    const nextYear = buildContinueLessonPrompt(
      sessionWith({
        settings: { ...focus, focusCompleted: 2 },
      }),
    );
    expect(nextYear).toContain(
      "Continue with the next selected past-question year ONLY: 2024 as original exam-style practice.",
    );
    expect(nextYear).toMatch(/never claim it is an actual 2024 paper/i);
    expect(nextYear).toMatch(/do not cover later selected items yet/i);

    const complete = buildContinueLessonPrompt(
      sessionWith({
        settings: { ...focus, focusCompleted: 3 },
      }),
    );
    expect(complete).toContain("All selected focus items have been taught; do not repeat them.");
    expect(complete).not.toContain("next selected syllabus topic ONLY");

    const weak = buildContinueLessonPrompt(
      sessionWith({
        settings: { ...focus, focusCompleted: 1 },
        checkpointState: { "q-ohm": "incorrect" },
        answers: { "q-ohm": 0 },
      }),
    );
    expect(weak).toContain("repair the checkpoint I got wrong");
    expect(weak).toContain(
      'then continue with the next selected syllabus topic ONLY: "Waves".',
    );
  });

  it("continues with the exact next verified question in queue order", () => {
    const queue = [
      {
        id: "q-2024-1",
        program: "jupeb" as const,
        subject: "Physics",
        year: 2024,
        category: "objective" as const,
        order: 1,
        question: "First 2024 question",
        answer: "B",
        answerKind: "bank-key" as const,
      },
      {
        id: "q-2024-2",
        program: "jupeb" as const,
        subject: "Physics",
        year: 2024,
        category: "objective" as const,
        order: 2,
        question: "Second 2024 question",
        answer: "C",
        answerKind: "bank-key" as const,
      },
      {
        id: "q-2022-1",
        program: "jupeb" as const,
        subject: "Physics",
        year: 2022,
        category: "objective" as const,
        order: 1,
        question: "First 2022 question",
      },
    ];
    const nextQuestion = buildContinueLessonPrompt(
      sessionWith({
        settings: {
          syllabusTopics: ["Particle Kinetics"],
          pastQuestionYears: [2024, 2022],
          pastQuestionQueue: queue,
          focusCompleted: 2,
        },
      }),
    );
    expect(nextQuestion).toContain(
      "Continue with the next verified 2024 past question ONLY (question 2 of 2)",
    );
    expect(nextQuestion).toContain(
      "Teach that exact question-bank record from the current focus block",
    );
    expect(nextQuestion).not.toContain("next selected past-question year ONLY");
    expect(nextQuestion).not.toContain("2022");

    const nextYearQuestion = buildContinueLessonPrompt(
      sessionWith({
        settings: {
          syllabusTopics: ["Particle Kinetics"],
          pastQuestionYears: [2024, 2022],
          pastQuestionQueue: queue,
          focusCompleted: 3,
        },
      }),
    );
    expect(nextYearQuestion).toContain(
      "Continue with the next verified 2022 past question ONLY (question 1 of 1)",
    );

    const complete = buildContinueLessonPrompt(
      sessionWith({
        settings: {
          syllabusTopics: ["Particle Kinetics"],
          pastQuestionYears: [2024, 2022],
          pastQuestionQueue: queue,
          focusCompleted: 4,
        },
      }),
    );
    expect(complete).toContain("All selected focus items have been taught; do not repeat them.");
  });
});
