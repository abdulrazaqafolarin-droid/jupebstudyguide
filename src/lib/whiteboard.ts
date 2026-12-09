/**
 * Whiteboard document model.
 *
 * Everything here is deliberately framework-free: strokes, geometry, undo
 * history, viewport math and storage validation. The canvas component only
 * paints what these helpers describe, which keeps the interactive workspace
 * testable and makes persisted boards safe to re-open after an app update.
 */

export const WHITEBOARD_VERSION = 1 as const;
export const WHITEBOARD_MAX_STROKES = 900;
export const WHITEBOARD_MAX_POINTS_PER_STROKE = 1_800;
export const WHITEBOARD_HISTORY_LIMIT = 60;
export const WHITEBOARD_MIN_ZOOM = 0.25;
export const WHITEBOARD_MAX_ZOOM = 4;

export type WhiteboardTool =
  | "pen"
  | "highlighter"
  | "eraser"
  | "line"
  | "rectangle"
  | "ellipse"
  | "arrow"
  | "text"
  | "pan";

export type WhiteboardBackground = "blank" | "grid" | "graph" | "dots" | "ruled" | "axes" | "planner";

export interface WhiteboardPoint {
  x: number;
  y: number;
  /** Pointer pressure in the 0..1 range, when the device reports it. */
  pressure?: number;
}

export interface WhiteboardStroke {
  id: string;
  tool: WhiteboardTool;
  color: string;
  width: number;
  points: WhiteboardPoint[];
  text?: string;
  createdAt: number;
}

export interface WhiteboardViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface WhiteboardDocument {
  version: typeof WHITEBOARD_VERSION;
  strokes: WhiteboardStroke[];
  background: WhiteboardBackground;
  viewport: WhiteboardViewport;
}

export interface WhiteboardBoardMeta {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  strokeCount: number;
}

export interface WhiteboardBoard extends WhiteboardBoardMeta {
  document: WhiteboardDocument;
}

export interface WhiteboardStore {
  version: typeof WHITEBOARD_VERSION;
  boards: WhiteboardBoard[];
  activeBoardId: string | null;
}

export interface WhiteboardBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface WhiteboardHistory {
  past: WhiteboardDocument[];
  present: WhiteboardDocument;
  future: WhiteboardDocument[];
}

const DEFAULT_VIEWPORT: WhiteboardViewport = { x: 0, y: 0, zoom: 1 };
const DEFAULT_BACKGROUND: WhiteboardBackground = "grid";
const TOOL_SET = new Set<WhiteboardTool>([
  "pen",
  "highlighter",
  "eraser",
  "line",
  "rectangle",
  "ellipse",
  "arrow",
  "text",
  "pan",
]);
const BACKGROUND_SET = new Set<WhiteboardBackground>([
  "blank",
  "grid",
  "graph",
  "dots",
  "ruled",
  "axes",
  "planner",
]);

