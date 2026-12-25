import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode, RefCallback } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Crosshair,
  Eye,
  FileDown,
  Gauge,
  HelpCircle,
  Lightbulb,
  ListOrdered,
  Loader2,
  Maximize2,
  Mic,
  Pause,
  Play,
  Settings2,
  Sigma,
  SkipForward,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { MathRenderer } from "@/components/MathRenderer";
import { cn } from "@/lib/utils";
import { useWhiteboardSpeech } from "@/hooks/useWhiteboardSpeech";
import type { ExamProgramId } from "@/lib/exam-program";
import {
  isShortAnswerCorrect,
  lassoHitsRect,
  BOARD_HEADING_COLORS,
  headingColorFor,
  type BoardLesson,
  type BoardQuestion,
  type BoardStep,
  type BoardStepKind,
  type InkColorKey,
  type InkPoint,
  type InkStroke,
  type TutorMode,
} from "@/lib/whiteboard-tutor";
import {
  CAMERA_DEFAULT_ZOOM,
  zoomIn as cameraZoomIn,
  zoomOut as cameraZoomOut,
  type CameraState,
} from "@/lib/board-camera";
import { paginateStepsByHeight } from "@/lib/board-layout";
import { blocksPlainText, parseBoardMarkdown } from "@/lib/board-markdown";
import { revealedGraphemeCount, writingDurationMs } from "@/lib/board-writing";
import { toolLoadingLabels } from "@/lib/board-tools";
import { useWritingProgress } from "@/hooks/useWritingProgress";
import { InkLayer, type InkTool } from "./InkLayer";
import { BoardAnnotations } from "./BoardAnnotations";
import { BoardCameraViewport } from "./BoardCameraViewport";
import { BoardObjects } from "./BoardObjects";
import { BoardRichText } from "./BoardRichText";
import { BoardVideos } from "./BoardVideos";
import { BoardVisual } from "./BoardVisual";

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

export type BoardNarrationStatus = "idle" | "loading" | "playing" | "paused" | "blocked" | "error";

function accentColor(step: BoardStep): string {
  const heading = headingColorFor(step);
  if (heading) return BOARD_HEADING_COLORS[heading];
  if (step.accent) return BOARD_HEADING_COLORS[step.accent];
  return "hsl(var(--primary))";
}

function HandUnderline({ color }: { color: string }) {
  return (
    <svg
      viewBox="0 0 100 4"
      preserveAspectRatio="none"
      className="pointer-events-none absolute -bottom-1 left-0 h-1 w-full opacity-60"
      aria-hidden="true"
    >
      <path d="M1 2.2 C 18 1.1, 31 3.1, 48 2.1 S 79 0.9, 99 2.4" fill="none" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function StepNote({
  step,
  index,
  stepIndex,
  writing = false,
  noteRef,
  compact = false,
  speechProgress = null,
  paused = false,
  current = false,
  dimmed = false,
}: {
  step: BoardStep;
  index: number;
  /** Absolute step index used by the avatar director to point at this note. */
  stepIndex?: number;
  /** The step is being written now, so the text types in like chalk. */
  writing?: boolean;
  noteRef?: RefCallback<HTMLDivElement>;
  compact?: boolean;
  /** Playback progress for the voice currently reading this step. */
  speechProgress?: number | null;
  /** Lesson paused: freeze the chalk exactly where it is. */
  paused?: boolean;
  /** This is the one step the tutor is teaching right now. */
  current?: boolean;
  /** An already-taught step, softened so the current idea leads the eye. */
  dimmed?: boolean;
}) {
  const style = STEP_STYLES[step.kind];
  const Icon = style.icon;
  const reduceMotion = useReducedMotion();
  const color = accentColor(step);
  const plain = useMemo(
    () => `${blocksPlainText(parseBoardMarkdown(step.body))} ${step.latex ?? ""}`.trim(),
    [step.body, step.latex],
  );
  const duration = step.revealMs ?? writingDurationMs(plain);
  const { progress, finished } = useWritingProgress(
    writing,
    duration,
    speechProgress,
    reduceMotion,
    paused,
  );
  const revealed = writing
    ? revealedGraphemeCount(blocksPlainText(parseBoardMarkdown(step.body)), progress)
    : undefined;
  const showVisual = !writing || progress >= 0.42;
  const showAnnotations = !writing || progress >= 0.55;

  return (
    <motion.div
      ref={noteRef}
      data-avatar-step=""
      data-avatar-step-index={stepIndex ?? index}
      data-board-step-state={current ? "current" : dimmed ? "past" : undefined}
      initial={
        writing && !reduceMotion
          ? { opacity: 0.45, y: 6 }
          : { opacity: 0, y: 10, rotate: -0.5 }
      }
      animate={{ opacity: dimmed ? 0.58 : 1, y: 0, rotate: 0 }}
      transition={
        writing
          ? { duration: reduceMotion ? 0.12 : 0.32, ease: [0.22, 1, 0.36, 1] }
          : { type: "spring", stiffness: 380, damping: 30, delay: index * 0.055 }
      }
      className={cn(
        "relative rounded-xl border px-3 py-2.5 shadow-[0_10px_24px_-18px_hsl(var(--foreground)/0.55)] transition-shadow duration-300",
        style.card,
        compact ? "px-2.5 py-2" : "",
        writing && "board-step--writing",
        current && "ring-2 ring-primary/30 ring-offset-2 ring-offset-background/40",
      )}
      style={{ borderColor: color.startsWith("hsl") ? undefined : `${color}55` }}
    >
      <div className={cn("relative flex items-center gap-1.5", style.chip)} style={{ color }}>
        <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} />
        <span className="relative min-w-0 text-[10px] font-semibold uppercase tracking-[0.15em]">
          {step.label}
          {!compact && <HandUnderline color={color} />}
        </span>
        {step.visual && (
          <span className="ml-auto rounded-full border border-border/50 bg-card/65 px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {step.visual.kind === "geometry3d"
              ? "3D"
              : step.visual.kind === "interactive" || step.visual.kind === "embed"
                ? "Explore"
                : step.visual.kind === "chemistry"
                  ? "Equation"
                  : step.visual.kind}
          </span>
        )}
      </div>

      {step.latex && (
        <div className="mt-1.5 overflow-x-auto text-center [&_.katex]:text-[0.98rem] sm:[&_.katex]:text-[1.05rem]">
          <MathRenderer content={`$$${step.latex}$$`} />
        </div>
      )}

      {step.body && (
        <BoardRichText
          content={step.body}
          reveal={revealed}
          typing={writing && !finished}
          compact={compact}
          headingColor={step.headingColor ?? null}
          className={cn(step.latex && "mt-0.5 text-muted-foreground")}
        />
      )}

      {showVisual && step.visual && <BoardVisual visual={step.visual} compact={compact} />}
      {showVisual && step.objects && step.objects.length > 0 && (
        <BoardObjects objects={step.objects} compact={compact} />
      )}
      {showVisual && step.videos && step.videos.length > 0 && (
        <BoardVideos videos={step.videos} compact={compact} />
      )}
      {showAnnotations && step.annotations && step.annotations.length > 0 && (
        <BoardAnnotations annotations={step.annotations} color={color} visual={Boolean(step.visual)} />
      )}
    </motion.div>
  );
}

