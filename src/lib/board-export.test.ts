import { describe, expect, it } from "vitest";
import { buildPrintableLessonHtml, escapeHtml } from "./board-export";
import { createSession } from "./whiteboard-tutor";

describe("board export", () => {
  it("escapes user and model text", () => {
    expect(escapeHtml('<script>"x"</script>')).toBe(
      "&lt;script&gt;&quot;x&quot;&lt;/script&gt;",
    );
  });

  it("builds a printable document with the steps and answers", () => {
    const session = {
      ...createSession({ title: "Projectiles", examProgram: "jupeb", now: 1 }),
      board: {
        title: "Projectiles",
        steps: [
          { kind: "concept" as const, label: "Idea", body: "Vertical and horizontal motion are independent." },
        ],
        questions: [
          {
            id: "q-0",
            prompt: "Which is constant?",
            options: ["Vertical", "Horizontal"],
            correctIndex: 1,
            explanation: "No horizontal force.",
            afterStep: 1,
          },
        ],
      },
    };
    const html = buildPrintableLessonHtml(session);
    expect(html).toContain("Projectiles");
    expect(html).toContain("Vertical and horizontal motion");
    expect(html).toContain("Answer: Horizontal");
  });
});
