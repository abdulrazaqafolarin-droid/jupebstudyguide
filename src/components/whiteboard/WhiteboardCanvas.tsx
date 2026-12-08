import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { cn } from "@/lib/utils";
import {
  clampZoom,
  createStroke,
  documentBounds,
  fitViewport,
  isShapeTool,
  screenToWorld,
  zoomViewportAt,
  type WhiteboardDocument,
  type WhiteboardPoint,
  type WhiteboardStroke,
  type WhiteboardTool,
  type WhiteboardViewport,
} from "@/lib/whiteboard";
import {
  drawStroke,
  paintBackground,
  paintDocument,
  paintInk,
  prepareCanvas,
  renderDocumentSnapshot,
} from "@/lib/whiteboard-render";

export interface WhiteboardCanvasHandle {
  fitToContent: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
  getSnapshot: () => string | null;
  getSize: () => { width: number; height: number };
}

interface WhiteboardCanvasProps {
  boardId: string;
  document: WhiteboardDocument;
  tool: WhiteboardTool;
  color: string;
  width: number;
  readOnly?: boolean;
  onCommitStroke: (stroke: WhiteboardStroke) => void;
  onEraseStart: () => void;
  onEraseAt: (point: WhiteboardPoint, radius: number) => void;
  onViewportChange: (viewport: WhiteboardViewport) => void;
  onTextEditingChange?: (editing: boolean) => void;
  className?: string;
}

interface TextEditorState {
  world: WhiteboardPoint;
  screen: { x: number; y: number };
  value: string;
  width: number;
}

interface PinchState {
  startDistance: number;
  startZoom: number;
  startMidpoint: { x: number; y: number };
  startViewport: WhiteboardViewport;
}

interface PanState {
  startX: number;
  startY: number;
  startViewport: WhiteboardViewport;
}

/**
 * One cached canvas layer. The paper is repainted only when the viewport or
 * background changes; committed ink is repainted only when the stroke list
 * changes. While a stroke is being drawn, composition reuses both layers and
 * paints just the live draft on top.
 */
interface RenderLayerCache {
  canvas: HTMLCanvasElement | null;
  key: string;
  version: number;
  strokes: WhiteboardStroke[] | null;
}

function getLayerCanvas(cache: RenderLayerCache): HTMLCanvasElement | null {
  if (!cache.canvas && typeof window !== "undefined" && typeof window.document !== "undefined") {
    cache.canvas = window.document.createElement("canvas");
  }
  return cache.canvas;
}

const MIN_POINT_DISTANCE = 0.8;

