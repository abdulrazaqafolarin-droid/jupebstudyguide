import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type {
  PointerEvent as ReactPointerEvent,
  ReactNode,
  WheelEvent as ReactWheelEvent,
} from "react";
import { cn } from "@/lib/utils";
import {
  clampZoom,
  panBy,
  pinchZoom,
  type CameraState,
} from "@/lib/board-camera";

interface BoardCameraViewportProps {
  state: CameraState;
  onStateChange: (state: CameraState) => void;
  /** True when the hand tool is active and the board is zoomed. */
  panEnabled?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * Applies the camera transform and owns the gestures. Content and ink live
 * inside the same transformed layer, so a circled phrase stays under the
 * student's stroke when the board is zoomed.
 */
export function BoardCameraViewport({
  state,
  onStateChange,
  panEnabled = false,
  className,
  children,
}: BoardCameraViewportProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [content, setContent] = useState({ width: 0, height: 0 });
  const drag = useRef<{ pointerId: number; x: number; y: number; state: CameraState } | null>(
    null,
  );
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; state: CameraState } | null>(null);

  const measure = useCallback(() => {
    const host = hostRef.current;
    const body = contentRef.current;
    if (!host || !body) return;
    setViewport({ width: host.clientWidth, height: host.clientHeight });
    setContent({ width: body.scrollWidth || body.clientWidth, height: body.scrollHeight || body.clientHeight });
  }, []);

  useLayoutEffect(() => {
    measure();
    const host = hostRef.current;
    const body = contentRef.current;
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    if (host) observer.observe(host);
    if (body) observer.observe(body);
    return () => observer.disconnect();
  }, [measure]);

  const distance = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!panEnabled) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) {
      const [first, second] = Array.from(pointers.current.values());
      pinch.current = { distance: distance(first, second), state };
      drag.current = null;
      return;
    }
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      state,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!panEnabled) return;
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pinch.current && pointers.current.size >= 2) {
      const [first, second] = Array.from(pointers.current.values());
      onStateChange(pinchZoom(pinch.current.state, pinch.current.distance, distance(first, second)));
      return;
    }

    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    onStateChange(panBy(current.state, dx, dy, viewport, content));
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const direction = event.deltaY > 0 ? -0.12 : 0.12;
    onStateChange({ ...state, zoom: clampZoom(state.zoom + direction) });
  };

  return (
    <div
      ref={hostRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onWheel={handleWheel}
      className={cn(
        "relative min-h-0 flex-1 overflow-hidden",
        panEnabled && state.zoom > 1 && "cursor-grab touch-none active:cursor-grabbing",
        className,
      )}
    >
      <div
        ref={contentRef}
        className="absolute inset-0 flex min-h-0 flex-col"
        style={{
          transform: `translate(${state.x.toFixed(2)}px, ${state.y.toFixed(2)}px) scale(${state.zoom.toFixed(3)})`,
          transformOrigin: "top center",
          transition: drag.current ? "none" : "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)",
          willChange: "transform",
        }}
      >
        {children}
      </div>
    </div>
  );
}

