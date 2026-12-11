import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { buildAnnotationMark } from "@/lib/board-ink-marks";
import type { BoardAnnotation } from "@/lib/whiteboard-tutor";

interface BoardAnnotationsProps {
  annotations: BoardAnnotation[];
  /** Diagram/image annotations already arrive completed; keep the longer beat. */
  visual?: boolean;
  color?: string;
  className?: string;
}

/**
 * The hand-drawn layer over a note. Marks animate path-by-path and then stay
 * put; the note itself never moves under them. A missing annotation box falls
 * back to a centred band so a target phrase still gets a visible underline.
 */
export function BoardAnnotations({
  annotations,
  visual = false,
  color = "hsl(var(--primary))",
  className,
}: BoardAnnotationsProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const reduceMotion = useReducedMotion();
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const node = ref.current;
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

  if (!annotations.length) return null;

  return (
    <div
      ref={ref}
      className={className ?? "pointer-events-none absolute inset-0 z-20 overflow-visible"}
      aria-hidden="true"
    >
      {size.width > 0 && size.height > 0 && (
        <svg
          width={size.width}
          height={size.height}
          viewBox={`0 0 ${size.width} ${size.height}`}
          className="absolute inset-0 h-full w-full overflow-visible"
        >
          {annotations.map((annotation, index) => {
            const mark = buildAnnotationMark(annotation, index, size.width, size.height);
            const stroke = annotation.color ?? color;
            const strokeWidth = visual ? 2.8 : 2.1;
            return mark.paths.map((path, pathIndex) => {
              if (path.kind === "fill") {
                return (
                  <motion.path
                    key={`${annotation.id}-${pathIndex}`}
                    d={path.d}
                    fill={stroke}
                    stroke="none"
                    initial={reduceMotion ? false : { opacity: 0 }}
                    animate={{ opacity: path.opacity ?? 0.28 }}
                    transition={{
                      delay: path.delayMs / 1_000,
                      duration: Math.max(0.12, path.durationMs / 1_000),
                      ease: [0.22, 1, 0.36, 1],
                    }}
                  />
                );
              }
              return (
                <motion.path
                  key={`${annotation.id}-${pathIndex}`}
                  d={path.d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={reduceMotion ? false : { pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: 1, opacity: path.opacity ?? 0.92 }}
                  transition={{
                    delay: path.delayMs / 1_000,
                    duration: Math.max(0.08, path.durationMs / 1_000),
                    ease: [0.22, 1, 0.36, 1],
                  }}
                />
              );
            });
          })}
        </svg>
      )}
    </div>
  );
}
