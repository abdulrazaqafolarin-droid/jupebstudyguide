import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  ChevronDown,
  ChevronUp,
  Clock3,
  Copy,
  Eye,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trophy,
  UserCheck,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { UserAvatar } from "@/components/UserAvatar";
import { SharedQuizAttemptDialog } from "@/components/share/SharedQuizAttemptDialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { writeClipboardText } from "@/lib/clipboard";
import { friendlyErrorMessage } from "@/lib/user-facing-error";
import {
  buildSharedQuizResultsCsv,
  getSharedQuizResults,
  resetSharedQuizAttempt,
  type SharedQuizAttendeeResult,
  type SharedQuizQuestionStat,
  type SharedQuizResultsPayload,
} from "@/lib/shared-quiz";

interface SharedQuizResultsPanelProps {
  quizId?: string;
  token?: string;
  compact?: boolean;
  className?: string;
}

type AttemptSort = "recent" | "highest" | "lowest" | "name";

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

const MEDAL_CLASSES = [
  "bg-amber-400 text-amber-950",
  "bg-slate-300 text-slate-700 dark:bg-slate-400 dark:text-slate-900",
  "bg-amber-700/80 text-amber-50",
] as const;

function scoreTone(score: number | null): string {
  if (score === null) return "border-border bg-secondary/50 text-muted-foreground";
  if (score >= 70) return "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (score >= 50) return "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300";
  return "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300";
}

function accuracyTone(accuracy: number | null): string {
  if (accuracy === null) return "border-border bg-secondary/50 text-muted-foreground";
  if (accuracy >= 70) return "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (accuracy >= 40) return "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300";
  return "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300";
}

function accuracyBar(accuracy: number | null): string {
  if (accuracy === null) return "bg-muted-foreground/30";
  if (accuracy >= 70) return "bg-emerald-500";
  if (accuracy >= 40) return "bg-amber-500";
  return "bg-rose-500";
}

function attemptTime(attempt: SharedQuizAttendeeResult): number {
  const value = Date.parse(attempt.submitted_at ?? attempt.started_at);
  return Number.isFinite(value) ? value : 0;
}

function sortAttempts(attempts: SharedQuizAttendeeResult[], sort: AttemptSort): SharedQuizAttendeeResult[] {
  const rows = [...attempts];
  switch (sort) {
    case "highest":
      return rows.sort((a, b) =>
        (b.score ?? -1) - (a.score ?? -1) || attemptTime(b) - attemptTime(a),
      );
    case "lowest":
      return rows.sort((a, b) =>
        (a.score ?? 101) - (b.score ?? 101) || attemptTime(b) - attemptTime(a),
      );
    case "name":
      return rows.sort((a, b) =>
        a.display_name.localeCompare(b.display_name, undefined, { sensitivity: "base" }) ||
        attemptTime(b) - attemptTime(a),
      );
    case "recent":
    default:
      return rows.sort((a, b) => attemptTime(b) - attemptTime(a));
  }
}

function sortQuestionStats(stats: SharedQuizQuestionStat[]): SharedQuizQuestionStat[] {
  return [...stats].sort((a, b) => {
    const aAccuracy = a.accuracy === null ? 101 : a.accuracy;
    const bAccuracy = b.accuracy === null ? 101 : b.accuracy;
    return aAccuracy - bAccuracy || a.sequence - b.sequence;
  });
}

