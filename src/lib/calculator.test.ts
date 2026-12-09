import { describe, expect, it } from "vitest";
import {
  CalculatorError,
  advanceCalculatorHistory,
  evaluateExpression,
  formatCalculatorResult,
  isCalculatorFailure,
  tryEvaluate,
} from "./calculator";

describe("scientific calculator engine", () => {
  it("respects operator precedence", () => {
    expect(evaluateExpression("2 + 3 * 4")).toBe(14);
    expect(evaluateExpression("(2 + 3) * 4")).toBe(20);
    expect(evaluateExpression("10 - 4 - 3")).toBe(3);
    expect(evaluateExpression("24 / 4 / 2")).toBe(3);
  });

  it("treats powers as right-associative and keeps unary minus sane", () => {
    expect(evaluateExpression("2 ^ 3 ^ 2")).toBe(512);
    expect(evaluateExpression("-2 ^ 2")).toBe(-4);
    expect(evaluateExpression("2 ^ -3")).toBe(0.125);
    expect(evaluateExpression("(-2) ^ 3")).toBe(-8);
  });

  it("supports implicit multiplication", () => {
    expect(evaluateExpression("2pi")).toBeCloseTo(2 * Math.PI, 12);
    expect(evaluateExpression("3(4 + 1)")).toBe(15);
    expect(evaluateExpression("(2)(3)")).toBe(6);
    expect(evaluateExpression("2sin(30)", { angleMode: "deg" })).toBeCloseTo(1, 12);
  });

  it("evaluates constants and the previous answer", () => {
    expect(evaluateExpression("pi")).toBeCloseTo(Math.PI, 12);
    expect(evaluateExpression("e")).toBeCloseTo(Math.E, 12);
    expect(evaluateExpression("ans * 2", { ans: 21 })).toBe(42);
  });

  it("honours degree and radian mode", () => {
    expect(evaluateExpression("sin(30)", { angleMode: "deg" })).toBeCloseTo(0.5, 12);
    expect(evaluateExpression("cos(60)", { angleMode: "deg" })).toBeCloseTo(0.5, 12);
    expect(evaluateExpression("sin(pi / 2)", { angleMode: "rad" })).toBeCloseTo(1, 12);
    expect(evaluateExpression("asin(0.5)", { angleMode: "deg" })).toBeCloseTo(30, 12);
    expect(evaluateExpression("atan(1)", { angleMode: "deg" })).toBeCloseTo(45, 12);
  });

  it("supports logarithms, roots, factorials and percentages", () => {
    expect(evaluateExpression("log(1000)")).toBe(3);
    expect(evaluateExpression("ln(e)")).toBeCloseTo(1, 12);
    expect(evaluateExpression("log(8, 2)")).toBeCloseTo(3, 12);
    expect(evaluateExpression("sqrt(81)")).toBe(9);
    expect(evaluateExpression("cbrt(27)")).toBe(3);
    expect(evaluateExpression("5!")).toBe(120);
    expect(evaluateExpression("0!")).toBe(1);
    expect(evaluateExpression("50%")).toBe(0.5);
    expect(evaluateExpression("200 * 10%")).toBe(20);
  });

  it("normalises calculator symbols", () => {
    expect(evaluateExpression("6 × 7 ÷ 2")).toBe(21);
    expect(evaluateExpression("√(16) + π")).toBeCloseTo(4 + Math.PI, 12);
    expect(evaluateExpression("3²")).toBe(9);
  });

  it("returns friendly errors instead of crashing", () => {
    const cases: Array<[string, string]> = [
      ["1 / 0", "Cannot divide by zero."],
      ["sqrt(-1)", "The square root of a negative number is not real."],
      ["log(0)", "Logarithms need a positive number."],
      ["asin(2)", "Inverse sine needs a value between −1 and 1."],
      ["(-1)!", "Factorial needs a whole number from 0 to 170."],
      ["2.5!", "Factorial needs a whole number from 0 to 170."],
      ["sin 30", "Add brackets after sin."],
      ["2 +", "The expression ends too early."],
      ["(2 + 3", "The expression ends too early."],
      ["2 + 3)", "Check the expression — something is left over."],
      ["2 $ 3", "The symbol “$” is not supported."],
      ["", "Enter an expression first."],
    ];

    for (const [expression, message] of cases) {
      const outcome = tryEvaluate(expression);
      expect(isCalculatorFailure(outcome)).toBe(true);
      if (isCalculatorFailure(outcome)) expect(outcome.error).toBe(message);
    }
  });

  it("rejects non-finite results", () => {
    expect(() => evaluateExpression("10 ^ 1000")).toThrow(CalculatorError);
    const outcome = tryEvaluate("10 ^ 1000");
    expect(isCalculatorFailure(outcome)).toBe(true);
  });

  it("formats results without floating-point noise", () => {
    expect(formatCalculatorResult(0.1 + 0.2)).toBe("0.3");
    expect(formatCalculatorResult(1 / 3)).toBe("0.333333333333");
    expect(formatCalculatorResult(-0)).toBe("0");
    expect(formatCalculatorResult(1_000_000)).toBe("1000000");
    expect(formatCalculatorResult(1e13)).toBe("1e13");
    expect(formatCalculatorResult(0.0000000001)).toBe("1e-10");
  });

  it("keeps a bounded, newest-first history", () => {
    let history = [] as ReturnType<typeof advanceCalculatorHistory>["history"];
    for (let i = 0; i < 30; i += 1) {
      const next = advanceCalculatorHistory(history, {
        id: String(i),
        expression: String(i),
        result: String(i),
        at: i,
      });
      history = next.history;
    }
    expect(history).toHaveLength(24);
    expect(history[0].id).toBe("29");
    expect(history[23].id).toBe("6");
  });
});
