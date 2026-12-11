import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefCallback } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Eye,
  HelpCircle,
  Lightbulb,
  ListOrdered,
  Sigma,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { MathRenderer } from "@/components/MathRenderer";
import { cn } from "@/lib/utils";
import {
  lassoHitsRect,
  pageSteps,
  type BoardLesson,
  type BoardQuestion,
  type BoardStep,
  type BoardStepKind,
  type InkColorKey,
  type InkPoint,
  type InkStroke,
  type TutorMode,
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

function StepNote({
  step,
  index,
  writing = false,
  noteRef,
}: {
  step: BoardStep;
  index: number;
  /** The step is being written now, so it wipes in like chalk. */
  writing?: boolean;
  noteRef?: RefCallback<HTMLDivElement>;
}) {
  const style = STEP_STYLES[step.kind];
  const Icon = style.icon;
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      ref={noteRef}
      initial={
        writing && !reduceMotion
          ? { opacity: 0.35, clipPath: "inset(0 100% 0 0)" }
          : { opacity: 0, y: 10, rotate: -0.5 }
      }
      animate={{ opacity: 1, y: 0, rotate: 0, clipPath: "inset(0 0% 0 0)" }}
      transition={
        writing
          ? { duration: reduceMotion ? 0.12 : 0.55, ease: [0.22, 1, 0.36, 1] }
          : { type: "spring", stiffness: 380, damping: 30, delay: index * 0.055 }
      }
      className={cn(
        "rounded-xl border px-3 py-2.5 shadow-[0_10px_24px_-18px_hsl(var(--foreground)/0.55)]",
        style.card,
        writing && "board-step--writing",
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

function CheckpointPanel({
  question,
  position,
  total,
  selected,
  onSelect,
  onContinue,
  continueLabel,
  onClose,
  onNext,
  showNext,
  variant = "overlay",
}: {
  question: BoardQuestion;
  position: number;
  total: number;
  selected: number | undefined;
  onSelect: (optionIndex: number) => void;
  onContinue?: () => void;
  continueLabel?: string;
  onClose?: () => void;
  onNext?: () => void;
  showNext?: boolean;
  /** Inline checkpoints stay in the board flow so they never cover the note. */
  variant?: "inline" | "overlay";
}) {
  const reduceMotion = useReducedMotion();
  const answered = typeof selected === "number";
  const correct = answered && selected === question.correctIndex;

  return (
    <motion.div
      initial={reduceMotion ? false : { opacity: 0, y: 18, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.98 }}
      transition={{ type: "spring", stiffness: 420, damping: 34 }}
      className={cn(
        "pointer-events-auto",
        variant === "inline"
          ? "relative z-30 mt-1"
          : "absolute inset-x-3 bottom-16 z-40",
      )}
    >
      <div
        className={cn(
          "rounded-2xl border border-primary/30 bg-card/95 p-3 shadow-[0_24px_50px_-24px_hsl(var(--foreground)/0.5)] backdrop-blur-xl",
          variant === "inline" ? "w-full" : "mx-auto max-w-md",
        )}
      >
        <div className="flex items-center gap-2">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary">
            <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <p className="min-w-0 flex-1 truncate text-[9px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            Checkpoint {position + 1} of {total}
          </p>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              aria-label="Close checkpoint"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <p className="mt-2 text-[13px] font-semibold leading-snug">{question.prompt}</p>

        <div className="mt-2 grid gap-1.5">
          {question.options.map((option, optionIndex) => {
            const isSelected = selected === optionIndex;
            const isCorrect = answered && optionIndex === question.correctIndex;
            const isWrong = answered && isSelected && !isCorrect;
            return (
              <button
                key={`${option}-${optionIndex}`}
                type="button"
                onClick={() => !answered && onSelect(optionIndex)}
                disabled={answered}
                aria-pressed={isSelected}
                className={cn(
                  "flex min-h-9 w-full items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left text-[12px] leading-snug transition-colors",
                  isCorrect
                    ? "border-accent/50 bg-accent/10 text-foreground"
                    : isWrong
                      ? "border-destructive/45 bg-destructive/8 text-foreground"
                      : isSelected
                        ? "border-primary/45 bg-primary/8 text-foreground"
                        : "border-border/60 bg-background/55 text-foreground/85 hover:border-border hover:bg-secondary/60",
                  answered && !isCorrect && !isWrong && "opacity-60",
                )}
              >
                <span
                  className={cn(
                    "grid h-5 w-5 shrink-0 place-items-center rounded-md text-[9px] font-bold",
                    isCorrect
                      ? "bg-accent text-accent-foreground"
                      : isWrong
                        ? "bg-destructive text-destructive-foreground"
                        : "bg-secondary text-muted-foreground",
                  )}
                >
                  {isCorrect ? (
                    <Check className="h-3 w-3" strokeWidth={3} />
                  ) : isWrong ? (
                    <X className="h-3 w-3" strokeWidth={3} />
                  ) : (
                    String.fromCharCode(65 + optionIndex)
                  )}
                </span>
                <span className="min-w-0 flex-1">{option}</span>
              </button>
            );
          })}
        </div>

        {answered && (
          <p
            className={cn(
              "mt-2 rounded-xl px-2.5 py-2 text-[11px] leading-relaxed",
              correct ? "bg-accent/10 text-foreground/85" : "bg-primary/[0.07] text-foreground/85",
            )}
          >
            <span className="font-semibold">{correct ? "Correct. " : "Not quite. "}</span>
            {question.explanation}
          </p>
        )}

        <div className="mt-2.5 flex items-center justify-end gap-1.5">
          {onContinue && !answered && (
            <button
              type="button"
              onClick={onContinue}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
              Skip checkpoint
            </button>
          )}
          {onContinue && answered && (
            <button
              type="button"
              onClick={onContinue}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-primary px-3.5 text-[11px] font-semibold text-primary-foreground transition-transform active:scale-[0.98]"
            >
              {continueLabel ?? "Continue"}
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          {onNext && showNext && (
            <button
              type="button"
              onClick={onNext}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-primary px-3.5 text-[11px] font-semibold text-primary-foreground transition-transform active:scale-[0.98]"
            >
              Next checkpoint
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          {onClose && !onNext && (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-9 items-center rounded-full border border-border/70 px-3 text-[11px] font-semibold transition-colors hover:bg-secondary"
            >
              Done
            </button>
          )}
          {onClose && onNext && !showNext && (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-9 items-center rounded-full border border-border/70 px-3 text-[11px] font-semibold transition-colors hover:bg-secondary"
            >
              Done
            </button>
          )}
        </div>
      </div>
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
  /** Notes stays paginated; live writes one step at a time. */
  mode?: TutorMode;
  answers?: Record<string, number>;
  onAnswer?: (questionId: string, optionIndex: number) => void;
  /** Circle-to-ask: the student's lasso selected these board notes. */
  onAskSelection?: (text: string) => void;
  /** Play only while a lesson is being delivered, not while reviewing history. */
  autoPlay?: boolean;
  /** Changes whenever a new live turn starts, resetting the reveal. */
  playKey?: string;
  /** Topic drawer jump for live lessons. */
  focusStep?: { index: number; nonce: number } | null;
  onStepRevealed?: (stepCount: number) => void;
  /** A checkpoint is gating the board, so drawing is paused. */
  onCheckpointActive?: (active: boolean) => void;
  /**
   * Speaks the step the board just wrote. Resolving the promise tells the
   * board the narration finished, so it can move to the next step.
   */
  onStepSpoken?: (
    step: BoardStep,
    index: number,
    total: number,
    signal: AbortSignal,
  ) => Promise<void>;
  /** Voice state shown on the live board so narration can be muted. */
  voiceMuted?: boolean;
  onToggleVoiceMuted?: () => void;
}

/**
 * The paper. Notes mode shows finished notes two per page; live mode writes
 * the real streamed steps one at a time, pauses at checkpoints and lets the
 * student circle any note to ask about it. Ink is layered over the notes.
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
  mode = "notes",
  answers = {},
  onAnswer,
  onAskSelection,
  autoPlay = false,
  playKey = "",
  focusStep = null,
  onStepRevealed,
  onCheckpointActive,
  onStepSpoken,
  voiceMuted = false,
  onToggleVoiceMuted,
}: LessonBoardProps) {
  const reduceMotion = useReducedMotion();
  const live = mode === "live";
  const allSteps = useMemo(() => lesson?.steps ?? [], [lesson]);
  const questions = useMemo(() => lesson?.questions ?? [], [lesson]);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const noteRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  // Short phones cannot hold two annotated notes above the dock; drop to one
  // note per page instead of clipping cards under the board header.
  const [perPage, setPerPage] = useState(2);

  const [revealed, setRevealed] = useState(0);
  const [continuedIds, setContinuedIds] = useState<string[]>([]);
  const [reviewIndex, setReviewIndex] = useState<number | null>(null);
  const [selection, setSelection] = useState<string | null>(null);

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

  // A new turn starts the live reveal again from the first step.
  useEffect(() => {
    if (!live) return;
    setContinuedIds([]);
    setReviewIndex(null);
    setSelection(null);
    setRevealed(allSteps.length ? (autoPlay ? 1 : allSteps.length) : 0);
  }, [autoPlay, live, playKey, allSteps.length]);

  // Jumping to a topic writes through that step and never re-gates the
  // checkpoints the student has already passed.
  useEffect(() => {
    if (!focusStep || !live || !allSteps.length) return;
    const target = Math.min(allSteps.length, Math.max(1, focusStep.index + 1));
    setRevealed(target);
    setContinuedIds((previous) => {
      const next = new Set(previous);
      questions
        .filter((question) => question.afterStep <= target)
        .forEach((question) => next.add(question.id));
      return Array.from(next);
    });
  }, [focusStep, live, allSteps.length, questions]);

  const gateQuestion =
    live && autoPlay
      ? questions.find(
          (question) => question.afterStep === revealed && !continuedIds.includes(question.id),
        ) ?? null
      : null;
  const gateActive = Boolean(gateQuestion);

  useEffect(() => {
    onCheckpointActive?.(gateActive);
    return () => onCheckpointActive?.(false);
  }, [gateActive, onCheckpointActive]);

  // Pause after writing a gated step until the student answers or skips.
  // When narration is enabled the board follows the tutor's voice instead of a
  // fixed timer, so the writing and the speaking land on the same beat.
  useEffect(() => {
    if (!live || !autoPlay || revealed >= allSteps.length) return;
    if (gateQuestion && !continuedIds.includes(gateQuestion.id)) return;

    const step = allSteps[revealed - 1];
    const controller = new AbortController();
    const spoken = step && onStepSpoken && !voiceMuted
      ? onStepSpoken(step, revealed - 1, allSteps.length, controller.signal)
      : null;
    const advance = () => setRevealed((value) => Math.min(allSteps.length, value + 1));
    const timer = window.setTimeout(advance, spoken ? 9_000 : reduceMotion ? 220 : 1_500);
    let settled = false;
    if (spoken) {
      void spoken
        .catch(() => undefined)
        .finally(() => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          advance();
        });
    }
    return () => {
      settled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    allSteps,
    allSteps.length,
    autoPlay,
    continuedIds,
    gateQuestion,
    live,
    onStepSpoken,
    reduceMotion,
    revealed,
    voiceMuted,
  ]);

  useEffect(() => {
    if (live) onStepRevealed?.(revealed);
  }, [live, onStepRevealed, revealed]);

  const registerNote = useCallback(
    (index: number): RefCallback<HTMLDivElement> =>
      (node) => {
        if (node) noteRefs.current.set(index, node);
        else noteRefs.current.delete(index);
      },
    [],
  );

  const handleLasso = useCallback(
    (points: InkPoint[]) => {
      const surface = rootRef.current?.querySelector<HTMLElement>(".ink-surface");
      if (!surface) return;
      const surfaceRect = surface.getBoundingClientRect();
      if (!surfaceRect.width || !surfaceRect.height) return;
      const picked: string[] = [];
      noteRefs.current.forEach((node, index) => {
        const step = allSteps[index];
        if (!step || !node.isConnected) return;
        const rect = node.getBoundingClientRect();
        const local = {
          left: rect.left - surfaceRect.left,
          top: rect.top - surfaceRect.top,
          right: rect.right - surfaceRect.left,
          bottom: rect.bottom - surfaceRect.top,
        };
        if (
          lassoHitsRect(points, local, {
            width: surfaceRect.width,
            height: surfaceRect.height,
          })
        ) {
          picked.push(
            `${step.label}: ${step.body}${step.latex ? ` (${step.latex})` : ""}`,
          );
        }
      });
      setSelection(picked.length ? picked.join("\n") : null);
    },
    [allSteps],
  );

  const pages = !live && lesson ? pageSteps(lesson.steps, perPage) : [];
  const total = pages.length;
  const safePage = Math.min(Math.max(0, pageIndex), Math.max(0, total - 1));
  const noteSteps = live ? allSteps.slice(0, revealed) : (pages[safePage] ?? []);
  const noteOffset = live ? 0 : safePage * perPage;
  const canPage = !live && total > 1;
  const answeredCount = questions.filter((question) =>
    Number.isInteger(answers[question.id]),
  ).length;

  const reviewQuestion =
    live && !autoPlay && reviewIndex !== null ? questions[reviewIndex] ?? null : null;
  // Gate checkpoints are written into the board flow; only reviewed
  // checkpoints use the floating sheet.
  const activeQuestion = reviewQuestion;
  const activeIndex = activeQuestion ? questions.indexOf(activeQuestion) : -1;
  const gateId = gateQuestion?.id ?? "";

  // Reveal the question by scrolling to it instead of covering the note.
  useEffect(() => {
    if (!gateId) return;
    const node = bodyRef.current;
    if (!node) return;
    const timer = window.setTimeout(() => {
      if (typeof node.scrollTo === "function") {
        node.scrollTo({ top: node.scrollHeight, behavior: reduceMotion ? "auto" : "smooth" });
      } else {
        node.scrollTop = node.scrollHeight;
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [gateId, reduceMotion]);

  const revealAll = () => {
    setRevealed(allSteps.length);
    setContinuedIds(questions.map((question) => question.id));
  };

  const continueGate = () => {
    if (!gateQuestion) return;
    setContinuedIds((previous) =>
      previous.includes(gateQuestion.id) ? previous : [...previous, gateQuestion.id],
    );
  };

  return (
    <div ref={rootRef} className="board-paper flex min-h-[250px] flex-1 flex-col">
      <div className="pointer-events-none relative z-30 flex items-start justify-between gap-2 pl-10 pr-3 pt-3">
        <div className="min-w-0">
          <p className="text-[9px] font-semibold uppercase tracking-[0.2em] text-muted-foreground/80">
            {live ? "Live lesson" : "Whiteboard"}
          </p>
          <h2 className="mt-0.5 truncate text-sm font-semibold sm:text-base">
            {lesson?.title ?? (busy ? "Setting up the board…" : "Board is empty")}
          </h2>
        </div>

        {live && lesson && (
          <div className="pointer-events-auto flex shrink-0 items-center gap-1.5 rounded-full border border-border/50 bg-card/80 px-2 py-1 shadow-sm backdrop-blur">
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary/60" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-primary" />
            </span>
            <div className="h-1 w-12 overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-500"
                style={{ width: `${allSteps.length ? (revealed / allSteps.length) * 100 : 0}%` }}
              />
            </div>
            <span className="text-[9px] font-semibold tabular-nums text-muted-foreground">
              {revealed}/{allSteps.length}
            </span>
            {onToggleVoiceMuted && onStepSpoken && (
              <button
                type="button"
                onClick={onToggleVoiceMuted}
                className="ml-0.5 grid h-6 w-6 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                aria-label={voiceMuted ? "Turn the tutor's voice on" : "Mute the tutor's voice"}
                aria-pressed={!voiceMuted}
                title={voiceMuted ? "Turn voice on" : "Mute voice"}
              >
                {voiceMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>
            )}
            {autoPlay && revealed < allSteps.length && (
              <button
                type="button"
                onClick={revealAll}
                className="ml-0.5 grid h-6 w-6 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                aria-label="Show the whole board"
                title="Show the whole board"
              >
                <Eye className="h-3.5 w-3.5" />
              </button>
            )}
            {!autoPlay && questions.length > 0 && (
              <button
                type="button"
                onClick={() => setReviewIndex(0)}
                className="ml-0.5 rounded-full bg-secondary/80 px-1.5 py-0.5 text-[9px] font-semibold tabular-nums text-muted-foreground transition-colors hover:text-foreground"
                aria-label={`Review checkpoints, ${answeredCount} of ${questions.length} answered`}
              >
                {answeredCount}/{questions.length}
              </button>
            )}
          </div>
        )}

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
        {lesson && noteSteps.length > 0 ? (
          live ? (
            <div className="m-auto flex w-full max-w-2xl flex-col gap-2.5 py-1">
              {noteSteps.map((step, index) => (
                <Fragment key={`${step.label}-${index}`}>
                  <StepNote
                    step={step}
                    index={index}
                    writing={autoPlay && index === noteSteps.length - 1}
                    noteRef={registerNote(index)}
                  />
                  {gateQuestion && gateQuestion.afterStep === index + 1 && (
                    <CheckpointPanel
                      key={gateQuestion.id}
                      question={gateQuestion}
                      position={questions.indexOf(gateQuestion)}
                      total={questions.length}
                      selected={answers[gateQuestion.id]}
                      onSelect={(optionIndex) => onAnswer?.(gateQuestion.id, optionIndex)}
                      onContinue={continueGate}
                      continueLabel={
                        revealed >= allSteps.length ? "Finish checkpoints" : "Continue"
                      }
                      variant="inline"
                    />
                  )}
                </Fragment>
              ))}
              {autoPlay && revealed < allSteps.length && !gateQuestion && (
                <p className="mt-1 flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground/80">
                  <span className="inline-flex gap-0.5" aria-hidden="true">
                    <span className="h-1 w-1 animate-bounce rounded-full bg-primary/60 [animation-delay:-0.2s]" />
                    <span className="h-1 w-1 animate-bounce rounded-full bg-primary/60 [animation-delay:-0.1s]" />
                    <span className="h-1 w-1 animate-bounce rounded-full bg-primary/60" />
                  </span>
                  Writing the next step
                </p>
              )}
            </div>
          ) : (
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={`${lesson.title}-${safePage}`}
                initial={reduceMotion ? false : { opacity: 0, x: 14 }}
                animate={{ opacity: 1, x: 0 }}
                exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: -14 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="m-auto flex w-full max-w-2xl flex-col gap-2.5 py-1"
              >
                {noteSteps.map((step, index) => (
                  <StepNote
                    key={`${step.label}-${index}`}
                    step={step}
                    index={index}
                    noteRef={registerNote(noteOffset + index)}
                  />
                ))}
              </motion.div>
            </AnimatePresence>
          )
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
          onLasso={handleLasso}
          disabled={Boolean(gateQuestion)}
        />
      )}

      <AnimatePresence>
        {selection && !activeQuestion && !gateQuestion && (
          <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            className="pointer-events-auto absolute inset-x-3 bottom-16 z-40"
          >
            <div className="mx-auto flex max-w-md items-start gap-2 rounded-2xl border border-primary/30 bg-card/95 p-2.5 shadow-[0_24px_50px_-24px_hsl(var(--foreground)/0.5)] backdrop-blur-xl">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary">
                <CircleDashed className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                  Circled on the board
                </p>
                <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-[11px] leading-snug text-foreground/85">
                  {selection}
                </p>
              </div>
              <div className="flex shrink-0 flex-col gap-1">
                <button
                  type="button"
                  onClick={() => {
                    onAskSelection?.(selection);
                    setSelection(null);
                  }}
                  className="inline-flex min-h-8 items-center gap-1 rounded-full bg-primary px-3 text-[10.5px] font-semibold text-primary-foreground transition-transform active:scale-[0.98]"
                >
                  Ask about this
                </button>
                <button
                  type="button"
                  onClick={() => setSelection(null)}
                  className="inline-flex min-h-7 items-center justify-center rounded-full px-2 text-[10px] font-semibold text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  Clear
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {activeQuestion && (
          <CheckpointPanel
            key={activeQuestion.id}
            question={activeQuestion}
            position={Math.max(0, activeIndex)}
            total={questions.length}
            selected={answers[activeQuestion.id]}
            onSelect={(optionIndex) => onAnswer?.(activeQuestion.id, optionIndex)}
            variant="overlay"
            onClose={reviewQuestion ? () => setReviewIndex(null) : undefined}
            onNext={
              reviewQuestion
                ? () =>
                    setReviewIndex((current) =>
                      current === null ? 0 : Math.min(questions.length - 1, current + 1),
                    )
                : undefined
            }
            showNext={
              Boolean(reviewQuestion) && reviewIndex !== null && reviewIndex < questions.length - 1
            }
          />
        )}
      </AnimatePresence>
    </div>
  );
}
