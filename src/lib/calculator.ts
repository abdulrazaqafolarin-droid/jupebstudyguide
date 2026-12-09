/**
 * A small, dependency-free scientific calculator engine.
 *
 * Expressions are parsed with a recursive-descent parser — `eval` is never
 * used. The parser understands the operators students actually type
 * (`+ - * / ^ % !`), brackets, constants, the usual trigonometry/logarithm
 * functions, implicit multiplication (`2pi`, `3(4+1)`) and the previous
 * answer. Trigonometry honours the degree/radian mode selected in the UI.
 */

export type AngleMode = "deg" | "rad";

export interface CalculatorOptions {
  angleMode?: AngleMode;
  /** Value substituted for `ans`; defaults to 0. */
  ans?: number;
}

export class CalculatorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CalculatorError";
  }
}

export interface CalculatorSuccess {
  ok: true;
  value: number;
}

export interface CalculatorFailure {
  ok: false;
  error: string;
}

export type CalculatorOutcome = CalculatorSuccess | CalculatorFailure;

export function isCalculatorFailure(outcome: CalculatorOutcome): outcome is CalculatorFailure {
  return outcome.ok === false;
}

type Token =
  | { type: "number"; value: number }
  | { type: "identifier"; value: string }
  | { type: "operator"; value: string }
  | { type: "lparen" }
  | { type: "rparen" }
  | { type: "comma" };

const MAX_FACTORIAL = 170;

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

const FUNCTION_NAMES = new Set([
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "sinh",
  "cosh",
  "tanh",
  "log",
  "ln",
  "sqrt",
  "cbrt",
  "abs",
  "exp",
  "round",
  "floor",
  "ceil",
]);

function toRadians(value: number, mode: AngleMode): number {
  return mode === "deg" ? (value * Math.PI) / 180 : value;
}

function fromRadians(value: number, mode: AngleMode): number {
  return mode === "deg" ? (value * 180) / Math.PI : value;
}

function requireFinite(value: number): number {
  if (!Number.isFinite(value)) {
    throw new CalculatorError("That number is too large to calculate.");
  }
  return value;
}

function factorial(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > MAX_FACTORIAL) {
    throw new CalculatorError("Factorial needs a whole number from 0 to 170.");
  }
  let result = 1;
  for (let i = 2; i <= value; i += 1) {
    result *= i;
  }
  return result;
}

function applyFunction(name: string, args: number[], mode: AngleMode): number {
  if (args.some((arg) => Number.isNaN(arg))) {
    throw new CalculatorError("That calculation is not valid.");
  }

  switch (name) {
    case "sin":
      return Math.sin(toRadians(args[0], mode));
    case "cos":
      return Math.cos(toRadians(args[0], mode));
    case "tan": {
      const angle = toRadians(args[0], mode);
      if (Math.abs(Math.cos(angle)) < 1e-12) {
        throw new CalculatorError("tan is undefined at this angle.");
      }
      return Math.tan(angle);
    }
    case "asin":
      if (args[0] < -1 || args[0] > 1) {
        throw new CalculatorError("Inverse sine needs a value between −1 and 1.");
      }
      return fromRadians(Math.asin(args[0]), mode);
    case "acos":
      if (args[0] < -1 || args[0] > 1) {
        throw new CalculatorError("Inverse cosine needs a value between −1 and 1.");
      }
      return fromRadians(Math.acos(args[0]), mode);
    case "atan":
      return fromRadians(Math.atan(args[0]), mode);
    case "sinh":
      return Math.sinh(args[0]);
    case "cosh":
      return Math.cosh(args[0]);
    case "tanh":
      return Math.tanh(args[0]);
    case "log":
      if (args.length === 2) {
        if (args[0] <= 0 || args[1] <= 0 || args[1] === 1) {
          throw new CalculatorError("Logarithms need positive values and a base other than 1.");
        }
        return Math.log(args[0]) / Math.log(args[1]);
      }
      if (args[0] <= 0) {
        throw new CalculatorError("Logarithms need a positive number.");
      }
      return Math.log10(args[0]);
    case "ln":
      if (args[0] <= 0) {
        throw new CalculatorError("Natural logarithms need a positive number.");
      }
      return Math.log(args[0]);
    case "sqrt":
      if (args[0] < 0) {
        throw new CalculatorError("The square root of a negative number is not real.");
      }
      return Math.sqrt(args[0]);
    case "cbrt":
      return Math.cbrt(args[0]);
    case "abs":
      return Math.abs(args[0]);
    case "exp":
      return Math.exp(args[0]);
    case "round":
      return Math.round(args[0]);
    case "floor":
      return Math.floor(args[0]);
    case "ceil":
      return Math.ceil(args[0]);
    default:
      throw new CalculatorError(`Unknown function “${name}”.`);
  }
}

