import { describe, expect, it } from "vitest";
import {
  BOARD_TAG_CLOSE,
  BOARD_TAG_OPEN,
  LESSON_TAG_CLOSE,
  LESSON_TAG_OPEN,
  MAX_STEPS,
  MAX_POINTS_PER_STROKE,
  buildStrokePath,
  buildWhiteboardSystemPrompt,
  clipSession,
  createSession,
  deriveBoardFromLesson,
  entryStarters,
  estimateSessionsChars,
  extractLessonText,
  findSubjectGuide,
  formatSessionDate,
  guidedLessonPrompt,
  launcherPrompt,
  pageSteps,
  parseBoardLesson,
  resolveBoard,
  sanitizeBoardLesson,
  sessionTitleFromPrompt,
  simplifyPoints,
  strokeHitsPoint,
  subjectGuides,
  trimSessions,
  type InkStroke,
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

  it("builds a launcher prompt for the active programme", () => {
    expect(launcherPrompt("Chemistry", "jupeb")).toContain("JUPEB");
    expect(launcherPrompt("Chemistry", "jamb")).toContain("JAMB");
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