export function createWhiteboardId(prefix = "wb"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createViewport(overrides: Partial<WhiteboardViewport> = {}): WhiteboardViewport {
  return {
    x: Number.isFinite(overrides.x) ? (overrides.x as number) : DEFAULT_VIEWPORT.x,
    y: Number.isFinite(overrides.y) ? (overrides.y as number) : DEFAULT_VIEWPORT.y,
    zoom: clampZoom(overrides.zoom ?? DEFAULT_VIEWPORT.zoom),
  };
}

export function createEmptyDocument(
  background: WhiteboardBackground = DEFAULT_BACKGROUND,
  viewport: WhiteboardViewport = DEFAULT_VIEWPORT,
): WhiteboardDocument {
  return {
    version: WHITEBOARD_VERSION,
    strokes: [],
    background: BACKGROUND_SET.has(background) ? background : DEFAULT_BACKGROUND,
    viewport: createViewport(viewport),
  };
}

export function createBoard(
  title = "My whiteboard",
  document: WhiteboardDocument = createEmptyDocument(),
): WhiteboardBoard {
  const now = Date.now();
  return {
    id: createWhiteboardId("board"),
    title: normalizeBoardTitle(title),
    createdAt: now,
    updatedAt: now,
    strokeCount: document.strokes.length,
    document,
  };
}

export function createWhiteboardStore(): WhiteboardStore {
  const board = createBoard();
  return {
    version: WHITEBOARD_VERSION,
    boards: [board],
    activeBoardId: board.id,
  };
}

export function normalizeBoardTitle(title: string): string {
  const cleaned = title.replace(/\s+/g, " ").trim();
  return (cleaned || "Untitled whiteboard").slice(0, 80);
}

export function isDrawingTool(tool: WhiteboardTool): boolean {
  return tool === "pen" || tool === "highlighter";
}

export function isShapeTool(tool: WhiteboardTool): boolean {
  return tool === "line" || tool === "rectangle" || tool === "ellipse" || tool === "arrow";
}

export function toolLabel(tool: WhiteboardTool): string {
  switch (tool) {
    case "pen":
      return "Pen";
    case "highlighter":
      return "Highlighter";
    case "eraser":
      return "Eraser";
    case "line":
      return "Line";
    case "rectangle":
      return "Rectangle";
    case "ellipse":
      return "Ellipse";
    case "arrow":
      return "Arrow";
    case "text":
      return "Text";
    case "pan":
      return "Move";
    default:
      return "Tool";
  }
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(WHITEBOARD_MAX_ZOOM, Math.max(WHITEBOARD_MIN_ZOOM, zoom));
}

export function createStroke(
  tool: WhiteboardTool,
  color: string,
  width: number,
  points: WhiteboardPoint[],
  text?: string,
): WhiteboardStroke {
  return {
    id: createWhiteboardId("stroke"),
    tool,
    color,
    width: Math.max(0.5, Math.min(64, Number.isFinite(width) ? width : 3)),
    points: points.map(normalizePoint).filter((point) => point !== null) as WhiteboardPoint[],
    ...(text ? { text: text.slice(0, 600) } : {}),
    createdAt: Date.now(),
  };
}

export function normalizePoint(point: Partial<WhiteboardPoint> | null | undefined): WhiteboardPoint | null {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const pressure = Number.isFinite(point.pressure)
    ? Math.min(1, Math.max(0, point.pressure as number))
    : undefined;
  return {
    x: point.x as number,
    y: point.y as number,
    ...(pressure !== undefined ? { pressure } : {}),
  };
}

/** Keep a stroke light enough to persist without losing its shape. */
export function simplifyPoints(points: WhiteboardPoint[], minDistance = 1.2): WhiteboardPoint[] {
  if (points.length <= 2) return points.slice();
  const result: WhiteboardPoint[] = [points[0]];
  let last = points[0];
  for (let index = 1; index < points.length - 1; index += 1) {
    const point = points[index];
    if (Math.hypot(point.x - last.x, point.y - last.y) >= minDistance) {
      result.push(point);
      last = point;
    }
  }
  const finalPoint = points[points.length - 1];
  if (result[result.length - 1] !== finalPoint) result.push(finalPoint);
  return result.slice(0, WHITEBOARD_MAX_POINTS_PER_STROKE);
}

export function compactStroke(stroke: WhiteboardStroke): WhiteboardStroke {
  return {
    ...stroke,
    points: isDrawingTool(stroke.tool)
      ? simplifyPoints(stroke.points)
      : stroke.points.slice(0, 2),
  };
}

export function compactDocument(document: WhiteboardDocument): WhiteboardDocument {
  const strokes = document.strokes
    .slice(-WHITEBOARD_MAX_STROKES)
    .map(compactStroke);
  return {
    ...document,
    version: WHITEBOARD_VERSION,
    strokes,
    viewport: createViewport(document.viewport),
    background: BACKGROUND_SET.has(document.background) ? document.background : DEFAULT_BACKGROUND,
  };
}

export function strokeBounds(stroke: WhiteboardStroke): WhiteboardBounds | null {
  if (stroke.points.length === 0) return null;
  const padding = stroke.tool === "highlighter" ? stroke.width : stroke.width / 2;
  if (stroke.tool === "text") {
    const point = stroke.points[0];
    const fontSize = Math.max(14, stroke.width * 5);
    const textWidth = Math.max(40, (stroke.text?.length ?? 1) * fontSize * 0.56);
    // drawStroke paints text from point.y downwards with textBaseline "top".
    const lineHeight = fontSize * 1.28;
    const lines = Math.min(12, Math.max(1, (stroke.text || "").split("\n").length));
    return {
      minX: point.x - padding,
      minY: point.y - padding,
      maxX: point.x + textWidth + padding,
      maxY: point.y + lines * lineHeight + padding,
    };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of stroke.points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return {
    minX: minX - padding,
    minY: minY - padding,
    maxX: maxX + padding,
    maxY: maxY + padding,
  };
}

export function mergeBounds(a: WhiteboardBounds | null, b: WhiteboardBounds | null): WhiteboardBounds | null {
  if (!a) return b;
  if (!b) return a;
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

export function documentBounds(strokes: WhiteboardStroke[]): WhiteboardBounds | null {
  let bounds: WhiteboardBounds | null = null;
  for (const stroke of strokes) bounds = mergeBounds(bounds, strokeBounds(stroke));
  return bounds;
}

export function boundsWidth(bounds: WhiteboardBounds): number {
  return Math.max(1, bounds.maxX - bounds.minX);
}

export function boundsHeight(bounds: WhiteboardBounds): number {
  return Math.max(1, bounds.maxY - bounds.minY);
}

export function screenToWorld(point: { x: number; y: number }, viewport: WhiteboardViewport): WhiteboardPoint {
  return {
    x: (point.x - viewport.x) / viewport.zoom,
    y: (point.y - viewport.y) / viewport.zoom,
  };
}

export function worldToScreen(point: WhiteboardPoint, viewport: WhiteboardViewport): { x: number; y: number } {
  return {
    x: point.x * viewport.zoom + viewport.x,
    y: point.y * viewport.zoom + viewport.y,
  };
}

export function panViewport(viewport: WhiteboardViewport, dx: number, dy: number): WhiteboardViewport {
  return {
    ...viewport,
    x: viewport.x + dx,
    y: viewport.y + dy,
  };
}

/**
 * Zoom around a screen-space anchor, keeping the world point under that
 * anchor fixed. This is what makes pinch/scroll zoom feel attached to the
 * board instead of jumping toward the origin.
 */
export function zoomViewportAt(
  viewport: WhiteboardViewport,
  anchor: { x: number; y: number },
  nextZoom: number,
): WhiteboardViewport {
  const zoom = clampZoom(nextZoom);
  if (zoom === viewport.zoom) return viewport;
  const world = screenToWorld(anchor, viewport);
  return {
    zoom,
    x: anchor.x - world.x * zoom,
    y: anchor.y - world.y * zoom,
  };
}

export function fitViewport(
  bounds: WhiteboardBounds | null,
  width: number,
  height: number,
  padding = 48,
  minZoom: number = WHITEBOARD_MIN_ZOOM,
): WhiteboardViewport {
  if (!bounds || width <= 0 || height <= 0) {
    return { x: width / 2, y: height / 2, zoom: 1 };
  }
  const availableWidth = Math.max(1, width - padding * 2);
  const availableHeight = Math.max(1, height - padding * 2);
  const rawZoom = Math.min(availableWidth / boundsWidth(bounds), availableHeight / boundsHeight(bounds), 2);
  // Exports and AI snapshots must fit the whole working, so they pass a much
  // lower floor than the interactive viewport allows.
  const zoom = Math.min(WHITEBOARD_MAX_ZOOM, Math.max(minZoom, rawZoom));
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  return {
    zoom,
    x: width / 2 - centerX * zoom,
    y: height / 2 - centerY * zoom,
  };
}

export function visibleWorldBounds(
  viewport: WhiteboardViewport,
  width: number,
  height: number,
): WhiteboardBounds {
  const topLeft = screenToWorld({ x: 0, y: 0 }, viewport);
  const bottomRight = screenToWorld({ x: width, y: height }, viewport);
  return {
    minX: topLeft.x,
    minY: topLeft.y,
    maxX: bottomRight.x,
    maxY: bottomRight.y,
  };
}

export function distanceToSegment(
  point: { x: number; y: number },
  start: { x: number; y: number },
  end: { x: number; y: number },
): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (dx === 0 && dy === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = Math.max(
    0,
    Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy)),
  );
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

export function pointInBounds(point: { x: number; y: number }, bounds: WhiteboardBounds): boolean {
  return (
    point.x >= bounds.minX &&
    point.x <= bounds.maxX &&
    point.y >= bounds.minY &&
    point.y <= bounds.maxY
  );
}

export function strokeIntersectsPoint(
  stroke: WhiteboardStroke,
  point: { x: number; y: number },
  radius = 8,
): boolean {
  const bounds = strokeBounds(stroke);
  if (!bounds || !pointInBounds(point, {
    minX: bounds.minX - radius,
    minY: bounds.minY - radius,
    maxX: bounds.maxX + radius,
    maxY: bounds.maxY + radius,
  })) {
    return false;
  }
  if (stroke.tool === "text") return true;
  const hitRadius = Math.max(radius, stroke.width / 2 + 2);
  if (stroke.points.length === 1) {
    return Math.hypot(point.x - stroke.points[0].x, point.y - stroke.points[0].y) <= hitRadius;
  }
  if (isShapeTool(stroke.tool)) {
    const start = stroke.points[0];
    const end = stroke.points[stroke.points.length - 1];
    if (stroke.tool === "line" || stroke.tool === "arrow") {
      return distanceToSegment(point, start, end) <= hitRadius;
    }
    const minX = Math.min(start.x, end.x);
    const maxX = Math.max(start.x, end.x);
    const minY = Math.min(start.y, end.y);
    const maxY = Math.max(start.y, end.y);
    if (stroke.tool === "rectangle") {
      const edges: Array<[{ x: number; y: number }, { x: number; y: number }]> = [
        [{ x: minX, y: minY }, { x: maxX, y: minY }],
        [{ x: maxX, y: minY }, { x: maxX, y: maxY }],
        [{ x: maxX, y: maxY }, { x: minX, y: maxY }],
        [{ x: minX, y: maxY }, { x: minX, y: minY }],
      ];
      return edges.some(([a, b]) => distanceToSegment(point, a, b) <= hitRadius);
    }
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const radiusX = Math.max(1, (maxX - minX) / 2);
    const radiusY = Math.max(1, (maxY - minY) / 2);
    const normalized = Math.hypot((point.x - centerX) / radiusX, (point.y - centerY) / radiusY);
    return Math.abs(normalized - 1) <= Math.max(0.08, hitRadius / Math.min(radiusX, radiusY));
  }
  for (let index = 1; index < stroke.points.length; index += 1) {
    if (distanceToSegment(point, stroke.points[index - 1], stroke.points[index]) <= hitRadius) {
      return true;
    }
  }
  return false;
}

export function eraseStrokesAt(
  strokes: WhiteboardStroke[],
  point: { x: number; y: number },
  radius = 12,
): WhiteboardStroke[] {
  return strokes.filter((stroke) => !strokeIntersectsPoint(stroke, point, radius));
}

export function createHistory(document: WhiteboardDocument): WhiteboardHistory {
  return { past: [], present: document, future: [] };
}

export function commitHistory(
  history: WhiteboardHistory,
  next: WhiteboardDocument,
  limit = WHITEBOARD_HISTORY_LIMIT,
): WhiteboardHistory {
  if (next === history.present) return history;
  const past = [...history.past, history.present].slice(-Math.max(1, limit));
  return { past, present: next, future: [] };
}

export function undoHistory(history: WhiteboardHistory): WhiteboardHistory {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future].slice(0, WHITEBOARD_HISTORY_LIMIT),
  };
}

