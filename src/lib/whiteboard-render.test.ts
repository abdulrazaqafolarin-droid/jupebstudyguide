import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createEmptyDocument,
  createStroke,
  type WhiteboardDocument,
  type WhiteboardStroke,
} from "./whiteboard";
import {
  downloadDocumentSnapshot,
  paintBackground,
  paintDocument,
  paintInk,
  renderDocumentSnapshot,
} from "./whiteboard-render";

interface Calls {
  name: string;
  args: unknown[];
}

const CONTEXT_METHODS = [
  "setTransform",
  "clearRect",
  "save",
  "restore",
  "translate",
  "scale",
  "beginPath",
  "moveTo",
  "lineTo",
  "stroke",
  "fill",
  "arc",
  "ellipse",
  "rect",
  "fillRect",
  "fillText",
] as const;

function createMockContext() {
  const calls: Calls[] = [];
  const ctx: Record<string, unknown> = { calls };
  for (const method of CONTEXT_METHODS) {
    ctx[method] = (...args: unknown[]) => {
      calls.push({ name: method, args });
    };
  }
  return ctx as unknown as CanvasRenderingContext2D & { calls: Calls[] };
}

function penStroke(overrides: Partial<WhiteboardStroke> = {}): WhiteboardStroke {
  const base = createStroke("pen", "#123456", 3, [
    { x: 10, y: 10, pressure: 0.5 },
    { x: 40, y: 30, pressure: 0.6 },
    { x: 60, y: 20 },
  ]);
  return { ...base, ...overrides };
}

function doc(strokes: WhiteboardStroke[], overrides: Partial<WhiteboardDocument> = {}): WhiteboardDocument {
  return { ...createEmptyDocument(), strokes, ...overrides };
}

function callNames(ctx: { calls: Calls[] }) {
  return ctx.calls.map((call) => call.name);
}

