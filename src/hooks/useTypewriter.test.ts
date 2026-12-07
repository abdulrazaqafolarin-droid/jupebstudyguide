import { describe, expect, it } from "vitest";
import { safeRevealLength } from "./useTypewriter";

describe("safeRevealLength", () => {
  it("reveals plain text up to the requested limit", () => {
    expect(safeRevealLength("Newton's second law", 6)).toBe(6);
  });

  it("clamps to the available text", () => {
    expect(safeRevealLength("short", 99)).toBe(5);
    expect(safeRevealLength("short", -3)).toBe(0);
  });

  it("completes an inline math span instead of cutting it", () => {
    const text = "Force is $F = ma$ today";
    // Limit lands inside "$F = ma", so reveal through the closing dollar.
    expect(safeRevealLength(text, 14)).toBe(17);
  });

  it("does not stall while the closing delimiter is still streaming", () => {
    const text = "Force is $F = ma";
    expect(safeRevealLength(text, 14)).toBe(14);
  });

  it("treats an escaped dollar as plain text", () => {
    const text = "Costs \\$5 and \\$10";
    expect(safeRevealLength(text, text.length)).toBe(text.length);
  });

  it("reveals completed display math in full", () => {
    const text = "Then\n$$\nF = ma\n$$\ndone";
    expect(safeRevealLength(text, text.length)).toBe(text.length);
  });
});
