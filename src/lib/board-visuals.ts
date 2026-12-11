/**
 * Visual tool maths.
 *
 * Graphs and simulations are model-authored declarative objects, not arbitrary
 * JavaScript. This module evaluates a tiny arithmetic language (numbers, x,
 * control ids, + - * / ^, parentheses and a fixed function list) so a board can
 * plot y = 20x - 5x² without ever running model code.
 */

type VariableMap = Record<string, number>;

const FUNCTIONS: Record<string, (value: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  sqrt: Math.sqrt,
  abs: Math.abs,
  log: Math.log10,
  ln: Math.log,
  exp: Math.exp,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
};

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

interface Token {
  type: "number" | "identifier" | "operator" | "paren";
  value: string;
}

function tokenize(expression: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < expression.length) {
    const character = expression[index];
    if (/\s/.test(character)) {
      index += 1;
      continue;
    }
    if (/[0-9.]/.test(character)) {
      let value = "";
      while (index < expression.length && /[0-9.eE]/.test(expression[index])) {
        value += expression[index];
        index += 1;
      }
      if (!Number.isFinite(Number(value))) throw new Error("Invalid number");
      tokens.push({ type: "number", value });
      continue;
    }
    if (/[a-zA-Z_]/.test(character)) {
      let value = "";
      while (index < expression.length && /[a-zA-Z0-9_]/.test(expression[index])) {
        value += expression[index];
        index += 1;
      }
      tokens.push({ type: "identifier", value });
      continue;
    }
    if ("+-*/^".includes(character)) {
      tokens.push({ type: "operator", value: character });
      index += 1;
      continue;
    }
    if (character === "(" || character === ")") {
      tokens.push({ type: "paren", value: character });
      index += 1;
      continue;
    }
    // Unknown character: the whole expression is invalid.
    throw new Error(`Unsupported character: ${character}`);
  }
  return tokens;
}

/**
 * Compiles a safe arithmetic expression. The returned function throws for an
 * unknown variable, which callers catch and render as an "unavailable" state.
 */
export function compileExpression(expression: string): (variables?: VariableMap) => number {
  const tokens = tokenize(expression);
  let cursor = 0;

  const peek = (): Token | undefined => tokens[cursor];
  const take = (): Token | undefined => tokens[cursor++];

  const parsePrimary = (variables: VariableMap): number => {
    const token = take();
    if (!token) throw new Error("Unexpected end of expression");
    if (token.type === "number") {
      const value = Number(token.value);
      if (!Number.isFinite(value)) throw new Error("Invalid number");
      return value;
    }
    if (token.type === "paren" && token.value === "(") {
      const value = parseExpression(variables);
      const close = take();
      if (!close || close.value !== ")") throw new Error("Missing )");
      return value;
    }
    if (token.type === "identifier") {
      const name = token.value.toLowerCase();
      const next = peek();
      if (next?.type === "paren" && next.value === "(") {
        take();
        const argument = parseExpression(variables);
        const close = take();
        if (!close || close.value !== ")") throw new Error("Missing )");
        const fn = FUNCTIONS[name];
        if (!fn) throw new Error(`Unknown function: ${name}`);
        return fn(argument);
      }
      if (name in CONSTANTS) return CONSTANTS[name];
      if (name in variables) return variables[name];
      throw new Error(`Unknown variable: ${name}`);
    }
    throw new Error("Unexpected token");
  };

  const parseUnary = (variables: VariableMap): number => {
    const token = peek();
    if (token?.type === "operator" && (token.value === "-" || token.value === "+")) {
      take();
      const value = parseUnary(variables);
      return token.value === "-" ? -value : value;
    }
    return parsePrimary(variables);
  };

  const parsePower = (variables: VariableMap): number => {
    const base = parseUnary(variables);
    const token = peek();
    if (token?.type === "operator" && token.value === "^") {
      take();
      return Math.pow(base, parsePower(variables));
    }
    return base;
  };

  const parseTerm = (variables: VariableMap): number => {
    let value = parsePower(variables);
    while (true) {
      const token = peek();
      if (token?.type === "operator" && (token.value === "*" || token.value === "/")) {
        take();
        const right = parsePower(variables);
        value = token.value === "*" ? value * right : value / right;
      } else {
        break;
      }
    }
    return value;
  };

  const parseExpression = (variables: VariableMap): number => {
    let value = parseTerm(variables);
    while (true) {
      const token = peek();
      if (token?.type === "operator" && (token.value === "+" || token.value === "-")) {
        take();
        const right = parseTerm(variables);
        value = token.value === "+" ? value + right : value - right;
      } else {
        break;
      }
    }
    return value;
  };

  return (variables: VariableMap = {}) => {
    cursor = 0;
    const value = parseExpression(variables);
    if (cursor !== tokens.length) throw new Error("Unexpected trailing tokens");
    if (!Number.isFinite(value)) throw new Error("Non-finite result");
    return value;
  };
}