export function redoHistory(history: WhiteboardHistory): WhiteboardHistory {
  if (history.future.length === 0) return history;
  const next = history.future[0];
  return {
    past: [...history.past, history.present].slice(-WHITEBOARD_HISTORY_LIMIT),
    present: next,
    future: history.future.slice(1),
  };
}

export function replacePresent(
  history: WhiteboardHistory,
  next: WhiteboardDocument,
): WhiteboardHistory {
  return { ...history, present: next };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function sanitizeStroke(value: unknown): WhiteboardStroke | null {
  if (!isRecord(value)) return null;
  const tool = typeof value.tool === "string" && TOOL_SET.has(value.tool as WhiteboardTool)
    ? (value.tool as WhiteboardTool)
    : null;
  if (!tool) return null;
  const points = Array.isArray(value.points)
    ? (value.points.map((point) => normalizePoint(isRecord(point) ? point : null)).filter(Boolean) as WhiteboardPoint[])
    : [];
  if (points.length === 0) return null;
  const text = typeof value.text === "string" && value.text.trim() ? value.text.slice(0, 600) : undefined;
  if (tool === "text" && !text) return null;
  return {
    id: typeof value.id === "string" && value.id ? value.id : createWhiteboardId("stroke"),
    tool,
    color: typeof value.color === "string" && /^#[0-9a-f]{3,8}$/i.test(value.color) ? value.color : "#1f2937",
    width: Math.max(0.5, Math.min(64, finiteNumber(value.width, 3))),
    points: points.slice(0, WHITEBOARD_MAX_POINTS_PER_STROKE),
    ...(text ? { text } : {}),
    createdAt: finiteNumber(value.createdAt, Date.now()),
  };
}

export function sanitizeDocument(value: unknown): WhiteboardDocument {
  if (!isRecord(value)) return createEmptyDocument();
  const strokes = Array.isArray(value.strokes)
    ? (value.strokes.map(sanitizeStroke).filter(Boolean) as WhiteboardStroke[]).slice(-WHITEBOARD_MAX_STROKES)
    : [];
  const background = typeof value.background === "string" && BACKGROUND_SET.has(value.background as WhiteboardBackground)
    ? (value.background as WhiteboardBackground)
    : DEFAULT_BACKGROUND;
  const viewport = isRecord(value.viewport) ? value.viewport : {};
  return {
    version: WHITEBOARD_VERSION,
    strokes,
    background,
    viewport: createViewport({
      x: finiteNumber(viewport.x, 0),
      y: finiteNumber(viewport.y, 0),
      zoom: finiteNumber(viewport.zoom, 1),
    }),
  };
}

export function sanitizeBoard(value: unknown): WhiteboardBoard | null {
  if (!isRecord(value)) return null;
  const document = sanitizeDocument(value.document);
  const now = Date.now();
  return {
    id: typeof value.id === "string" && value.id ? value.id : createWhiteboardId("board"),
    title: normalizeBoardTitle(typeof value.title === "string" ? value.title : "My whiteboard"),
    createdAt: finiteNumber(value.createdAt, now),
    updatedAt: finiteNumber(value.updatedAt, now),
    strokeCount: document.strokes.length,
    document,
  };
}

export function sanitizeStore(value: unknown): WhiteboardStore {
  if (!isRecord(value)) return createWhiteboardStore();
  const boards = Array.isArray(value.boards)
    ? (value.boards.map(sanitizeBoard).filter(Boolean) as WhiteboardBoard[])
    : [];
  if (boards.length === 0) return createWhiteboardStore();
  const activeBoardId = typeof value.activeBoardId === "string" && boards.some((board) => board.id === value.activeBoardId)
    ? value.activeBoardId
    : boards[0].id;
  return { version: WHITEBOARD_VERSION, boards, activeBoardId };
}

export function serializeStore(store: WhiteboardStore): string {
  return JSON.stringify({
    version: WHITEBOARD_VERSION,
    activeBoardId: store.activeBoardId,
    boards: store.boards.map((board) => ({
      ...board,
      strokeCount: board.document.strokes.length,
      document: compactDocument(board.document),
    })),
  });
}

export function parseStore(raw: string | null | undefined): WhiteboardStore {
  if (!raw) return createWhiteboardStore();
  try {
    return sanitizeStore(JSON.parse(raw));
  } catch {
    return createWhiteboardStore();
  }
}

export function withBoardDocument(
  board: WhiteboardBoard,
  document: WhiteboardDocument,
): WhiteboardBoard {
  return {
    ...board,
    document,
    strokeCount: document.strokes.length,
    updatedAt: Date.now(),
  };
}

export function replaceBoardInStore(
  store: WhiteboardStore,
  boardId: string,
  document: WhiteboardDocument,
): WhiteboardStore {
  return {
    ...store,
    boards: store.boards.map((board) => (
      board.id === boardId ? withBoardDocument(board, document) : board
    )),
  };
}
