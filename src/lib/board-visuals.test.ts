import { describe, expect, it } from "vitest";
import {
  chemicalSegments,
  compileExpression,
  evaluateExpression,
  fitPoint,
  project3d,
  sampleFunction,
} from "./board-visuals";

describe("board visual maths", () => {
  it("evaluates the safe graph language", () => {
    expect(evaluateExpression("20*x - 5*x^2", { x: 2 })).toBe(20);
    expect(evaluateExpression("sqrt(16) + sin(0)", {})).toBe(4);
    expect(evaluateExpression("x +", { x: 1 })).toBeNull();
    expect(() => compileExpression("window.alert(1)")).toThrow();
  });

  it("samples a function and breaks at invalid points", () => {
    const points = sampleFunction("1/x", -2, 2, 20);
    expect(points.some((point) => point === null)).toBe(true);
    expect(points.filter(Boolean).length).toBeGreaterThan(0);
  });

  it("projects geometry3d with the board's camera formula", () => {
    expect(project3d(0, 0, 0)).toEqual({ x: 0, y: 0 });
    expect(project3d(1, 2, 3)).toEqual({ x: 1 - 3 * 0.46, y: -2 + 3 * 0.28 });
  });

  it("formats chemical equations with subscripts and arrows", () => {
    const segments = chemicalSegments("2H2 + O2 -> 2H2O");
    expect(segments.some((segment) => segment.arrow && segment.text === "→")).toBe(true);
    expect(segments.some((segment) => segment.subscript && segment.text === "2")).toBe(true);
  });

  it("maps points into the viewport", () => {
    const point = fitPoint({ x: 0, y: 0 }, { minX: -1, maxX: 1, minY: -1, maxY: 1 }, 100, 100);
    expect(point.x).toBeCloseTo(50);
    expect(point.y).toBeCloseTo(50);
  });
});
