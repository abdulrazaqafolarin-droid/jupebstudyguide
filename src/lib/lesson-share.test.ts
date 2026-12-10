import { describe, expect, it } from "vitest";
import {
  buildLessonShareText,
  buildShareUrl,
  encodeSharePayload,
  parseSharedLesson,
} from "./lesson-share";
import { createSession, type WhiteboardSession } from "./whiteboard-tutor";

function lesson(): WhiteboardSession {
  const session = createSession({
    title: "Projectiles",
    subject: "Physics",
    examProgram: "jupeb",
    mode: "live",
    now: 1_000,
  });
  return {
    ...session,
    plan: { title: "Plan", steps: ["Split the motion", "Use the vertical equation"] },
    board: {
      title: "Projectiles",
      steps: [
        { kind: "concept", label: "Idea", body: "Horizontal and vertical motion are independent." },
        { kind: "answer", label: "Answer", body: "The time of flight is 2.0 s." },
      ],
      questions: [
        {
          id: "q-0",
          prompt: "Which velocity stays constant?",
          options: ["Vertical", "Horizontal"],
          correctIndex: 1,
          explanation: "Gravity acts downwards only.",
          afterStep: 1,
        },
      ],
    },
    answers: { "q-0": 1 },
    sources: [
      {
        id: "src-1",
        name: "private-notes.pdf",
        kind: "pdf",
        mimeType: "application/pdf",
        size: 120,
        charCount: 10,
        excerpt: "Secret source text",
        text: "Secret source text",
        createdAt: 1,
      },
    ],
    ink: {
      "0": [{ id: "ink-1", tool: "pen", color: "ink", size: 3, points: [{ x: 0.1, y: 0.1 }] }],
    },
    messages: [
      { id: "m1", role: "user", content: "Teach me projectiles", createdAt: 2 },
      {
        id: "m2",
        role: "assistant",
        content: "<board>{}</board><lesson>Gravity only changes vertical velocity.</lesson>",
        createdAt: 3,
      },
    ],
  };
}

describe("lesson sharing", () => {
  it("round-trips the plan, board, checkpoint and explanation", () => {
    const shared = parseSharedLesson(`#share=${encodeSharePayload(lesson())}`);
    expect(shared).not.toBeNull();
    expect(shared?.title).toBe("Projectiles");
    expect(shared?.mode).toBe("live");
    expect(shared?.plan?.steps).toHaveLength(2);
    expect(shared?.board?.steps).toHaveLength(2);
    expect(shared?.board?.questions?.[0].correctIndex).toBe(1);
    expect(shared?.answers["q-0"]).toBe(1);
    expect(shared?.messages[shared.messages.length - 1]?.content).toBe(
      "Gravity only changes vertical velocity.",
    );
  });

  it("never includes ink or private sources", () => {
    const shared = parseSharedLesson(`#share=${encodeSharePayload(lesson())}`);
    expect(shared?.ink).toEqual({});
    expect(shared?.sources).toEqual([]);
    expect(JSON.stringify(shared)).not.toContain("Secret source text");
    expect(JSON.stringify(shared)).not.toContain("private-notes.pdf");
  });

  it("builds a hash link and rejects unrelated or malformed hashes", () => {
    const url = buildShareUrl(lesson(), "https://rutex.test/whiteboard#old");
    expect(url.startsWith("https://rutex.test/whiteboard#share=")).toBe(true);
    expect(parseSharedLesson(url.slice(url.indexOf("#")))?.title).toBe("Projectiles");
    expect(parseSharedLesson("#nothing=1")).toBeNull();
    expect(parseSharedLesson("#share=not-base64!!")).toBeNull();
  });

  it("writes a shareable summary with checkpoints", () => {
    const text = buildLessonShareText(lesson());
    expect(text).toContain("# Projectiles");
    expect(text).toContain("1. Split the motion");
    expect(text).toContain("Which velocity stays constant?");
    expect(text).toContain("B. Horizontal");
    expect(text).toContain("Tutor explanation");
    expect(text).toContain("Gravity only changes vertical velocity.");
  });
});
