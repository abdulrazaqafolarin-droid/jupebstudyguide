import { motion, useReducedMotion } from "framer-motion";
import { ArrowRight, Check, Loader2, PenLine, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import type { LessonPlan, TutorMode, TutorPhase } from "@/lib/whiteboard-tutor";
import { TutorOrb } from "./TutorOrb";

interface LessonPlanPreviewProps {
  prompt: string;
  subject: string | null;
  mode: TutorMode;
  plan: LessonPlan | null;
  phase: TutorPhase;
  /** The board has at least one finished step. */
  boardReady: boolean;
  onOpenBoard: () => void;
  onSkip: () => void;
}

function statusCopy(phase: TutorPhase, plan: LessonPlan | null, boardReady: boolean): string {
  if (boardReady) return "The board is ready. Opening it now…";
  if (phase === "error") return "The tutor hit a problem. Read the message below and retry.";
  if (!plan) return "Working out the best route through your question…";
  if (phase === "streaming") return "Sketching the steps and checking the working…";
  return "Writing the plan before the first mark goes on the board…";
}

/**
 * The pause between "send" and "board". It shows the student's own request and
 * the tutor's real plan, then hands over to the paper once the first steps are
 * ready. Nothing here is a decorative loading screen: every line comes from the
 * turn that is actually running.
 */
export function LessonPlanPreview({
  prompt,
  subject,
  mode,
  plan,
  phase,
  boardReady,
  onOpenBoard,
  onSkip,
}: LessonPlanPreviewProps) {
  const reduceMotion = useReducedMotion();
  const steps = plan?.steps ?? [];
  const copy = statusCopy(phase, plan, boardReady);

  return (
    <div className="board-paper flex min-h-[250px] flex-1 flex-col overflow-hidden">
      <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 pb-6 pt-4 sm:px-6">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-3">
          <div className="flex items-center gap-3">
            <TutorOrb size={38} state={phase === "error" ? "error" : boardReady ? "idle" : "thinking"} />
            <div className="min-w-0">
              <p className="text-[9px] font-semibold uppercase tracking-[0.2em] text-primary">
                Planning · {mode === "live" ? "Live lesson" : "Board notes"}
              </p>
              <h2 className="truncate text-base font-semibold">Before we start writing</h2>
            </div>
          </div>

          <div className="theme-paper-note rounded-2xl border border-border/60 bg-card/80 px-3.5 py-2.5">
            <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Your request
            </p>
            <p className="mt-1 text-[13px] leading-snug text-foreground/90">{prompt}</p>
            {subject && (
              <span className="mt-2 inline-flex rounded-full bg-secondary/80 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                {subject}
              </span>
            )}
          </div>

          <div className="relative overflow-hidden rounded-2xl border border-border/60 bg-card/70 px-3.5 py-3.5">
            <span
              className="pointer-events-none absolute bottom-6 left-[1.15rem] top-12 w-px bg-gradient-to-b from-primary/40 via-primary/15 to-transparent"
              aria-hidden="true"
            />
            <div className="flex items-center gap-2">
              <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                {plan?.title ?? "Building the lesson plan"}
              </p>
            </div>

            {steps.length ? (
              <motion.ol
                initial="hidden"
                animate="show"
                variants={{
                  hidden: {},
                  show: {
                    transition: { staggerChildren: reduceMotion ? 0 : 0.11, delayChildren: 0.08 },
                  },
                }}
                className="relative mt-3 space-y-3"
                aria-label="Lesson plan"
              >
                {steps.map((step, index) => {
                  // A plan is not progress: until the board is ready no step is
                  // complete. The pulsing marker shows the tutor is still on it.
                  const done = boardReady;
                  const active = !boardReady && index === steps.length - 1;
                  return (
                    <motion.li
                      key={`${step}-${index}`}
                      variants={{
                        hidden: { opacity: 0, transform: reduceMotion ? "none" : "translateY(7px)" },
                        show: {
                          opacity: 1,
                          transform: "translateY(0px)",
                          transition: { type: "spring", stiffness: 360, damping: 30 },
                        },
                      }}
                      className="relative flex gap-2.5 pl-0.5"
                    >
                      <span
                        className={cn(
                          "relative z-10 grid h-6 w-6 shrink-0 place-items-center rounded-full border text-[10px] font-bold",
                          done
                            ? "border-accent/40 bg-accent/15 text-accent"
                            : active
                              ? "border-primary/50 bg-primary/15 text-primary"
                              : "border-border/70 bg-card text-muted-foreground",
                        )}
                        aria-hidden="true"
                      >
                        {done ? <Check className="h-3 w-3" strokeWidth={2.8} /> : index + 1}
                      </span>
                      <span
                        className={cn(
                          "min-w-0 flex-1 pt-0.5 text-[12.5px] leading-snug",
                          done ? "text-foreground/80" : "text-foreground/60",
                        )}
                      >
                        {step}
                      </span>
                      {active && (
                        <PenLine className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-pulse text-primary/70" aria-hidden="true" />
                      )}
                    </motion.li>
                  );
                })}
              </motion.ol>
            ) : (
              <div className="mt-4 space-y-2" aria-hidden="true">
                {[68, 84, 56, 74].map((width, index) => (
                  <div key={width} className="flex items-center gap-2.5">
                    <span className="h-6 w-6 animate-pulse rounded-full bg-muted-foreground/10" />
                    <span
                      className="h-3 animate-pulse rounded-full bg-muted-foreground/10"
                      style={{ width: `${width}%`, animationDelay: `${index * 120}ms` }}
                    />
                  </div>
                ))}
              </div>
            )}

            <div className="mt-4 flex items-center gap-2 rounded-xl bg-secondary/55 px-2.5 py-2" role="status">
              {phase === "error" ? (
                <span className="h-2 w-2 rounded-full bg-destructive" aria-hidden="true" />
              ) : boardReady ? (
                <Check className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              ) : (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden="true" />
              )}
              <p className="min-w-0 flex-1 text-[11px] leading-snug text-muted-foreground">{copy}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onSkip}
              className="rounded-full px-3 py-2 text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-secondary/70 hover:text-foreground"
            >
              Skip the plan
            </button>
            <button
              type="button"
              onClick={onOpenBoard}
              disabled={!boardReady}
              className="inline-flex min-h-10 items-center gap-2 rounded-full bg-primary px-4 py-2 text-[12px] font-semibold text-primary-foreground shadow-sm transition-transform active:scale-[0.98] disabled:opacity-40"
            >
              Open the board
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
