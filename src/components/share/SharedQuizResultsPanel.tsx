import { useCallback, useEffect, useState } from "react";
import { Clock3, Loader2, RefreshCw, Trophy, UserCheck, Users } from "lucide-react";
import { UserAvatar } from "@/components/UserAvatar";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  getSharedQuizResults,
  type SharedQuizAttendeeResult,
  type SharedQuizResultsPayload,
} from "@/lib/shared-quiz";

interface SharedQuizResultsPanelProps {
  quizId?: string;
  token?: string;
  compact?: boolean;
  className?: string;
}

export function formatSharedQuizDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    return `${hours}h ${remainingMinutes}m`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function formatSubmittedAt(value: string | null): string {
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

function scoreTone(score: number | null): string {
  if (score === null) return "border-border bg-secondary/50 text-muted-foreground";
  if (score >= 70) return "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (score >= 50) return "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300";
  return "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300";
}

function AttendeeRow({ attempt }: { attempt: SharedQuizAttendeeResult }) {
  const completed = attempt.status !== "in_progress";
  const score = attempt.result?.score ?? attempt.score;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border/60 bg-background/70 p-2.5">
      <UserAvatar
        url={attempt.avatar_url}
        name={attempt.display_name}
        className="h-9 w-9 shrink-0"
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{attempt.display_name}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-muted-foreground">
          {completed ? (
            <>
              <span>{attempt.result?.correct ?? 0}/{attempt.result?.gradable ?? attempt.total_questions} correct</span>
              {attempt.result ? (
                <>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock3 className="h-3 w-3" />
                    {formatSharedQuizDuration(attempt.result.time_spent_seconds)}
                  </span>
                </>
              ) : null}
              <span>·</span>
              <span>{formatSubmittedAt(attempt.submitted_at)}</span>
            </>
          ) : (
            <>
              <span className="inline-flex items-center gap-1">
                <Loader2 className="h-3 w-3 animate-spin" />
                In progress
              </span>
              <span>·</span>
              <span>{attempt.answered_count}/{attempt.total_questions} answered</span>
            </>
          )}
        </p>
      </div>
      <div className="shrink-0 text-right">
        {completed ? (
          <>
            <span className={cn(
              "inline-flex min-w-[54px] items-center justify-center rounded-lg border px-2 py-1 text-sm font-bold tabular-nums",
              scoreTone(score),
            )}>
              {score !== null ? `${score}%` : "—"}
            </span>
            {attempt.status === "expired" && (
              <p className="mt-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">Time up</p>
            )}
          </>
        ) : (
          <span className="inline-flex rounded-lg border border-primary/20 bg-primary/10 px-2 py-1 text-[11px] font-semibold text-primary">
            Writing
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Owner-only score dashboard for a shared CBT/quiz practice. It is reused
 * both on the public share page and inside the owner's chat bubble.
 */
export function SharedQuizResultsPanel({
  quizId,
  token,
  compact = false,
  className,
}: SharedQuizResultsPanelProps) {
  const [data, setData] = useState<SharedQuizResultsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (manual = false) => {
    if (!quizId && !token) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    if (manual) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const result = await getSharedQuizResults({ quizId, token });
      setData(result);
    } catch (loadError) {
      console.warn("[SharedQuizResultsPanel] Could not load scores:", loadError);
      setError(loadError instanceof Error ? loadError.message : "Could not load attendee scores.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [quizId, token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onFocus = () => {
      if (!refreshing) void load(true);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load, refreshing]);

  // Attendee scores change while the owner is watching; a light poll keeps
  // the dashboard honest without forcing a manual refresh.
  useEffect(() => {
    if (!quizId && !token) return;
    const interval = window.setInterval(() => {
      if (!document.hidden && !refreshing) void load(true);
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [load, quizId, refreshing, token]);

  if (loading && !data) {
    return (
      <div className={cn(
        "flex items-center justify-center gap-2 rounded-2xl border border-border/60 bg-card px-4 py-8 text-xs text-muted-foreground",
        className,
      )}>
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
        Loading scores…
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className={cn("rounded-2xl border border-destructive/25 bg-destructive/5 p-3 text-xs text-destructive", className)}>
        <p className="font-medium">{error}</p>
        <button
          type="button"
          onClick={() => void load(true)}
          className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-background px-2.5 py-1.5 text-[11px] font-semibold text-foreground shadow-sm transition-colors hover:bg-accent"
        >
          <RefreshCw className="h-3 w-3" />
          Try again
        </button>
      </div>
    );
  }

  if (!data) return null;
  const { summary, attempts } = data;

  return (
    <div className={cn("space-y-3", className)}>
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-sm font-bold tracking-tight">Attendee scores</p>
          <p className="text-[11px] text-muted-foreground">
            {summary.total_attempts === 0
              ? "No one has started yet"
              : `${summary.total_attempts} ${summary.total_attempts === 1 ? "learner" : "learners"} attempted · ${summary.submitted} completed`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load(true)}
          disabled={refreshing}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-[11px] font-semibold text-foreground transition-colors hover:bg-accent disabled:opacity-50"
        >
          <RefreshCw className={cn("h-3 w-3", refreshing && "animate-spin")} />
          Refresh
        </button>
      </div>

      {!compact && (
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl border border-border/60 bg-card p-3">
            <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              <Users className="h-3 w-3" />
              Attempted
            </p>
            <p className="mt-1 text-xl font-bold tabular-nums">{summary.total_attempts}</p>
          </div>
          <div className="rounded-xl border border-border/60 bg-card p-3">
            <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              <UserCheck className="h-3 w-3" />
              Average
            </p>
            <p className="mt-1 text-xl font-bold tabular-nums">
              {summary.average_score !== null ? `${summary.average_score}%` : "—"}
            </p>
          </div>
          <div className="rounded-xl border border-border/60 bg-card p-3">
            <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              <Trophy className="h-3 w-3" />
              Highest
            </p>
            <p className="mt-1 text-xl font-bold tabular-nums">
              {summary.highest_score !== null ? `${summary.highest_score}%` : "—"}
            </p>
          </div>
        </div>
      )}

      {compact && summary.total_attempts > 0 && (
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          <span className="rounded-lg bg-secondary/60 px-2 py-1 font-medium">
            Avg {summary.average_score !== null ? `${summary.average_score}%` : "—"}
          </span>
          <span className="rounded-lg bg-secondary/60 px-2 py-1 font-medium">
            Best {summary.highest_score !== null ? `${summary.highest_score}%` : "—"}
          </span>
          {summary.in_progress > 0 && (
            <span className="rounded-lg bg-primary/10 px-2 py-1 font-medium text-primary">
              {summary.in_progress} writing
            </span>
          )}
        </div>
      )}

      {attempts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-4 py-5 text-center">
          <p className="text-xs font-medium text-foreground">No attempts yet</p>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            Share the link or chat card. As soon as someone starts, they will appear here and their score is saved when they submit.
          </p>
        </div>
      ) : (
        <div className={cn("space-y-1.5", compact && "max-h-[250px] overflow-y-auto overscroll-contain pr-0.5")}>
          {attempts.map((attempt) => (
            <AttendeeRow key={attempt.id} attempt={attempt} />
          ))}
        </div>
      )}

      {error && (
        <p className="text-[11px] text-destructive">{error}</p>
      )}
    </div>
  );
}
