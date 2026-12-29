import { describe, expect, it } from "vitest";
import type { WhiteboardPastQuestion } from "./whiteboard-past-questions";
import {
  BOARD_TAG_CLOSE,
  BOARD_TAG_OPEN,
  LESSON_TAG_CLOSE,
  LESSON_TAG_OPEN,
  MAX_APPEND_STEPS,
  MAX_BOARD_STEPS,
  MAX_STEPS,
  MAX_POINTS_PER_STROKE,
  MAX_QUESTIONS,
  MAX_WHITEBOARD_SYSTEM_PROMPT_CHARS,
  buildStrokePath,
  buildWhiteboardContextBlock,
  buildWhiteboardSystemPrompt,
  clipSession,
  createSession,
  deriveBoardFromLesson,
  entryStarters,
  estimateSessionsChars,
  extractBoardDraft,
  extractCompleteLessonText,
  extractLessonText,
  findSubjectGuide,
  formatSessionDate,
  guidedLessonPrompt,
  isBoardPrefix,
  isWhiteboardReplyComplete,
  lassoHitsRect,
  launcherPrompt,
  mergeGroundingReferences,
  normalizeSession,
  pageSteps,
  parseBoardLesson,
  parseLessonPlan,
  planFromBoard,
  repairWhiteboardReply,
  pointInPolygon,
  resolveBoard,
  resolveBoardTurn,
  resolveLessonPlan,
  sanitizeBoardLesson,
  sanitizeBoardVisual,
  sanitizeLessonPlan,
  sanitizeWhiteboardHistory,
  sessionTitleFromPrompt,
  simplifyPoints,
  strokeHitsPoint,
  subjectGuides,
  trimSessions,
  type InkStroke,
  type WhiteboardMessage,
  type WhiteboardSession,
} from "./whiteboard-tutor";

const validBoard = `${BOARD_TAG_OPEN}
{"title":"Projectile motion","steps":[
  {"kind":"concept","label":"Idea","body":"Horizontal and vertical motion are independent."},
  {"kind":"equation","label":"Formula","body":"Vertical displacement","latex":"y = ut + \\\\frac{1}{2}at^2"},
  {"kind":"answer","label":"Answer","body":"Time of flight is 2.0 s."}
]}
${BOARD_TAG_CLOSE}
${LESSON_TAG_OPEN}
Let us break this down. First, the vertical and horizontal motions are independent.
${LESSON_TAG_CLOSE}`;

const verifiedQueue: WhiteboardPastQuestion[] = [
  {
    id: "verified-2024-1",
    program: "jupeb",
    subject: "Physics",
    year: 2024,
    category: "objective",
    order: 1,
    question:
      "A ball is projected horizontally from a cliff. Which statement describes its vertical and horizontal motions?",
    options: [
      { label: "A", text: "Both speed up together" },
      { label: "B", text: "Vertical speed increases while horizontal speed stays constant" },
      { label: "C", text: "Both stay constant" },
      { label: "D", text: "Horizontal speed decreases" },
    ],
    answer: "B",
    answerKind: "bank-key",
  },
  {
    id: "verified-2024-2",
    program: "jupeb",
    subject: "Physics",
    year: 2024,
    category: "objective",
    order: 2,
    question: "A car accelerates uniformly from rest to 20 m/s in 4 s. Find the distance covered.",
    answer: "40 m",
    answerKind: "bank-key",
  },
  {
    id: "verified-2022-1",
    program: "jupeb",
    subject: "Physics",
    year: 2022,
    category: "theory",
    order: 1,
    question: "State the principle of conservation of linear momentum.",
    answer: "Total momentum stays constant when no external force acts.",
    answerKind: "answer-guide",
  },
];

function makeSession(overrides: Partial<WhiteboardSession> = {}): WhiteboardSession {
  return {
    ...createSession({
      title: "Lesson",
      examProgram: "jupeb",
      now: 1,
    }),
    ...overrides,
  };
}

