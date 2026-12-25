import { CheckCircle2, Flag, Plus, RotateCcw, Share2, Sparkles, Target } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { WhiteboardSession } from "@/lib/whiteboard-tutor";
import type { WhiteboardContinuationLink } from "@/lib/whiteboard-mastery";
import { findWeakCheckpoint } from "@/lib/whiteboard-learner-memory";

interface LessonCompleteSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  session: WhiteboardSession | null;
  onShare: () => void;
  onNewLesson: () => void;
  onReopen: () => void;
  /** Student-paced continuation: keep going with the next idea. */
  onContinueLesson?: () => void;
  /** Account mastery continuation links (spaced review / past questions). */
  continuationLinks?: WhiteboardContinuationLink[];
  onOpenContinuation?: (link: WhiteboardContinuationLink) => void;
}

export function LessonCompleteSheet({
  open,
  onOpenChange,
  session,
  onShare,
  onNewLesson,
  onReopen,
  onContinueLesson,
  continuationLinks = [],
  onOpenContinuation,
}: LessonCompleteSheetProps) {
  if (!session) return null;
  const questions = session.board?.questions ?? [];
  const answered = questions.filter((question) =>
    question.kind === "short_answer"
      ? session.checkpointState?.[question.id] === "correct" ||
        session.checkpointState?.[question.id] === "incorrect"
      : Number.isInteger(session.answers?.[question.id]),
  );
  const correct = questions.filter((question) =>
    session.checkpointState?.[question.id] === "correct" ||
    (question.kind !== "short_answer" &&
      Number.isInteger(session.answers?.[question.id]) &&
      session.answers[question.id] === question.correctIndex),
  ).length;
  const skipped = questions.filter(
    (question) => session.checkpointState?.[question.id] === "skipped",
  ).length;
  const topics = (session.plan?.steps ?? session.board?.steps.map((step) => step.label) ?? []).slice(0, 5);
  const weakCheckpoint = findWeakCheckpoint(session);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[min(92vw,26rem)] gap-0 overflow-hidden rounded-[1.5rem] border-border/60 bg-card/95 p-0 backdrop-blur-xl">
        <div className="relative overflow-hidden border-b border-border/60 px-5 pb-4 pt-5">
          <span
            className="pointer-events-none absolute -right-9 -top-12 h-32 w-32 rounded-full bg-primary/20 blur-2xl"
            aria-hidden="true"
          />
          <DialogHeader className="relative text-left">
            <span className="grid h-10 w-10 place-items-center rounded-2xl bg-accent/15 text-accent">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            </span>
            <DialogTitle className="mt-3 text-[19px] leading-tight">Lesson wrapped</DialogTitle>
            <DialogDescription className="mt-1 text-[12px] leading-relaxed">
              You worked through <span className="font-semibold text-foreground">{session.title}</span>.
              The board and transcript are saved in your lesson history.
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className="space-y-3 px-5 py-4">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-border/60 bg-background/55 px-3 py-2.5">
              <p className="flex items-center gap-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                <Target className="h-3 w-3" aria-hidden="true" />
                Checkpoints
              </p>
              <p className="mt-1 text-[17px] font-bold tabular-nums">
                {questions.length ? `${correct}/${questions.length}` : "—"}
              </p>
              <p className="text-[10px] text-muted-foreground">
                {questions.length ? `${answered.length} answered${skipped ? ` · ${skipped} skipped` : ""}` : "Notes lesson"}
              </p>
            </div>
            <div className="rounded-xl border border-border/60 bg-background/55 px-3 py-2.5">
              <p className="flex items-center gap-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                <Flag className="h-3 w-3" aria-hidden="true" />
                Board steps
              </p>
              <p className="mt-1 text-[17px] font-bold tabular-nums">{session.board?.steps.length ?? 0}</p>
              <p className="text-[10px] text-muted-foreground">
                {session.sources.length
                  ? `${session.sources.length} source${session.sources.length === 1 ? "" : "s"}`
                  : "No sources attached"}
              </p>
            </div>
          </div>

          {topics.length > 0 && (
            <div>
              <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                Covered
              </p>
              <ul className="mt-1.5 space-y-1">
                {topics.map((topic) => (
                  <li key={topic} className="flex items-start gap-1.5 text-[11.5px] leading-snug text-foreground/80">
                    <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-accent" aria-hidden="true" />
                    {topic}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {weakCheckpoint && (
            <div className="flex items-start gap-2 rounded-xl border border-primary/25 bg-primary/[0.06] px-3 py-2.5">
              <Target className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-primary">
                  Next focus
                </p>
                <p className="mt-0.5 truncate text-[12px] font-semibold leading-snug text-foreground">
                  {weakCheckpoint.label}
                </p>
                <p className="mt-1 text-[10.5px] leading-snug text-muted-foreground">
                  {weakCheckpoint.status === "skipped"
                    ? "You skipped this checkpoint. The tutor will re-teach it with a fresh example before moving on."
                    : "This checkpoint tripped you up. The tutor will repair the misconception before moving on."}
                </p>
              </div>
            </div>
          )}
        </div>

          {onContinueLesson && (
            <div className="px-5 pb-3.5">
              <button
                type="button"
                onClick={onContinueLesson}
                className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-full bg-primary px-3 text-[12px] font-semibold text-primary-foreground transition-transform active:scale-[0.99]"
              >
                {weakCheckpoint ? (
                  <Target className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                )}
                {weakCheckpoint ? "Repair weak spot & continue" : "Keep teaching next idea"}
              </button>
            </div>
          )}

        {continuationLinks.length > 0 && onOpenContinuation && (
          <div className="px-5 pb-3.5">
            <p className="mb-1.5 text-[9px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Keep practising
            </p>
            <div className="grid gap-1.5">
              {continuationLinks.map((link) => (
                <button
                  key={link.id}
                  type="button"
                  onClick={() => onOpenContinuation(link)}
                  className="flex items-center justify-between gap-2 rounded-xl border border-border/65 bg-background/55 px-3 py-2 text-left transition-colors hover:border-primary/35 hover:bg-primary/[0.05]"
                >
                  <span className="min-w-0">
                    <span className="block text-[11.5px] font-semibold">{link.label}</span>
                    <span className="block text-[9.5px] leading-snug text-muted-foreground">
                      {link.hint}
                    </span>
                  </span>
                  <Plus className="h-3.5 w-3.5 shrink-0 rotate-45 text-primary" aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        )}

        <DialogFooter className="gap-2 border-t border-border/60 bg-background/40 px-5 py-3.5 sm:flex-row sm:justify-stretch">
          <button
            type="button"
            onClick={onShare}
            className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-full border border-border/70 bg-card px-3 text-[12px] font-semibold transition-colors hover:bg-secondary"
          >
            <Share2 className="h-4 w-4" aria-hidden="true" />
            Share
          </button>
          <button
            type="button"
            onClick={onReopen}
            className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-full border border-border/70 bg-card px-3 text-[12px] font-semibold transition-colors hover:bg-secondary"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Review
          </button>
          <button
            type="button"
            onClick={onNewLesson}
            className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-full bg-primary px-3 text-[12px] font-semibold text-primary-foreground transition-transform active:scale-[0.99]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            New lesson
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
