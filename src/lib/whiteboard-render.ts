import {
  boundsHeight,
  boundsWidth,
  documentBounds,
  fitViewport,
  isShapeTool,
  type WhiteboardBackground,
  type WhiteboardDocument,
  type WhiteboardPoint,
  type WhiteboardStroke,
  type WhiteboardViewport,
  visibleWorldBounds,
} from "./whiteboard";

export const WHITEBOARD_PAPER = "#fbf8f1";
export const WHITEBOARD_GRID = "#d8d0c0";
export const WHITEBOARD_INK = "#1f2937";

const TEXT_FONT = "'Space Grotesk', 'Segoe UI', system-ui, sans-serif";

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  from: WhiteboardPoint,
  to: WhiteboardPoint,
  width: number,
) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const headLength = Math.max(9, width * 3.2);
  const spread = Math.PI / 7;
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(
    to.x - headLength * Math.cos(angle - spread),
    to.y - headLength * Math.sin(angle - spread),
  );
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(
    to.x - headLength * Math.cos(angle + spread),
    to.y - headLength * Math.sin(angle + spread),
  );
  ctx.stroke();
}

export function drawStroke(ctx: CanvasRenderingContext2D, stroke: WhiteboardStroke): void {
  if (stroke.points.length === 0) return;
  ctx.save();
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalAlpha = stroke.tool === "highlighter" ? 0.3 : 1;
  ctx.lineWidth = Math.max(0.75, stroke.width);

  if (stroke.tool === "highlighter") {
    ctx.lineWidth = Math.max(8, stroke.width * 2.4);
  }

  if (stroke.tool === "text") {
    const point = stroke.points[0];
    const fontSize = Math.max(14, stroke.width * 5);
    ctx.font = `600 ${fontSize}px ${TEXT_FONT}`;
    ctx.textBaseline = "top";
    const lines = (stroke.text || "").split("\n").slice(0, 12);
    lines.forEach((line, index) => {
      ctx.fillText(line, point.x, point.y + index * fontSize * 1.28);
    });
    ctx.restore();
    return;
  }

  if (isShapeTool(stroke.tool)) {
    const start = stroke.points[0];
    const end = stroke.points[stroke.points.length - 1];
    if (stroke.tool === "line" || stroke.tool === "arrow") {
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
      if (stroke.tool === "arrow") drawArrowHead(ctx, start, end, stroke.width);
    } else if (stroke.tool === "rectangle") {
      ctx.beginPath();
      ctx.rect(start.x, start.y, end.x - start.x, end.y - start.y);
      ctx.stroke();
    } else {
      const centerX = (start.x + end.x) / 2;
      const centerY = (start.y + end.y) / 2;
      const radiusX = Math.abs(end.x - start.x) / 2;
      const radiusY = Math.abs(end.y - start.y) / 2;
      ctx.beginPath();
      ctx.ellipse(centerX, centerY, Math.max(0.5, radiusX), Math.max(0.5, radiusY), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // Freehand ink. When a device reports pressure, vary the segment width so
  // the line breathes like a real pen instead of a constant-width pipe.
  if (stroke.points.length === 1) {
    const point = stroke.points[0];
    ctx.beginPath();
    ctx.arc(point.x, point.y, Math.max(0.75, stroke.width / 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  const hasPressure = stroke.points.some((point) => typeof point.pressure === "number");
  if (!hasPressure) {
    ctx.beginPath();
    ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
    for (let index = 1; index < stroke.points.length; index += 1) {
      const point = stroke.points[index];
      ctx.lineTo(point.x, point.y);
    }
    ctx.stroke();
    ctx.restore();
    return;
  }

  for (let index = 1; index < stroke.points.length; index += 1) {
    const previous = stroke.points[index - 1];
    const current = stroke.points[index];
    const pressure = current.pressure ?? previous.pressure ?? 0.5;
    ctx.beginPath();
    ctx.lineWidth = Math.max(0.75, stroke.width * (0.55 + pressure * 0.9));
    ctx.moveTo(previous.x, previous.y);
    ctx.lineTo(current.x, current.y);
    ctx.stroke();
  }
  ctx.restore();
}

const AXIS_INK = "#8b7f6c";
const PLANNER_PAPER = "#fffdf8";
const PLANNER_LINE = "#c9c0ae";
const PLANNER_TEXT = "#746957";
const PLANNER_WIDTH = 960;
const PLANNER_HEIGHT = 1280;
const PLANNER_HEADER = 112;
const PLANNER_LABEL = 132;
const PLANNER_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * Cartesian paper: a faint lattice with a real origin, axes, ticks and labels.
 * The axes live at world 0,0 so they pan and zoom with the student's working.
 */
function drawAxes(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  viewport: WhiteboardViewport,
  visible: ReturnType<typeof visibleWorldBounds>,
  step: number,
): void {
  ctx.save();
  ctx.strokeStyle = WHITEBOARD_GRID;
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.2;

  const firstX = Math.floor(visible.minX / step) * step;
  const firstY = Math.floor(visible.minY / step) * step;
  for (let x = firstX; x <= visible.maxX; x += step) {
    const screenX = x * viewport.zoom + viewport.x;
    ctx.beginPath();
    ctx.moveTo(screenX, 0);
    ctx.lineTo(screenX, height);
    ctx.stroke();
  }
  for (let y = firstY; y <= visible.maxY; y += step) {
    const screenY = y * viewport.zoom + viewport.y;
    ctx.beginPath();
    ctx.moveTo(0, screenY);
    ctx.lineTo(width, screenY);
    ctx.stroke();
  }

  const originX = viewport.x;
  const originY = viewport.y;
  const xAxisVisible = originY >= 0 && originY <= height;
  const yAxisVisible = originX >= 0 && originX <= width;

  ctx.globalAlpha = 0.72;
  ctx.strokeStyle = AXIS_INK;
  ctx.lineWidth = 1.5;
  if (xAxisVisible) {
    ctx.beginPath();
    ctx.moveTo(0, originY);
    ctx.lineTo(width, originY);
    ctx.stroke();
  }
  if (yAxisVisible) {
    ctx.beginPath();
    ctx.moveTo(originX, 0);
    ctx.lineTo(originX, height);
    ctx.stroke();
  }

  // Ticks every five minor squares, kept readable at any zoom.
  let tickStep = step * 5;
  while (tickStep * viewport.zoom < 24) tickStep *= 2;
  ctx.lineWidth = 1;
  if (xAxisVisible) {
    const firstTick = Math.ceil(visible.minX / tickStep) * tickStep;
    for (let x = firstTick; x <= visible.maxX; x += tickStep) {
      const screenX = x * viewport.zoom + viewport.x;
      ctx.beginPath();
      ctx.moveTo(screenX, originY - 4);
      ctx.lineTo(screenX, originY + 4);
      ctx.stroke();
    }
  }
  if (yAxisVisible) {
    const firstTick = Math.ceil(visible.minY / tickStep) * tickStep;
    for (let y = firstTick; y <= visible.maxY; y += tickStep) {
      const screenY = y * viewport.zoom + viewport.y;
      ctx.beginPath();
      ctx.moveTo(originX - 4, screenY);
      ctx.lineTo(originX + 4, screenY);
      ctx.stroke();
    }
  }

  ctx.globalAlpha = 0.85;
  ctx.fillStyle = AXIS_INK;
  ctx.font = "600 13px 'Space Grotesk', 'Segoe UI', system-ui, sans-serif";
  ctx.textBaseline = "middle";
  if (xAxisVisible) ctx.fillText("x", width - 18, originY - 10);
  if (yAxisVisible) ctx.fillText("y", originX + 10, 14);
  ctx.restore();
}

/**
 * A centred weekly planner page. Unlike the repeating lattice papers, this is
 * a finite page with a header, day labels and writing rows, so a student can
 * plan a week without drawing every divider by hand.
 */
function drawPlanner(
  ctx: CanvasRenderingContext2D,
  viewport: WhiteboardViewport,
): void {
  const left = -PLANNER_WIDTH / 2;
  const top = -PLANNER_HEIGHT / 2;
  const rowHeight = (PLANNER_HEIGHT - PLANNER_HEADER) / PLANNER_DAYS.length;

  ctx.save();
  ctx.translate(viewport.x, viewport.y);
  ctx.scale(viewport.zoom, viewport.zoom);

  const hairline = Math.max(0.5, 1 / viewport.zoom);
  ctx.fillStyle = PLANNER_PAPER;
  ctx.fillRect(left, top, PLANNER_WIDTH, PLANNER_HEIGHT);
  ctx.fillStyle = "#f1ecdf";
  ctx.fillRect(left, top, PLANNER_WIDTH, PLANNER_HEADER);

  ctx.strokeStyle = PLANNER_LINE;
  ctx.lineWidth = hairline;
  ctx.beginPath();
  ctx.rect(left, top, PLANNER_WIDTH, PLANNER_HEIGHT);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(left, top + PLANNER_HEADER);
  ctx.lineTo(left + PLANNER_WIDTH, top + PLANNER_HEADER);
  ctx.stroke();

  const rowsTop = top + PLANNER_HEADER;
  ctx.beginPath();
  ctx.moveTo(left + PLANNER_LABEL, rowsTop);
  ctx.lineTo(left + PLANNER_LABEL, top + PLANNER_HEIGHT);
  ctx.stroke();
  for (let index = 1; index < PLANNER_DAYS.length; index += 1) {
    const y = rowsTop + rowHeight * index;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(left + PLANNER_WIDTH, y);
    ctx.stroke();
  }

  ctx.fillStyle = PLANNER_TEXT;
  ctx.textBaseline = "middle";
  ctx.font = "700 18px 'Space Grotesk', 'Segoe UI', system-ui, sans-serif";
  ctx.fillText("WEEKLY PLAN", left + 24, top + 42);
  ctx.font = "500 11px 'Space Grotesk', 'Segoe UI', system-ui, sans-serif";
  ctx.fillText("Focus · Tasks · Notes", left + 24, top + 66);

  ctx.font = "600 13px 'Space Grotesk', 'Segoe UI', system-ui, sans-serif";
  PLANNER_DAYS.forEach((day, index) => {
    ctx.fillText(day, left + 18, rowsTop + rowHeight * index + rowHeight / 2);
  });
  ctx.restore();
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  background: WhiteboardBackground,
  viewport: WhiteboardViewport,
): void {
  ctx.save();
  ctx.fillStyle = WHITEBOARD_PAPER;
  ctx.fillRect(0, 0, width, height);

  if (background === "blank") {
    ctx.restore();
    return;
  }

  const visible = visibleWorldBounds(viewport, width, height);
  const zoom = viewport.zoom;
  let step = 32;
  while (step * zoom < 14) step *= 2;
  while (step * zoom > 96) step /= 2;

  if (background === "axes") {
    drawAxes(ctx, width, height, viewport, visible, step);
    ctx.restore();
    return;
  }

  if (background === "planner") {
    drawPlanner(ctx, viewport);
    ctx.restore();
    return;
  }

  ctx.strokeStyle = WHITEBOARD_GRID;
  ctx.fillStyle = WHITEBOARD_GRID;
  ctx.globalAlpha = background === "dots" ? 0.75 : 0.42;
  ctx.lineWidth = 1;

  if (background === "ruled") {
    const startY = Math.floor(visible.minY / 40) * 40;
    for (let y = startY; y <= visible.maxY; y += 40) {
      const screenY = y * zoom + viewport.y;
      ctx.beginPath();
      ctx.moveTo(0, screenY);
      ctx.lineTo(width, screenY);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // Graph paper uses a light minor lattice with a heavier line every five
  // squares, which gives science students something to scale a sketch against
  // without the grid competing with the ink.
  if (background === "graph") {
    const drawSpacing = (spacing: number, alpha: number) => {
      ctx.globalAlpha = alpha;
      const firstX = Math.floor(visible.minX / spacing) * spacing;
      const firstY = Math.floor(visible.minY / spacing) * spacing;
      for (let x = firstX; x <= visible.maxX; x += spacing) {
        const screenX = x * zoom + viewport.x;
        ctx.beginPath();
        ctx.moveTo(screenX, 0);
        ctx.lineTo(screenX, height);
        ctx.stroke();
      }
      for (let y = firstY; y <= visible.maxY; y += spacing) {
        const screenY = y * zoom + viewport.y;
        ctx.beginPath();
        ctx.moveTo(0, screenY);
        ctx.lineTo(width, screenY);
        ctx.stroke();
      }
    };
    drawSpacing(step, 0.2);
    drawSpacing(step * 5, 0.48);
    ctx.restore();
    return;
  }

  const startX = Math.floor(visible.minX / step) * step;
  const startY = Math.floor(visible.minY / step) * step;

  if (background === "dots") {
    for (let x = startX; x <= visible.maxX; x += step) {
      const screenX = x * zoom + viewport.x;
      for (let y = startY; y <= visible.maxY; y += step) {
        const screenY = y * zoom + viewport.y;
        ctx.beginPath();
        ctx.arc(screenX, screenY, 1.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
    return;
  }

  for (let x = startX; x <= visible.maxX; x += step) {
    const screenX = x * zoom + viewport.x;
    ctx.beginPath();
    ctx.moveTo(screenX, 0);
    ctx.lineTo(screenX, height);
    ctx.stroke();
  }
  for (let y = startY; y <= visible.maxY; y += step) {
    const screenY = y * zoom + viewport.y;
    ctx.beginPath();
    ctx.moveTo(0, screenY);
    ctx.lineTo(width, screenY);
    ctx.stroke();
  }
  ctx.restore();
}

export interface DrawDocumentOptions {
  width: number;
  height: number;
  viewport: WhiteboardViewport;
  background: WhiteboardBackground;
  strokes: WhiteboardStroke[];
  draft?: WhiteboardStroke | null;
  devicePixelRatio?: number;
}

function resolveDevicePixelRatio(devicePixelRatio?: number): number {
  return Math.max(1, devicePixelRatio ?? (typeof window !== "undefined" ? window.devicePixelRatio : 1));
}

/**
 * Resize the canvas backing store and return a context scaled to CSS pixels.
 * Shared by the visible canvas and the offscreen background/ink cache layers.
 */
export function prepareCanvas(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  devicePixelRatio?: number,
): CanvasRenderingContext2D | null {
  const dpr = resolveDevicePixelRatio(devicePixelRatio);
  const backingWidth = Math.max(1, Math.round(width * dpr));
  const backingHeight = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== backingWidth) canvas.width = backingWidth;
  if (canvas.height !== backingHeight) canvas.height = backingHeight;

  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

/** Paint only the paper and its grid, for a cache layer that survives ink changes. */
export function paintBackground(
  canvas: HTMLCanvasElement,
  options: Omit<DrawDocumentOptions, "strokes" | "draft">,
): boolean {
  const ctx = prepareCanvas(canvas, options.width, options.height, options.devicePixelRatio);
  if (!ctx) return false;
  ctx.clearRect(0, 0, options.width, options.height);
  drawBackground(ctx, options.width, options.height, options.background, options.viewport);
  return true;
}

/** Paint only strokes on a transparent layer, optionally including the live draft. */
export function paintInk(
  canvas: HTMLCanvasElement,
  options: DrawDocumentOptions,
): boolean {
  const ctx = prepareCanvas(canvas, options.width, options.height, options.devicePixelRatio);
  if (!ctx) return false;
  ctx.clearRect(0, 0, options.width, options.height);
  ctx.save();
  ctx.translate(options.viewport.x, options.viewport.y);
  ctx.scale(options.viewport.zoom, options.viewport.zoom);
  for (const stroke of options.strokes) drawStroke(ctx, stroke);
  if (options.draft) drawStroke(ctx, options.draft);
  ctx.restore();
  return true;
}

export function paintDocument(
  canvas: HTMLCanvasElement,
  options: DrawDocumentOptions,
): void {
  const ctx = prepareCanvas(canvas, options.width, options.height, options.devicePixelRatio);
  if (!ctx) return;
  ctx.clearRect(0, 0, options.width, options.height);
  drawBackground(ctx, options.width, options.height, options.background, options.viewport);

  ctx.save();
  ctx.translate(options.viewport.x, options.viewport.y);
  ctx.scale(options.viewport.zoom, options.viewport.zoom);
  for (const stroke of options.strokes) drawStroke(ctx, stroke);
  if (options.draft) drawStroke(ctx, options.draft);
  ctx.restore();
}

export interface SnapshotOptions {
  maxWidth?: number;
  maxHeight?: number;
  padding?: number;
  format?: "image/jpeg" | "image/png";
  quality?: number;
  scale?: number;
}

/**
 * Render a board snapshot for export or for the vision model. The snapshot
 * always uses the document's ink bounds, not the current viewport, so the AI
 * sees the whole working even if the student has zoomed into one corner.
 */
export function renderDocumentSnapshot(
  doc: WhiteboardDocument,
  options: SnapshotOptions = {},
): string | null {
  if (typeof window === "undefined" || typeof window.document === "undefined") return null;
  const maxWidth = options.maxWidth ?? 1280;
  const maxHeight = options.maxHeight ?? 960;
  const padding = options.padding ?? 56;
  const format = options.format ?? "image/jpeg";
  const quality = options.quality ?? 0.74;
  const scale = options.scale ?? 1;
  const bounds = documentBounds(doc.strokes);

  const contentWidth = bounds ? boundsWidth(bounds) : maxWidth - padding * 2;
  const contentHeight = bounds ? boundsHeight(bounds) : maxHeight - padding * 2;
  const fitScale = Math.min(
    (maxWidth - padding * 2) / Math.max(1, contentWidth),
    (maxHeight - padding * 2) / Math.max(1, contentHeight),
    2,
  );
  const width = Math.max(320, Math.round(contentWidth * fitScale + padding * 2));
  const height = Math.max(240, Math.round(contentHeight * fitScale + padding * 2));
  const canvas = window.document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(scale, scale);
  const viewport = fitViewport(bounds, width, height, padding, 0.01);
  ctx.fillStyle = WHITEBOARD_PAPER;
  ctx.fillRect(0, 0, width, height);
  drawBackground(ctx, width, height, doc.background, viewport);
  ctx.save();
  ctx.translate(viewport.x, viewport.y);
  ctx.scale(viewport.zoom, viewport.zoom);
  for (const stroke of doc.strokes) drawStroke(ctx, stroke);
  ctx.restore();
  return canvas.toDataURL(format, quality);
}

export function downloadDocumentSnapshot(
  doc: WhiteboardDocument,
  filename = "rutex-whiteboard.png",
): void {
  if (typeof window === "undefined") return;
  const dataUrl = renderDocumentSnapshot(doc, {
    format: "image/png",
    quality: 1,
    maxWidth: 2400,
    maxHeight: 1800,
    scale: 2,
  });
  if (!dataUrl) return;
  const anchor = window.document.createElement("a");
  anchor.href = dataUrl;
  anchor.download = filename.endsWith(".png") ? filename : `${filename}.png`;
  window.document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