export function evaluateExpression(expression: string, variables: VariableMap = {}): number | null {
  try {
    return compileExpression(expression)(variables);
  } catch {
    return null;
  }
}

export interface SampledPoint {
  x: number;
  y: number;
}

/** Samples a function for the SVG plot; breaks the line at undefined values. */
export function sampleFunction(
  expression: string,
  xMin: number,
  xMax: number,
  samples = 160,
): Array<SampledPoint | null> {
  const compiled = (() => {
    try {
      return compileExpression(expression);
    } catch {
      return null;
    }
  })();
  if (!compiled || xMax <= xMin) return [];
  const output: Array<SampledPoint | null> = [];
  for (let index = 0; index <= samples; index += 1) {
    const x = xMin + ((xMax - xMin) * index) / samples;
    try {
      const y = compiled({ x });
      output.push(Number.isFinite(y) && Math.abs(y) < 1e9 ? { x, y } : null);
    } catch {
      output.push(null);
    }
  }
  return output;
}

/** Geometry3D projection: screen x/y from a right-handed x/y/z point. */
export function project3d(
  x: number,
  y: number,
  z: number,
): { x: number; y: number } {
  return {
    x: x - z * 0.46,
    y: -y + z * 0.28,
  };
}

export interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export function boundsOf(points: Array<{ x: number; y: number }>): Bounds {
  if (!points.length) return { minX: -1, maxX: 1, minY: -1, maxY: 1 };
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  if (minX === maxX) {
    minX -= 1;
    maxX += 1;
  }
  if (minY === maxY) {
    minY -= 1;
    maxY += 1;
  }
  return { minX, maxX, minY, maxY };
}

/** Maps a point into a padded SVG viewport, preserving the aspect ratio. */
export function fitPoint(
  point: { x: number; y: number },
  bounds: Bounds,
  width: number,
  height: number,
  padding = 18,
): { x: number; y: number } {
  const spanX = bounds.maxX - bounds.minX || 1;
  const spanY = bounds.maxY - bounds.minY || 1;
  const scale = Math.min((width - padding * 2) / spanX, (height - padding * 2) / spanY);
  const offsetX = (width - spanX * scale) / 2;
  const offsetY = (height - spanY * scale) / 2;
  return {
    x: offsetX + (point.x - bounds.minX) * scale,
    y: height - offsetY - (point.y - bounds.minY) * scale,
  };
}

export interface ChemicalSegment {
  text: string;
  subscript?: boolean;
  arrow?: boolean;
}

/**
 * Formats a chemistry equation: element digits become subscripts and ASCII
 * arrows become a typed arrow segment. No chemistry engine, just readable ink.
 */
export function chemicalSegments(equation: string): ChemicalSegment[] {
  const clean = equation.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const segments: ChemicalSegment[] = [];
  const arrowPattern = /(<=>|->|<-|⇌|→|←)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = arrowPattern.exec(clean)) !== null) {
    if (match.index > last) {
      segments.push(...chemicalFormulaSegments(clean.slice(last, match.index)));
    }
    segments.push({ text: match[1] === "<-" ? "←" : match[1] === "<=>" || match[1] === "⇌" ? "⇌" : "→", arrow: true });
    last = match.index + match[0].length;
  }
  if (last < clean.length) segments.push(...chemicalFormulaSegments(clean.slice(last)));
  return segments;
}

function chemicalFormulaSegments(text: string): ChemicalSegment[] {
  const segments: ChemicalSegment[] = [];
  const pattern = /([A-Z][a-z]?|\(|\)|\d+|\s+|.)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const token = match[1];
    if (/^\d+$/.test(token)) {
      segments.push({ text: token, subscript: true });
    } else {
      segments.push({ text: token });
    }
  }
  return segments;
}

/** A tiny, readable label for a tool result in the board header. */
export function visualLabel(kind: string): string {
  switch (kind) {
    case "diagram":
      return "Diagram";
    case "graph":
      return "Graph";
    case "geometry3d":
      return "3D figure";
    case "table":
      return "Table";
    case "chemistry":
      return "Equation";
    case "interactive":
      return "Simulation";
    case "timeline":
      return "Process";
    case "image":
      return "Image";
    case "embed":
      return "Explore";
    default:
      return "Visual";
  }
}