function distance(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a: { x: number; y: number }, b: { x: number; y: number }) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export const WhiteboardCanvas = forwardRef<WhiteboardCanvasHandle, WhiteboardCanvasProps>(
  function WhiteboardCanvas(
    {
      boardId,
      document,
      tool,
      color,
      width,
      readOnly = false,
      onCommitStroke,
      onEraseStart,
      onEraseAt,
      onViewportChange,
      onTextEditingChange,
      className,
    },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const backgroundLayerRef = useRef<RenderLayerCache>({
      canvas: null,
      key: "",
      version: 0,
      strokes: null,
    });
    const inkLayerRef = useRef<RenderLayerCache>({
      canvas: null,
      key: "",
      version: 0,
      strokes: null,
    });
    const [size, setSize] = useState({ width: 0, height: 0 });
    const [textEditor, setTextEditor] = useState<TextEditorState | null>(null);
    const [eraserCursor, setEraserCursor] = useState<{ x: number; y: number } | null>(null);
    const [isPanning, setIsPanning] = useState(false);

    const textEditorRef = useRef<TextEditorState | null>(null);
    const draftRef = useRef<WhiteboardStroke | null>(null);
    const pointersRef = useRef(new Map<number, { x: number; y: number }>());
    const pinchRef = useRef<PinchState | null>(null);
    const panRef = useRef<PanState | null>(null);
    const erasingRef = useRef(false);
    const spacePressedRef = useRef(false);
    const penGestureRef = useRef(false);
    const frameRef = useRef<number>(0);
    const initialFitRef = useRef<string | null>(null);
    const viewportRef = useRef(document.viewport);
    const pendingViewportRef = useRef<WhiteboardViewport | null>(null);
    const viewportFrameRef = useRef<number>(0);
    useEffect(() => {
      viewportRef.current = document.viewport;
    }, [document.viewport]);

    // Pan, pinch and wheel can outpace React. Commit at most one viewport per
    // animation frame so a gesture does not trigger a full repaint per event.
    const emitViewport = useCallback((next: WhiteboardViewport) => {
      viewportRef.current = next;
      pendingViewportRef.current = next;
      if (typeof window === "undefined" || viewportFrameRef.current) return;
      viewportFrameRef.current = window.requestAnimationFrame(() => {
        viewportFrameRef.current = 0;
        const pending = pendingViewportRef.current;
        pendingViewportRef.current = null;
        if (pending) onViewportChange(pending);
      });
    }, [onViewportChange]);

    const setDraft = useCallback((next: WhiteboardStroke | null) => {
      draftRef.current = next;
    }, []);

    const paint = useCallback(() => {
      const canvas = canvasRef.current;
      if (!canvas || size.width <= 0 || size.height <= 0) return;
      const dpr = Math.max(1, typeof window !== "undefined" ? window.devicePixelRatio : 1);
      const { viewport, background, strokes } = document;
      const base = {
        width: size.width,
        height: size.height,
        viewport,
        background,
        devicePixelRatio: dpr,
      };

      const backgroundLayer = backgroundLayerRef.current;
      const inkLayer = inkLayerRef.current;
      if (inkLayer.strokes !== strokes) {
        inkLayer.strokes = strokes;
        inkLayer.version += 1;
      }

      const backgroundCanvas = getLayerCanvas(backgroundLayer);
      const inkCanvas = getLayerCanvas(inkLayer);
      const ctx = backgroundCanvas && inkCanvas
        ? prepareCanvas(canvas, size.width, size.height, dpr)
        : null;

      // Environments without a 2D context (or a document) fall back to the
      // single-canvas renderer so behaviour stays correct.
      if (!backgroundCanvas || !inkCanvas || !ctx) {
        paintDocument(canvas, { ...base, strokes, draft: draftRef.current });
        return;
      }

      const frameKey = `${boardId}|${size.width}x${size.height}|${dpr}|${viewport.x},${viewport.y},${viewport.zoom}`;
      const backgroundKey = `${frameKey}|${background}`;
      if (backgroundLayer.key !== backgroundKey) {
        if (!paintBackground(backgroundCanvas, base)) {
          paintDocument(canvas, { ...base, strokes, draft: draftRef.current });
          return;
        }
        backgroundLayer.key = backgroundKey;
      }

      const inkKey = `${frameKey}|${inkLayer.version}`;
      if (inkLayer.key !== inkKey) {
        if (!paintInk(inkCanvas, { ...base, strokes })) {
          paintDocument(canvas, { ...base, strokes, draft: draftRef.current });
          return;
        }
        inkLayer.key = inkKey;
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(backgroundCanvas, 0, 0);
      ctx.drawImage(inkCanvas, 0, 0);

      const draft = draftRef.current;
      if (draft) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.save();
        ctx.translate(viewport.x, viewport.y);
        ctx.scale(viewport.zoom, viewport.zoom);
        drawStroke(ctx, draft);
        ctx.restore();
      }
    }, [boardId, document, size.height, size.width]);

    const paintRef = useRef(paint);
    useEffect(() => {
      paintRef.current = paint;
      paint();
    }, [paint]);

    const schedulePaint = useCallback(() => {
      if (typeof window === "undefined" || frameRef.current) return;
      frameRef.current = window.requestAnimationFrame(() => {
        frameRef.current = 0;
        paintRef.current();
      });
    }, []);

    useEffect(() => () => {
      if (frameRef.current) window.cancelAnimationFrame(frameRef.current);
      if (viewportFrameRef.current) window.cancelAnimationFrame(viewportFrameRef.current);
    }, []);

    // Keep the canvas backing store in sync with its CSS box. ResizeObserver
    // also covers orientation changes and the mobile keyboard opening.
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;
      const update = () => {
        const rect = container.getBoundingClientRect();
        setSize({
          width: Math.max(1, Math.round(rect.width)),
          height: Math.max(1, Math.round(rect.height)),
        });
      };
      update();
      const observer = new ResizeObserver(update);
      observer.observe(container);
      return () => observer.disconnect();
    }, []);

    useEffect(() => {
      if (size.width <= 0 || size.height <= 0) return;
      if (initialFitRef.current === boardId) return;
      initialFitRef.current = boardId;
      const isDefaultViewport =
        document.viewport.x === 0 && document.viewport.y === 0 && document.viewport.zoom === 1;
      if (!isDefaultViewport) return;
      if (document.strokes.length > 0) {
        onViewportChange(fitViewport(documentBounds(document.strokes), size.width, size.height, 48));
      } else {
        onViewportChange({ x: size.width / 2, y: size.height / 2, zoom: 1 });
      }
    }, [boardId, document.strokes, document.viewport, onViewportChange, size.height, size.width]);

    useEffect(() => {
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.code === "Space" && !event.repeat) {
          const target = event.target as HTMLElement | null;
          if (target && /input|textarea|select/i.test(target.tagName)) return;
          spacePressedRef.current = true;
        }
      };
      const handleKeyUp = (event: KeyboardEvent) => {
        if (event.code === "Space") spacePressedRef.current = false;
      };
      // Losing focus while Space is held would otherwise leave the canvas
      // stuck in pan mode.
      const handleBlur = () => {
        spacePressedRef.current = false;
      };
      window.addEventListener("keydown", handleKeyDown);
      window.addEventListener("keyup", handleKeyUp);
      window.addEventListener("blur", handleBlur);
      return () => {
        window.removeEventListener("keydown", handleKeyDown);
        window.removeEventListener("keyup", handleKeyUp);
        window.removeEventListener("blur", handleBlur);
      };
    }, []);

    const localPoint = useCallback((event: { clientX: number; clientY: number }) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      return {
        x: event.clientX - (rect?.left ?? 0),
        y: event.clientY - (rect?.top ?? 0),
      };
    }, []);

    const openTextEditor = useCallback((screen: { x: number; y: number }) => {
      // Clicking the canvas to finish a note fires this handler before the
      // textarea's blur. Commit the previous note here so that gesture cannot
      // throw away what the student just typed.
      const previous = textEditorRef.current;
      if (previous?.value.trim()) {
        onCommitStroke(
          createStroke("text", color, previous.width, [previous.world], previous.value.trim()),
        );
      }
      const next: TextEditorState = {
        world: screenToWorld(screen, document.viewport),
        screen,
        value: "",
        width,
      };
      textEditorRef.current = next;
      setTextEditor(next);
      onTextEditingChange?.(true);
    }, [color, document.viewport, onCommitStroke, onTextEditingChange, width]);

    const updateTextEditor = useCallback((value: string) => {
      const current = textEditorRef.current;
      if (!current) return;
      const next = { ...current, value };
      textEditorRef.current = next;
      setTextEditor(next);
    }, []);

    const closeTextEditor = useCallback((commit: boolean) => {
      const current = textEditorRef.current;
      textEditorRef.current = null;
      setTextEditor(null);
      onTextEditingChange?.(false);
      if (commit && current?.value.trim()) {
        onCommitStroke(
          createStroke("text", color, current.width, [current.world], current.value.trim()),
        );
      }
    }, [color, onCommitStroke, onTextEditingChange]);

    const startPinch = useCallback(() => {
      const points = [...pointersRef.current.values()];
      if (points.length < 2) return;
      const [first, second] = points;
      pinchRef.current = {
        startDistance: Math.max(1, distance(first, second)),
        startZoom: document.viewport.zoom,
        startMidpoint: midpoint(first, second),
        startViewport: document.viewport,
      };
      setDraft(null);
      panRef.current = null;
      setIsPanning(false);
    }, [document.viewport, setDraft]);

    const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
      if (readOnly) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const point = localPoint(event);
      if (pointersRef.current.size === 0) {
        penGestureRef.current = event.pointerType === "pen";
      } else if (penGestureRef.current && event.pointerType === "touch") {
        // A resting palm must not cancel the stroke being drawn with a stylus.
        return;
      }
      pointersRef.current.set(event.pointerId, point);
      canvas.setPointerCapture?.(event.pointerId);

      if (pointersRef.current.size === 2) {
        startPinch();
        return;
      }

      if (pointersRef.current.size > 2) return;

      const wantsPan =
        tool === "pan" ||
        event.button === 1 ||
        spacePressedRef.current;
      if (wantsPan) {
        panRef.current = {
          startX: point.x,
          startY: point.y,
          startViewport: document.viewport,
        };
        setIsPanning(true);
        return;
      }

      if (tool === "eraser") {
        erasingRef.current = true;
        onEraseStart();
        const world = screenToWorld(point, document.viewport);
        onEraseAt(world, Math.max(10, width * 1.8) / document.viewport.zoom);
        setEraserCursor(point);
        return;
      }

      if (tool === "text") {
        canvas.releasePointerCapture?.(event.pointerId);
        openTextEditor(point);
        return;
      }

      const world = screenToWorld(point, document.viewport);
      const draft = createStroke(
        tool,
        color,
        width,
        [world],
      );
      setDraft(draft);
      schedulePaint();
    };

    const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
      const point = localPoint(event);
      if (pointersRef.current.has(event.pointerId)) {
        pointersRef.current.set(event.pointerId, point);
      }

      if (pinchRef.current && pointersRef.current.size >= 2) {
        const [first, second] = [...pointersRef.current.values()];
        const pinch = pinchRef.current;
        const currentDistance = Math.max(1, distance(first, second));
        const currentMidpoint = midpoint(first, second);
        const nextZoom = clampZoom(pinch.startZoom * (currentDistance / pinch.startDistance));
        const worldAnchor = screenToWorld(pinch.startMidpoint, pinch.startViewport);
        emitViewport({
          zoom: nextZoom,
          x: currentMidpoint.x - worldAnchor.x * nextZoom,
          y: currentMidpoint.y - worldAnchor.y * nextZoom,
        });
        return;
      }

      if (panRef.current) {
        const pan = panRef.current;
        emitViewport({
          ...pan.startViewport,
          x: pan.startViewport.x + (point.x - pan.startX),
          y: pan.startViewport.y + (point.y - pan.startY),
        });
        return;
      }

      if (erasingRef.current) {
        setEraserCursor(point);
        const world = screenToWorld(point, document.viewport);
        onEraseAt(world, Math.max(10, width * 1.8) / document.viewport.zoom);
        return;
      }

      const draft = draftRef.current;
      if (!draft) return;
      const world = screenToWorld(point, document.viewport);

      if (isShapeTool(draft.tool)) {
        setDraft({ ...draft, points: [draft.points[0], world] });
        schedulePaint();
        return;
      }

      const previous = draft.points[draft.points.length - 1];
      if (previous && distance(previous, world) < MIN_POINT_DISTANCE / document.viewport.zoom) return;
      const pressure = event.pointerType === "pen" || event.pointerType === "touch"
        ? Math.min(1, Math.max(0.05, event.pressure || 0.45))
        : 0.5;
      setDraft({
        ...draft,
        points: [...draft.points, { ...world, pressure }],
      });
      schedulePaint();
    };

    const finishStroke = () => {
      const draft = draftRef.current;
      setDraft(null);
      if (!draft) return;
      if (isShapeTool(draft.tool)) {
        const start = draft.points[0];
        const end = draft.points[draft.points.length - 1];
        if (!end || distance(start, end) < 2 / document.viewport.zoom) return;
      }
      onCommitStroke(draft);
    };

    const handlePointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
      pointersRef.current.delete(event.pointerId);
      if (pointersRef.current.size === 0) penGestureRef.current = false;
      canvasRef.current?.releasePointerCapture?.(event.pointerId);

      if (pinchRef.current) {
        if (pointersRef.current.size < 2) pinchRef.current = null;
        return;
      }
      if (panRef.current) {
        panRef.current = null;
        setIsPanning(false);
        return;
      }
      if (erasingRef.current) {
        erasingRef.current = false;
        setEraserCursor(null);
        return;
      }
      finishStroke();
    };

    const handlePointerCancel = (event: ReactPointerEvent<HTMLCanvasElement>) => {
      pointersRef.current.delete(event.pointerId);
      pinchRef.current = null;
      panRef.current = null;
      setIsPanning(false);
      erasingRef.current = false;
      setEraserCursor(null);
      setDraft(null);
      paintRef.current();
    };

    // React attaches wheel listeners as passive at the root, so preventDefault
    // must happen on a native non-passive listener to stop the page scrolling.
    // The live ref lets rapid wheel events accumulate instead of each one
    // recomputing from the same rendered viewport.
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas || readOnly) return;
      const handleWheel = (event: WheelEvent) => {
        event.preventDefault();
        const rect = canvas.getBoundingClientRect();
        const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
        const factor = Math.exp(-event.deltaY * 0.0016);
        const base = viewportRef.current;
        const next = zoomViewportAt(base, point, base.zoom * factor);
        emitViewport(next);
      };
      canvas.addEventListener("wheel", handleWheel, { passive: false });
      return () => canvas.removeEventListener("wheel", handleWheel);
    }, [emitViewport, readOnly]);

    const fitToContent = useCallback(() => {
      if (size.width <= 0 || size.height <= 0) return;
      if (document.strokes.length === 0) {
        onViewportChange({ x: size.width / 2, y: size.height / 2, zoom: 1 });
        return;
      }
      onViewportChange(fitViewport(documentBounds(document.strokes), size.width, size.height, 48));
    }, [document.strokes, onViewportChange, size.height, size.width]);

    const zoomBy = useCallback((factor: number) => {
      if (size.width <= 0 || size.height <= 0) return;
      const center = { x: size.width / 2, y: size.height / 2 };
      onViewportChange(zoomViewportAt(document.viewport, center, document.viewport.zoom * factor));
    }, [document.viewport, onViewportChange, size.height, size.width]);

    // Keyboard users can move around the board without a pointer. Arrow keys
    // pan (Shift for a larger step); + and - zoom around the centre.
    const handleCanvasKeyDown = (event: ReactKeyboardEvent<HTMLCanvasElement>) => {
      if (readOnly || event.target !== event.currentTarget) return;
      const step = event.shiftKey ? 120 : 40;
      let next: WhiteboardViewport | null = null;
      if (event.key === "ArrowLeft") next = { ...document.viewport, x: document.viewport.x + step };
      else if (event.key === "ArrowRight") next = { ...document.viewport, x: document.viewport.x - step };
      else if (event.key === "ArrowUp") next = { ...document.viewport, y: document.viewport.y + step };
      else if (event.key === "ArrowDown") next = { ...document.viewport, y: document.viewport.y - step };
      if (next) {
        event.preventDefault();
        onViewportChange(next);
        return;
      }
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        zoomBy(1.25);
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        zoomBy(0.8);
      }
    };

    useImperativeHandle(ref, () => ({
      fitToContent,
      zoomIn: () => zoomBy(1.25),
      zoomOut: () => zoomBy(0.8),
      resetZoom: () => {
        if (size.width <= 0 || size.height <= 0) return;
        const center = { x: size.width / 2, y: size.height / 2 };
        onViewportChange(zoomViewportAt(document.viewport, center, 1));
      },
      getSnapshot: () => renderDocumentSnapshot(document),
      getSize: () => ({ ...size }),
    }), [document, fitToContent, onViewportChange, size, zoomBy]);

    const cursorClass = readOnly
      ? "cursor-default"
      : isPanning
        ? "cursor-grabbing"
        : tool === "pan"
          ? "cursor-grab"
          : tool === "eraser"
            ? "cursor-none"
            : tool === "text"
              ? "cursor-text"
              : "cursor-crosshair";

    return (
      <div
        ref={containerRef}
        className={cn("relative h-full w-full overflow-hidden rounded-2xl border border-border/70 bg-[#fbf8f1] shadow-inner", className)}
      >
        <canvas
          ref={canvasRef}
          role="application"
          aria-label="Whiteboard drawing canvas"
          aria-description="Draw with the selected tool. Use the toolbar to change tools, undo, or zoom. Arrow keys pan and plus or minus zoom."
          tabIndex={0}
          className={cn("h-full w-full touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset", cursorClass)}
          onKeyDown={handleCanvasKeyDown}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onPointerLeave={() => {
            if (!erasingRef.current) setEraserCursor(null);
          }}
          onContextMenu={(event) => event.preventDefault()}
        />

        {eraserCursor && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-foreground/70 bg-background/20 shadow-sm"
            style={{
              left: eraserCursor.x,
              top: eraserCursor.y,
              width: Math.max(20, width * 3.6),
              height: Math.max(20, width * 3.6),
            }}
          />
        )}

        {textEditor && (
          <textarea
            autoFocus
            value={textEditor.value}
            onChange={(event) => updateTextEditor(event.target.value)}
            onBlur={() => closeTextEditor(true)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") {
                event.preventDefault();
                closeTextEditor(false);
              } else if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                closeTextEditor(true);
              }
            }}
            aria-label="Write a text annotation"
            placeholder="Type a note…"
            className="absolute z-30 min-h-[2.2em] min-w-[8rem] resize both rounded-md border border-dashed border-primary/70 bg-[#fbf8f1]/95 px-2 py-1 font-semibold leading-tight text-foreground shadow-lg outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
            style={{
              left: Math.min(textEditor.screen.x, Math.max(8, size.width - 180)),
              top: Math.min(textEditor.screen.y, Math.max(8, size.height - 56)),
              color,
              fontSize: Math.max(14, textEditor.width * 5) * document.viewport.zoom,
              width: Math.max(160, Math.min(320, size.width - textEditor.screen.x - 12)),
            }}
          />
        )}

        {document.strokes.length === 0 && !textEditor && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
            <div className="max-w-xs rounded-2xl border border-dashed border-foreground/15 bg-background/70 px-5 py-4 text-center shadow-sm backdrop-blur-sm">
              <p className="text-sm font-semibold text-foreground">Start with a rough sketch</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Work through a problem, annotate a diagram, then ask Kito to check your reasoning.
              </p>
            </div>
          </div>
        )}
      </div>
    );
  },
);
