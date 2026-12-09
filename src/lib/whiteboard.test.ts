import { describe, expect, it } from "vitest";
import {
  WHITEBOARD_MAX_STROKES,
  clampZoom,
  commitHistory,
  compactDocument,
  createEmptyDocument,
  createHistory,
  createStroke,
  createWhiteboardStore,
  documentBounds,
  eraseStrokesAt,
  fitViewport,
  parseStore,
  redoHistory,
  screenToWorld,
  serializeStore,
  simplifyPoints,
  strokeBounds,
  strokeIntersectsPoint,
  undoHistory,
  visibleWorldBounds,
  zoomViewportAt,
} from "./whiteboard";

const point = (x: number, y: number, pressure?: number) => ({ x, y, ...(pressure === undefined ? {} : { pressure }) });

describe("whiteboard strokes", () => {
  it("creates a stroke with bounded width and normalized points", () => {
    const stroke = createStroke("pen", "#123456", 999, [point(10, 20), point(30, 40, 2)]);
    expect(stroke.width).toBe(64);
    expect(stroke.points).toHaveLength(2);
    expect(stroke.points[1].pressure).toBe(1);
    expect(stroke.id).toMatch(/^stroke_/);
  });

  it("rejects malformed points instead of persisting NaN geometry", () => {
    const stroke = createStroke("pen", "#123456", 3, [
      point(1, 2),
      { x: Number.NaN, y: 4 },
      { x: 5, y: Number.POSITIVE_INFINITY },
    ] as never);
    expect(stroke.points).toEqual([point(1, 2)]);
  });

  it("simplifies dense freehand input while keeping the endpoints", () => {
    const points = [point(0, 0), point(0.1, 0.1), point(0.2, 0.2), point(10, 10)];
    const simplified = simplifyPoints(points, 1);
    expect(simplified[0]).toEqual(point(0, 0));
    expect(simplified[simplified.length - 1]).toEqual(point(10, 10));
    expect(simplified.length).toBeLessThan(points.length);
  });

  it("computes bounds for freehand, shapes and text", () => {
    const pen = createStroke("pen", "#000000", 4, [point(10, 10), point(30, 50)]);
    expect(strokeBounds(pen)).toMatchObject({ minX: 8, minY: 8, maxX: 32, maxY: 52 });

    const text = createStroke("text", "#000000", 4, [point(100, 100)], "Hello");
    const textBounds = strokeBounds(text);
    expect(textBounds).not.toBeNull();
    expect(textBounds!.maxX).toBeGreaterThan(100);
    // Text is painted below its anchor (textBaseline "top"), so the box must
    // extend downwards, not sit above the ink.
    expect(textBounds!.minY).toBeLessThanOrEqual(100);
    expect(textBounds!.maxY).toBeGreaterThan(100 + 14);

    const multiline = createStroke("text", "#000000", 4, [point(100, 100)], "one\ntwo\nthree");
    expect(strokeBounds(multiline)!.maxY).toBeGreaterThan(textBounds!.maxY);

    expect(documentBounds([pen, text])).toMatchObject({ minX: 8, minY: expect.any(Number) });
  });

  it("hit-tests freehand lines, shape edges and text", () => {
    const pen = createStroke("pen", "#000000", 4, [point(0, 0), point(100, 0)]);
    expect(strokeIntersectsPoint(pen, point(50, 2), 4)).toBe(true);
    expect(strokeIntersectsPoint(pen, point(50, 40), 4)).toBe(false);

    const rect = createStroke("rectangle", "#000000", 3, [point(0, 0), point(100, 100)]);
    expect(strokeIntersectsPoint(rect, point(50, 0), 3)).toBe(true);
    expect(strokeIntersectsPoint(rect, point(50, 50), 3)).toBe(false);

    const text = createStroke("text", "#000000", 4, [point(20, 20)], "Note");
    // Text is painted from its anchor downwards.
    expect(strokeIntersectsPoint(text, point(30, 30), 2)).toBe(true);
    expect(strokeIntersectsPoint(text, point(30, 5), 2)).toBe(false);
  });

  it("erases every stroke touched by the eraser without touching neighbours", () => {
    const left = createStroke("pen", "#000000", 4, [point(0, 0), point(10, 0)]);
    const right = createStroke("pen", "#000000", 4, [point(200, 0), point(210, 0)]);
    const remaining = eraseStrokesAt([left, right], point(5, 0), 8);
    expect(remaining.map((stroke) => stroke.id)).toEqual([right.id]);
  });

  it("compacts old strokes and enforces the persistence cap", () => {
    const strokes = Array.from({ length: WHITEBOARD_MAX_STROKES + 5 }, (_, index) =>
      createStroke("pen", "#000000", 2, [point(index, index), point(index + 1, index + 1)]),
    );
    const document = { ...createEmptyDocument(), strokes };
    const compacted = compactDocument(document);
    expect(compacted.strokes).toHaveLength(WHITEBOARD_MAX_STROKES);
    expect(compacted.strokes[0].points[0].x).toBe(5);
  });
});

