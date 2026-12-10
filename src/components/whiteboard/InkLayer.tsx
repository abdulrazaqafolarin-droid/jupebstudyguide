import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { cn } from "@/lib/utils";
import {
  buildStrokePath,
  inkColorCss,
  newStrokeId,
  simplifyPoints,
  strokeHitsPoint,
  type InkColorKey,
  type InkPoint,
  type InkStroke,
} from "@/lib/whiteboard-tutor";

export type InkTool = "pen" | "marker" | "eraser" | "hand" | "lasso";

interface InkLayerProps {
  strokes: InkStroke[];
  tool: InkTool;
  color: InkColorKey;
  onAddStroke: (stroke: InkStroke) => void;
  onErase: (ids: string[]) => void;
  /** A freehand circle around part of the board. */
  onLasso?: (points: InkPoint[]) => void;
  className?: string;
  /** Temporarily yield the surface so an inline checkpoint can be tapped. */
  disabled?: boolean;
  /** Accessible name for the drawing surface. */
  label?: string;
}

const PEN_SIZE = 3.4;
const MARKER_SIZE = 15;

/**
 * Transparent ink layer over the paper. Hand mode is fully pointer-transparent
 * so the board can scroll and its controls stay tappable; the drawing tools
 * capture the pointer instead, which is the only reliable way to separate
 * drawing from scrolling on a touch screen.
 */
export function InkLayer({
  strokes,
  tool,
  color,
  onAddStroke,
  onErase,
  onLasso,
  className,
  disabled = false,
  label = "Whiteboard drawing area",
}: InkLayerProps) {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [live, setLive] = useState<InkPoint[] | null>(null);
  const [settledLasso, setSettledLasso] = useState<InkPoint[] | null>(null);
  const liveRef = useRef<InkPoint[]>([]);
  const activePointer = useRef<number | null>(null);
  const erasing = useRef(false);
  const erased = useRef<Set<string>>(new Set());
  const lassoTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (lassoTimer.current) window.clearTimeout(lassoTimer.current);
    };
  }, []);

  useEffect(() => {
    const node = surfaceRef.current;
    if (!node) return;

    const measure = () => {
      const rect = node.getBoundingClientRect();
      setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
    };
    measure();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const pointFromEvent = useCallback((event: ReactPointerEvent<HTMLDivElement>): InkPoint => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    return {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
    };
  }, []);

  const eraseAt = useCallback(
    (point: InkPoint) => {
      const rect = surfaceRef.current?.getBoundingClientRect();
      if (!rect) return;
      const hits = strokes
        .filter((stroke) => !erased.current.has(stroke.id))
        .filter((stroke) => strokeHitsPoint(stroke, point, rect.width, rect.height, 16))
        .map((stroke) => stroke.id);
      if (!hits.length) return;
      hits.forEach((id) => erased.current.add(id));
      onErase(hits);
    },
    [onErase, strokes],
  );

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (tool === "hand") return;
      if (disabled) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (activePointer.current !== null) return;

      event.preventDefault();
      activePointer.current = event.pointerId;
      erased.current = new Set();
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Older WebViews can refuse capture; pointer move still works.
      }

      if (tool === "eraser") {
        erasing.current = true;
        eraseAt(pointFromEvent(event));
        return;
      }

      erasing.current = false;
      const first = pointFromEvent(event);
      liveRef.current = [first];
      setLive([first]);
      if (lassoTimer.current) {
        window.clearTimeout(lassoTimer.current);
        lassoTimer.current = null;
      }
      setSettledLasso(null);
    },
    [disabled, eraseAt, pointFromEvent, tool],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (activePointer.current !== event.pointerId) return;
      if (erasing.current) {
        eraseAt(pointFromEvent(event));
        return;
      }
      if (!liveRef.current.length) return;

      const next = pointFromEvent(event);
      const previous = liveRef.current[liveRef.current.length - 1];
      if (Math.hypot(next.x - previous.x, next.y - previous.y) < 0.0015) return;
      liveRef.current = [...liveRef.current, next];
      setLive(liveRef.current);
    },
    [eraseAt, pointFromEvent],
  );

  const finishStroke = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (activePointer.current !== event.pointerId) return;
      activePointer.current = null;

      if (erasing.current) {
        erasing.current = false;
        return;
      }

      const rawPoints = liveRef.current;
      if (tool === "lasso") {
        liveRef.current = [];
        setLive(null);
        if (rawPoints.length >= 3) {
          setSettledLasso(rawPoints);
          onLasso?.(rawPoints);
          lassoTimer.current = window.setTimeout(() => {
            setSettledLasso(null);
            lassoTimer.current = null;
          }, 1100);
        }
        return;
      }

      const points = simplifyPoints(rawPoints);
      liveRef.current = [];
      setLive(null);
      if (!points.length) return;

      onAddStroke({
        id: newStrokeId(),
        tool: tool === "marker" ? "marker" : "pen",
        color,
        size: tool === "marker" ? MARKER_SIZE : PEN_SIZE,
        points,
      });
    },
    [color, onAddStroke, onLasso, tool],
  );

  const surfaceClass = disabled
    ? "ink-surface--idle"
    : tool === "hand"
      ? "ink-surface--idle"
      : tool === "eraser"
        ? "ink-surface--erasing"
        : tool === "lasso"
          ? "ink-surface--lasso"
          : "ink-surface--drawing";

  return (
    <div
      ref={surfaceRef}
      className={cn("ink-surface", surfaceClass, className)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishStroke}
      onPointerCancel={finishStroke}
      role={tool === "hand" || disabled ? undefined : "application"}
      aria-label={tool === "hand" || disabled ? undefined : label}
      data-tool={tool}
    >
      <svg
        className="pointer-events-none absolute inset-0 h-full w-full"
        width={Math.max(1, size.width)}
        height={Math.max(1, size.height)}
        aria-hidden="true"
      >
        {size.width > 0 &&
          strokes
            .filter((stroke) => !erased.current.has(stroke.id))
            .map((stroke) => (
              <path
                key={stroke.id}
                className="ink-stroke"
                d={buildStrokePath(stroke.points, size.width, size.height)}
                stroke={inkColorCss(stroke.color)}
                strokeWidth={stroke.size}
                strokeOpacity={stroke.tool === "marker" ? 0.34 : 1}
              />
            ))}
        {size.width > 0 && live && live.length > 0 && (
          <path
            className="ink-stroke"
            d={buildStrokePath(live, size.width, size.height)}
            stroke={tool === "lasso" ? "hsl(var(--primary))" : inkColorCss(color)}
            strokeWidth={tool === "lasso" ? 2.2 : tool === "marker" ? MARKER_SIZE : PEN_SIZE}
            strokeOpacity={tool === "lasso" ? 0.9 : tool === "marker" ? 0.34 : 1}
            strokeDasharray={tool === "lasso" ? "7 5" : undefined}
          />
        )}
        {size.width > 0 && settledLasso && settledLasso.length > 2 && (
          <path
            className="ink-stroke ink-lasso-settled"
            d={`${buildStrokePath(settledLasso, size.width, size.height)} Z`}
            stroke="hsl(var(--primary))"
            strokeWidth={2.2}
            strokeOpacity={0.75}
            strokeDasharray="7 5"
          />
        )}
      </svg>
    </div>
  );
}
