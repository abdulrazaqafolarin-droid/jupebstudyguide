import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Archive,
  ArrowLeft,
  BarChart3,
  Clock3,
  Copy,
  FileQuestion,
  Loader2,
  Lock,
  LockOpen,
  Plus,
  RefreshCw,
  Search,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { useExamProgram } from "@/contexts/ExamProgramContext";
import { Button } from "@/components/ui/button";
import { writeClipboardText } from "@/lib/clipboard";
import {
  buildSharedQuizPath,
  buildSharedQuizUrl,
  formatSharedQuizTimeLimit,
  listMySharedQuizzes,
  type SharedQuizListItem,
} from "@/lib/shared-quiz";
import { friendlyErrorMessage } from "@/lib/user-facing-error";
import { cn } from "@/lib/utils";

type QuizFilter = "all" | "open" | "closed" | "archived";

function relativeTime(iso: string): string {
  const value = Date.parse(iso);
  if (!Number.isFinite(value)) return "Recently";
  const diffMs = Math.max(0, Date.now() - value);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(value));
}

function quizStatus(item: SharedQuizListItem): Exclude<QuizFilter, "all"> {
  if (item.quiz.archived_at) return "archived";
  if (item.quiz.is_closed) return "closed";
  return "open";
}

function StatusBadge({ status }: { status: Exclude<QuizFilter, "all"> }) {
  if (status === "archived") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        <Archive className="h-2.5 w-2.5" /> Archived
      </span>
    );
  }
  if (status === "closed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
        <Lock className="h-2.5 w-2.5" /> Closed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
      <LockOpen className="h-2.5 w-2.5" /> Open
    </span>
  );
}