function normalizedExpression(expression: string): string {
  return expression
    .replace(/[×·]/g, "*")
    .replace(/÷/g, "/")
    .replace(/[−–]/g, "-")
    .replace(/π/g, "pi")
    .replace(/√/g, "sqrt")
    .replace(/²/g, "^2")
    .replace(/³/g, "^3")
    .trim();
}

function tokenize(input: string): Token[] {
  const expression = normalizedExpression(input);
  const tokens: Token[] = [];
  let index = 0;

  while (index < expression.length) {
    const rest = expression.slice(index);
    const character = expression[index];

    if (/\s/.test(character)) {
      index += 1;
      continue;
    }

    const numberMatch = rest.match(/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/);
    if (numberMatch) {
      const value = Number(numberMatch[0]);
      if (!Number.isFinite(value)) {
        throw new CalculatorError("That number is too large to calculate.");
      }
      tokens.push({ type: "number", value });
      index += numberMatch[0].length;
      continue;
    }

    const identifierMatch = rest.match(/^[A-Za-z]+/);
    if (identifierMatch) {
      tokens.push({ type: "identifier", value: identifierMatch[0].toLowerCase() });
      index += identifierMatch[0].length;
      continue;
    }

    if ("+-*/^%!".includes(character)) {
      tokens.push({ type: "operator", value: character });
      index += 1;
      continue;
    }
    if (character === "(") {
      tokens.push({ type: "lparen" });
      index += 1;
      continue;
    }
    if (character === ")") {
      tokens.push({ type: "rparen" });
      index += 1;
      continue;
    }
    if (character === ",") {
      tokens.push({ type: "comma" });
      index += 1;
      continue;
    }

    throw new CalculatorError(`The symbol “${character}” is not supported.`);
  }

  return tokens;
}

class Parser {
  private position = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly options: Required<CalculatorOptions>,
  ) {}

  parse(): number {
    if (this.tokens.length === 0) {
      throw new CalculatorError("Enter an expression first.");
    }
    const value = this.parseExpression();
    if (!this.isAtEnd()) {
      throw new CalculatorError("Check the expression — something is left over.");
    }
    return requireFinite(value);
  }

  private isAtEnd(): boolean {
    return this.position >= this.tokens.length;
  }

  private peek(): Token | undefined {
    return this.tokens[this.position];
  }

  private consume(): Token {
    const token = this.tokens[this.position];
    if (!token) {
      throw new CalculatorError("The expression ends too early.");
    }
    this.position += 1;
    return token;
  }

  private matchOperator(...operators: string[]): string | null {
    const token = this.peek();
    if (token?.type === "operator" && operators.includes(token.value)) {
      this.position += 1;
      return token.value;
    }
    return null;
  }

  private parseExpression(): number {
    let value = this.parseTerm();
    while (true) {
      if (this.matchOperator("+")) {
        value += this.parseTerm();
      } else if (this.matchOperator("-")) {
        value -= this.parseTerm();
      } else {
        return value;
      }
    }
  }

  private parseTerm(): number {
    let value = this.parseUnary();
    while (true) {
      const operator = this.matchOperator("*", "/");
      if (operator) {
        const right = this.parseUnary();
        if (operator === "/") {
          if (right === 0) throw new CalculatorError("Cannot divide by zero.");
          value /= right;
        } else {
          value *= right;
        }
        continue;
      }

      // Implicit multiplication: 2pi, 3(4+1), (2)(3), 2sin(30).
      const next = this.peek();
      if (
        next &&
        (next.type === "number" ||
          next.type === "identifier" ||
          next.type === "lparen")
      ) {
        value *= this.parseUnary();
        continue;
      }

      return value;
    }
  }

  private parseUnary(): number {
    if (this.matchOperator("+")) {
      return this.parseUnary();
    }
    if (this.matchOperator("-")) {
      return -this.parseUnary();
    }
    return this.parsePower();
  }

  private parsePower(): number {
    const base = this.parsePostfix();
    if (this.matchOperator("^")) {
      const exponent = this.parseUnary();
      const result = Math.pow(base, exponent);
      if (Number.isNaN(result)) {
        throw new CalculatorError("That power is not a real number.");
      }
      return requireFinite(result);
    }
    return base;
  }

  private parsePostfix(): number {
    let value = this.parsePrimary();
    while (true) {
      if (this.matchOperator("!")) {
        value = factorial(value);
      } else if (this.matchOperator("%")) {
        value /= 100;
      } else {
        return value;
      }
    }
  }

  private parsePrimary(): number {
    const token = this.consume();
    if (token.type === "number") {
      return token.value;
    }
    if (token.type === "lparen") {
      const value = this.parseExpression();
      const closing = this.consume();
      if (closing.type !== "rparen") {
        throw new CalculatorError("Check the brackets in your expression.");
      }
      return value;
    }
    if (token.type === "identifier") {
      const name = token.value;
      if (name === "ans") {
        return this.options.ans;
      }
      if (name in CONSTANTS) {
        return CONSTANTS[name];
      }
      if (FUNCTION_NAMES.has(name)) {
        const next = this.peek();
        if (next?.type !== "lparen") {
          throw new CalculatorError(`Add brackets after ${name}.`);
        }
        this.consume(); // (
        const args: number[] = [];
        if (this.peek()?.type !== "rparen") {
          args.push(this.parseExpression());
          while (this.peek()?.type === "comma") {
            this.consume();
            args.push(this.parseExpression());
          }
        }
        const closing = this.consume();
        if (closing.type !== "rparen") {
          throw new CalculatorError("Check the brackets in your expression.");
        }
        if (args.length === 0) {
          throw new CalculatorError(`${name} needs a value.`);
        }
        if (name !== "log" && args.length > 1) {
          throw new CalculatorError(`${name} takes one value.`);
        }
        return applyFunction(name, args, this.options.angleMode);
      }
      throw new CalculatorError(`Unknown name “${name}”.`);
    }

    throw new CalculatorError("The expression is not complete.");
  }
}