function CheckpointPanel({
  question,
  position,
  total,
  selected,
  answerText = "",
  onSelect,
  onAnswerText,
  onStatus,
  onContinue,
  continueLabel,
  onClose,
  onNext,
  showNext,
  onAskCheckpoint,
  variant = "overlay",
  language,
  examProgramId = "jupeb",
}: {
  question: BoardQuestion;
  position: number;
  total: number;
  selected: number | undefined;
  answerText?: string;
  onSelect: (optionIndex: number) => void;
  onAnswerText?: (questionId: string, text: string) => void;
  onStatus?: (status: "correct" | "incorrect" | "skipped" | "revealed") => void;
  onContinue?: () => void;
  continueLabel?: string;
  onClose?: () => void;
  onNext?: () => void;
  showNext?: boolean;
  /** Adaptive follow-up: explain the mistake or raise the challenge. */
  onAskCheckpoint?: (question: BoardQuestion, correct: boolean) => void;
  /** Inline checkpoints stay in the board flow so they never cover the note. */
  variant?: "inline" | "overlay";
  language?: string | null;
  examProgramId?: ExamProgramId;
}) {
  const reduceMotion = useReducedMotion();
  const shortAnswer = question.kind === "short_answer";
  const [checked, setChecked] = useState(false);
  const [hintOpen, setHintOpen] = useState(false);
  useEffect(() => {
    setChecked(false);
    setHintOpen(false);
  }, [question.id]);

  const answered = shortAnswer ? checked : typeof selected === "number";
  const speech = useWhiteboardSpeech({
    value: answerText,
    onChange: (next) => onAnswerText?.(question.id, next),
    language,
    examProgramId,
    disabled: !shortAnswer || answered || !onAnswerText,
  });
  const voiceFeedback = speech.error
    ? speech.error
    : speech.transcribing
      ? "Transcribing your answer…"
      : speech.notice
        ? speech.notice
        : speech.interim
          ? `Listening: ${speech.interim}`
          : speech.status === "listening"
            ? "Listening… tap the microphone to finish."
            : speech.status === "recording"
              ? "Recording your answer — tap the microphone to finish."
              : null;
  const correct = shortAnswer
    ? isShortAnswerCorrect(question, answerText)
    : answered && selected === question.correctIndex;
  const canCheck = answerText.trim().length > 0;

  const checkShortAnswer = () => {
    setChecked(true);
    onStatus?.(isShortAnswerCorrect(question, answerText) ? "correct" : "incorrect");
  };

  return (
    <motion.div
      initial={reduceMotion ? false : { opacity: 0, y: 18, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.98 }}
      transition={{ type: "spring", stiffness: 420, damping: 34 }}
      data-board-checkpoint=""
      data-avatar-checkpoint=""
      className={cn(
        "pointer-events-auto",
        variant === "inline"
          ? "relative z-30 mt-1 mb-2 max-h-[56%] shrink-0 overflow-y-auto overscroll-contain px-2 sm:px-3"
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
            {question.skill ? ` · ${question.skill}` : ""}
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

        {shortAnswer ? (
          <div className="mt-2 space-y-1.5">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={answerText}
                onChange={(event) => onAnswerText?.(question.id, event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && canCheck && !answered) checkShortAnswer();
                }}
                disabled={answered}
                placeholder="Type your answer…"
                autoComplete="off"
                spellCheck={false}
                aria-label="Your answer"
                className="min-h-10 min-w-0 flex-1 rounded-xl border border-border/70 bg-background/70 px-2.5 text-[13px] outline-none transition-colors focus:border-primary/55 focus:ring-2 focus:ring-primary/15 disabled:opacity-75"
              />
              {shortAnswer && speech.supported && !answered && onAnswerText && (
                <button
                  type="button"
                  onClick={speech.toggle}
                  className={cn(
                    "grid h-10 w-10 shrink-0 place-items-center rounded-xl border transition-colors",
                    speech.transcribing
                      ? "border-primary/45 bg-primary/10 text-primary"
                      : speech.listening
                        ? "border-destructive/40 bg-destructive/10 text-destructive"
                        : "border-border/70 bg-background/70 text-muted-foreground hover:border-primary/40 hover:text-primary",
                  )}
                  aria-label={
                    speech.transcribing
                      ? "Cancel voice answer"
                      : speech.listening
                        ? "Stop voice answer"
                        : "Answer with your voice"
                  }
                  aria-pressed={speech.listening}
                  title={
                    speech.transcribing
                      ? "Cancel transcription"
                      : speech.listening
                        ? "Finish speaking"
                        : "Speak your answer"
                  }
                >
                  {speech.transcribing ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : speech.listening ? (
                    <span className="relative grid place-items-center">
                      <span className="absolute h-5 w-5 animate-ping rounded-full bg-destructive/15" />
                      <Mic className="relative h-4 w-4" aria-hidden="true" />
                    </span>
                  ) : (
                    <Mic className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              )}
            </div>
            {voiceFeedback && shortAnswer && !answered && (
              <p
                role={speech.error ? "alert" : "status"}
                aria-live="polite"
                className={cn(
                  "flex items-start gap-1.5 rounded-lg px-2 py-1.5 text-[10.5px] leading-snug",
                  speech.error
                    ? "bg-destructive/[0.07] text-destructive"
                    : "bg-primary/[0.06] text-foreground/80",
                )}
              >
                <span className="min-w-0 flex-1 break-words">{voiceFeedback}</span>
                {speech.error && (
                  <button
                    type="button"
                    onClick={speech.dismissFeedback}
                    className="shrink-0 text-[10px] font-semibold underline underline-offset-2"
                  >
                    Dismiss
                  </button>
                )}
              </p>
            )}
            {!answered && (
              <button
                type="button"
                onClick={checkShortAnswer}
                disabled={!canCheck}
                className="inline-flex min-h-8 items-center gap-1 rounded-full bg-primary px-3 text-[11px] font-semibold text-primary-foreground transition-transform active:scale-[0.98] disabled:opacity-40"
              >
                Submit answer
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        ) : (
          <div className="mt-2 grid gap-1.5">
            {question.options.map((option, optionIndex) => {
              const isSelected = selected === optionIndex;
              const isCorrect = answered && optionIndex === question.correctIndex;
              const isWrong = answered && isSelected && !isCorrect;
              return (
                <button
                  key={`${option}-${optionIndex}`}
                  type="button"
                  onClick={() => {
                    if (answered) return;
                    onSelect(optionIndex);
                    onStatus?.(
                      optionIndex === question.correctIndex ? "correct" : "incorrect",
                    );
                  }}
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
        )}

        {question.hint && !answered && (
          <div className="mt-1.5">
            <button
              type="button"
              onClick={() => setHintOpen((value) => !value)}
              className="inline-flex items-center gap-1 text-[10px] font-semibold text-muted-foreground transition-colors hover:text-foreground"
              aria-expanded={hintOpen}
            >
              <Lightbulb className="h-3 w-3" aria-hidden="true" />
              {hintOpen ? "Hide hint" : "Need a hint?"}
            </button>
            {hintOpen && (
              <p className="mt-1 rounded-lg bg-secondary/60 px-2 py-1.5 text-[11px] leading-snug text-foreground/80">
                {question.hint}
              </p>
            )}
          </div>
        )}

        {answered && (
          <div
            className={cn(
              "mt-2 rounded-xl px-2.5 py-2 text-[11px] leading-relaxed",
              correct ? "bg-accent/10 text-foreground/85" : "bg-primary/[0.07] text-foreground/85",
            )}
            aria-live="polite"
          >
            <span className="font-semibold">
              {correct ? "Correct. " : shortAnswer ? "Not yet. " : "Not quite. "}
            </span>
            {question.explanation}
            {!correct && shortAnswer && (
              <button
                type="button"
                onClick={() => setChecked(false)}
                className="ml-1.5 font-semibold text-primary underline decoration-primary/40 underline-offset-2"
              >
                Try again
              </button>
            )}
          </div>
        )}

        {answered && onAskCheckpoint && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => onAskCheckpoint(question, correct)}
              className="inline-flex min-h-8 items-center gap-1 rounded-full border border-primary/30 bg-primary/[0.07] px-2.5 text-[10.5px] font-semibold text-primary transition-colors hover:bg-primary/15"
            >
              {correct ? (
                <Sparkles className="h-3 w-3" aria-hidden="true" />
              ) : (
                <HelpCircle className="h-3 w-3" aria-hidden="true" />
              )}
              {correct ? "Give me a harder one" : "Ask why I got it wrong"}
            </button>
          </div>
        )}

        <div className="mt-2.5 flex items-center justify-end gap-1.5">
          {onContinue && !answered && (
            <button
              type="button"
              onClick={() => {
                onStatus?.("skipped");
                onContinue();
              }}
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
  answerText?: Record<string, string>;
  checkpointState?: Record<string, "unseen" | "correct" | "incorrect" | "skipped" | "revealed">;
  onAnswer?: (questionId: string, optionIndex: number) => void;
  onAnswerText?: (questionId: string, text: string) => void;
  onCheckpointStatus?: (
    questionId: string,
    status: "correct" | "incorrect" | "skipped" | "revealed",
  ) => void;
  /** Circle-to-ask: the student's lasso selected these board notes. */
  onAskSelection?: (text: string) => void;
  /** Play only while a lesson is being delivered, not while reviewing history. */
  autoPlay?: boolean;
  /** Stop advancing the live board without revealing the rest of the lesson. */
  playbackPaused?: boolean;
  /** Changes whenever a new live turn starts, resetting the reveal. */
  playKey?: string;
  /** Step count to start revealing from (appended steps resume at the first new one). */
  startRevealed?: number;
  /** Topic drawer jump for live lessons. */
  focusStep?: { index: number; nonce: number } | null;
  onStepRevealed?: (stepCount: number) => void;
  /** A checkpoint is gating the board, so drawing is paused. */
  onCheckpointActive?: (active: boolean) => void;
  /** Floating tools rendered inside the writing viewport, above the footer. */
  dock?: ReactNode;
  /**
   * Speaks the step the board just wrote. The page owns the audio lifecycle
   * (cache, pause, stop); resolving the promise tells the board the voice for
   * this step finished, so it can move to the next one.
   */
  onStepSpoken?: (step: BoardStep, index: number, total: number) => Promise<void>;
  /** Increment to snap the camera back to the writing (dock Follow control). */
  followNonce?: number;
  /** Voice state shown on the live board so narration can be muted. */
  voiceMuted?: boolean;
  onToggleVoiceMuted?: () => void;
  /** Browser refused to start audio without a gesture. */
  narrationBlocked?: boolean;
  onResumeNarration?: () => void;
  onSkipBlockedVoice?: () => void;
  /** Playback progress for the step currently being spoken. */
  narrationProgress?: number | null;
  /** Absolute step index the voice is reading. */
  narrationStepIndex?: number | null;
  narrationStatus?: BoardNarrationStatus;
  narrationCaption?: string | null;
  narrationSpeed?: number;
  narrationPaused?: boolean;
  onNarrationSpeed?: () => void;
  onToggleNarrationPause?: () => void;
  onStopNarration?: () => void;
  /** Adaptive checkpoint follow-up: explain the mistake or raise the challenge. */
  onAskCheckpoint?: (question: BoardQuestion, correct: boolean) => void;
  /** Continue to the next idea after the board is complete. */
  onContinueLesson?: () => void;
  /** Opens the printable lesson. */
  onExport?: () => void;
  /** Opens lesson settings (voice, language, tutor style). */
  onOpenSettings?: () => void;
  /** Force the compact note style. */
  compact?: boolean;
  /** Current lesson language / programme for checkpoint voice input. */
  speechLanguage?: string | null;
  examProgramId?: ExamProgramId;
}

/**
 * The paper. Notes mode packs finished notes into pages; live mode writes the
 * real streamed steps one at a time, types each note in sync with the voice,
 * pauses at checkpoints and lets the student circle any note to ask about it.
 * Ink, camera and annotations share one transformed surface.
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
  answerText = {},
  checkpointState = {},
  onAnswer,
  onAnswerText,
  onCheckpointStatus,
  onAskSelection,
  autoPlay = false,
  playbackPaused = false,
  playKey = "",
  startRevealed = 1,
  focusStep = null,
  followNonce = 0,
  onStepRevealed,
  onCheckpointActive,
  dock,
  onStepSpoken,
  voiceMuted = false,
  onToggleVoiceMuted,
  narrationBlocked = false,
  onResumeNarration,
  onSkipBlockedVoice,
  narrationProgress = null,
  narrationStepIndex = null,
  narrationStatus = "idle",
  narrationCaption = null,
  narrationSpeed = 1,
  narrationPaused = false,
  onNarrationSpeed,
  onToggleNarrationPause,
  onStopNarration,
  onAskCheckpoint,
  onContinueLesson,
  onExport,
  onOpenSettings,
  compact: forcedCompact,
  speechLanguage,
  examProgramId = "jupeb",
}: LessonBoardProps) {
  const reduceMotion = useReducedMotion();
  const live = mode === "live";
  const allSteps = useMemo(() => lesson?.steps ?? [], [lesson]);
  const questions = useMemo(() => lesson?.questions ?? [], [lesson]);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const noteRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const [bodyHeight, setBodyHeight] = useState(600);
  const [camera, setCamera] = useState<CameraState>({
    zoom: CAMERA_DEFAULT_ZOOM,
    x: 0,
    y: 0,
  });
  const [loadingIndex, setLoadingIndex] = useState(0);

  const [revealed, setRevealed] = useState(0);
  /** The play cycle whose initial reveal has actually been applied. */
  const [syncedPlayCycle, setSyncedPlayCycle] = useState("");
  const [continuedIds, setContinuedIds] = useState<string[]>([]);
  const [reviewIndex, setReviewIndex] = useState<number | null>(null);
  const [selection, setSelection] = useState<string | null>(null);
  /** Checkpoint id whose step has finished being taught, so the panel can dock. */
  const [armedGateId, setArmedGateId] = useState<string | null>(null);

  const toolLabels = useMemo(() => toolLoadingLabels(), []);

  useEffect(() => {
    const node = bodyRef.current;
    if (!node) return;
    const measure = () => setBodyHeight(node.clientHeight || 600);
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!busy) {
      setLoadingIndex(0);
      return;
    }
    const timer = window.setInterval(() => {
      setLoadingIndex((value) => (value + 1) % Math.max(1, toolLabels.length));
    }, 1_800);
    return () => window.clearInterval(timer);
  }, [busy, toolLabels.length]);

  // A new turn starts the live reveal again from the first step and a new
  // camera; the paper should not stay zoomed into the previous answer.
  useEffect(() => {
    setCamera({ zoom: CAMERA_DEFAULT_ZOOM, x: 0, y: 0 });
  }, [playKey, lesson?.title]);

  const playCycleKey = `${playKey ?? ""}:${autoPlay ? "play" : "hold"}:${startRevealed ?? 1}`;

  useEffect(() => {
    if (!live) return;
    setContinuedIds([]);
    setReviewIndex(null);
    setSelection(null);
    setRevealed(
      allSteps.length
        ? autoPlay
          ? Math.min(allSteps.length, Math.max(1, startRevealed))
          : allSteps.length
        : 0,
    );
    setSyncedPlayCycle(playCycleKey);
  }, [allSteps.length, autoPlay, live, playCycleKey, startRevealed]);

  useEffect(() => {
    setArmedGateId(null);
  }, [playKey, revealed]);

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

  const pendingGateQuestion =
    live && autoPlay
      ? questions.find(
          (question) => question.afterStep === revealed && !continuedIds.includes(question.id),
        ) ?? null
      : null;
  const gateQuestion =
    pendingGateQuestion && armedGateId === pendingGateQuestion.id ? pendingGateQuestion : null;
  const gateActive = Boolean(gateQuestion);

  useEffect(() => {
    onCheckpointActive?.(gateActive);
    return () => onCheckpointActive?.(false);
  }, [gateActive, onCheckpointActive]);

  // The beat clock. When narration is enabled the board follows the tutor's
  // voice instead of a fixed timer, so the writing and the speaking land on
  // the same beat. A gated step is still spoken — the tutor explains, then the
  // checkpoint docks — but the board never auto-advances past it. Pausing only
  // freezes the clock; the page keeps the audio alive so resume continues the
  // voice from the same word instead of restarting the step.
  useEffect(() => {
    if (!live || !autoPlay || revealed <= 0) return;
    if (playbackPaused) return;
    // The reset effect applies the new play cycle's starting step on the next
    // render. Skip the stale reveal count in this commit so the final step is
    // never spoken first when a lesson starts or resumes.
    if (syncedPlayCycle !== playCycleKey) return;

    const step = allSteps[revealed - 1];
    if (!step) return;
    const isLast = revealed >= allSteps.length;
    const pendingGate = questions.find(
      (question) => question.afterStep === revealed && !continuedIds.includes(question.id),
    );
    const writingMs = step
      ? step.revealMs ??
        writingDurationMs(
          `${blocksPlainText(parseBoardMarkdown(step.body))} ${step.latex ?? ""}`.trim(),
        )
      : 0;
    const spoken = onStepSpoken && !voiceMuted
      ? onStepSpoken(step, revealed - 1, allSteps.length)
      : null;
    const advance = () => setRevealed((value) => Math.min(allSteps.length, value + 1));

    if (pendingGate) {
      // The checkpoint docks only after the tutor finishes speaking (or, when
      // muted, after the note finishes writing), so the question never covers a
      // step the student has not heard yet. A blocked voice holds here until
      // the student turns sound on or skips it.
      let settled = false;
      if (spoken) {
        void spoken
          .catch(() => undefined)
          .finally(() => {
            if (settled) return;
            settled = true;
            setArmedGateId(pendingGate.id);
          });
        return () => {
          settled = true;
        };
      }
      const delay = reduceMotion ? 220 : writingMs + 400;
      const timer = window.setTimeout(() => {
        setArmedGateId(pendingGate.id);
      }, delay);
      return () => window.clearTimeout(timer);
    }

    if (isLast) {
      // The last step still gets taught aloud; there is simply nothing to
      // advance to afterwards.
      if (spoken) void spoken.catch(() => undefined);
      return;
    }

    // Muted lessons pace themselves by the writing time instead of jumping
    // ahead after a fixed 1.5s while the note is still being written. When the
    // tutor is speaking, the voice owns the beat; a long watchdog only guards
    // against a hung synthesis promise, never cutting off a slow TTS reply or
    // a long sentence mid-speech.
    const timer = spoken
      ? window.setTimeout(advance, 120_000)
      : window.setTimeout(advance, reduceMotion ? 220 : Math.min(9_000, writingMs + 900));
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
    };
  }, [
    allSteps,
    allSteps.length,
    autoPlay,
    continuedIds,
    live,
    onStepSpoken,
    playCycleKey,
    playbackPaused,
    questions,
    reduceMotion,
    revealed,
    syncedPlayCycle,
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
          const body = blocksPlainText(parseBoardMarkdown(step.body));
          const visual = step.visual?.title ? ` [${step.visual.title}]` : "";
          picked.push(`${step.label}: ${body}${step.latex ? ` (${step.latex})` : ""}${visual}`);
        }
      });
      setSelection(picked.length ? picked.join("\n") : null);
    },
    [allSteps],
  );

  const compact = forcedCompact ?? bodyHeight < 420;
  const pages = useMemo(
    () =>
      !live && lesson
        ? paginateStepsByHeight(lesson.steps, questions, {
            maxHeight: Math.max(260, bodyHeight - 12),
            // Notes keep the two-notes-per-page contract; only very short
            // phones drop to one so a note is never crushed.
            perPage: bodyHeight < 300 ? 1 : 2,
            compact,
            includeCheckpoints: false,
          })
        : [],
    [bodyHeight, compact, lesson, live, questions],
  );
  const total = pages.length;
  const safePage = Math.min(Math.max(0, pageIndex), Math.max(0, total - 1));
  const pagePlan = pages[safePage];
  const noteSteps = live ? allSteps.slice(0, revealed) : (pagePlan?.steps ?? []);
  const noteOffset = live
    ? 0
    : pages.slice(0, safePage).reduce((sum, page) => sum + page.steps.length, 0);
  const canPage = !live && total > 1;
  const answeredCount = questions.filter((question) => {
    const state = checkpointState[question.id];
    if (state === "correct" || state === "incorrect") return true;
    if (question.kind === "short_answer") return false;
    return Number.isInteger(answers[question.id]);
  }).length;

  const reviewQuestion =
    live && !autoPlay && reviewIndex !== null ? questions[reviewIndex] ?? null : null;
  // The card is a docked footer in the board flow, so it shrinks the writing
  // area instead of covering the note.
  const activeQuestion = reviewQuestion ?? gateQuestion;
  const activeIndex = activeQuestion ? questions.indexOf(activeQuestion) : -1;
  const gateId = gateQuestion?.id ?? "";
  const narrationVisible = narrationStatus !== "idle" && !voiceMuted;
  const spokenStepIndex = narrationStepIndex ?? (live && autoPlay ? revealed - 1 : null);
  const showContinue = Boolean(
    onContinueLesson &&
      !busy &&
      !gateQuestion &&
      allSteps.length > 0 &&
      revealed >= allSteps.length &&
      (!autoPlay || narrationStatus === "idle"),
  );

  // Guided delivery: one current board step, a slim orientation rail above the
  // paper, and past steps softened so the eye always knows where the tutor is.
  const currentBoardStepIndex =
    live && autoPlay && allSteps.length
      ? Math.min(allSteps.length - 1, Math.max(0, (revealed || 1) - 1))
      : null;
  const guideStepIndex = gateQuestion
    ? Math.min(allSteps.length - 1, Math.max(0, gateQuestion.afterStep - 1))
    : currentBoardStepIndex;
  const guideStep = guideStepIndex != null ? allSteps[guideStepIndex] : null;
  const lessonComplete = Boolean(
    live &&
      autoPlay &&
      allSteps.length > 0 &&
      !gateQuestion &&
      revealed >= allSteps.length &&
      !busy &&
      (!narrationVisible),
  );
  const showGuide =
    live && Boolean(lesson) && allSteps.length > 1 && (autoPlay || Boolean(gateQuestion));
  const guideMode = gateQuestion
    ? "checkpoint"
    : lessonComplete
      ? "complete"
      : playbackPaused || narrationPaused
        ? "paused"
        : narrationStatus === "loading"
          ? "loading"
          : "teaching";
  const guideNumber = guideStepIndex != null ? guideStepIndex + 1 : 0;
  const guideKicker =
    guideMode === "checkpoint"
      ? `Your turn · Checkpoint after step ${guideNumber}`
      : guideMode === "complete"
        ? "Lesson complete"
        : guideMode === "paused"
          ? `Step ${guideNumber} of ${allSteps.length} · Paused`
          : guideMode === "loading"
            ? `Step ${guideNumber} of ${allSteps.length} · Starting the voice`
            : `Step ${guideNumber} of ${allSteps.length} · Now teaching`;
  const guideTitle =
    guideMode === "checkpoint"
      ? "Your turn — show what you know"
      : guideMode === "complete"
        ? "All steps are on the board — review or keep going"
        : guideStep?.label?.trim() || "Guided lesson";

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

  // Camera follow: a new live step should be on screen as it is written.
  useEffect(() => {
    if (!live || !autoPlay || revealed <= 0) return;
    const node = bodyRef.current;
    if (!node) return;
    const timer = window.setTimeout(() => {
      if (typeof node.scrollTo === "function") {
        node.scrollTo({ top: node.scrollHeight, behavior: reduceMotion ? "auto" : "smooth" });
      } else {
        node.scrollTop = node.scrollHeight;
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [autoPlay, live, reduceMotion, revealed]);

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

  // Camera follow: snap back to the newest writing, unzoomed.
  const followTutor = useCallback(() => {
    setCamera({ zoom: CAMERA_DEFAULT_ZOOM, x: 0, y: 0 });
    const node = bodyRef.current;
    node?.scrollTo({
      top: node.scrollHeight,
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [reduceMotion]);

  // The dock's Follow-tutor control snaps the camera through this nonce.
  const followNonceRef = useRef(0);
  useEffect(() => {
    if (!followNonce || followNonce === followNonceRef.current) return;
    followNonceRef.current = followNonce;
    followTutor();
  }, [followNonce, followTutor]);

  const zoomLabel = `${Math.round(camera.zoom * 100)}%`;
  const boardControls = lesson ? (
    <div className="pointer-events-auto flex shrink-0 items-center gap-0.5 rounded-full border border-border/50 bg-card/80 px-1 py-0.5 shadow-sm backdrop-blur">
      <button
        type="button"
        onClick={() => setCamera((state) => cameraZoomOut(state))}
        className="grid h-6 w-6 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        aria-label="Zoom out"
        title="Zoom out"
      >
        <ZoomOut className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => setCamera({ zoom: CAMERA_DEFAULT_ZOOM, x: 0, y: 0 })}
        className="min-w-8 rounded-full px-0.5 text-center text-[9px] font-semibold tabular-nums text-muted-foreground transition-colors hover:text-foreground"
        aria-label={`Reset zoom, ${zoomLabel}`}
        title="Reset zoom"
      >
        {zoomLabel}
      </button>
      <button
        type="button"
        onClick={() => setCamera((state) => cameraZoomIn(state))}
        className="grid h-6 w-6 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        aria-label="Zoom in"
        title="Zoom in"
      >
        <ZoomIn className="h-3.5 w-3.5" />
      </button>
      {camera.zoom > 1.01 && (
        <button
          type="button"
          onClick={() => setCamera({ zoom: CAMERA_DEFAULT_ZOOM, x: 0, y: 0 })}
          className="grid h-6 w-6 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          aria-label="Fit the board"
          title="Fit the board"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      )}
      {onExport && (
        <button
          type="button"
          onClick={onExport}
          className="grid h-6 w-6 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          aria-label="Export lesson as PDF"
          title="Export as PDF"
        >
          <FileDown className="h-3.5 w-3.5" />
        </button>
      )}
      {onOpenSettings && (
        <button
          type="button"
          onClick={onOpenSettings}
          className="grid h-6 w-6 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          aria-label="Lesson settings"
          title="Lesson settings"
        >
          <Settings2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  ) : null;

  return (
    <div ref={rootRef} data-avatar-board="" className="board-paper flex min-h-[250px] flex-1 flex-col">
      <div className="pointer-events-none relative z-30 flex items-start justify-between gap-2 pl-10 pr-3 pt-3">
        <div className="min-w-0">
          <p className="text-[9px] font-semibold uppercase tracking-[0.2em] text-muted-foreground/80">
            {live ? "Live lesson" : "Whiteboard"}
          </p>
          <h2 className="mt-0.5 truncate text-sm font-semibold sm:text-base">
            {lesson?.title ?? (busy ? "Setting up the board…" : "Board is empty")}
          </h2>
        </div>

        <div className="pointer-events-auto flex shrink-0 items-center gap-1">
          {boardControls}

          {live && lesson && (
            <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-border/50 bg-card/80 px-2 py-1 shadow-sm backdrop-blur">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary/60" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-primary" />
              </span>
              <div className="hidden h-1 w-10 overflow-hidden rounded-full bg-secondary xs:block sm:w-12">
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
            <div className="flex items-center gap-1 rounded-full border border-border/50 bg-card/80 px-1 py-1 shadow-sm backdrop-blur">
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
      </div>

      {showGuide && (
        <div
          data-board-guide=""
          data-board-guide-mode={guideMode}
          data-board-guide-step={guideStepIndex ?? undefined}
          className="relative z-20 px-4 pt-1 sm:px-6"
        >
          <div className="mx-auto flex max-w-2xl items-center gap-2.5 rounded-2xl border border-primary/20 bg-card/85 px-2.5 py-2 shadow-[0_16px_34px_-28px_hsl(var(--primary)/0.65)] backdrop-blur">
            <span
              className={cn(
                "grid h-7 w-7 shrink-0 place-items-center rounded-full text-[11px] font-bold tabular-nums",
                guideMode === "checkpoint"
                  ? "bg-primary/12 text-primary"
                  : guideMode === "complete"
                    ? "bg-accent/15 text-accent"
                    : "bg-primary/10 text-primary",
              )}
              aria-hidden="true"
            >
              {guideMode === "complete" ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : guideMode === "checkpoint" ? (
                <HelpCircle className="h-4 w-4" />
              ) : (
                guideNumber
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[8.5px] font-bold uppercase tracking-[0.15em] text-primary/80">
                {guideKicker}
              </p>
              <p
                className="truncate text-[12px] font-semibold leading-tight text-foreground"
                aria-live="polite"
              >
                {guideTitle}
              </p>
            </div>
            <div className="hidden shrink-0 items-center gap-1 xs:flex" aria-hidden="true">
              {allSteps.map((step, index) => {
                const done =
                  lessonComplete ||
                  (guideStepIndex != null &&
                    (index < guideStepIndex ||
                      (guideMode === "checkpoint" && index <= guideStepIndex)));
                const active = index === guideStepIndex && guideMode !== "complete";
                return (
                  <span
                    key={`guide-${step.id ?? index}`}
                    title={step.label}
                    className={cn(
                      "h-1.5 rounded-full transition-all duration-500",
                      active
                        ? "w-5 bg-primary"
                        : done
                          ? "w-2.5 bg-primary/55"
                          : "w-2.5 bg-border",
                    )}
                  />
                );
              })}
            </div>
          </div>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col">
        <BoardCameraViewport
          state={camera}
          onStateChange={setCamera}
          panEnabled={tool === "hand" && camera.zoom > 1.01}
        >
        <div
          ref={bodyRef}
          data-avatar-board-scroll=""
          className={cn(
            "relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 pt-2 sm:px-6",
            narrationVisible ? "pb-32" : "pb-16",
          )}
        >
          {lesson && noteSteps.length > 0 ? (
            live ? (
              <div className="m-auto flex w-full max-w-2xl flex-col gap-2.5 py-1">
                {lesson.objects && lesson.objects.length > 0 && (
                  <BoardObjects objects={lesson.objects} compact={compact} />
                )}
                {noteSteps.map((step, index) => {
                  const isCurrentStep =
                    autoPlay &&
                    currentBoardStepIndex != null &&
                    index === currentBoardStepIndex;
                  const isPastStep =
                    autoPlay &&
                    currentBoardStepIndex != null &&
                    index < currentBoardStepIndex;
                  return (
                    <Fragment key={step.id ?? `${step.label}-${index}`}>
                      <StepNote
                        step={step}
                        index={index}
                        stepIndex={index}
                        writing={autoPlay && isCurrentStep}
                        compact={compact}
                        speechProgress={
                          spokenStepIndex === index ? narrationProgress : null
                        }
                        paused={playbackPaused}
                        current={isCurrentStep}
                        dimmed={isPastStep}
                        noteRef={registerNote(index)}
                      />
                    </Fragment>
                  );
                })}
                {showContinue && onContinueLesson && (
                  <div className="mt-1 flex justify-center pb-1">
                    <button
                      type="button"
                      onClick={onContinueLesson}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-[11.5px] font-semibold text-primary-foreground shadow-sm transition-transform active:scale-[0.98]"
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      Keep teaching
                    </button>
                  </div>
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
                  {safePage === 0 && lesson.objects && lesson.objects.length > 0 && (
                    <BoardObjects objects={lesson.objects} compact={compact} />
                  )}
                  {noteSteps.map((step, index) => (
                    <StepNote
                      key={step.id ?? `${step.label}-${index}`}
                      step={step}
                      index={index}
                      stepIndex={noteOffset + index}
                      compact={compact}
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
                  <p className="mt-4 text-sm text-muted-foreground">
                    {toolLabels[loadingIndex] ?? "Writing the lesson on the board"}…
                  </p>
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
      </BoardCameraViewport>

      <AnimatePresence>
        {narrationVisible && (
          <motion.div
            data-board-narration=""
            data-narration-state={narrationBlocked ? "blocked" : narrationStatus}
            initial={reduceMotion ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-auto absolute inset-x-2 bottom-[4.4rem] z-40"
          >
            <div className="mx-auto max-w-xl rounded-2xl border border-primary/25 bg-card/95 px-2.5 py-2 shadow-[0_18px_38px_-22px_hsl(var(--foreground)/0.55)] backdrop-blur-xl">
              <div className="flex items-center gap-2">
              {narrationBlocked ? (
                <>
                  <button
                    type="button"
                    onClick={onResumeNarration}
                    className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full bg-primary px-3 text-[10.5px] font-semibold text-primary-foreground transition-transform active:scale-[0.98]"
                  >
                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Turn on sound
                  </button>
                  <div className="min-w-0 flex-1" aria-live="polite">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-[8.5px] font-bold uppercase tracking-[0.15em] text-muted-foreground">
                        Sound is off
                      </p>
                      {spokenStepIndex != null && allSteps.length > 0 && (
                        <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-[0.1em] text-primary">
                          Step {Math.min(allSteps.length, spokenStepIndex + 1)} of {allSteps.length}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-foreground/85">
                      {narrationCaption?.trim() || "Tap to hear this step."}
                    </p>
                  </div>
                  {onSkipBlockedVoice && (
                    <button
                      type="button"
                      onClick={onSkipBlockedVoice}
                      className="inline-flex min-h-7 shrink-0 items-center rounded-full border border-border/60 px-2 text-[9.5px] font-semibold text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                    >
                      Skip voice
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onToggleNarrationPause}
                    disabled={narrationStatus === "loading"}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary/10 text-primary transition-colors hover:bg-primary/15 disabled:opacity-50"
                    aria-label={narrationPaused ? "Resume the narration" : "Pause the narration"}
                    title={narrationPaused ? "Resume voice" : "Pause voice"}
                  >
                    {narrationStatus === "loading" ? (
                      <span className="h-3 w-3 animate-spin rounded-full border-2 border-primary/30 border-t-primary" />
                    ) : narrationPaused ? (
                      <Play className="h-3.5 w-3.5 fill-current" />
                    ) : (
                      <Pause className="h-3.5 w-3.5 fill-current" />
                    )}
                  </button>
                  <div className="min-w-0 flex-1" aria-live="polite">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-[8.5px] font-bold uppercase tracking-[0.15em] text-muted-foreground">
                        {narrationStatus === "loading"
                          ? "Starting the voice"
                          : narrationStatus === "paused"
                            ? "Voice paused"
                            : narrationStatus === "error"
                              ? "Voice unavailable"
                              : "Tutor speaking"}
                      </p>
                      {spokenStepIndex != null && allSteps.length > 0 && (
                        <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-[0.1em] text-primary">
                          Step {Math.min(allSteps.length, spokenStepIndex + 1)} of {allSteps.length}
                        </span>
                      )}
                      {spokenStepIndex != null && allSteps[spokenStepIndex]?.label && (
                        <span className="min-w-0 truncate text-[8.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground/80">
                          · {allSteps[spokenStepIndex].label}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-foreground/85">
                      {narrationCaption?.trim() || "The tutor is explaining this step."}
                    </p>
                    {narrationStatus !== "loading" && narrationStatus !== "error" && (
                      <div
                        className="mt-1.5 h-1 overflow-hidden rounded-full bg-secondary"
                        role="progressbar"
                        aria-label="Narration progress"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round((narrationProgress ?? 0) * 100)}
                      >
                        <div
                          className="h-full rounded-full bg-primary transition-[width] duration-150 ease-linear"
                          style={{
                            width: `${Math.min(100, Math.max(0, (narrationProgress ?? 0) * 100))}%`,
                          }}
                        />
                      </div>
                    )}
                  </div>
                  {onNarrationSpeed && (
                    <button
                      type="button"
                      onClick={onNarrationSpeed}
                      className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded-full border border-border/60 px-1.5 text-[9px] font-semibold tabular-nums text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                      aria-label={`Change narration speed, currently ${narrationSpeed} times`}
                      title="Change speed"
                    >
                      <Gauge className="h-3 w-3" />
                      {narrationSpeed}x
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onStopNarration}
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                    aria-label="Stop the narration"
                    title="Stop voice"
                  >
                    <Square className="h-3 w-3 fill-current" />
                  </button>
                </>
              )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {selection && !activeQuestion && !gateQuestion && (
          <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            className={cn(
              "pointer-events-auto absolute inset-x-3 z-40",
              narrationVisible ? "bottom-[8.8rem]" : "bottom-16",
            )}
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
      {dock}
      </div>

      <AnimatePresence>
        {activeQuestion && (
          <CheckpointPanel
            key={activeQuestion.id}
            question={activeQuestion}
            position={Math.max(0, activeIndex)}
            total={questions.length}
            selected={answers[activeQuestion.id]}
            answerText={answerText[activeQuestion.id] ?? ""}
            onSelect={(optionIndex) => onAnswer?.(activeQuestion.id, optionIndex)}
            onAnswerText={onAnswerText}
            onStatus={(status) => onCheckpointStatus?.(activeQuestion.id, status)}
            onContinue={gateQuestion && activeQuestion.id === gateQuestion.id ? continueGate : undefined}
            continueLabel={revealed >= allSteps.length ? "Finish checkpoints" : "Continue"}
            onAskCheckpoint={onAskCheckpoint}
            variant="inline"
            language={speechLanguage}
            examProgramId={examProgramId}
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
