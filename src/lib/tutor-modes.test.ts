import { describe, expect, it } from "vitest";
import {
  DISCUSS_MODE_CHOICES,
  TUTOR_PROCESS_MODES_PROMPT,
  WHITEBOARD_PROCESS_MODES_PROMPT,
  buildDiscussModePrompt,
  buildModePrompt,
  buildTeachTutorPrompt,
} from "./tutor-modes";

describe("shared tutor process modes", () => {
  it("exposes all three discuss choices with the required wording", () => {
    expect(DISCUSS_MODE_CHOICES.map((choice) => choice.id)).toEqual([
      "normal",
      "build_up",
      "gossip",
    ]);
    expect(DISCUSS_MODE_CHOICES.map((choice) => choice.label).join(" | ")).toContain(
      "Normal teacher–student discussion",
    );
    expect(DISCUSS_MODE_CHOICES.map((choice) => choice.label).join(" | ")).toContain(
      "Build up on this",
    );
    expect(DISCUSS_MODE_CHOICES.map((choice) => choice.label).join(" | ")).toContain(
      "Gossip discussion mode",
    );
    expect(TUTOR_PROCESS_MODES_PROMPT).toMatch(/announce it and stay in it/i);
    expect(TUTOR_PROCESS_MODES_PROMPT).toMatch(/why\/how\/what-if/i);
    expect(TUTOR_PROCESS_MODES_PROMPT).toMatch(/re-teach only what needs repair/i);
    expect(WHITEBOARD_PROCESS_MODES_PROMPT).toContain("Keep the board valid");
  });

  it("builds explicit prompts that announce each flow and stay in mode", () => {
    const normal = buildDiscussModePrompt("normal", "Ohm's law");
    expect(normal).toContain("entering Discuss mode");
    expect(normal).toContain("normal teacher–student discussion");
    expect(normal).toContain("about Ohm's law");
    expect(normal).toContain("stay in this mode until I change it");

    const buildUp = buildDiscussModePrompt("build_up", "Waves");
    expect(buildUp).toContain("Build up on this");
    expect(buildUp).toMatch(/start from what I already know/i);
    expect(buildUp).toContain("next layer");
    expect(buildUp).toContain("after my response");

    const gossip = buildDiscussModePrompt("gossip", "Cells");
    expect(gossip).toContain("Gossip discussion mode");
    expect(gossip).toMatch(/school-appropriate/i);
    expect(gossip).toMatch(/accurate/i);
    expect(gossip).toContain("stay in this mode until I change it");

    const teach = buildTeachTutorPrompt("Projectiles");
    expect(teach).toContain("Teach the tutor mode");
    expect(teach).toContain("roles are reversing");
    expect(teach).toContain("naturally curious student");
    expect(teach).toMatch(/why/);
    expect(teach).toMatch(/how/);
    expect(teach).toMatch(/what-if/);
    expect(teach).toMatch(/gently name the exact mistake|Gently name the exact mistake/i);
    expect(teach).toMatch(/Re-teach only the part that needs repair/i);
    expect(teach).toMatch(/summary/i);
    expect(teach).toContain("Stay in Teach the tutor mode");
    expect(buildModePrompt("teach_tutor", { context: "Projectiles" })).toBe(teach);
    expect(buildModePrompt("discuss", { discussChoice: "gossip" })).toContain(
      "Gossip discussion mode",
    );
  });
});