export function evaluateExpression(
  expression: string,
  options: CalculatorOptions = {},
): number {
  const resolved: Required<CalculatorOptions> = {
    angleMode: options.angleMode ?? "rad",
    ans: options.ans ?? 0,
  };
  const parser = new Parser(tokenize(expression), resolved);
  return parser.parse();
}

/** Evaluate without throwing — the page uses this for live previews. */
export function tryEvaluate(
  expression: string,
  options: CalculatorOptions = {},
): CalculatorOutcome {
  try {
    return { ok: true, value: evaluateExpression(expression, options) };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof CalculatorError
        ? error.message
        : "That expression could not be calculated.",
    };
  }
}

/**
 * Format a result for the display. Twelve significant digits keep precision
 * without showing floating-point noise; very large/small values switch to
 * exponential form so they never overflow the screen.
 */
export function formatCalculatorResult(value: number): string {
  if (!Number.isFinite(value)) {
    throw new CalculatorError("That number is too large to calculate.");
  }
  if (Object.is(value, -0)) return "0";

  const magnitude = Math.abs(value);
  if (magnitude !== 0 && (magnitude >= 1e12 || magnitude < 1e-9)) {
    return value
      .toExponential(8)
      .replace(/\.?0+e/, "e")
      .replace("e+", "e");
  }

  const rounded = Number(value.toPrecision(12));
  return String(rounded);
}

export const CALCULATOR_HISTORY_LIMIT = 24;

export interface CalculatorHistoryEntry {
  id: string;
  expression: string;
  result: string;
  at: number;
}

export function createCalculatorHistoryEntry(
  expression: string,
  value: number,
  at = Date.now(),
): CalculatorHistoryEntry {
  return {
    id: `${at}-${Math.random().toString(36).slice(2, 8)}`,
    expression: expression.trim(),
    result: formatCalculatorResult(value),
    at,
  };
}

/** Add a completed calculation, newest first, capped for storage safety. */
export function advanceCalculatorHistory(
  history: CalculatorHistoryEntry[],
  entry: CalculatorHistoryEntry,
  limit = CALCULATOR_HISTORY_LIMIT,
): { history: CalculatorHistoryEntry[]; added: boolean } {
  if (!entry.expression || !entry.result) {
    return { history, added: false };
  }
  const deduped = history.filter(
    (item) => !(item.expression === entry.expression && item.result === entry.result),
  );
  return {
    history: [entry, ...deduped].slice(0, Math.max(0, limit)),
    added: true,
  };
}

/** Parse a stored history array, discarding malformed entries. */
export function parseCalculatorHistory(raw: unknown): CalculatorHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const parsed: CalculatorHistoryEntry[] = [];
  for (const value of raw) {
    if (!value || typeof value !== "object") continue;
    const item = value as Partial<CalculatorHistoryEntry>;
    if (
      typeof item.id !== "string" ||
      typeof item.expression !== "string" ||
      typeof item.result !== "string" ||
      typeof item.at !== "number" ||
      !Number.isFinite(item.at)
    ) {
      continue;
    }
    parsed.push({
      id: item.id.slice(0, 80),
      expression: item.expression.slice(0, 500),
      result: item.result.slice(0, 80),
      at: item.at,
    });
    if (parsed.length >= CALCULATOR_HISTORY_LIMIT) break;
  }
  return parsed;
}