function AttendeeRow({
  attempt,
  onOpen,
  onReset,
  resetting,
  resetBusy,
}: {
  attempt: SharedQuizAttendeeResult;
  onOpen?: (attempt: SharedQuizAttendeeResult) => void;
  onReset?: (attempt: SharedQuizAttendeeResult) => void;
  resetting?: boolean;
  resetBusy?: boolean;
}) {
  const completed = attempt.status !== "in_progress";
  const score = attempt.result?.score ?? attempt.score;
  return (
    <div className="overflow-hidden rounded-xl border border-border/60 bg-background/70 transition-colors hover:border-primary/30">
      <button
        type="button"
        onClick={() => onOpen?.(attempt)}
        disabled={!onOpen}
        aria-label={onOpen ? `View ${attempt.display_name}'s answers` : undefined}
        className="flex w-full items-start gap-3 p-2.5 text-left transition-colors enabled:hover:bg-accent/30 disabled:cursor-default"
      >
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
        <div className="flex shrink-0 flex-col items-end">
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
      </button>
      {(onOpen || onReset) && (
        <div className="flex items-center justify-between gap-2 border-t border-border/40 px-2.5 py-1">
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-primary">
            <Eye className="h-3 w-3" aria-hidden="true" />
            {completed ? "See their answers" : "See their progress"}
          </span>
          {onReset && (
            <button
              type="button"
              onClick={() => onReset(attempt)}
              disabled={Boolean(resetBusy)}
              aria-label={`Reset ${attempt.display_name}'s attempt`}
              title="Remove this attempt so they can take the CBT again"
              className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[10px] font-semibold text-muted-foreground transition-colors hover:text-destructive disabled:cursor-not-allowed disabled:opacity-50"
            >
              {resetting ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <RotateCcw className="h-2.5 w-2.5" />}
              {resetting ? "Resetting…" : "Reset"}
            </button>
          )}
        </div>
      )}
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
  const [sort, setSort] = useState<AttemptSort>("recent");
  const [showInsights, setShowInsights] = useState(false);
  const [resettingId, setResettingId] = useState<string | null>(null);
  const [openAttempt, setOpenAttempt] = useState<SharedQuizAttendeeResult | null>(null);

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
    const onOnline = () => {
      if (!refreshing) void load(true);
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
    };
  }, [load, refreshing]);

  // Attendee scores change while the owner is watching; a light poll keeps
  // the dashboard honest without forcing a manual refresh.
  useEffect(() => {
    if (!quizId && !token) return;
    const interval = window.setInterval(() => {
      if (!document.hidden && !refreshing) void load(true);
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [load, quizId, refreshing, token]);

  const sortedAttempts = useMemo(
    () => (data ? sortAttempts(data.attempts, compact ? "recent" : sort) : []),
    [compact, data, sort],
  );
  const questionStats = useMemo(
    () => (data ? sortQuestionStats(data.question_stats ?? []) : []),
    [data],
  );
  const gradedAttemptCount = useMemo(
    () => (data ? data.attempts.filter((attempt) => attempt.status !== "in_progress").length : 0),
    [data],
  );
  const podium = useMemo(
    () =>
      data
        ? data.attempts
            .filter((attempt) => attempt.status !== "in_progress" && (attempt.result?.score ?? attempt.score) !== null)
            .map((attempt) => ({
              attempt,
              score: (attempt.result?.score ?? attempt.score) as number,
            }))
            .sort((a, b) => b.score - a.score)
            .slice(0, 3)
        : [],
    [data],
  );

  const handleCopyCsv = useCallback(async () => {
    if (!data) return;
    const csv = buildSharedQuizResultsCsv({ attempts: sortedAttempts });
    const copied = await writeClipboardText(csv);
    if (copied) {
      toast.success("Results copied as CSV");
    } else {
      toast.error("Could not copy results to the clipboard");
    }
  }, [data, sortedAttempts]);

  const handleResetAttempt = useCallback(async (attempt: SharedQuizAttendeeResult) => {
    if (resettingId) return;
    const message = attempt.status === "in_progress"
      ? `Reset ${attempt.display_name}'s in-progress attempt?\n\nTheir current answers will be removed and they can start this CBT again.`
      : `Reset ${attempt.display_name}'s attempt?\n\nTheir current score and answers will be removed, and they can take this CBT again.`;
    if (!window.confirm(message)) return;
    setResettingId(attempt.id);
    try {
      await resetSharedQuizAttempt({ attemptId: attempt.id });
      toast.success(`${attempt.display_name}'s attempt was reset`);
      await load(true);
    } catch (resetError) {
      toast.error(friendlyErrorMessage(resetError, "Could not reset that attempt. Please try again."));
    } finally {
      setResettingId(null);
    }
  }, [load, resettingId]);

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
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-bold tracking-tight">Attendee scores</p>
          <p className="text-[11px] text-muted-foreground">
            {summary.total_attempts === 0
              ? "No one has started yet"
              : `${summary.total_attempts} ${summary.total_attempts === 1 ? "learner" : "learners"} attempted · ${summary.submitted} completed`}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {!compact && attempts.length > 0 && (
            <button
              type="button"
              onClick={() => void handleCopyCsv()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-[11px] font-semibold text-foreground transition-colors hover:bg-accent"
            >
              <Copy className="h-3 w-3" />
              Copy CSV
            </button>
          )}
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

      {!compact && podium.length >= 2 && (
        <div className="rounded-2xl border border-amber-400/25 bg-gradient-to-br from-amber-500/10 via-card to-transparent p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-amber-700 dark:text-amber-300">
              <Trophy className="h-3.5 w-3.5" /> Top performers
            </p>
            <span className="text-[9px] text-muted-foreground">{gradedAttemptCount} graded</span>
          </div>
          <ol className="mt-2 grid grid-cols-3 gap-2">
            {podium.map(({ attempt, score }, index) => (
              <li
                key={attempt.id}
                className="flex flex-col items-center rounded-xl border border-border/60 bg-background/70 px-2 py-2 text-center"
              >
                <span className={cn(
                  "flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-extrabold",
                  MEDAL_CLASSES[index] ?? MEDAL_CLASSES[2],
                )}>
                  {index + 1}
                </span>
                <UserAvatar
                  url={attempt.avatar_url}
                  name={attempt.display_name}
                  className="mt-1.5 h-9 w-9"
                />
                <span className="mt-1 line-clamp-1 w-full text-[10px] font-semibold">{attempt.display_name}</span>
                <span className="text-xs font-extrabold tabular-nums text-primary">{score}%</span>
              </li>
            ))}
          </ol>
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

      {!compact && attempts.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <select
            aria-label="Sort attendees"
            value={sort}
            onChange={(event) => setSort(event.target.value as AttemptSort)}
            className="h-8 rounded-lg border border-border bg-background px-2.5 text-[11px] font-semibold text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
          >
            <option value="recent">Most recent</option>
            <option value="highest">Highest score</option>
            <option value="lowest">Lowest score</option>
            <option value="name">Name A–Z</option>
          </select>
          <span className="text-[10px] text-muted-foreground">
            {sortedAttempts.length} {sortedAttempts.length === 1 ? "learner" : "learners"}
          </span>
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
        <>
          <div className={cn("space-y-1.5", compact && "max-h-[250px] overflow-y-auto overscroll-contain pr-0.5")}>
            {sortedAttempts.map((attempt) => (
              <AttendeeRow
                key={attempt.id}
                attempt={attempt}
                onOpen={setOpenAttempt}
                onReset={compact ? undefined : (row) => void handleResetAttempt(row)}
                resetting={resettingId === attempt.id}
                resetBusy={resettingId !== null}
              />
            ))}
          </div>
          {!compact && (
            <p className="px-1 text-[10px] leading-relaxed text-muted-foreground">
              Reset an attempt to let someone take this CBT again; their previous answers and score are removed.
            </p>
          )}
        </>
      )}

      {!compact && gradedAttemptCount > 0 && questionStats.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
          <button
            type="button"
            onClick={() => setShowInsights((previous) => !previous)}
            aria-expanded={showInsights}
            className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-accent/40"
          >
            <span className="flex items-center gap-2 text-xs font-semibold">
              <BarChart3 className="h-3.5 w-3.5 text-primary" />
              Question insights
            </span>
            <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
              Weakest first
              {showInsights ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </span>
          </button>
          {showInsights && (
            <div className="max-h-80 space-y-1.5 overflow-y-auto border-t border-border/60 p-2.5">
              {questionStats.map((stat) => (
                <div key={stat.sequence} className="rounded-lg border border-border/50 bg-background/60 p-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 flex-1 text-[11px] leading-snug">
                      <span className="font-semibold text-foreground">Q{stat.sequence}.</span>{" "}
                      <span className="line-clamp-2 break-words text-muted-foreground">{stat.prompt}</span>
                    </p>
                    <span className={cn(
                      "shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                      accuracyTone(stat.accuracy),
                    )}>
                      {stat.accuracy === null ? "No answers" : `${stat.accuracy}%`}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-muted-foreground">
                    <span>{stat.correct}/{stat.answered} correct</span>
                    {stat.wrong > 0 && <span>· {stat.wrong} missed</span>}
                    {gradedAttemptCount > stat.answered && (
                      <span>· {gradedAttemptCount - stat.answered} unanswered</span>
                    )}
                    <span>· Key: <strong className="text-foreground">{stat.correct_answer}</strong></span>
                    {stat.topic && <span>· {stat.topic}</span>}
                  </div>
                  <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-secondary">
                    <div
                      className={cn("h-full rounded-full", accuracyBar(stat.accuracy))}
                      style={{ width: `${stat.accuracy ?? 0}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {error && (
        <p className="text-[11px] text-destructive">{error}</p>
      )}

      <SharedQuizAttemptDialog
        open={openAttempt !== null}
        onOpenChange={(open) => {
          if (!open) setOpenAttempt(null);
        }}
        attempt={openAttempt}
        quizId={quizId}
        token={token}
      />
    </div>
  );
}
