import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Lightbulb,
  ListOrdered,
  Sigma,
  Sparkles,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { MathRenderer } from "@/components/MathRenderer";
import { cn } from "@/lib/utils";
import {
  pageSteps,
  type BoardLesson,
  type BoardStep,
  type BoardStepKind,
  type InkColorKey,
  type InkStroke,
} from "@/lib/whiteboard-tutor";
import { InkLayer, type InkTool } from "./InkLayer";

const STEP_STYLES: Record<
  BoardStepKind,
  { card: string; chip: string; icon: LucideIcon }
> = {
  concept: {
    card: "border-primary/30 bg-primary/[0.07]",
    chip: "text-primary",
    icon: Lightbulb,
  },
  step: {
    card: "border-border/70 bg-card/80",
    chip: "text-muted-foreground",
    icon: ListOrdered,
  },
  equation: {
    card: "border-physics/25 bg-physics/[0.06]",
    chip: "text-physics",
    icon: Sigma,
  },
  answer: {
    card: "border-accent/35 bg-accent/[0.09]",
    chip: "text-accent",
    icon: CheckCircle2,
  },
  tip: {
    card: "border-math/25 bg-math/[0.06]",
    chip: "text-math",
    icon: Sparkles,
  },
};

function StepNote({ step, index }: { step: BoardStep; index: number }) {
  const style = STEP_STYLES[step.kind];
  const Icon = style.icon;
  return (
    <motion.div
      initial={{ opacity: 0, y: 10, rotate: -0.5 }}
      animate={{ opacity: 1, y: 0, rotate: 0 }}
      transition={{ type: "spring", stiffness: 380, damping: 30, delay: index * 0.055 }}
      className={cn(
        "rounded-xl border px-3 py-2.5 shadow-[0_10px_24px_-18px_hsl(var(--foreground)/0.55)]",
        style.card,
      )}
    >
      <div className={cn("flex items-center gap-1.5", style.chip)}>
        <Icon className="h-3.5 w-3.5" strokeWidth={2.2} />
        <span className="text-[10px] font-semibold uppercase tracking-[0.15em]">{step.label}</span>
      </div>
      {step.latex && (
        <div className="mt-1.5 overflow-x-auto text-center [&_.katex]:text-[0.98rem] sm:[&_.katex]:text-[1.05rem]">
          <MathRenderer content={`$$${step.latex}$$`} />
        </div>
      )}
      <p
        className={cn(
          "mt-1 text-[13px] leading-snug text-card-foreground sm:text-sm",
          step.latex && "text-[12px] text-muted-foreground sm:text-[13px]",
        )}
      >
        {step.body}
      </p>
    </motion.div>
  );
}

interface LessonBoardProps {
  lesson: BoardLesson | null;
  pageIndex: number;
  onPageChange: (page: number) => void;
  strokes: InkStroke[];
  tool: InkTool;
  color: InkColorKey;
  onAddStroke: (stroke: InkStroke) => void;
  onErase: (ids: string[]) => void;
  busy?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

/**
 * The paper. Two notes per page keep each board readable on a phone; ink is
 * layered over the notes so a student can annotate anything the tutor writes.
 */
export function LessonBoard({
  lesson,
  pageIndex,
  onPageChange,
  strokes,
  tool,
  color,
  onAddStroke,
  onErase,
  busy = false,
  error = null,
  onRetry,
}: LessonBoardProps) {
  const reduceMotion = useReducedMotion();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  // Short phones cannot hold two annotated notes above the dock; drop to one
  // note per page instead of clipping cards under the board header.
  const [perPage, setPerPage] = useState(2);

  useEffect(() => {
    const node = bodyRef.current;
    if (!node) return;
    const measure = () => setPerPage(node.clientHeight < 300 ? 1 : 2);
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const pages = lesson ? pageSteps(lesson.steps, perPage) : [];
  const total = pages.length;
  const safePage = Math.min(Math.max(0, pageIndex), Math.max(0, total - 1));
  const steps = pages[safePage] ?? [];
  const canPage = total > 1;

  return (
    <div className="board-paper flex min-h-[250px] flex-1 flex-col">
      <div className="pointer-events-none relative z-30 flex items-start justify-between gap-3 pl-10 pr-3 pt-3">
        <div className="min-w-0">
          <p className="text-[9px] font-semibold uppercase tracking-[0.2em] text-muted-foreground/80">
            Whiteboard
          </p>
          <h2 className="mt-0.5 truncate text-sm font-semibold sm:text-base">
            {lesson?.title ?? (busy ? "Setting up the board…" : "Board is empty")}
          </h2>
        </div>

        {canPage && (
          <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-border/50 bg-card/80 px-1 py-1 shadow-sm backdrop-blur">
            <button
              type="button"
              onClick={() => onPageChange(safePage - 1)}
              disabled={safePage <= 0}
              className="grid h-7 w-7 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary disabled:opacity-30"
              aria-label="Previous board page"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="px-1 text-[10px] font-semibold tabular-nums text-muted-foreground">
              {safePage + 1}/{total}
            </span>
            <button
              type="button"
              onClick={() => onPageChange(safePage + 1)}
              disabled={safePage >= total - 1}
              className="grid h-7 w-7 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary disabled:opacity-30"
              aria-label="Next board page"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      <div
        ref={bodyRef}
        className="relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 pb-16 pt-2 sm:px-6"
      >
        {lesson && steps.length > 0 ? (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`${lesson.title}-${safePage}`}
              initial={reduceMotion ? false : { opacity: 0, x: 14 }}
              animate={{ opacity: 1, x: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: -14 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="m-auto flex w-full max-w-2xl flex-col gap-2.5 py-1"
            >
              {steps.map((step, index) => (
                <StepNote key={`${step.label}-${index}`} step={step} index={index} />
              ))}
            </motion.div>
          </AnimatePresence>
        ) : (
          <div className="m-auto max-w-xs text-center">
            {busy ? (
              <>
                <div className="mx-auto flex w-full max-w-[220px] flex-col gap-2" aria-hidden="true">
                  <div className="h-4 w-3/4 animate-pulse rounded-md bg-muted-foreground/15" />
                  <div className="h-16 animate-pulse rounded-xl bg-muted-foreground/10" />
                  <div className="h-10 w-5/6 animate-pulse rounded-xl bg-muted-foreground/10" />
                </div>
                <p className="mt-4 text-sm text-muted-foreground">Writing the lesson on the board…</p>
              </>
            ) : (
              <>
                <p className="text-sm font-medium">
                  {error ? "The board could not be drawn" : "No board for this answer"}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {error
                    ? "The tutor hit a problem before drawing this one. Read the message below, then retry."
                    : "The tutor replied in chat, but the board came back empty. Try asking again."}
                </p>
                {onRetry && (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="mt-3 rounded-full bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground transition-transform active:scale-95"
                  >
                    Try again
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {lesson && (
        <InkLayer
          strokes={strokes}
          tool={tool}
          color={color}
          onAddStroke={onAddStroke}
          onErase={onErase}
        />
      )}
    </div>
  );
}