describe("whiteboard rendering", () => {
  let ctx: ReturnType<typeof createMockContext>;
  const canvases: HTMLCanvasElement[] = [];
  const lastCanvas = () => canvases[canvases.length - 1] ?? null;

  beforeEach(() => {
    ctx = createMockContext();
    canvases.length = 0;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      canvases.push(this);
      return ctx as unknown as CanvasRenderingContext2D;
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(
      ((format?: string) => `data:${format ?? "image/png"};stub`) as never,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sizes the backing canvas for the device pixel ratio and clears it", () => {
    const canvas = document.createElement("canvas");
    paintDocument(canvas, {
      width: 100,
      height: 50,
      viewport: { x: 0, y: 0, zoom: 1 },
      background: "blank",
      strokes: [],
      devicePixelRatio: 2,
    });

    expect(canvas.width).toBe(200);
    expect(canvas.height).toBe(100);
    expect(ctx.calls[0]).toEqual({ name: "setTransform", args: [2, 0, 0, 2, 0, 0] });
    expect(ctx.calls[1]).toEqual({ name: "clearRect", args: [0, 0, 100, 50] });
    // Blank paper still receives a base fill so transparent exports stay legible.
    expect(callNames(ctx)).toContain("fillRect");
  });

  it("paints paper and ink into separate cache layers", () => {
    const paper = document.createElement("canvas");
    expect(paintBackground(paper, {
      width: 200,
      height: 120,
      viewport: { x: 0, y: 0, zoom: 1 },
      background: "grid",
      devicePixelRatio: 1,
    })).toBe(true);
    expect(callNames(ctx)).toContain("fillRect");
    expect(callNames(ctx)).toContain("stroke");

    ctx.calls.length = 0;
    const ink = document.createElement("canvas");
    expect(paintInk(ink, {
      width: 200,
      height: 120,
      viewport: { x: 0, y: 0, zoom: 1 },
      background: "grid",
      strokes: [penStroke()],
      devicePixelRatio: 1,
    })).toBe(true);
    expect(callNames(ctx)).toContain("clearRect");
    expect(callNames(ctx)).toContain("stroke");
    // The ink layer stays transparent; the cached paper shows through.
    expect(ctx.calls.filter((call) => call.name === "fillRect")).toHaveLength(0);
  });

  it("paints a Cartesian axes template with labels and ticks", () => {
    const canvas = document.createElement("canvas");
    expect(paintBackground(canvas, {
      width: 400,
      height: 300,
      viewport: { x: 200, y: 150, zoom: 1 },
      background: "axes",
      devicePixelRatio: 1,
    })).toBe(true);

    const names = callNames(ctx);
    expect(names).toContain("stroke");
    expect(names).toContain("fillText");
    const labels = ctx.calls
      .filter((call) => call.name === "fillText")
      .map((call) => call.args[0]);
    expect(labels).toContain("x");
    expect(labels).toContain("y");
  });

  it("paints a finite weekly planner page with day rows", () => {
    const canvas = document.createElement("canvas");
    expect(paintBackground(canvas, {
      width: 500,
      height: 400,
      viewport: { x: 250, y: 200, zoom: 0.55 },
      background: "planner",
      devicePixelRatio: 1,
    })).toBe(true);

    const names = callNames(ctx);
    expect(names).toContain("rect");
    expect(names).toContain("fillText");
    const labels = ctx.calls
      .filter((call) => call.name === "fillText")
      .map((call) => call.args[0]);
    expect(labels).toContain("WEEKLY PLAN");
    expect(labels).toContain("Mon");
    expect(labels).toContain("Sun");
  });

  it("paints the background, every committed stroke, then the draft", () => {
    const canvas = document.createElement("canvas");
    paintDocument(canvas, {
      width: 320,
      height: 200,
      viewport: { x: 12, y: 8, zoom: 1.5 },
      background: "grid",
      strokes: [penStroke(), penStroke({ tool: "line", points: [{ x: 0, y: 0 }, { x: 100, y: 100 }] })],
      draft: penStroke({ tool: "rectangle", points: [{ x: 5, y: 5 }, { x: 80, y: 60 }] }),
      devicePixelRatio: 1,
    });

    const names = callNames(ctx);
    expect(names).toContain("stroke");
    expect(names).toContain("rect");
    // Viewport pan/zoom is applied for the ink layer.
    const translates = ctx.calls.filter((call) => call.name === "translate");
    expect(translates[0].args).toEqual([12, 8]);
    expect(ctx.calls.filter((call) => call.name === "scale")[0].args).toEqual([1.5, 1.5]);
    // Background was painted before the ink layer was saved/translated.
    expect(names.indexOf("fillRect")).toBeLessThan(names.indexOf("translate"));
  });

  it("fits a wide working area inside the snapshot limits instead of using raw ink size", () => {
    const longStroke = penStroke({ points: [{ x: 0, y: 0 }, { x: 2000, y: 1500 }] });
    const dataUrl = renderDocumentSnapshot(doc([longStroke]), {
      maxWidth: 400,
      maxHeight: 300,
      padding: 56,
      scale: 2,
    });

    expect(dataUrl).toBe("data:image/jpeg;stub");
    expect(lastCanvas()).not.toBeNull();
    // Backing store is the fitted size (times scale), never the 2000px ink spread.
    expect(lastCanvas()!.width).toBeGreaterThan(640);
    expect(lastCanvas()!.width).toBeLessThanOrEqual(400 * 2);
    expect(lastCanvas()!.height).toBeGreaterThan(480);
    expect(lastCanvas()!.height).toBeLessThanOrEqual(300 * 2);
    expect(HTMLCanvasElement.prototype.toDataURL).toHaveBeenCalledWith("image/jpeg", 0.74);
    // The working area needs ~0.125 zoom; the snapshot must not clamp to the
    // interactive 0.25 floor or the right/bottom of the ink is cropped.
    const scales = ctx.calls
      .filter((call) => call.name === "scale")
      .map((call) => Number(call.args[0]))
      .filter((value) => value < 1);
    expect(scales.some((value) => value < 0.25 && value > 0.05)).toBe(true);
  });

  it("uses the full canvas budget for a board with no ink yet", () => {
    renderDocumentSnapshot(doc([]));

    expect(lastCanvas()?.width).toBe(1280);
    expect(lastCanvas()?.height).toBe(960);
  });

  it("uses PNG and full quality for saved exports", () => {
    const result = renderDocumentSnapshot(doc([penStroke()]), {
      format: "image/png",
      quality: 1,
      maxWidth: 480,
      maxHeight: 360,
      scale: 2,
    });

    expect(result).toBe("data:image/png;stub");
    expect(HTMLCanvasElement.prototype.toDataURL).toHaveBeenCalledWith("image/png", 1);
  });

  it("attaches a download link with a normalised png filename", () => {
    const click = vi.fn();
    const originalClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = click;
    const append = vi.spyOn(document.body, "appendChild");

    try {
      downloadDocumentSnapshot(doc([penStroke()]), "lesson-notes");
      expect((append.mock.calls[0][0] as HTMLAnchorElement).download).toBe("lesson-notes.png");

      downloadDocumentSnapshot(doc([penStroke()]), "already.png");
      expect((append.mock.calls[1][0] as HTMLAnchorElement).download).toBe("already.png");

      expect(click).toHaveBeenCalledTimes(2);
      // The helper removes its temporary anchor after clicking.
      expect(window.document.querySelectorAll("a[download]")).toHaveLength(0);
    } finally {
      HTMLAnchorElement.prototype.click = originalClick;
    }
  });

  it("returns null when the canvas cannot provide a 2D context", () => {
    vi.restoreAllMocks();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    expect(renderDocumentSnapshot(doc([penStroke()]))).toBeNull();
  });
});