describe("whiteboard tutor prompt", () => {
  it("demands the tagged board contract and the exam level", () => {
    const prompt = buildWhiteboardSystemPrompt({ program: "jamb", subject: "Physics" });
    expect(prompt).toContain(BOARD_TAG_OPEN);
    expect(prompt).toContain(BOARD_TAG_CLOSE);
    expect(prompt).toContain(LESSON_TAG_OPEN);
    expect(prompt).toContain("JAMB/UTME");
    expect(prompt).toContain("Physics");
    expect(prompt).toMatch(/never invent a past-question year/i);
  });

  it("teaches selected syllabus topics and past-question years as focus", () => {
    const topics = [
      "Particle Kinetics",
      "Circular and Oscillatory Motion",
      " x ".repeat(10),
      "Waves",
      "Optics",
      "Thermodynamics",
      "Extra topic ignored",
    ];
    const prompt = buildWhiteboardSystemPrompt({
      program: "jupeb",
      subject: "Physics",
      mode: "notes",
      diagnostic: true,
      syllabusTopics: topics,
      pastQuestionYears: [2024, "2022" as never, 2024, 1900, 2023],
    });
    expect(prompt).toContain("--- STUDENT SUBJECT FOCUS ---");
    expect(prompt).toContain('"Particle Kinetics"');
    expect(prompt).toContain('"Waves"');
    expect(prompt).not.toContain("Extra topic ignored");
    expect(prompt).toContain("2024, 2023, 2022");
    expect(prompt).not.toContain("1900");
    expect(prompt).toMatch(/never invent a specific past question/i);
    expect(prompt).toContain('CURRENT focus item (1 of 9): Syllabus topic "Particle Kinetics"');
    expect(prompt).toContain("[CURRENT] Syllabus topic \"Particle Kinetics\"");
    expect(prompt).toContain("[UPCOMING] Syllabus topic \"Waves\"");
    expect(prompt).toMatch(/Do not cover DONE or UPCOMING items yet/i);
    expect(prompt.length).toBeLessThanOrEqual(MAX_WHITEBOARD_SYSTEM_PROMPT_CHARS);
  });

  it("keeps the focus block within the prompt cap alongside full context", () => {
    const longSource = "Photosynthesis occurs in chloroplasts and uses light energy. ".repeat(300).slice(0, 14_000);
    const prompt = buildWhiteboardSystemPrompt({
      program: "jupeb",
      subject: "Biology",
      mode: "live",
      diagnostic: true,
      syllabusTopics: Array.from({ length: 6 }, (_, index) => `Topic ${index + 1} ${"x".repeat(120)}`),
      pastQuestionYears: [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019],
      sourceContext: longSource,
      learnerContext:
        "Checkpoint record: Limiting factors (Biology): 1/3 correct, needs reinforcement. Recheck with a fresh example when relevant: Limiting factors.",
      masteryContext:
        "Weighted evidence flags these for verification before assuming mastery (not a diagnosis): Limiting factors. 1 spaced-review question is due now.",
    });
    expect(prompt.length).toBeLessThanOrEqual(MAX_WHITEBOARD_SYSTEM_PROMPT_CHARS);
    expect(prompt).toContain("--- STUDENT SUBJECT FOCUS ---");
    expect(prompt).toContain("2026, 2025");
  });

  it("never exceeds the prompt cap for a full live board and keeps the current focus", () => {
    const longSteps = Array.from({ length: 6 }, (_, index) => ({
      kind: "concept",
      label: `Step ${index + 1} ${"L".repeat(80)}`,
      body: `Body ${index + 1} ${"B".repeat(240)}`,
      latex: `x_{${index}} = ${"y + ".repeat(30)}1`,
      speak: `Spoken explanation ${index + 1}. ${"Natural teaching sentence with detail. ".repeat(12)}`,
    }));
    const board = parseBoardLesson(
      `<board>${JSON.stringify({ title: "A full live board ".repeat(8), steps: longSteps })}</board>`,
    );
    const prompt = buildWhiteboardSystemPrompt({
      program: "jupeb",
      subject: "Physics",
      mode: "live",
      diagnostic: true,
      studentName: "Chidera Nwankwo",
      priorKnowledge: "I know basic motion and vectors. ".repeat(8),
      confidence: "shaky",
      goal: "exam",
      character: "storyteller",
      language: "en",
      syllabusTopics: ["Particle Kinetics", "Waves"],
      pastQuestionYears: [2024],
      focusCompleted: 1,
      learnerContext: "Checkpoint record: " + "Resolving vectors; ".repeat(20),
      masteryContext: "Weighted evidence: " + "Projectile motion; ".repeat(20),
      sourceContext: "Long material excerpt. ".repeat(500),
      context: {
        board,
        mode: "live",
        revealedCount: 6,
        answers: {},
        checkpointState: {},
        intent: "continue",
      },
    });
    expect(prompt.length).toBeLessThanOrEqual(MAX_WHITEBOARD_SYSTEM_PROMPT_CHARS);
    expect(prompt).toContain("--- LESSON STATE");
    expect(prompt).toContain('Board on screen: "A full live board');
    expect(prompt).toContain("--- STUDENT SUBJECT FOCUS ---");
    expect(prompt).toContain('Syllabus topic "Waves"');
    expect(prompt).toMatch(/Focus 2\/3: Syllabus topic "Waves"|CURRENT focus item \(2 of 3\): Syllabus topic "Waves"/);
    expect(prompt).toMatch(/Teach ONLY this item now|ONLY this current syllabus topic this chapter/i);
    expect(prompt).toContain("CONTINUE LESSON");
  });

  it("teaches selected focus items one by one and advances only on continue", () => {
    const board = parseBoardLesson(validBoard);
    const focus = {
      program: "jupeb" as const,
      subject: "Physics",
      mode: "live" as const,
      diagnostic: true,
      syllabusTopics: ["Particle Kinetics", "Waves"],
      pastQuestionYears: [2024],
    };
    const opening = buildWhiteboardSystemPrompt({ ...focus, focusCompleted: 0 });
    expect(opening).toContain('CURRENT focus item (1 of 3): Syllabus topic "Particle Kinetics"');
    expect(opening).toContain("[CURRENT] Syllabus topic \"Particle Kinetics\"");
    expect(opening).toContain("[UPCOMING] Syllabus topic \"Waves\"");
    expect(opening).toContain("[UPCOMING] Past-question year 2024");

    const followUp = buildWhiteboardSystemPrompt({
      ...focus,
      focusCompleted: 1,
      context: {
        board,
        mode: "live",
        revealedCount: 2,
        answers: {},
        checkpointState: {},
        intent: "follow_up",
      },
    });
    expect(followUp).toContain('CURRENT focus item (1 of 3): Syllabus topic "Particle Kinetics"');
    expect(followUp).not.toContain("CURRENT focus item (2 of 3)");
    expect(followUp).toMatch(/do not advance to UPCOMING items/i);

    const nextTopic = buildWhiteboardSystemPrompt({
      ...focus,
      focusCompleted: 1,
      context: {
        board,
        mode: "live",
        revealedCount: 2,
        answers: {},
        checkpointState: {},
        intent: "continue",
      },
    });
    expect(nextTopic).toContain('CURRENT focus item (2 of 3): Syllabus topic "Waves"');
    expect(nextTopic).toContain('[DONE] "Particle Kinetics"');
    expect(nextTopic).toContain('[CURRENT] "Waves"');
    expect(nextTopic).toContain("[UPCOMING] 2024");
    expect(nextTopic).toMatch(/ONLY this current syllabus topic this chapter/i);

    const nextYear = buildWhiteboardSystemPrompt({
      ...focus,
      focusCompleted: 2,
      context: {
        board,
        mode: "live",
        revealedCount: 2,
        answers: {},
        checkpointState: {},
        intent: "continue",
      },
    });
    expect(nextYear).toContain("CURRENT focus item (3 of 3): Past-question year 2024");
    expect(nextYear).toMatch(/ONE original exam-style question matched to 2024's style/i);
    expect(nextYear).toMatch(/Never claim it is a real 2024 paper/i);

    const complete = buildWhiteboardSystemPrompt({
      ...focus,
      focusCompleted: 3,
      context: {
        board,
        mode: "live",
        revealedCount: 2,
        answers: {},
        checkpointState: {},
        intent: "continue",
      },
    });
    expect(complete).toContain("Focus progress complete: all 3 selected");
    expect(complete).not.toContain("CURRENT focus item (");
    expect(complete).not.toContain("[CURRENT]");
  });

  it("injects the exact verified current question and keeps queue order under the prompt cap", () => {
    const opening = buildWhiteboardSystemPrompt({
      program: "jupeb",
      subject: "Physics",
      mode: "live",
      diagnostic: true,
      syllabusTopics: ["Particle Kinetics"],
      pastQuestionYears: [2024, 2022],
      pastQuestionQueue: verifiedQueue,
      focusCompleted: 1,
    });
    expect(opening.length).toBeLessThanOrEqual(MAX_WHITEBOARD_SYSTEM_PROMPT_CHARS);
    expect(opening).toContain("--- STUDENT SUBJECT FOCUS ---");
    expect(opening).toContain("[CURRENT] 2024 Q1");
    expect(opening).toContain("[UPCOMING] 2024 Q2");
    expect(opening).toContain("[UPCOMING] 2022 Q1");
    expect(opening).toContain("CURRENT focus item (2 of 4): Verified 2024 past question 1 of 2");
    expect(opening).toContain("A ball is projected horizontally from a cliff.");
    expect(opening).toContain("Vertical speed increases while horizontal speed stays constant");
    expect(opening).toMatch(/Rutex (bank|question-bank) key/i);
    expect(opening).toMatch(/DONE or UPCOMING items yet/i);

    const notes = buildWhiteboardSystemPrompt({
      program: "jupeb",
      subject: "Physics",
      mode: "notes",
      syllabusTopics: ["Particle Kinetics"],
      pastQuestionYears: [2024, 2022],
      pastQuestionQueue: verifiedQueue,
      focusCompleted: 1,
    });
    expect(notes.length).toBeLessThanOrEqual(MAX_WHITEBOARD_SYSTEM_PROMPT_CHARS);
    expect(notes).toContain(
      "Verified question-bank supply: 2024: 2 verified questions; 2022: 1 verified question",
    );
    expect(notes).toMatch(/never call it an official JUPEB answer key/i);

    const second = buildWhiteboardSystemPrompt({
      program: "jupeb",
      subject: "Physics",
      mode: "live",
      syllabusTopics: ["Particle Kinetics"],
      pastQuestionYears: [2024, 2022],
      pastQuestionQueue: verifiedQueue,
      focusCompleted: 2,
      context: {
        board: parseBoardLesson(validBoard),
        mode: "live",
        revealedCount: 2,
        answers: {},
        checkpointState: {},
        intent: "continue",
      },
    });
    expect(second).toContain("Focus 3/4: Verified 2024 past question 2 of 2");
    expect(second).toContain("A car accelerates uniformly from rest to 20 m/s in 4 s.");
    expect(second).not.toContain("A ball is projected horizontally from a cliff.");
    expect(second).toMatch(/do not cover later items yet/i);

    const jamb = buildWhiteboardSystemPrompt({
      program: "jamb",
      subject: "Physics",
      mode: "live",
      pastQuestionYears: [2024],
      pastQuestionQueue: [
        {
          id: "jamb-2024-1",
          program: "jamb",
          subject: "Physics",
          year: 2024,
          category: "objective",
          order: 1,
          question: "Which quantity is a vector?",
          answer: "Velocity",
          answerKind: "verified-source",
        },
      ],
      focusCompleted: 0,
    });
    expect(jamb).toContain("CURRENT focus item (1 of 1): Verified 2024 past question 1 of 1");
    expect(jamb).toContain("Reviewed Rutex question-bank key (verified source; not an official exam-board key)");
  });

  it("requires past questions and all options to be written visibly on the board", () => {
    const plain = buildWhiteboardSystemPrompt({
      program: "jamb",
      subject: "Physics",
    });
    expect(plain).toMatch(/write the full question and ALL options visibly on the board/i);
    expect(plain).toMatch(/"Question" then "Options" steps/i);

    const verified = buildWhiteboardSystemPrompt({
      program: "jupeb",
      subject: "Physics",
      mode: "live",
      pastQuestionYears: [2024],
      pastQuestionQueue: verifiedQueue,
      focusCompleted: 0,
    });
    expect(verified.length).toBeLessThanOrEqual(MAX_WHITEBOARD_SYSTEM_PROMPT_CHARS);
    expect(verified).toMatch(/write the exact question and ALL options on the board/i);
    expect(verified).toMatch(/Question.*Options/i);

    const examStyle = buildWhiteboardSystemPrompt({
      program: "jupeb",
      subject: "Physics",
      mode: "live",
      pastQuestionYears: [2024],
      focusCompleted: 0,
    });
    expect(examStyle.length).toBeLessThanOrEqual(MAX_WHITEBOARD_SYSTEM_PROMPT_CHARS);
    expect(examStyle).toMatch(/write the full question and ALL options on the board/i);
    expect(examStyle).toMatch(/Question.*Options/i);
  });

  it("keeps the exact verified question inside the voice-call cap during a full follow-up", () => {
    const board = parseBoardLesson(validBoard);
    const prompt = buildWhiteboardSystemPrompt({
      program: "jupeb",
      subject: "Physics",
      mode: "live",
      diagnostic: true,
      confidence: "shaky",
      priorKnowledge: "I know basic motion and vectors.",
      learnerContext:
        "Checkpoint record: Projectile components (Physics): 0/2 correct, not yet correct; Resolving vectors (Physics): 1/3 correct, needs reinforcement.\nRecheck with a fresh example when relevant: Projectile components; Resolving vectors.",
      masteryContext:
        "Weighted evidence flags these for verification before assuming mastery (not a diagnosis): Projectile motion; Resolving forces.\n2 spaced-review questions are due now.",
      sourceContext: "Projectile motion notes. ".repeat(300),
      syllabusTopics: ["Particle Kinetics", "Waves"],
      pastQuestionYears: [2024, 2022],
      pastQuestionQueue: verifiedQueue,
      focusCompleted: 3,
      voiceCall: true,
      context: {
        board,
        mode: "live",
        revealedCount: 2,
        answers: {},
        checkpointState: {},
        intent: "follow_up",
      },
    });
    expect(prompt.length).toBeLessThanOrEqual(MAX_WHITEBOARD_SYSTEM_PROMPT_CHARS);
    expect(prompt).toContain("CURRENT focus item (3 of 5): Verified 2024 past question 1 of 2");
    expect(prompt).toContain("A ball is projected horizontally from a cliff.");
    expect(prompt).toMatch(/Rutex (bank|question-bank) key/i);
    expect(prompt).toMatch(/never call it an official/i);
    expect(prompt).toContain(BOARD_TAG_OPEN);
    expect(prompt).toContain(LESSON_TAG_CLOSE);
  });

  it("persists the verified past-question queue through session normalization", () => {
    const session = normalizeSession({
      ...makeSession(),
      settings: {
        syllabusTopics: ["Particle Kinetics"],
        pastQuestionYears: [2022, 2024],
        pastQuestionQueue: [
          verifiedQueue[2],
          verifiedQueue[1],
          verifiedQueue[0],
          { ...verifiedQueue[0], id: "unselected-year", year: 2020 },
        ],
        focusCompleted: 2,
      },
    });
    expect(session.settings?.pastQuestionYears).toEqual([2024, 2022]);
    expect(session.settings?.pastQuestionQueue?.map((question) => question.id)).toEqual([
      "verified-2024-1",
      "verified-2024-2",
      "verified-2022-1",
    ]);
    expect(session.settings?.focusCompleted).toBe(2);

    const complete = normalizeSession({
      ...makeSession(),
      settings: {
        ...makeSession().settings,
        pastQuestionYears: [2024],
        pastQuestionQueue: [verifiedQueue[0]],
        focusCompleted: 99,
      },
    });
    expect(complete.settings?.focusCompleted).toBe(1);
  });

  it("builds a launcher prompt for the active programme", () => {
    expect(launcherPrompt("Chemistry", "jupeb")).toContain("JUPEB");
    expect(launcherPrompt("Chemistry", "jamb")).toContain("JAMB");
  });

  it("changes teaching strategy with the lesson goal and language", () => {
    const exam = buildWhiteboardSystemPrompt({ goal: "exam", language: "yo" });
    expect(exam).toMatch(/EXAM FOCUS/);
    expect(exam).toContain("Yoruba");
    const basics = buildWhiteboardSystemPrompt({ goal: "basics" });
    expect(basics).toMatch(/first principles/i);
  });

  it("teaches when a live checkpoint belongs on the board", () => {
    const prompt = buildWhiteboardSystemPrompt({ program: "jupeb", mode: "live" });
    expect(prompt).toMatch(/full lesson MUST include at least ONE interactive checkpoint/i);
    expect(prompt).toMatch(/first checkpoint at the midpoint/i);
    expect(prompt).toMatch(/final "answer" step/i);
    expect(prompt).toMatch(/afterStep/i);
    expect(prompt).toMatch(/short clarification or follow-up turn needs none/i);
    expect(prompt).toMatch(/EVERY step must include "speak"/);
  });

  it("teaches like a personal tutor with explicit tool schemas and richer speech", () => {
    const prompt = buildWhiteboardSystemPrompt({
      program: "jupeb",
      subject: "Physics",
      mode: "live",
      studentName: "Ada",
    });
    expect(prompt).toContain("Ada");
    expect(prompt).toMatch(/use their name once naturally/i);
    expect(prompt).toMatch(/common mistake or exam trap/i);
    expect(prompt).toContain('"kind":"graph"');
    expect(prompt).toContain('"kind":"interactive"');
    expect(prompt).toContain('"kind":"diagram"');
    expect(prompt).toContain('"kind":"table"');
    expect(prompt).toContain('"kind":"chemistry"');
    expect(prompt).toContain('"kind":"geometry3d"');
    expect(prompt).toMatch(/at least ONE rich visual or interactive/i);
    expect(prompt).toMatch(/4 to 6 natural teaching sentences/i);
    expect(prompt).toMatch(/max 900 characters/i);
    expect(prompt).toMatch(/word-for-word in the transcript/i);
    expect(prompt).toMatch(/\[board\]\.\.\.\[\/board\]/);
    expect(prompt).toContain("Your Core Teaching Methods");
    expect(prompt).toMatch(/FEYNMAN TECHNIQUE/i);
    expect(prompt).toMatch(/ACTIVE RECALL TRIGGERS/i);
    expect(prompt).toMatch(/SPACED REPETITION HINTS/i);
    expect(prompt).toMatch(/Do not start with "Let's begin"/);
    expect(prompt).toMatch(/test understanding, prediction or application/i);
    expect(prompt).toMatch(/Lead the student's attention/i);
    expect(prompt).toMatch(/reading a key word, phrase, value or formula on the board/i);
    expect(prompt).toMatch(/highlighted word-for-word on the board/i);
    expect(prompt).toMatch(/check that its phrase still appears verbatim in THIS step's body or latex/i);
    expect(prompt).toMatch(/never use \[board\] to introduce a different fact/i);
    expect(prompt).toMatch(/Close by handing off to the next step/i);
  });

  it("puts a concise spoken lesson before the board for live voice calls", () => {
    const prompt = buildWhiteboardSystemPrompt({
      program: "jupeb",
      subject: "Physics",
      mode: "live",
      voiceCall: true,
    });
    expect(prompt).toMatch(/exactly two tagged sections/i);
    expect(prompt).toMatch(/under 170 words and 3 to 5 short sentences/i);
    expect(prompt).toMatch(/1 to 3 natural board-focused sentences \(max 420 characters\)/i);
    expect(prompt).toContain("Call order:");
    expect(prompt).not.toContain("<plan>\n");
    // The lesson block appears before the board schema/contract so streaming
    // can start TTS as soon as </lesson> arrives.
    expect(prompt.indexOf(LESSON_TAG_OPEN)).toBeLessThan(prompt.indexOf(BOARD_TAG_OPEN));
    expect(prompt).toContain(LESSON_TAG_CLOSE);

    const normal = buildWhiteboardSystemPrompt({ mode: "live" });
    expect(normal).toMatch(/exactly three tagged sections/i);
    expect(normal).not.toContain("Call order:");
    expect(normal).toContain("<plan>\n");
  });

  it("teaches clear diagram layout and shaded 3D solid drawing", () => {
    const prompt = buildWhiteboardSystemPrompt({
      program: "jupeb",
      subject: "Mathematics",
      mode: "live",
    });
    expect(prompt).toContain("- Diagram craft (diagram):");
    expect(prompt).toMatch(/3-9 nodes with short 1-4 word labels/i);
    expect(prompt).toMatch(/curved for cycles or to avoid crossing edges/i);
    expect(prompt).toMatch(/bidirectional for reversible/i);
    expect(prompt).toContain('"shape":"diamond"');
    expect(prompt).toContain('"curved":true');
    expect(prompt).toContain('"bidirectional":true');
    expect(prompt).toContain("- 3D craft (geometry3d):");
    expect(prompt).toMatch(/shaded 3D shapes, never a flat 2D box/i);
    expect(prompt).toMatch(/use "solids" for cuboid, cylinder, cone, sphere, prism or pyramid/i);
    expect(prompt).toContain("geometry3d (solid):");
    expect(prompt).toContain('"solids":[{"kind":"cuboid"');
    expect(prompt).toContain('"axes":true');
    expect(prompt).toMatch(/hidden edges draw dashed automatically/i);
  });

  it("sanitizes enhanced diagram links and 3D solids", () => {
    const diagram = sanitizeBoardVisual({
      kind: "diagram",
      title: "Process",
      nodes: [
        { id: "a", label: "Start", x: 0.2, y: 0.5, shape: "decision" },
        { id: "b", label: "Finish", x: 0.8, y: 0.5, shape: "box" },
      ],
      edges: [
        {
          from: "a",
          to: "b",
          label: "forward",
          curved: true,
          bidirectional: true,
          dashed: true,
          color: "coral",
        },
      ],
    });
    expect(diagram).toMatchObject({
      kind: "diagram",
      nodes: [{ shape: "diamond" }, { shape: "box" }],
      edges: [
        {
          from: "a",
          to: "b",
          curved: true,
          bidirectional: true,
          dashed: true,
          arrow: true,
          color: "#d94332",
        },
      ],
    });

    const geometry = sanitizeBoardVisual({
      kind: "geometry3d",
      title: "Solids",
      axes: true,
      points: [],
      edges: [],
      solids: [
        {
          kind: "cylinder",
          radius: 99,
          height: 3,
          yaw: 400,
          opacity: 2,
        },
        { kind: "pyramid", sides: 2 },
        { kind: "not-a-solid" },
      ],
    });
    expect(geometry).toMatchObject({
      kind: "geometry3d",
      axes: true,
      points: [],
      solids: [
        {
          kind: "cylinder",
          radius: 10,
          height: 3,
          yaw: 360,
          opacity: 0.64,
        },
        { kind: "pyramid", sides: 3 },
      ],
    });
    expect(
      sanitizeBoardVisual({ kind: "geometry3d", points: [], edges: [], solids: [] }),
    ).toBeNull();
  });

  it("uses an adaptive tutor cycle backed by checkpoint skill evidence", () => {
    const board = parseBoardLesson(validBoard);
    const prompt = buildWhiteboardSystemPrompt({
      program: "jupeb",
      subject: "Physics",
      mode: "live",
      context: {
        board,
        mode: "live",
        revealedCount: 2,
        answers: {},
        checkpointState: {},
        intent: "follow_up",
      },
      learnerContext:
        "Checkpoint record: Ohm's law proportionality (Physics): 1/2 correct, needs reinforcement.\nRecheck with a fresh example when relevant: Ohm's law proportionality.",
    });

    expect(prompt).toContain("Tutor cycle every turn");
    expect(prompt).toMatch(/DIAGNOSE the likely gap/i);
    expect(prompt).toMatch(/never answer your own question/i);
    expect(prompt).toMatch(/smallest useful hint or one guiding question/i);
    expect(prompt).toContain('short "skill" label');
    expect(prompt).toContain('"skill":"Ohm\'s law proportionality"');
    expect(prompt).toMatch(/"difficulty" \("easy"\|"medium"\|"hard"\)/);
    expect(prompt).toMatch(/"hint" that nudges/i);
    expect(prompt).toContain("--- LEARNER MEMORY");
    expect(prompt).toContain("Recheck with a fresh example when relevant: Ohm's law proportionality.");
    expect(prompt).toMatch(/Never read this block aloud/i);
    expect(prompt).toMatch(/current request and the on-screen board come first/i);

    const next = buildWhiteboardSystemPrompt({
      program: "jupeb",
      subject: "Physics",
      mode: "live",
      context: {
        board,
        mode: "live",
        revealedCount: 2,
        answers: {},
        checkpointState: {},
        intent: "continue",
      },
    });
    expect(next).toMatch(/open the fresh board by repairing that specific misconception/i);

    const noMemory = buildWhiteboardSystemPrompt({ mode: "live" });
    expect(noMemory).not.toContain("--- LEARNER MEMORY");
  });

  it("grounds follow-ups in the board and teaches keep/append instead of rewriting", () => {
    const board = parseBoardLesson(validBoard);
    const prompt = buildWhiteboardSystemPrompt({
      program: "jupeb",
      mode: "live",
      context: {
        board,
        mode: "live",
        revealedCount: 2,
        answers: {},
        checkpointState: {},
        intent: "follow_up",
      },
    });
    expect(prompt).toContain("--- LESSON STATE");
    expect(prompt).toContain('Board on screen: "Projectile motion"');
    expect(prompt).toContain("Live progress: 2 of 3 steps shown to the student.");
    expect(prompt).toContain("Steps already on the board (never repeat these):");
    expect(prompt).toContain("FOLLOW-UP ON AN EXISTING BOARD");
    expect(prompt).toContain('{"keep":true}');
    expect(prompt).toContain('"append":true');
    expect(prompt).toMatch(/1 to 3 new steps/);
  });

  it("keeps live follow-ups with saved progress under the chat-proxy prompt limit", () => {
    const board = parseBoardLesson(validBoard);
    const prompt = buildWhiteboardSystemPrompt({
      program: "jupeb",
      subject: "Physics",
      mode: "live",
      studentName: "Test Student",
      confidence: "new",
      diagnostic: true,
      learnerContext:
        "Checkpoint record: Projectile components (Physics): 0/2 correct, not yet correct; Resolving vectors (Physics): 1/3 correct, needs reinforcement.\nRecheck with a fresh example when relevant: Projectile components; Resolving vectors.\nRecently studied: Work, energy and power (Physics); Waves and sound (Physics).",
      masteryContext:
        "Weighted evidence flags these for verification before assuming mastery (not a diagnosis): Projectile motion; Resolving forces; Energy conservation.\n2 spaced-review questions are due now.\n4 study tasks are completed on record; overall syllabus progress is about 38%.\nUse this only as weighted background to choose diagnostic depth and next practice.",
      context: {
        board,
        mode: "live",
        revealedCount: 2,
        answers: {},
        checkpointState: {},
        intent: "follow_up",
      },
    });

    expect(prompt.length).toBeLessThanOrEqual(MAX_WHITEBOARD_SYSTEM_PROMPT_CHARS);
    expect(prompt.length).toBeLessThanOrEqual(20_000);
    expect(prompt).toContain("--- LESSON STATE");
    expect(prompt).toContain("Board on screen: \"Projectile motion\"");
    expect(prompt).toContain("--- LEARNER MEMORY");
    expect(prompt).toContain("Recheck with a fresh example when relevant: Projectile components");
    expect(prompt).toContain("--- WIDER MASTERY SNAPSHOT");
    expect(prompt).toContain("Weighted evidence flags these for verification");
    expect(prompt).toContain(BOARD_TAG_OPEN);
    expect(prompt).toContain(LESSON_TAG_CLOSE);
  });

  it("caps oversized material excerpts while keeping memory blocks and the contract", () => {
    const longSource = "Photosynthesis occurs in chloroplasts and uses light energy. ".repeat(300).slice(0, 14_000);
    const prompt = buildWhiteboardSystemPrompt({
      program: "jupeb",
      subject: "Biology",
      mode: "notes",
      diagnostic: true,
      sourceContext: longSource,
      learnerContext:
        "Checkpoint record: Limiting factors (Biology): 1/3 correct, needs reinforcement.\nRecheck with a fresh example when relevant: Limiting factors.",
      masteryContext:
        "Weighted evidence flags these for verification before assuming mastery (not a diagnosis): Limiting factors.\n1 spaced-review question is due now.",
    });

    expect(prompt.length).toBeLessThanOrEqual(MAX_WHITEBOARD_SYSTEM_PROMPT_CHARS);
    expect(prompt).toContain("--- STUDENT MATERIALS ---");
    expect(prompt).toContain("Photosynthesis occurs in chloroplasts");
    expect(prompt).toContain("--- LEARNER MEMORY");
    expect(prompt).toContain("Limiting factors (Biology): 1/3 correct, needs reinforcement.");
    expect(prompt).toContain("--- WIDER MASTERY SNAPSHOT");
    expect(prompt).toContain("1 spaced-review question is due now.");
    expect(prompt).toContain(BOARD_TAG_OPEN);
    expect(prompt).toContain(LESSON_TAG_CLOSE);
    const materials = prompt.slice(prompt.indexOf("--- STUDENT MATERIALS ---"));
    expect(materials).toContain("…");
    expect(materials.length).toBeLessThan(longSource.length);
  });

  it("trims any optional-block combination without failing on omitted blocks", () => {
    const board = parseBoardLesson(validBoard);
    const longSource = "Photosynthesis occurs in chloroplasts and uses light energy. ".repeat(300).slice(0, 14_000);
    const learnerContext =
      "Checkpoint record: Limiting factors (Biology): 1/3 correct, needs reinforcement; Leaf structure (Biology): 0/2 correct, not yet correct.\nRecheck with a fresh example when relevant: Limiting factors; Leaf structure.\nRecently studied: Transport in plants (Biology); Enzymes (Biology).";
    const masteryContext =
      "Weighted evidence flags these for verification before assuming mastery (not a diagnosis): Limiting factors; Leaf structure.\n2 spaced-review questions are due now.\n4 study tasks are completed on record; overall syllabus progress is about 38%.";
    const cases = [
      { learnerContext, masteryContext },
      { sourceContext: longSource, learnerContext },
      { sourceContext: longSource, masteryContext },
    ];
    for (const extra of cases) {
      const prompt = buildWhiteboardSystemPrompt({
        program: "jupeb",
        subject: "Biology",
        mode: "live",
        confidence: "new",
        diagnostic: true,
        context: {
          board,
          mode: "live",
          answers: {},
          checkpointState: {},
          revealedCount: 2,
          intent: "continue",
        },
        ...extra,
      });
      expect(prompt.length).toBeLessThanOrEqual(MAX_WHITEBOARD_SYSTEM_PROMPT_CHARS);
      expect(prompt).toContain("CONTINUE LESSON");
      expect(prompt).toContain(BOARD_TAG_OPEN);
      expect(prompt).toContain(LESSON_TAG_CLOSE);
      expect(prompt).toContain("--- LESSON STATE");
    }
  });

  it("routes checkpoint help and continued lessons to their own board moves", () => {
    const board = parseBoardLesson(validBoard);
    const base = {
      board,
      mode: "live" as const,
      revealedCount: 3,
      answers: {},
      checkpointState: {},
    };
    const checkpoint = buildWhiteboardSystemPrompt({
      mode: "live",
      context: { ...base, intent: "checkpoint_help" },
    });
    expect(checkpoint).toContain("CHECKPOINT HELP");
    expect(checkpoint).toContain("add ONE short step");
    expect(checkpoint).toContain("raise the difficulty");

    const next = buildWhiteboardSystemPrompt({
      mode: "live",
      context: { ...base, intent: "continue" },
    });
    expect(next).toContain("CONTINUE LESSON");
    expect(next).toContain("fresh full board");
    expect(next).toContain('Board on screen: "Projectile motion"');
  });

  it("summarises the focused step, selected answer and circled text", () => {
    const board = parseBoardLesson(validBoard);
    const live = parseBoardLesson(`<board>{"title":"Projectiles","steps":[
      {"kind":"concept","label":"Idea","body":"Horizontal and vertical motion are independent."},
      {"kind":"step","label":"Step 1","body":"Resolve the vertical motion first."}
    ],"questions":[
      {"afterStep":2,"prompt":"Which velocity stays constant?","options":["Vertical","Horizontal"],"correctIndex":1,"explanation":"Gravity is vertical."}
    ]}</board>`);
    expect(board).not.toBeNull();
    const question = live!.questions![0];
    const block = buildWhiteboardContextBlock({
      board: live,
      mode: "live",
      revealedCount: 2,
      focusStepIndex: 1,
      answers: { [question.id]: 0 },
      checkpointState: { [question.id]: "incorrect" },
      selectionText: "Resolve the vertical motion first.",
      checkpointFocus: { questionId: question.id, correct: false },
      intent: "checkpoint_help",
    });
    expect(block).toContain("Student focus: step 2 (Step 1).");
    expect(block).toContain('student chose "Vertical" (incorrect)');
    expect(block).toContain('correct: Horizontal');
    expect(block).toContain('Circled on the board by the student: "Resolve the vertical motion first."');
    expect(block).toContain("checkpoint 1 (they answered it incorrectly)");
  });
});

describe("entry subject guides", () => {
  it("gives every subject a unique, complete shelf entry", () => {
    for (const program of ["jupeb", "jamb"] as const) {
      const guides = subjectGuides(program);
      expect(guides.length).toBeGreaterThanOrEqual(4);
      expect(new Set(guides.map((guide) => guide.id)).size).toBe(guides.length);

      for (const guide of guides) {
        expect(guide.label.length).toBeGreaterThan(1);
        expect(guide.blurb.length).toBeGreaterThan(8);
        expect(guide.focus.length).toBeGreaterThan(8);
        expect(guide.starters).toHaveLength(3);
        for (const starter of guide.starters) {
          expect(starter.length).toBeGreaterThan(12);
        }
      }
    }
  });

  it("resolves labels and maths aliases to the right guide", () => {
    expect(findSubjectGuide("jupeb", "Physics")?.id).toBe("physics");
    expect(findSubjectGuide("jupeb", "maths")?.id).toBe("mathematics");
    expect(findSubjectGuide("jamb", "Math")?.id).toBe("mathematics");
    expect(findSubjectGuide("jamb", "English language")?.id).toBe("english");
    expect(findSubjectGuide("jupeb", "Government")).toBeNull();
    expect(findSubjectGuide("jamb", "Government")?.id).toBe("government");
  });

  it("writes a guided prompt that names the exam and the high-yield focus", () => {
    const prompt = guidedLessonPrompt("Physics", "jamb");
    expect(prompt).toContain("JAMB");
    expect(prompt).toContain("Physics");
    expect(prompt).toContain("projectile motion");
    expect(guidedLessonPrompt("Further Maths", "jupeb")).toContain("Further Maths");
  });

  it("swaps starters when a subject is selected", () => {
    expect(entryStarters("jupeb", null)).toContain("Explain a concept I keep getting wrong");
    expect(entryStarters("jupeb", "Chemistry")).toContain("Work through a mole calculation step by step");
    expect(entryStarters("jamb", "government")).toContain("Compare federal and unitary systems");
    expect(entryStarters("jupeb", "Chemistry")).not.toContain("Explain a concept I keep getting wrong");
  });
});

describe("stream display extraction", () => {
  it("shows nothing while the board block is still streaming", () => {
    expect(extractLessonText(`${BOARD_TAG_OPEN}\n{"title":"x"`)).toBe("");
  });

  it("shows the lesson as soon as the lesson tag opens", () => {
    expect(extractLessonText(`${validBoard.split(LESSON_TAG_OPEN)[0]}${LESSON_TAG_OPEN}First steps`))
      .toBe("First steps");
  });

  it("returns the full lesson once closed", () => {
    expect(extractLessonText(validBoard)).toContain("vertical and horizontal motions");
  });

  it("passes plain markdown through when the model ignores the contract", () => {
    expect(extractLessonText("Just a normal answer.")).toBe("Just a normal answer.");
  });
});

describe("board parsing", () => {
  it("parses and sanitises the structured board", () => {
    const board = parseBoardLesson(validBoard);
    expect(board?.title).toBe("Projectile motion");
    expect(board?.steps).toHaveLength(3);
    expect(board?.steps[1].kind).toBe("equation");
    expect(board?.steps[1].latex).toContain("\\frac");
  });

  it("tolerates a fenced JSON block", () => {
    const raw = `${BOARD_TAG_OPEN}\n\`\`\`json\n{"title":"T","steps":[{"kind":"step","label":"One","body":"Do this."}]}\n\`\`\`\n${BOARD_TAG_CLOSE}`;
    expect(parseBoardLesson(raw)?.steps[0].body).toBe("Do this.");
  });

  it("repairs literal newlines inside JSON strings", () => {
    const raw = `${BOARD_TAG_OPEN}
{"title":"Broken",
 "steps":[{"kind":"step","label":"One","body":"Line one
line two"}]}
${BOARD_TAG_CLOSE}`;
    expect(parseBoardLesson(raw)?.steps[0].body).toBe("Line one line two");
  });

  it("salvages complete steps when the outer board JSON is malformed", () => {
    const raw = `${BOARD_TAG_OPEN}{"title":"Projectiles","steps":[
      {"kind":"step","label":"Vertical","body":"Height against distance.","visual":{"kind":"graph","functions":[{"label":"parabola","expression":"10*x - 2*x^2"}]},"annotations":[{"kind":"circle","target":"height"}]}
    ],"questions":[{broken}]}${BOARD_TAG_CLOSE}`;
    const board = parseBoardLesson(raw);
    expect(board?.title).toBe("Projectiles");
    expect(board?.steps).toHaveLength(1);
    expect(board?.steps[0].visual?.kind).toBe("graph");
    expect(board?.steps[0].annotations?.map((annotation) => annotation.kind)).toEqual(["ellipse"]);
  });

  it("rejects unknown or empty payloads", () => {
    expect(parseBoardLesson("no board here")).toBeNull();
    expect(parseBoardLesson(`${BOARD_TAG_OPEN}{"title":"x"}${BOARD_TAG_CLOSE}`)).toBeNull();
    expect(parseBoardLesson(`${BOARD_TAG_OPEN}{broken}${BOARD_TAG_CLOSE}`)).toBeNull();
  });

  it("caps steps and drops unknown kinds", () => {
    const steps = Array.from({ length: 12 }, (_, index) => ({
      kind: index === 0 ? "diagram" : "step",
      label: `Step ${index}`,
      body: `Body ${index}`,
    }));
    const board = sanitizeBoardLesson({ title: "T", steps });
    expect(board?.steps).toHaveLength(MAX_STEPS);
    expect(board?.steps[0].kind).toBe("step");
  });

  it("sanitises interactive embeds, related videos and illustration consent", () => {
    const board = sanitizeBoardLesson({
      title: "T",
      steps: [
        {
          kind: "step",
          label: "Explore",
          body: "Try the model.",
          visual: {
            kind: "interactive_lesson",
            title: "Heart",
            url: "https://example.com/model",
            height: 420,
          },
          videos: [
            { title: "Revision", url: "https://example.com/video", duration: "4:20" },
            { title: "Bad", url: "javascript:alert(1)" },
          ],
        },
        {
          kind: "step",
          label: "Illustration",
          body: "A generated picture.",
          visual: {
            kind: "image",
            src: "https://example.com/illustration.png",
            confirm: true,
          },
        },
      ],
    });
    const embed = board?.steps[0].visual;
    expect(embed?.kind).toBe("embed");
    if (embed?.kind === "embed") {
      expect(embed.url).toBe("https://example.com/model");
      expect(embed.height).toBe(420);
    }
    expect(board?.steps[0].videos).toHaveLength(1);
    expect(board?.steps[0].videos?.[0].title).toBe("Revision");
    const image = board?.steps[1].visual;
    expect(image?.kind).toBe("image");
    if (image?.kind === "image") expect(image.confirm).toBe(true);
  });
});

describe("markdown fallback board", () => {
  it("turns numbered steps and display equations into board notes", () => {
    const lesson = `## Newton's second law
1. Identify the net force on the body.
2. Use $F = ma$ with consistent units.
$$F = ma$$
Therefore the acceleration is 4 m/s².`;
    const board = deriveBoardFromLesson(lesson, "Physics lesson");
    expect(board?.title).toBe("Newton's second law");
    expect(board?.steps.some((step) => step.latex === "F = ma")).toBe(true);
    expect(board?.steps.length).toBeGreaterThanOrEqual(3);
  });

  it("falls back to sentences when there are no bullets", () => {
    const board = deriveBoardFromLesson(
      "Momentum is mass times velocity. A heavier object moving at the same speed has more momentum. The final answer is 12 kg m/s.",
      "Momentum",
    );
    expect(board?.steps.length).toBeGreaterThanOrEqual(2);
  });

  it("returns null for an empty lesson", () => {
    expect(deriveBoardFromLesson("   ", "Empty")).toBeNull();
  });

  it("prefers the structured board over the fallback", () => {
    const board = resolveBoard(validBoard, "Fallback");
    expect(board?.title).toBe("Projectile motion");
  });
});

describe("pages and ink geometry", () => {
  it("splits steps into two-step board pages", () => {
    const pages = pageSteps(
      [
        { kind: "step", label: "1", body: "a" },
        { kind: "step", label: "2", body: "b" },
        { kind: "step", label: "3", body: "c" },
      ],
      2,
    );
    expect(pages).toHaveLength(2);
    expect(pages[0]).toHaveLength(2);
    expect(pages[1]).toHaveLength(1);
    expect(pageSteps([])).toEqual([[]]);
  });

  it("simplifies points by distance and caps the count", () => {
    const points = Array.from({ length: 1000 }, (_, index) => ({ x: index / 1000, y: 0 }));
    const simplified = simplifyPoints(points, 0.01, MAX_POINTS_PER_STROKE);
    expect(simplified.length).toBeLessThanOrEqual(MAX_POINTS_PER_STROKE);
    expect(simplified[0].x).toBe(0);
    expect(simplified[simplified.length - 1].x).toBeCloseTo(0.999, 3);
  });

  it("builds a smooth path and a dot for a single point", () => {
    expect(buildStrokePath([{ x: 0.5, y: 0.5 }], 100, 100)).toContain("l 0.01");
    const path = buildStrokePath(
      [
        { x: 0, y: 0 },
        { x: 0.5, y: 0.5 },
        { x: 1, y: 1 },
      ],
      100,
      100,
    );
    expect(path.startsWith("M 0.00 0.00")).toBe(true);
    expect(path).toContain("Q");
    expect(path.endsWith("L 100.00 100.00")).toBe(true);
  });

  it("hit-tests strokes in pixel space for the eraser", () => {
    const stroke: InkStroke = {
      id: "s1",
      tool: "pen",
      color: "ink",
      size: 3,
      points: [
        { x: 0.1, y: 0.5 },
        { x: 0.9, y: 0.5 },
      ],
    };
    expect(strokeHitsPoint(stroke, { x: 0.5, y: 0.52 }, 300, 300)).toBe(true);
    expect(strokeHitsPoint(stroke, { x: 0.5, y: 0.9 }, 300, 300)).toBe(false);
  });
});

describe("session storage rules", () => {
  it("sorts newest first and caps the number of sessions", () => {
    const sessions = Array.from({ length: 12 }, (_, index) =>
      makeSession({ title: `S${index}`, updatedAt: index, createdAt: index }),
    );
    const trimmed = trimSessions(sessions, { maxSessions: 5 });
    expect(trimmed).toHaveLength(5);
    expect(trimmed[0].title).toBe("S11");
  });

  it("drops oldest sessions until the storage budget fits", () => {
    const heavy = makeSession({
      title: "Heavy",
      ink: {
        "0": [
          {
            id: "s",
            tool: "pen",
            color: "ink",
            size: 3,
            points: Array.from({ length: MAX_POINTS_PER_STROKE }, () => ({ x: 0.5, y: 0.5 })),
          },
        ],
      },
    });
    const sessions = Array.from({ length: 8 }, (_, index) =>
      makeSession({ title: `S${index}`, updatedAt: index, ink: heavy.ink }),
    );
    const sizeBefore = estimateSessionsChars(sessions);
    const trimmed = trimSessions(sessions, { maxSessions: 8, budgetChars: Math.floor(sizeBefore / 3) });
    expect(trimmed.length).toBeLessThan(8);
    expect(trimmed.length).toBeGreaterThan(0);
    expect(estimateSessionsChars(trimmed)).toBeLessThanOrEqual(Math.floor(sizeBefore / 3));
  });

  it("clips stored strokes, points and messages", () => {
    const stroke = (id: string): InkStroke => ({
      id,
      tool: "pen",
      color: "ink",
      size: 3,
      points: Array.from({ length: 400 }, () => ({ x: 0.1, y: 0.1 })),
    });
    const session = makeSession({
      messages: Array.from({ length: 40 }, (_, index) => ({
        id: `m${index}`,
        role: "user" as const,
        content: "hi",
        createdAt: index,
      })),
      ink: { "0": Array.from({ length: 40 }, (_, index) => stroke(`s${index}`)) },
    });
    const clipped = clipSession(session);
    expect(clipped.messages).toHaveLength(24);
    expect(clipped.ink["0"]).toHaveLength(24);
    expect(clipped.ink["0"][0].points).toHaveLength(MAX_POINTS_PER_STROKE);
  });

  it("creates a titled session and a readable fallback title", () => {
    expect(createSession({ title: "T", examProgram: "jamb" }).messages).toEqual([]);
    expect(sessionTitleFromPrompt("   ", "Physics")).toBe("Physics lesson");
    expect(sessionTitleFromPrompt("Teach me projectile motion", null)).toBe("Teach me projectile motion");
    expect(sessionTitleFromPrompt("x".repeat(200), null).length).toBeLessThanOrEqual(56);
  });

  it("formats relative dates for the history drawer", () => {
    const now = Date.now();
    expect(formatSessionDate(now, now)).toBe("Just now");
    expect(formatSessionDate(now - 3 * 60 * 60 * 1000, now)).toBe("3h ago");
    expect(formatSessionDate(now - 2 * 24 * 60 * 60 * 1000, now)).toBe("2d ago");
  });
});

describe('pageSteps pagination', () => {
  const steps = [
    { kind: 'concept' as const, label: 'One', body: 'a' },
    { kind: 'step' as const, label: 'Two', body: 'b' },
    { kind: 'answer' as const, label: 'Three', body: 'c' },
  ];

  it('splits two notes per page by default', () => {
    expect(pageSteps(steps)).toHaveLength(2);
    expect(pageSteps(steps)[1]).toHaveLength(1);
  });

  it('splits one note per page for short screens', () => {
    const pages = pageSteps(steps, 1);
    expect(pages).toHaveLength(3);
    expect(pages.every((page) => page.length === 1)).toBe(true);
  });

  it('never returns zero pages for an empty lesson', () => {
    expect(pageSteps([], 1)).toEqual([[]]);
  });
});

describe("pre-board planning", () => {
  const plan = `<plan>{"title":"Projectiles","steps":["Split the motion","Use the vertical equation","Check the time"]}</plan>`;

  it("parses a finished plan and tolerates a streamed one without its close tag", () => {
    expect(parseLessonPlan(plan)?.steps).toHaveLength(3);
    expect(parseLessonPlan(plan.replace("</plan>", ""))?.title).toBe("Projectiles");
  });

  it("drops an empty or malformed plan", () => {
    expect(parseLessonPlan("<plan>{broken}</plan>")).toBeNull();
    expect(sanitizeLessonPlan({ steps: [] })).toBeNull();
    expect(sanitizeLessonPlan({ title: "T", steps: ["  ", null, 42] })).toBeNull();
  });

  it("falls back to the finished board when the model skips the plan", () => {
    const board = parseBoardLesson(validBoard);
    const fallback = planFromBoard(board, "Fallback");
    expect(fallback?.title).toBe("Projectile motion");
    expect(fallback?.steps).toContain("Idea");
    expect(resolveLessonPlan(validBoard, board, "Fallback")?.steps.length).toBeGreaterThan(0);
  });
});

describe("live checkpoints", () => {
  const liveReply = `<board>{"title":"Projectiles","steps":[
    {"kind":"concept","label":"Idea","body":"Horizontal and vertical motion are independent."},
    {"kind":"step","label":"Step 1","body":"Resolve the vertical motion first."},
    {"kind":"answer","label":"Answer","body":"Time of flight is 2.0 s."}
  ],"questions":[
    {"afterStep":2,"prompt":"Which velocity stays constant?","options":["Vertical","Horizontal","Both","Neither"],"correctIndex":1,"explanation":"Gravity only changes the vertical velocity."},
    {"afterStep":9,"prompt":"Last check","options":["Yes","No"],"correctAnswer":"A","explanation":"A is correct."}
  ]}</board>`;

  it("parses options, letters and clamps a checkpoint past the last step", () => {
    const board = parseBoardLesson(liveReply);
    expect(board?.questions).toHaveLength(2);
    expect(board?.questions?.[0].correctIndex).toBe(1);
    expect(board?.questions?.[1].correctIndex).toBe(0);
    expect(board?.questions?.[1].afterStep).toBe(3);
  });

  it("caps the number of checkpoints", () => {
    const questions = Array.from({ length: 8 }, () => ({
      prompt: "Pick one",
      options: ["A", "B"],
      correctIndex: 0,
      explanation: "Because.",
      afterStep: 1,
    }));
    const board = sanitizeBoardLesson({
      title: "T",
      steps: [{ kind: "step", label: "One", body: "Do it." }],
      questions,
    });
    expect(board?.questions).toHaveLength(MAX_QUESTIONS);
  });

  it("drafts only complete step objects while the reply is still streaming", () => {
    const streamed = `<board>{"title":"Draft","steps":[{"kind":"concept","label":"Idea","body":"One complete."},{"kind":"step","label":"Step 1","body":"Still ty`;
    const draft = extractBoardDraft(streamed);
    expect(draft?.title).toBe("Draft");
    expect(draft?.steps).toHaveLength(1);
    expect(draft?.steps[0].body).toBe("One complete.");
    expect(extractBoardDraft("nothing yet")).toBeNull();
  });
});

describe("grounded follow-up boards", () => {
  const baseBoard = parseBoardLesson(`<board>{"title":"Projectiles","steps":[
    {"kind":"concept","label":"Idea","body":"Horizontal and vertical motion are independent."},
    {"kind":"step","label":"Step 1","body":"Resolve the vertical motion first."},
    {"kind":"answer","label":"Answer","body":"Time of flight is 2.0 s."}
  ],"questions":[
    {"afterStep":2,"prompt":"Which velocity stays constant?","options":["Vertical","Horizontal"],"correctIndex":1,"explanation":"Gravity only changes vertical velocity."}
  ]}</board>`)!;

  it("keeps the existing board untouched for a clarification", () => {
    const resolved = resolveBoardTurn(
      `<board>{"keep":true}</board><lesson>Because gravity acts only vertically.</lesson>`,
      "Physics",
      baseBoard,
    );
    expect(resolved.op).toBe("keep");
    expect(resolved.board).toBe(baseBoard);
    expect(resolved.preservedSteps).toBe(true);
    expect(resolved.addedSteps).toBe(0);
    expect(extractBoardDraft(`<board>{"keep":true}</board>`, baseBoard)).toBeNull();
  });

  it("appends new steps and checkpoints after the existing board", () => {
    const raw = `<board>{"append":true,"steps":[
      {"kind":"tip","label":"Fix","body":"Only gravity changes vertical speed."}
    ],"questions":[
      {"afterStep":1,"prompt":"Does gravity change horizontal speed?","options":["Yes","No"],"correctIndex":1,"explanation":"There is no horizontal force."}
    ]}</board><lesson>One correction.</lesson>`;
    const resolved = resolveBoardTurn(raw, "Physics", baseBoard);
    expect(resolved.op).toBe("append");
    expect(resolved.preservedSteps).toBe(true);
    expect(resolved.addedSteps).toBe(1);
    expect(resolved.board?.steps).toHaveLength(4);
    expect(resolved.board?.steps[0]).toBe(baseBoard.steps[0]);
    expect(resolved.board?.steps[3].body).toBe("Only gravity changes vertical speed.");
    expect(isBoardPrefix(baseBoard, resolved.board)).toBe(true);
    const questions = resolved.board?.questions ?? [];
    expect(questions).toHaveLength(2);
    expect(questions[0].id).toBe("q-0");
    expect(questions[1].afterStep).toBe(4);
    expect(questions[1].id).not.toBe("q-0");
  });

  it("caps appended steps and respects the board ceiling", () => {
    const steps = Array.from({ length: MAX_APPEND_STEPS + 2 }, (_, index) => ({
      kind: "tip",
      label: `Tip ${index + 1}`,
      body: `Extra note ${index + 1}.`,
    }));
    const resolved = resolveBoardTurn(
      `<board>${JSON.stringify({ append: true, steps })}</board>`,
      "Physics",
      baseBoard,
    );
    expect(resolved.board?.steps).toHaveLength(baseBoard.steps.length + MAX_APPEND_STEPS);

    // Full boards are capped at MAX_STEPS, but repeated appends can grow a
    // lesson up to MAX_BOARD_STEPS; past that ceiling nothing more is added.
    let grown = baseBoard;
    for (let round = 0; round < 4; round += 1) {
      grown =
        resolveBoardTurn(
          `<board>${JSON.stringify({ append: true, steps: steps.slice(0, MAX_APPEND_STEPS) })}</board>`,
          "Physics",
          grown,
        ).board ?? grown;
    }
    expect(grown.steps).toHaveLength(MAX_BOARD_STEPS);
    const capped = resolveBoardTurn(
      `<board>${JSON.stringify({ append: true, steps: steps.slice(0, 1) })}</board>`,
      "Physics",
      grown,
    );
    expect(capped.board?.steps).toHaveLength(MAX_BOARD_STEPS);
    expect(capped.addedSteps).toBe(0);
  });

  it("keeps the board when a follow-up ignores the contract", () => {
    const lessonOnly = resolveBoardTurn(
      `${LESSON_TAG_OPEN}Just an explanation with no board tags.${LESSON_TAG_CLOSE}`,
      "Physics",
      baseBoard,
    );
    expect(lessonOnly.op).toBe("keep");
    expect(lessonOnly.board).toBe(baseBoard);

    const broken = resolveBoardTurn(
      `<board>{"title":"Broken"}</board>${LESSON_TAG_OPEN}Oops.${LESSON_TAG_CLOSE}`,
      "Physics",
      baseBoard,
    );
    expect(broken.op).toBe("keep");
    expect(broken.board).toBe(baseBoard);
  });

  it("treats a full rewrite as a replacement but notices a prefix extension", () => {
    const nextTopic = resolveBoardTurn(
      `<board>{"title":"Energy","steps":[
        {"kind":"concept","label":"Idea","body":"Energy is conserved."},
        {"kind":"answer","label":"Answer","body":"The kinetic energy is 4 J."}
      ]}</board>`,
      "Physics",
      baseBoard,
    );
    expect(nextTopic.op).toBe("replace");
    expect(nextTopic.preservedSteps).toBe(false);
    expect(nextTopic.addedSteps).toBe(2);
    expect(nextTopic.board?.title).toBe("Energy");

    const extended = resolveBoardTurn(
      `<board>${JSON.stringify({
        title: "Projectiles",
        steps: [
          ...baseBoard.steps.map((step) => ({
            kind: step.kind,
            label: step.label,
            body: step.body,
            ...(step.latex ? { latex: step.latex } : {}),
          })),
          { kind: "tip", label: "Trap", body: "Never mix the two times." },
        ],
      })}</board>`,
      "Physics",
      baseBoard,
    );
    expect(extended.op).toBe("replace");
    expect(extended.preservedSteps).toBe(true);
    expect(extended.addedSteps).toBe(1);
  });

  it("streams appended steps onto the existing board as they complete", () => {
    const raw = `<board>{"append":true,"steps":[{"kind":"tip","label":"Fix","body":"Only gravity changes vertical speed."},{"kind":"step","label":"Next","body":"Still typ`;
    const draft = extractBoardDraft(raw, baseBoard);
    expect(draft?.title).toBe("Projectiles");
    expect(draft?.steps).toHaveLength(baseBoard.steps.length + 1);
    expect(draft?.steps[3].body).toBe("Only gravity changes vertical speed.");
  });
});

describe("incomplete whiteboard replies", () => {
  it("rejects empty and truncated structured replies", () => {
    expect(isWhiteboardReplyComplete("")).toBe(false);
    expect(isWhiteboardReplyComplete("   ")).toBe(false);
    expect(isWhiteboardReplyComplete(`<plan>{"title":"Projectiles","steps":["Idea"]}`)).toBe(false);
    expect(
      isWhiteboardReplyComplete(
        `<board>{"title":"Projectiles","steps":[{"kind":"concept","label":"Idea","body":"One."}]}</board>`,
      ),
    ).toBe(false);
    expect(
      isWhiteboardReplyComplete(
        `<board>{"title":"Projectiles","steps":[{"kind":"concept","label":"Idea","body":"One."}]}</board><lesson>Cut off mid`,
      ),
    ).toBe(false);
    expect(
      isWhiteboardReplyComplete(
        `<board>{"title":"Projectiles","steps":[{"kind":"concept","label":"Idea","body":"One."}]}</board><lesson>Complete answer.</lesson>`,
      ),
    ).toBe(true);
    expect(isWhiteboardReplyComplete("Plain markdown answer from a provider.")).toBe(true);
  });

  it("repairs only a finished lesson that lost its final closing tag", () => {
    const board = '<board>{"title":"Projectiles","steps":[{"kind":"concept","label":"Idea","body":"One."}]}</board>';
    expect(repairWhiteboardReply(`${board}<lesson>Complete answer.`)).toBe(
      `${board}<lesson>Complete answer.</lesson>`,
    );
    // Mid-sentence truncation must stay rejected so a half explanation is not shown.
    expect(repairWhiteboardReply(`${board}<lesson>Cut off mid`)).toBe(`${board}<lesson>Cut off mid`);
    expect(isWhiteboardReplyComplete(`${board}<lesson>Cut off mid`)).toBe(false);
    // An incomplete board can never be salvaged by the closing tag alone.
    expect(
      repairWhiteboardReply('<board>{"title":"Projectiles","steps":[<lesson>Complete answer.'),
    ).toBe('<board>{"title":"Projectiles","steps":[<lesson>Complete answer.');
  });

  it("extracts only a closed lesson block from structured replies", () => {
    const raw = `<plan>{"title":"T"}</plan><board>{"title":"T"}</board><lesson>Finished lesson.</lesson>`;
    expect(extractCompleteLessonText(raw)).toBe("Finished lesson.");
    expect(extractCompleteLessonText(`<plan>{"title":"T"}</plan><board>{"title":"T"}`)).toBe("");
    expect(extractCompleteLessonText("Plain markdown answer.")).toBe("Plain markdown answer.");
  });

  it("sanitizes crashed or unanswered turns before replaying history", () => {
    const message = (id: string, role: WhiteboardMessage["role"], content: string): WhiteboardMessage => ({
      id,
      role,
      content,
      createdAt: 1,
    });
    const cleaned = sanitizeWhiteboardHistory([
      message("u1", "user", "Teach me projectiles"),
      message("a1", "assistant", "Projectile lesson."),
      message("u2", "user", "Keep teaching"),
      message("a2", "assistant", "   "),
    ]);
    expect(cleaned.map((entry) => entry.id)).toEqual(["u1", "a1"]);

    const consecutive = sanitizeWhiteboardHistory([
      message("u1", "user", "Old unanswered"),
      message("u2", "user", "Hi"),
      message("a2", "assistant", "Hello!"),
      message("u3", "user", "Still unanswered"),
    ]);
    expect(consecutive.map((entry) => entry.id)).toEqual(["u2", "a2"]);
  });

  it("never derives board notes from raw plan or board JSON", () => {
    const truncatedPlan = `<plan>{"title":"Projectiles","steps":["The split","Two columns"]}`;
    expect(deriveBoardFromLesson(truncatedPlan, "Physics")).toBeNull();
    expect(resolveBoard(truncatedPlan, "Physics")).toBeNull();
    expect(resolveBoardTurn(truncatedPlan, "Physics").board).toBeNull();

    const truncatedBoard =
      `<plan>{"title":"Projectiles","steps":["The split"]}</plan><board>{"title":"Projectiles","steps":[{"kind":"concept","label":"Idea","body":"One."}`;
    expect(resolveBoardTurn(truncatedBoard, "Physics").board).toBeNull();
  });

  it("falls back to a complete lesson when the board JSON was truncated", () => {
    const raw =
      `<plan>{"title":"Projectiles","steps":["The split"]}</plan>` +
      `<board>{"title":"Projectiles","steps":[{"kind":"concept","label":"Idea","body":"One."}</board>` +
      `<lesson>Horizontal speed stays constant while gravity changes vertical speed.</lesson>`;
    const resolved = resolveBoardTurn(raw, "Physics");
    expect(resolved.board).not.toBeNull();
    expect(resolved.board?.steps.length).toBeGreaterThan(0);
    expect(resolved.board?.steps.every((step) => !step.body.includes("<plan>"))).toBe(true);
    expect(resolved.board?.steps.every((step) => !step.body.includes("<board>"))).toBe(true);
  });

  it("repairs a duplicate annotations array after an early step close", () => {
    const raw =
      `<board>{"title":"Projectiles","steps":[` +
      `{"kind":"step","label":"Vertical","body":"Height against distance.","visual":{"kind":"graph","functions":[{"label":"parabola","expression":"10*x - 2*x^2"}]},"annotations":[{"kind":"circle","target":"height"}]},` +
      `"annotations":[{"kind":"underline","target":"gravity"}]},` +
      `{"kind":"answer","label":"Answer","body":"Done."}]}</board>` +
      `<lesson>The two motions are independent.</lesson>`;
    const resolved = resolveBoardTurn(raw, "Physics");
    expect(resolved.board?.title).toBe("Projectiles");
    expect(resolved.board?.steps).toHaveLength(2);
    expect(resolved.board?.steps[0].visual?.kind).toBe("graph");
    expect(resolved.board?.steps[0].annotations?.map((annotation) => annotation.kind)).toEqual([
      "ellipse",
      "underline",
    ]);
  });
});

describe("lasso and older sessions", () => {
  it("detects notes inside a freehand circle", () => {
    const circle = [
      { x: 0.1, y: 0.1 },
      { x: 0.6, y: 0.1 },
      { x: 0.6, y: 0.6 },
      { x: 0.1, y: 0.6 },
    ];
    expect(pointInPolygon({ x: 0.3, y: 0.3 }, circle)).toBe(true);
    expect(pointInPolygon({ x: 0.9, y: 0.9 }, circle)).toBe(false);

    const rect = { left: 10, top: 10, right: 50, bottom: 40 };
    expect(lassoHitsRect(circle, rect, { width: 100, height: 100 })).toBe(true);
    expect(
      lassoHitsRect(circle, { left: 70, top: 70, right: 90, bottom: 90 }, { width: 100, height: 100 }),
    ).toBe(false);
  });

  it("normalizes lessons saved before plans, sources and modes existed", () => {
    const old = {
      ...createSession({ title: "Old", examProgram: "jupeb" }),
      mode: undefined,
      plan: undefined,
      answers: undefined,
      sources: undefined,
    } as unknown as WhiteboardSession;
    const normalized = normalizeSession(old);
    expect(normalized.mode).toBe("notes");
    expect(normalized.plan).toBeNull();
    expect(normalized.answers).toEqual({});
    expect(normalized.sources).toEqual([]);
  });
});

describe("avatar stage directions", () => {
  it("teaches the model the optional avatar contract", () => {
    const prompt = buildWhiteboardSystemPrompt({ program: "jupeb", mode: "live" });
    expect(prompt).toContain("Avatar stage directions (optional)");
    expect(prompt).toContain('"target":"exact short phrase');
    expect(prompt).toContain('"layout":"split"|"board"|"transcript"');
    expect(prompt).toMatch(/include one on every live teaching step/i);
    expect(prompt).toMatch(/automatically switches to each exact highlighted board word/i);
    expect(prompt).toMatch(/never target the step's header\/label chip alone/i);
    expect(prompt).toMatch(/never borrow a phrase from an earlier or later step/i);
    expect(prompt).toContain(
      '"avatar":{"focus":"board","gesture":"point","target":"voltage and current are proportional"}',
    );
    expect(prompt).toMatch(/never interrupt a checkpoint/i);
  });

  it("parses and sanitises avatar cues on board steps", () => {
    const raw =
      `<board>{"title":"Projectiles","steps":[` +
      `{"kind":"concept","label":"Idea","body":"Horizontal speed stays constant.","avatar":{"focus":"transcript","gesture":"pointing","target":"  gravity only changes vertical speed  ","split":1.4,"scroll":"notes","layout":"focus-transcript"}},` +
      `{"kind":"step","label":"Step","body":"Resolve vertical first.","avatar":{"focus":"nonsense","gesture":"unknown","target":"   ","split":"bad"}}` +
      `]}</board><lesson>Gravity changes only vertical speed.</lesson>`;
    const board = parseBoardLesson(raw);
    expect(board?.steps[0].avatar).toEqual({
      focus: "transcript",
      gesture: "point",
      target: "gravity only changes vertical speed",
      split: 0.78,
      scroll: "transcript",
      layout: "transcript",
    });
    expect(board?.steps[1].avatar).toBeUndefined();
  });

  it("keeps valid avatar cues through sanitizeBoardLesson", () => {
    const board = sanitizeBoardLesson({
      title: "Visual",
      steps: [
        {
          kind: "step",
          label: "Graph",
          body: "Look at the peak.",
          avatar: { focus: "handle", gesture: "write", split: 0.2, layout: "board" },
        },
      ],
    });
    expect(board?.steps[0].avatar).toEqual({
      focus: "handle",
      gesture: "write",
      split: 0.3,
      layout: "board",
    });
  });
});

describe("lesson setup, diagnostic opening and compact grounding", () => {
  it("defaults new and legacy sessions to the opening diagnostic check", () => {
    const fresh = createSession({ title: "Forces", examProgram: "jupeb", now: 1_000 });
    expect(fresh.settings?.diagnostic).toBe(true);

    const legacy = normalizeSession({
      ...fresh,
      settings: undefined,
    });
    expect(legacy.settings?.diagnostic).toBe(true);

    const explicit = normalizeSession({
      ...fresh,
      settings: {
        confidence: "shaky",
        priorKnowledge: "  I know   F = ma \n but not friction  ",
        diagnostic: false,
      },
    });
    expect(explicit.settings).toMatchObject({
      confidence: "shaky",
      priorKnowledge: "I know F = ma but not friction",
      diagnostic: false,
    });
    expect(
      normalizeSession({
        ...fresh,
        settings: { confidence: "unknown" as never, priorKnowledge: "x".repeat(300) },
      }).settings,
    ).toMatchObject({ confidence: undefined, diagnostic: true });
    expect(
      normalizeSession({
        ...fresh,
        settings: { confidence: "unknown" as never, priorKnowledge: "x".repeat(300) },
      }).settings?.priorKnowledge,
    ).toHaveLength(160);
  });

  it("normalizes stored syllabus focus without breaking older lessons", () => {
    const fresh = createSession({ title: "Focus", examProgram: "jupeb", now: 1_000 });
    const normalized = normalizeSession({
      ...fresh,
      settings: {
        ...fresh.settings,
        syllabusTopics: [" Particle Kinetics ", "particle kinetics", "", "Waves"],
        pastQuestionYears: [2024, "2024" as never, "bad" as never, 1900, 2022],
      },
    });
    expect(normalized.settings?.syllabusTopics).toEqual(["Particle Kinetics", "Waves"]);
    expect(normalized.settings?.pastQuestionYears).toEqual([2024, 2022]);
    expect(normalized.settings?.focusCompleted).toBe(0);

    const legacyBoard = parseBoardLesson(validBoard);
    const legacy = normalizeSession({
      ...fresh,
      board: legacyBoard,
      settings: { syllabusTopics: ["Particle Kinetics"], pastQuestionYears: [2024, 2022] },
    });
    expect(legacy.settings?.focusCompleted).toBe(1);

    expect(
      normalizeSession({
        ...fresh,
        settings: {
          syllabusTopics: ["Particle Kinetics"],
          pastQuestionYears: [2024, 2022],
          focusCompleted: 99,
        },
      }).settings?.focusCompleted,
    ).toBe(3);
    expect(
      normalizeSession({
        ...fresh,
        settings: {
          syllabusTopics: ["Particle Kinetics"],
          focusCompleted: "bad" as never,
        },
      }).settings?.focusCompleted,
    ).toBe(0);
    expect(
      normalizeSession({
        ...fresh,
        settings: { focusCompleted: 2 },
      }).settings?.focusCompleted,
    ).toBeUndefined();
  });

  it("turns the opening diagnostic into first-checkpoint-after-step-2 guidance live only", () => {
    const live = buildWhiteboardSystemPrompt({
      program: "jupeb",
      mode: "live",
      diagnostic: true,
    });
    expect(live).toContain("--- OPENING DIAGNOSTIC & STUDENT SETUP ---");
    expect(live).toContain("Opening diagnostic: this is a fresh live lesson");
    expect(live).toContain("put the FIRST checkpoint after step 2");
    expect(live).toMatch(/never afterStep 1 and never on the final answer step/i);

    const notes = buildWhiteboardSystemPrompt({ mode: "notes", diagnostic: true });
    expect(notes).toContain("Opening diagnostic: this is a fresh notes lesson");
    expect(notes).toContain("Do not add checkpoint questions in notes mode");
    expect(notes).not.toContain("put the FIRST checkpoint after step 2");
  });

  it("omits the diagnostic opening by default and respects an explicit skip", () => {
    const omitted = buildWhiteboardSystemPrompt({ mode: "live" });
    expect(omitted).not.toContain("OPENING DIAGNOSTIC");
    expect(omitted).not.toContain("Opening diagnostic skipped");
    expect(omitted).toContain("Put the first checkpoint at the midpoint");
    expect(omitted).not.toContain("put the FIRST checkpoint after step 2");

    const skipped = buildWhiteboardSystemPrompt({
      mode: "live",
      diagnostic: false,
      confidence: "confident",
    });
    expect(skipped).toContain("Opening diagnostic skipped at the student's request");
    expect(skipped).toContain("Do not lecture basics");
    expect(skipped).toContain("verify with a fresh example");
    expect(skipped).not.toContain("brisk diagnostic check");
    expect(skipped).not.toContain("put the FIRST checkpoint after step 2");
  });

  it("includes confidence, prior knowledge and mastery evidence only for an opening lesson", () => {
    const prompt = buildWhiteboardSystemPrompt({
      mode: "live",
      confidence: "shaky",
      priorKnowledge: "I can rearrange equations but forget units.",
      masteryContext: "Weighted evidence flags these for verification: Ohm's law.",
      diagnostic: true,
    });
    expect(prompt).toContain("--- OPENING DIAGNOSTIC & STUDENT SETUP ---");
    expect(prompt).toContain("Confidence: the student feels shaky");
    expect(prompt).toContain(
      "Prior knowledge (student's words, unverified): \"I can rearrange equations but forget units.\"",
    );
    expect(prompt).toContain("--- WIDER MASTERY SNAPSHOT");
    expect(prompt).toContain("Ohm's law");
    expect(prompt).toMatch(/never read stored data aloud/i);

    const board = parseBoardLesson(validBoard);
    const followUp = buildWhiteboardSystemPrompt({
      mode: "live",
      confidence: "shaky",
      priorKnowledge: "I already know everything.",
      diagnostic: true,
      context: {
        board,
        mode: "live",
        revealedCount: 2,
        answers: {},
        checkpointState: {},
        intent: "follow_up",
      },
    });
    expect(followUp).not.toContain("OPENING DIAGNOSTIC & STUDENT SETUP");
    expect(followUp).not.toContain("Prior knowledge (student's words");
    expect(followUp).not.toContain("put the FIRST checkpoint after step 2");
  });

  it("merges grounding references into compact, unique, bounded labels", () => {
    const merged = mergeGroundingReferences(
      [{ kind: "textbook", label: "New Senior Chemistry" }],
      [
        { kind: "textbook", label: "new senior chemistry" },
        { kind: "question", label: "JAMB 2024 Q1" },
        { kind: "question", label: "  ".repeat(2) || "" },
        { kind: "question", label: "x".repeat(120) },
        { kind: "invalid" as never, label: "ignored" },
        { kind: "textbook", label: "Sixth item" },
      ],
      4,
    );
    expect(merged).toHaveLength(4);
    expect(merged[0]).toEqual({ kind: "textbook", label: "New Senior Chemistry" });
    expect(merged[1]).toEqual({ kind: "question", label: "JAMB 2024 Q1" });
    expect(merged[2].label).toHaveLength(72);
    expect(merged.every((entry) => entry.kind === "textbook" || entry.kind === "question")).toBe(
      true,
    );
  });
});