export default function MySharedCbtsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { isJambWorkspace } = useExamProgram();
  const homePath = isJambWorkspace ? "/jamb" : "/";
  const createCbtPath = isJambWorkspace ? "/jamb/shared-cbts/create" : "/shared-cbts/create";
  const [quizzes, setQuizzes] = useState<SharedQuizListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<QuizFilter>("all");
  const [query, setQuery] = useState("");
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const requestSeqRef = useRef(0);
  const loadedOnceRef = useRef(false);

  const load = useCallback(async (manual = false) => {
    const requestId = ++requestSeqRef.current;
    if (manual) setRefreshing(true);
    else if (!loadedOnceRef.current) setLoading(true);
    setError(null);
    try {
      const items = await listMySharedQuizzes();
      if (requestSeqRef.current !== requestId) return;
      loadedOnceRef.current = true;
      setLoadedOnce(true);
      setQuizzes(items);
    } catch (loadError) {
      if (requestSeqRef.current !== requestId) return;
      console.warn("[MySharedCbtsPage] Could not load shared CBTs:", loadError);
      setError(friendlyErrorMessage(loadError, "Could not load your shared CBTs. Check your connection and try again."));
    } finally {
      if (requestSeqRef.current === requestId) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, user?.id]);

  useEffect(() => {
    document.title = "My Shared CBTs · Rutex";
    return () => {
      document.title = "Rutex Study Guide";
    };
  }, []);

  useEffect(() => {
    const onOnline = () => void load();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [load]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 20_000);
    return () => window.clearInterval(interval);
  }, [load]);

  const counts = useMemo(() => {
    const base = { all: quizzes.length, open: 0, closed: 0, archived: 0 };
    for (const item of quizzes) base[quizStatus(item)] += 1;
    return base;
  }, [quizzes]);

  const visibleQuizzes = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return quizzes.filter((item) => {
      if (filter !== "all" && quizStatus(item) !== filter) return false;
      if (!needle) return true;
      return (
        item.quiz.title.toLowerCase().includes(needle) ||
        item.quiz.subject_label.toLowerCase().includes(needle)
      );
    });
  }, [filter, query, quizzes]);

  const handleCopy = useCallback(async (item: SharedQuizListItem) => {
    if (item.quiz.archived_at) return;
    setCopyingId(item.quiz.id);
    try {
      const copied = await writeClipboardText(buildSharedQuizUrl(item.quiz.share_token));
      if (copied) toast.success("Share link copied");
      else toast.error("Could not copy the share link");
    } finally {
      setCopyingId(null);
    }
  }, []);

  const filterTabs: Array<{ value: QuizFilter; label: string; count: number }> = [
    { value: "all", label: "All", count: counts.all },
    { value: "open", label: "Open", count: counts.open },
    { value: "closed", label: "Closed", count: counts.closed },
    { value: "archived", label: "Archived", count: counts.archived },
  ];

  return (
    <div className="min-h-screen bg-gradient-to-b from-background to-secondary/20">
      <header className="sticky top-0 z-10 border-b border-border/50 bg-gradient-to-b from-background/95 to-background/80 backdrop-blur-xl">
        <div className="absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-primary/30 to-transparent" />
        <div className="mx-auto flex max-w-2xl items-center gap-2 px-4 py-3">
          <button
            type="button"
            onClick={() => navigate(homePath)}
            className="flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
          >
            <ArrowLeft className="h-5 w-5" />
            <span className="text-sm font-medium">Home</span>
          </button>
          <div className="min-w-0 flex-1 text-center">
            <h1 className="truncate text-sm font-bold">My Shared CBTs</h1>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              {loadedOnce
                ? `${quizzes.length} ${quizzes.length === 1 ? "practice" : "practices"} · ${counts.open} open`
                : "Loading…"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={refreshing}
            aria-label="Refresh shared CBTs"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-4 px-4 py-5">
        <div className="flex items-start gap-3 px-1">
          <p className="min-w-0 flex-1 text-xs leading-relaxed text-muted-foreground">
            Every CBT practice you shared, with its current status and attendee scores. Open a practice to
            close, reopen, rotate its link, archive it, or reset an attempt.
          </p>
          <Button
            type="button"
            size="sm"
            onClick={() => navigate(createCbtPath)}
            className="btn-shine shrink-0 rounded-xl"
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            New CBT
          </Button>
        </div>

        {error && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-destructive/25 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
            <span className="min-w-0 flex-1">{error}</span>
            <button
              type="button"
              onClick={() => void load(true)}
              className="rounded-lg border border-destructive/30 bg-background px-2.5 py-1 text-[11px] font-semibold text-destructive transition-colors hover:bg-destructive/10"
            >
              Try again
            </button>
          </div>
        )}

        {loadedOnce && quizzes.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex gap-1.5 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {filterTabs.map((tab) => (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => setFilter(tab.value)}
                  aria-pressed={filter === tab.value}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition-colors",
                    filter === tab.value
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-muted-foreground hover:bg-accent",
                  )}
                >
                  {tab.label}
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[10px] tabular-nums",
                      filter === tab.value ? "bg-primary-foreground/20" : "bg-secondary",
                    )}
                  >
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search by title or subject…"
                aria-label="Search shared CBTs"
                className="h-9 w-full rounded-xl border border-border bg-card pl-8 pr-3 text-xs outline-none transition-colors placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/15"
              />
            </div>
          </div>
        )}

        {loading && !loadedOnce ? (
          <div className="space-y-3" aria-label="Loading shared CBTs">
            {[0, 1, 2].map((item) => (
              <div key={item} className="h-40 animate-pulse rounded-2xl border border-border/60 bg-card/70" />
            ))}
          </div>
        ) : quizzes.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card/50 px-5 py-10 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <FileQuestion className="h-6 w-6" />
            </div>
            <p className="mt-3 text-sm font-semibold">No shared CBTs yet</p>
            <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-muted-foreground">
              Set up a CBT right here without sitting it first, or finish a Quick Quiz and tap Share as CBT to
              send a timed challenge to friends or groups.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button type="button" onClick={() => navigate(createCbtPath)} className="rounded-xl">
                <Plus className="mr-1.5 h-4 w-4" />
                Set up a CBT
              </Button>
              <Button type="button" variant="outline" onClick={() => navigate(homePath)} className="rounded-xl">
                Go to {isJambWorkspace ? "JAMB home" : "Home"}
              </Button>
            </div>
          </div>
        ) : visibleQuizzes.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card/50 px-5 py-8 text-center">
            <p className="text-sm font-semibold">No CBTs match this view</p>
            <p className="mt-1 text-xs text-muted-foreground">Try a different filter or clear your search.</p>
            <Button
              type="button"
              variant="outline"
              className="mt-3 rounded-xl"
              onClick={() => {
                setFilter("all");
                setQuery("");
              }}
            >
              Clear filters
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {visibleQuizzes.map((item) => {
              const { quiz, summary } = item;
              const status = quizStatus(item);
              const archived = Boolean(quiz.archived_at);
              return (
                <article
                  key={quiz.id}
                  className={cn(
                    "rounded-2xl border border-border/60 bg-card p-3.5 shadow-sm transition-colors",
                    archived && "bg-card/70",
                  )}
                >
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <FileQuestion className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={status} />
                        <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                          <Clock3 className="h-2.5 w-2.5" /> {relativeTime(item.last_activity_at)}
                        </span>
                      </div>
                      <h2 className="mt-1.5 break-words text-sm font-bold leading-snug">{quiz.title}</h2>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                        {quiz.subject_label} · {quiz.question_count} questions ·{" "}
                        {formatSharedQuizTimeLimit(quiz.duration_minutes)} · Created{" "}
                        {new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(
                          new Date(quiz.created_at),
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-4 gap-1.5 rounded-xl border border-border/50 bg-background/60 px-1.5 py-2 text-center">
                    <div>
                      <p className="text-sm font-bold tabular-nums">{summary.total_attempts}</p>
                      <p className="text-[9px] font-medium uppercase tracking-wide text-muted-foreground">Attempts</p>
                    </div>
                    <div>
                      <p className="text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                        {summary.submitted}
                      </p>
                      <p className="text-[9px] font-medium uppercase tracking-wide text-muted-foreground">Completed</p>
                    </div>
                    <div>
                      <p className="text-sm font-bold tabular-nums">
                        {summary.average_score !== null ? `${summary.average_score}%` : "—"}
                      </p>
                      <p className="text-[9px] font-medium uppercase tracking-wide text-muted-foreground">Average</p>
                    </div>
                    <div>
                      <p className="text-sm font-bold tabular-nums">
                        {summary.highest_score !== null ? `${summary.highest_score}%` : "—"}
                      </p>
                      <p className="text-[9px] font-medium uppercase tracking-wide text-muted-foreground">Highest</p>
                    </div>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                      <Users className="h-3 w-3" />
                      {summary.in_progress > 0
                        ? `${summary.in_progress} writing now`
                        : summary.total_attempts > 0
                          ? `${summary.total_attempts} ${summary.total_attempts === 1 ? "attendee" : "attendees"}`
                          : "No attempts yet"}
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      Last activity {relativeTime(item.last_activity_at)}
                    </span>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      onClick={() => navigate(buildSharedQuizPath(quiz.share_token))}
                      className="min-w-[130px] flex-1 rounded-xl"
                    >
                      <BarChart3 className="mr-2 h-4 w-4" />
                      View dashboard
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void handleCopy(item)}
                      disabled={archived || copyingId !== null}
                      title={archived ? "Restore this CBT practice before copying its link" : "Copy the current share link"}
                      className="rounded-xl"
                    >
                      {copyingId === quiz.id ? (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      ) : (
                        <Copy className="mr-2 h-4 w-4" />
                      )}
                      Copy link
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