describe("whiteboard history", () => {
  it("undoes and redoes document snapshots", () => {
    const first = createEmptyDocument();
    const second = { ...first, strokes: [createStroke("pen", "#000000", 2, [point(0, 0)])] };
    const third = { ...second, strokes: [...second.strokes, createStroke("pen", "#000000", 2, [point(9, 9)])] };

    let history = createHistory(first);
    history = commitHistory(history, second);
    history = commitHistory(history, third);
    expect(history.present).toBe(third);

    history = undoHistory(history);
    expect(history.present).toBe(second);
    history = undoHistory(history);
    expect(history.present).toBe(first);
    history = undoHistory(history);
    expect(history.present).toBe(first);

    history = redoHistory(history);
    expect(history.present).toBe(second);
    history = redoHistory(history);
    expect(history.present).toBe(third);
    history = redoHistory(history);
    expect(history.present).toBe(third);
  });

  it("clears the redo branch after a new edit", () => {
    const first = createEmptyDocument();
    const second = { ...first, background: "dots" as const };
    let history = commitHistory(createHistory(first), second);
    history = undoHistory(history);
    expect(history.future).toHaveLength(1);
    history = commitHistory(history, { ...first, background: "ruled" as const });
    expect(history.future).toHaveLength(0);
  });
});

describe("whiteboard viewport", () => {
  it("keeps the world point under the zoom anchor fixed", () => {
    const viewport = { x: 20, y: 10, zoom: 1 };
    const anchor = { x: 120, y: 90 };
    const before = screenToWorld(anchor, viewport);
    const zoomed = zoomViewportAt(viewport, anchor, 2);
    const after = screenToWorld(anchor, zoomed);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    expect(zoomed.zoom).toBe(2);
  });

  it("clamps zoom to the supported range", () => {
    expect(clampZoom(0.01)).toBe(0.25);
    expect(clampZoom(99)).toBe(4);
    expect(clampZoom(Number.NaN)).toBe(1);
  });

  it("fits document bounds inside the viewport", () => {
    const bounds = { minX: -100, minY: -50, maxX: 100, maxY: 50 };
    const viewport = fitViewport(bounds, 400, 300, 20);
    expect(viewport.zoom).toBeGreaterThan(0);
    const topLeft = screenToWorld({ x: 20, y: 20 }, viewport);
    const bottomRight = screenToWorld({ x: 380, y: 280 }, viewport);
    expect(topLeft.x).toBeLessThanOrEqual(bounds.minX + 0.001);
    expect(bottomRight.x).toBeGreaterThanOrEqual(bounds.maxX - 0.001);
  });

  it("reports the visible world rectangle", () => {
    const visible = visibleWorldBounds({ x: 100, y: 50, zoom: 2 }, 400, 300);
    expect(visible).toEqual({ minX: -50, minY: -25, maxX: 150, maxY: 125 });
  });
});

describe("whiteboard persistence", () => {
  it("round-trips a store and keeps the active board", () => {
    const store = createWhiteboardStore();
    const document = {
      ...store.boards[0].document,
      strokes: [createStroke("pen", "#000000", 3, [point(1, 2), point(3, 4)])],
    };
    store.boards[0].document = document;
    const parsed = parseStore(serializeStore(store));
    expect(parsed.version).toBe(1);
    expect(parsed.activeBoardId).toBe(store.activeBoardId);
    expect(parsed.boards[0].document.strokes).toHaveLength(1);
    expect(parsed.boards[0].strokeCount).toBe(1);
  });

  it("recovers from corrupt storage with a usable default board", () => {
    expect(parseStore("{not json").boards).toHaveLength(1);
    expect(parseStore(JSON.stringify({ boards: [] })).boards).toHaveLength(1);
    expect(parseStore(null).activeBoardId).toBeTruthy();
  });

  it("accepts the axes and planner template backgrounds", () => {
    for (const background of ["axes", "planner"] as const) {
      const parsed = parseStore(JSON.stringify({
        boards: [{
          id: `board-${background}`,
          document: { background, viewport: { x: 0, y: 0, zoom: 1 }, strokes: [] },
        }],
      }));
      expect(parsed.boards[0].document.background).toBe(background);
    }
  });

  it("repairs unsafe persisted values", () => {
    const parsed = parseStore(JSON.stringify({
      boards: [{
        id: "board-1",
        title: "  Physics   work  ",
        document: {
          background: "hologram",
          viewport: { x: "nope", y: 4, zoom: 100 },
          strokes: [
            { tool: "pen", color: "not-a-colour", width: 999, points: [{ x: 1, y: 2 }] },
            { tool: "text", color: "#000000", width: 3, points: [{ x: 5, y: 5 }] },
          ],
        },
      }],
    }));
    const board = parsed.boards[0];
    expect(board.title).toBe("Physics work");
    expect(board.document.background).toBe("grid");
    expect(board.document.viewport.zoom).toBe(4);
    expect(board.document.strokes).toHaveLength(1);
    expect(board.document.strokes[0].width).toBe(64);
  });
});
