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
    y: y - z * 0.28,
  };
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export function normalize3d(vector: Vec3): Vec3 {
  const length = Math.hypot(vector.x, vector.y, vector.z) || 1;
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
}

export function dot3d(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/** Direction from the scene toward the camera that matches project3d(). */
export const CAMERA_DIRECTION: Vec3 = normalize3d({ x: 0.46, y: 0.28, z: 1 });

/** Newell's method: robust outward normal for any planar polygon. */
export function faceNormal(points: Vec3[]): Vec3 | null {
  if (points.length < 3) return null;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    nx += (current.y - next.y) * (current.z + next.z);
    ny += (current.z - next.z) * (current.x + next.x);
    nz += (current.x - next.x) * (current.y + next.y);
  }
  const length = Math.hypot(nx, ny, nz);
  if (length < 1e-9) return null;
  return { x: nx / length, y: ny / length, z: nz / length };
}

export interface GeometrySolidInput {
  kind: "cuboid" | "cylinder" | "cone" | "sphere" | "prism" | "pyramid";
  x?: number;
  y?: number;
  z?: number;
  width?: number;
  height?: number;
  depth?: number;
  radius?: number;
  sides?: number;
  yaw?: number;
}

export interface SolidMesh {
  kind: GeometrySolidInput["kind"];
  center: Vec3;
  vertices: Vec3[];
  faces: number[][];
  /** Hard edges that should always be drawn (silhouettes are added at render time for smooth solids). */
  featureEdges: Array<[number, number]>;
  smooth: boolean;
}

function rotateY(point: Vec3, degrees: number): Vec3 {
  if (!degrees) return point;
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    x: point.x * cos + point.z * sin,
    y: point.y,
    z: -point.x * sin + point.z * cos,
  };
}

function ring(y: number, radius: number, sides: number, offset = 0): Vec3[] {
  const vertices: Vec3[] = [];
  for (let index = 0; index < sides; index += 1) {
    const angle = offset + (index * Math.PI * 2) / sides;
    vertices.push({
      x: radius * Math.cos(angle),
      y,
      z: radius * Math.sin(angle),
    });
  }
  return vertices;
}

function polygonEdges(start: number, count: number, closed = true): Array<[number, number]> {
  const edges: Array<[number, number]> = [];
  for (let index = 0; index < (closed ? count : count - 1); index += 1) {
    edges.push([start + index, start + ((index + 1) % count)]);
  }
  return edges;
}

/**
 * Builds a clean convex/curved solid mesh from a compact model-authored
 * description. Faces are simple vertex-index lists; the renderer computes
 * outward normals, shading, visible faces and hidden edges from this.
 */
