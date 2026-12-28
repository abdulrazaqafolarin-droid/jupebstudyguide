import { describe, expect, it } from "vitest";
import {
  TUTOR_PROCESS_MODES_PROMPT,
  WHITEBOARD_PROCESS_MODES_PROMPT,
} from "./tutor-modes";

describe("shared tutor process modes", () => {
  it("lets the AI control Discuss and Teach the tutor from the system prompt", () => {
    expect(TUTOR_PROCESS_MODES_PROMPT).toMatch(/AI-controlled/i);
    expect(TUTOR_PROCESS_MODES_PROMPT).toMatch(/without waiting for a special button or menu/i);
    expect(TUTOR_PROCESS_MODES_PROMPT).toMatch(/announce the mode/i);
    expect(TUTOR_PROCESS_MODES_PROMPT).toMatch(/normal teacher-student discussion/i);
    expect(TUTOR_PROCESS_MODES_PROMPT).toContain("Build up on this");
    expect(TUTOR_PROCESS_MODES_PROMPT).toContain("Gossip discussion mode");
    expect(TUTOR_PROCESS_MODES_PROMPT).toMatch(/accurate and appropriate/i);
    expect(TUTOR_PROCESS_MODES_PROMPT).toMatch(/Teach the tutor/i);
    expect(TUTOR_PROCESS_MODES_PROMPT).toMatch(/naturally curious student/i);
    expect(TUTOR_PROCESS_MODES_PROMPT).toMatch(/why\/how\/what-if/i);
    expect(TUTOR_PROCESS_MODES_PROMPT).toMatch(/re-teach only what needs repair/i);
    expect(TUTOR_PROCESS_MODES_PROMPT).toMatch(/grounded summary/i);
  });

  it("keeps the whiteboard copy compact and board-safe", () => {
    expect(WHITEBOARD_PROCESS_MODES_PROMPT).toMatch(/AI-controlled/i);
    expect(WHITEBOARD_PROCESS_MODES_PROMPT).toMatch(/no button or menu/i);
    expect(WHITEBOARD_PROCESS_MODES_PROMPT).toContain("Build up on this");
    expect(WHITEBOARD_PROCESS_MODES_PROMPT).toContain("Gossip discussion mode");
    expect(WHITEBOARD_PROCESS_MODES_PROMPT).toMatch(/curious student/i);
    expect(WHITEBOARD_PROCESS_MODES_PROMPT).toMatch(/why\/how\/what-if/i);
    expect(WHITEBOARD_PROCESS_MODES_PROMPT).toMatch(/re-teach only what needs repair/i);
    expect(WHITEBOARD_PROCESS_MODES_PROMPT).toContain("Keep the board valid");
  });
});
