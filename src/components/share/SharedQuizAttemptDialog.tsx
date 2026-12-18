import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Clock3, Loader2, MinusCircle, ShieldCheck, XCircle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { UserAvatar } from "@/components/UserAvatar";
import { cn } from "@/lib/utils";
import {
  getSharedQuizAttemptReview,
  type SharedQuizAttemptReviewPayload,
  type SharedQuizAttendeeResult,
  type SharedQuizReviewQuestion,
} from "@/lib/shared-quiz";

interface SharedQuizAttemptDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  attempt: SharedQuizAttendeeResult | null;
  quizId?: string;
  token?: string;
}

function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}h ${minutes % 60}m`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function formatWhen(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function statusLabel(status: SharedQuizAttendeeResult["status"]): string {
  if (status === "in_progress") return "Still writing";
  if (status === "expired") return "Time up — auto-submitted";
  return "Submitted";
}

function QuestionCard({ question }: { question: SharedQuizReviewQuestion }) {
  const selected = question.selected_option;
  const skipped = selected === null;
  return (
    <article className="rounded-2xl border border-border/60 bg-background/70 p-3">
      <div className="flex items-start gap-2">
        <span
          className={cn(
            "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border",
            question.is_correct
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              : skipped
                ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                : "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
          )}
          aria-hidden="true"
        >
          {question.is_correct ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : skipped ? (
            <MinusCircle className="h-3.5 w-3.5" />
          ) : (
            <XCircle className="h-3.5 w-3.5" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-1.5 text-[11px] font-semibold text-muted-foreground">
            <span className="text-foreground">Q{question.sequence}</span>
            {question.topic && <span>· {question.topic}</span>}
            {question.year && <span>· {question.year}</span>}
            <span className="ml-auto text-[10px] font-bold uppercase tracking-wide">
              {question.is_correct ? (
                <span className="text-emerald-600 dark:text-emerald-400">Correct</span>
              ) : skipped ? (
                <span className="text-amber-600 dark:text-amber-400">Skipped</span>
              ) : (
                <span className="text-rose-600 dark:text-rose-400">Wrong</span>
              )}
            </span>
          </p>
          <p className="mt-1 break-words text-xs font-medium leading-snug text-foreground">
            {question.prompt}
          </p>

          <div className="mt-2 space-y-1">
            {question.options.map((option) => {
              const chosen = option.label === selected;
              const isKey = option.label === question.correct_answer;
              return (
                <div
                  key={option.label}
                  className={cn(
                    "flex items-start gap-2 rounded-lg border px-2 py-1.5 text-[11px] leading-snug",
                    isKey
                      ? "border-emerald-500/40 bg-emerald-500/10"
                      : chosen
                        ? "border-rose-500/40 bg-rose-500/10"
                        : "border-border/50 bg-background/40 text-muted-foreground",
                  )}
                >
                  <span className="shrink-0 font-bold">{option.label}</span>
                  <span className="min-w-0 flex-1 break-words">{option.text}</span>
                  {chosen && (
                    <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide">
                      Their answer
                    </span>
                  )}
                  {isKey && !chosen && (
                    <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                      Answer
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {skipped && (
            <p className="mt-2 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
              They ran out of time or moved on without answering this one.
            </p>
          )}

          {question.explanation && (
            <p className="mt-2 rounded-lg bg-secondary/50 p-2 text-[11px] leading-relaxed text-muted-foreground">
              {question.explanation}
            </p>
          )}
        </div>
      </div>
    </article>
  );
}

/**
 * Owner-only answer sheet: exactly what one attendee chose on every question,
 * next to the correct key and the explanation.
 */
export function SharedQuizAttemptDialog({
  open,
  onOpenChange,
  attempt,
  quizId,
  token,
}: SharedQuizAttemptDialogProps) {
  const [data, setData] = useState<SharedQuizAttemptReviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [onlyMissed, setOnlyMissed] = useState(false);

  const attemptId = attempt?.id ?? null;

  useEffect(() => {
    if (!open || !attemptId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);
    setOnlyMissed(false);
    getSharedQuizAttemptReview({ attemptId, quizId, token })
      .then((payload) => {
        if (!cancelled) setData(payload);
      })
      .catch((loadError) => {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Could not load this answer sheet.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attemptId, open, quizId, token]);

  const review = useMemo(() => data?.review ?? [], [data]);
  const missed = useMemo(() => review.filter((question) => !question.is_correct), [review]);
  const skipped = useMemo(
    () => review.filter((question) => question.selected_option === null).length,
    [review],
  );
  const correctCount = useMemo(
    () => review.filter((question) => question.is_correct).length,
    [review],
  );
  const wrongCount = useMemo(
    () => review.filter((question) => !question.is_correct && question.selected_option !== null).length,
    [review],
  );
  const shown = onlyMissed ? missed : review;

  const row = data?.attempt ?? attempt;
  const result = row?.result ?? attempt?.result ?? null;
  const score = row?.score ?? attempt?.score ?? null;
  const name = row?.display_name ?? attempt?.display_name ?? "Rutex learner";
  const stillWriting = row?.status === "in_progress";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl gap-0 overflow-hidden rounded-3xl border-border/70 p-0">
        <div className="cbt-glass border-b border-border/60 px-4 pb-3.5 pt-4 sm:px-5">
          <div className="flex items-center gap-3 pr-8">
            <UserAvatar url={row?.avatar_url ?? null} name={name} className="h-11 w-11 shrink-0" />
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate text-base font-bold leading-tight">
                {name}
              </DialogTitle>
              <DialogDescription className="mt-0.5 text-[11px] text-muted-foreground">
                {row ? statusLabel(row.status) : "Answer sheet"}
                {result ? ` · ${formatDuration(result.time_spent_seconds)} · ${formatWhen(row?.submitted_at ?? null)}` : ""}
              </DialogDescription>
            </div>
            {score !== null && !stillWriting && (
              <span
                className={cn(
                  "shrink-0 rounded-xl border px-2.5 py-1.5 text-base font-extrabold tabular-nums",
                  score >= 70
                    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : score >= 50
                      ? "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      : "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300",
                )}
              >
                {score}%
              </span>
            )}
          </div>

          <div className="mt-3 grid grid-cols-3 gap-1.5 text-center">
            <div className="rounded-xl border border-border/60 bg-background/60 px-2 py-1.5">
              <p className="text-sm font-extrabold tabular-nums text-emerald-600 dark:text-emerald-400">
                {correctCount}
              </p>
              <p className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">Correct</p>
            </div>
            <div className="rounded-xl border border-border/60 bg-background/60 px-2 py-1.5">
              <p className="text-sm font-extrabold tabular-nums text-rose-600 dark:text-rose-400">
                {wrongCount}
              </p>
              <p className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">Wrong</p>
            </div>
            <div className="rounded-xl border border-border/60 bg-background/60 px-2 py-1.5">
              <p className="text-sm font-extrabold tabular-nums text-amber-600 dark:text-amber-400">
                {skipped}
              </p>
              <p className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">Skipped</p>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-b border-border/50 px-4 py-2 sm:px-5">
          <div className="inline-flex rounded-full border border-border/70 bg-background/60 p-0.5" role="group" aria-label="Filter answers">
            <button
              type="button"
              onClick={() => setOnlyMissed(false)}
              aria-pressed={!onlyMissed}
              className={cn(
                "rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide transition-colors",
                !onlyMissed ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground",
              )}
            >
              All {review.length}
            </button>
            <button
              type="button"
              onClick={() => setOnlyMissed(true)}
              aria-pressed={onlyMissed}
              className={cn(
                "rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide transition-colors",
                onlyMissed ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground",
              )}
            >
              Missed {missed.length}
            </button>
          </div>
          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
            <ShieldCheck className="h-3 w-3" />
            Owner view
          </span>
        </div>

        <div className="max-h-[58vh] space-y-2 overflow-y-auto overscroll-contain px-3 py-3 sm:px-4">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              Loading their answers…
            </div>
          )}
          {!loading && error && (
            <p className="rounded-xl border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {error}
            </p>
          )}
          {!loading && !error && shown.length === 0 && (
            <p className="rounded-xl border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
              {onlyMissed ? "They did not miss any question." : "No answers were recorded for this attempt."}
            </p>
          )}
          {!loading && !error && shown.map((question) => (
            <QuestionCard key={question.sequence} question={question} />
          ))}
        </div>

        {stillWriting && (
          <p className="flex items-center gap-1.5 border-t border-border/50 px-4 py-2 text-[10px] text-muted-foreground sm:px-5">
            <Clock3 className="h-3 w-3" />
            This attempt is still running — answers update as they save.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