export function buildGeometrySolidMesh(solid: GeometrySolidInput): SolidMesh {
  const center: Vec3 = { x: solid.x ?? 0, y: solid.y ?? 0, z: solid.z ?? 0 };
  const yaw = solid.yaw ?? 0;
  const place = (vertices: Vec3[]): Vec3[] =>
    vertices.map((vertex) => {
      const rotated = rotateY(vertex, yaw);
      return {
        x: rotated.x + center.x,
        y: rotated.y + center.y,
        z: rotated.z + center.z,
      };
    });

  const finish = (
    localVertices: Vec3[],
    faces: number[][],
    featureEdges: Array<[number, number]>,
    smooth: boolean,
  ): SolidMesh => {
    const vertices = place(localVertices);
    const outwardFaces = faces.map((face) => {
      const points = face.map((index) => vertices[index]);
      const normal = faceNormal(points);
      if (!normal) return face;
      const centroid = points.reduce(
        (sum, point) => ({
          x: sum.x + point.x / points.length,
          y: sum.y + point.y / points.length,
          z: sum.z + point.z / points.length,
        }),
        { x: 0, y: 0, z: 0 },
      );
      const outward =
        normal.x * (centroid.x - center.x) +
        normal.y * (centroid.y - center.y) +
        normal.z * (centroid.z - center.z);
      return outward < 0 ? [...face].reverse() : face;
    });
    return {
      kind: solid.kind,
      center,
      vertices,
      faces: outwardFaces,
      featureEdges,
      smooth,
    };
  };

  if (solid.kind === "cuboid") {
    const width = solid.width ?? 2;
    const height = solid.height ?? 2;
    const depth = solid.depth ?? 2;
    const hx = width / 2;
    const hy = height / 2;
    const hz = depth / 2;
    const corners: Vec3[] = [
      { x: -hx, y: -hy, z: hz },
      { x: hx, y: -hy, z: hz },
      { x: hx, y: hy, z: hz },
      { x: -hx, y: hy, z: hz },
      { x: -hx, y: -hy, z: -hz },
      { x: hx, y: -hy, z: -hz },
      { x: hx, y: hy, z: -hz },
      { x: -hx, y: hy, z: -hz },
    ];
    const faces = [
      [0, 1, 2, 3],
      [4, 5, 6, 7],
      [0, 1, 5, 4],
      [3, 2, 6, 7],
      [0, 3, 7, 4],
      [1, 2, 6, 5],
    ];
    const featureEdges: Array<[number, number]> = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7],
    ];
    return finish(corners, faces, featureEdges, false);
  }

  if (solid.kind === "sphere") {
    const radius = solid.radius ?? 1;
    const longitudeSegments = 16;
    const latitudeSegments = 8;
    const vertices: Vec3[] = [{ x: 0, y: radius, z: 0 }];
    for (let lat = 1; lat < latitudeSegments; lat += 1) {
      const theta = (Math.PI * lat) / latitudeSegments;
      const y = radius * Math.cos(theta);
      const ringRadius = radius * Math.sin(theta);
      vertices.push(...ring(y, ringRadius, longitudeSegments));
    }
    const southIndex = vertices.length;
    vertices.push({ x: 0, y: -radius, z: 0 });
    const faces: number[][] = [];
    for (let lon = 0; lon < longitudeSegments; lon += 1) {
      const next = (lon + 1) % longitudeSegments;
      faces.push([0, 1 + lon, 1 + next]);
    }
    for (let lat = 0; lat < latitudeSegments - 2; lat += 1) {
      const upper = 1 + lat * longitudeSegments;
      const lower = upper + longitudeSegments;
      for (let lon = 0; lon < longitudeSegments; lon += 1) {
        const next = (lon + 1) % longitudeSegments;
        faces.push([upper + lon, lower + lon, lower + next, upper + next]);
      }
    }
    const lastRing = 1 + (latitudeSegments - 2) * longitudeSegments;
    for (let lon = 0; lon < longitudeSegments; lon += 1) {
      const next = (lon + 1) % longitudeSegments;
      faces.push([southIndex, lastRing + next, lastRing + lon]);
    }
    return finish(vertices, faces, [], true);
  }

  const sides = solid.sides ?? (solid.kind === "prism" ? 6 : 4);
  const radius = solid.radius ?? 1;
  const height = solid.height ?? 2;
  const bottomY = -height / 2;
  const topY = height / 2;

  if (solid.kind === "cylinder" || solid.kind === "cone") {
    const segments = 24;
    const base = ring(bottomY, radius, segments);
    if (solid.kind === "cylinder") {
      const cap = ring(topY, radius, segments);
      const vertices = [...base, ...cap];
      const faces: number[][] = [];
      faces.push(Array.from({ length: segments }, (_, index) => index));
      faces.push(Array.from({ length: segments }, (_, index) => segments + index));
      for (let index = 0; index < segments; index += 1) {
        const next = (index + 1) % segments;
        faces.push([index, next, segments + next, segments + index]);
      }
      const featureEdges = [
        ...polygonEdges(0, segments),
        ...polygonEdges(segments, segments),
      ];
      return finish(vertices, faces, featureEdges, true);
    }
    const apexIndex = base.length;
    const vertices = [...base, { x: 0, y: topY, z: 0 }];
    const faces: number[][] = [Array.from({ length: segments }, (_, index) => index)];
    for (let index = 0; index < segments; index += 1) {
      faces.push([index, (index + 1) % segments, apexIndex]);
    }
    return finish(vertices, faces, polygonEdges(0, segments), true);
  }

  const base = ring(bottomY, radius, sides, Math.PI / sides);
  if (solid.kind === "prism") {
    const cap = ring(topY, radius, sides, Math.PI / sides);
    const vertices = [...base, ...cap];
    const faces: number[][] = [];
    faces.push(Array.from({ length: sides }, (_, index) => index));
    faces.push(Array.from({ length: sides }, (_, index) => sides + index));
    for (let index = 0; index < sides; index += 1) {
      const next = (index + 1) % sides;
      faces.push([index, next, sides + next, sides + index]);
    }
    const featureEdges: Array<[number, number]> = [
      ...polygonEdges(0, sides),
      ...polygonEdges(sides, sides),
    ];
    for (let index = 0; index < sides; index += 1) {
      featureEdges.push([index, sides + index]);
    }
    return finish(vertices, faces, featureEdges, false);
  }

  const apexIndex = base.length;
  const vertices = [...base, { x: 0, y: topY, z: 0 }];
  const faces: number[][] = [Array.from({ length: sides }, (_, index) => index)];
  for (let index = 0; index < sides; index += 1) {
    faces.push([index, (index + 1) % sides, apexIndex]);
  }
  const featureEdges = [...polygonEdges(0, sides)];
  for (let index = 0; index < sides; index += 1) {
    featureEdges.push([index, apexIndex]);
  }
  return finish(vertices, faces, featureEdges, false);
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
