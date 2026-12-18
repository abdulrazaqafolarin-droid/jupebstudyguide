import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  CalendarDays,
  Check,
  Clock3,
  FileQuestion,
  Layers,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { useExamProgram } from "@/contexts/ExamProgramContext";
import {
  getDataError,
  initDataLayer,
  isDataReady,
  refreshData,
  useQuestions,
} from "@/data/study-questions";
import { toQuestions } from "@/lib/question-adapter";
import { filterObjectiveQuizQuestions } from "@/lib/quiz-question-filter";
import { hasGradableObjectiveAnswer } from "@/lib/answer-scoring";
import { SUBJECT_INFO, type Question, type Subject } from "@/types/question";
import { JAMB_PAST_YEARS, STUDY_YEARS } from "@/types/study-questions";
import {
  JAMB_QUESTION_BANK_SUBJECTS,
  JAMB_SUBJECT_INFO,
  type JambSubject,
} from "@/lib/jamb-config";
import { Button } from "@/components/ui/button";
import { ShareQuizDialog } from "@/components/share/ShareQuizDialog";
import {
  buildSharedQuizPath,
  createCustomSharedQuiz,
  formatSharedQuizTimeLimit,
  type SharedQuizMeta,
} from "@/lib/shared-quiz";
import { friendlyErrorMessage } from "@/lib/user-facing-error";
import { cn } from "@/lib/utils";

const JUPEB_SUBJECTS: Subject[] = ["physics", "chemistry", "biology", "math"];
const TIMER_PRESETS = [15, 30, 45, 60];
const COUNT_PRESETS = [10, 20, 40];
const MAX_QUESTIONS = 200;
const JUPEB_YEARS = [...STUDY_YEARS].sort((a, b) => b - a);
const JAMB_YEARS = [...JAMB_PAST_YEARS].sort((a, b) => b - a);

interface SubjectChoice {
  id: string;
  label: string;
  icon: string;
}

function subjectName(
  id: string,
  isJamb: boolean,
): string {
  if (isJamb) {
    return JAMB_SUBJECT_INFO[id as JambSubject]?.label ?? id.replace(/_/g, " ");
  }
  return SUBJECT_INFO[id as Subject]?.name ?? id;
}

function subjectIcon(id: string, isJamb: boolean): string {
  if (isJamb) return JAMB_SUBJECT_INFO[id as JambSubject]?.icon ?? "📚";
  return SUBJECT_INFO[id as Subject]?.icon ?? "📚";
}

export default function CreateSharedCbtPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { isJambWorkspace } = useExamProgram();
  const homePath = isJambWorkspace ? "/jamb" : "/";
  const hubPath = isJambWorkspace ? "/jamb/shared-cbts" : "/shared-cbts";

  const allStudyQuestions = useQuestions();
  const [refreshing, setRefreshing] = useState(false);
  const [subjects, setSubjects] = useState<string[]>([]);
  const [years, setYears] = useState<number[]>([]);
  const [questionCount, setQuestionCount] = useState(10);
  const [durationDraft, setDurationDraft] = useState("30");
  const [titleDraft, setTitleDraft] = useState("");
  const [titleTouched, setTitleTouched] = useState(false);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [createdQuiz, setCreatedQuiz] = useState<SharedQuizMeta | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const createLockRef = useRef(false);

  useEffect(() => {
    document.title = "Set up a CBT · Rutex";
    return () => {
      document.title = "Rutex Study Guide";
    };
  }, []);

  useEffect(() => {
    if (!isJambWorkspace) initDataLayer("immediate");
  }, [isJambWorkspace]);

  const subjectChoices = useMemo<SubjectChoice[]>(() => {
    if (isJambWorkspace) {
      return JAMB_QUESTION_BANK_SUBJECTS.map((id) => ({
        id,
        label: subjectName(id, true),
        icon: subjectIcon(id, true),
      }));
    }
    return JUPEB_SUBJECTS.map((id) => ({
      id,
      label: subjectName(id, false),
      icon: subjectIcon(id, false),
    }));
  }, [isJambWorkspace]);

  const yearOptions = isJambWorkspace ? JAMB_YEARS : JUPEB_YEARS;
  const firstYear = yearOptions[yearOptions.length - 1];
  const lastYear = yearOptions[0];

  const jupebPool = useMemo<Question[]>(() => {
    if (isJambWorkspace) return [];
    return filterObjectiveQuizQuestions(toQuestions(allStudyQuestions)).filter((question) =>
      hasGradableObjectiveAnswer(question.correctAnswer, question.options),
    );
  }, [allStudyQuestions, isJambWorkspace]);

  const subjectScopedPool = useMemo(
    () => jupebPool.filter((question) => subjects.length === 0 || subjects.includes(question.subject)),
    [jupebPool, subjects],
  );

  const yearCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const question of subjectScopedPool) {
      counts.set(question.year, (counts.get(question.year) ?? 0) + 1);
    }
    return counts;
  }, [subjectScopedPool]);

  const filteredPool = useMemo(
    () => subjectScopedPool.filter((question) => years.length === 0 || years.includes(question.year)),
    [subjectScopedPool, years],
  );

  // A year that has no gradable questions for the current subject mix can never
  // satisfy the server, so drop it from the selection automatically.
  useEffect(() => {
    if (isJambWorkspace) return;
    if (years.some((year) => !(yearCounts.get(year) ?? 0))) {
      setYears((previous) => previous.filter((year) => (yearCounts.get(year) ?? 0) > 0));
    }
  }, [isJambWorkspace, yearCounts, years]);

  const decadeGroups = useMemo(() => {
    if (!isJambWorkspace) return null;
    const groups = new Map<number, number[]>();
    for (const year of yearOptions) {
      const decade = Math.floor(year / 10) * 10;
      const bucket = groups.get(decade) ?? [];
      bucket.push(year);
      groups.set(decade, bucket);
    }
    return [...groups.entries()].sort((a, b) => b[0] - a[0]);
  }, [isJambWorkspace, yearOptions]);

  const renderYearChip = (year: number) => {
    const count = isJambWorkspace ? null : yearCounts.get(year) ?? 0;
    const empty = count === 0;
    const active = years.includes(year);
    return (
      <button
        key={year}
        type="button"
        onClick={() => toggleYear(year)}
        disabled={creating || empty}
        aria-pressed={active}
        aria-label={count === null ? `${year}` : `${year}, ${count} question${count === 1 ? "" : "s"}`}
        title={
          empty
            ? "No gradable questions for this year with the current subjects"
            : count === null
              ? `${year} past questions`
              : `${count} question${count === 1 ? "" : "s"} match`
        }
        className="cbt-tile h-8 px-2 text-[11px] font-semibold tabular-nums"
      >
        {year}
        {count !== null && <span className="ml-1 text-[9px] font-medium opacity-70">{count}</span>}
      </button>
    );
  };

  const bankReady = isDataReady();
  const bankHasData = allStudyQuestions.length > 0;
  const availableCount = isJambWorkspace ? null : bankReady ? filteredPool.length : null;

  const parsedDuration = useMemo(() => {
    const raw = durationDraft.trim();
    if (!raw) return { value: null as number | null, error: null as string | null };
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > 240) {
      return {
        value: null as number | null,
        error: "Use 1–240 minutes, or leave empty for no time limit.",
      };
    }
    return { value, error: null as string | null };
  }, [durationDraft]);

  // Keep the requested count inside what the chosen JUPEB filters can supply.
  useEffect(() => {
    if (availableCount === null) return;
    if (availableCount > 0 && questionCount > availableCount) {
      setQuestionCount(Math.min(availableCount, MAX_QUESTIONS));
    }
  }, [availableCount, questionCount]);

  const defaultTitle = useMemo(() => {
    const singleSubject = subjects.length === 1 ? subjects[0] : null;
    const subjectLabel = singleSubject ? subjectName(singleSubject, isJambWorkspace) : "Mixed subjects";
    const yearLabel = years.length === 1
      ? ` · ${years[0]}`
      : years.length > 1
        ? ` · ${years.length} years`
        : "";
    return `${subjectLabel}${yearLabel} CBT Practice`;
  }, [isJambWorkspace, subjects, years]);

  const effectiveTitle = (titleTouched ? titleDraft : defaultTitle).trim() || defaultTitle;

  const displayName = useMemo(() => {
    const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
    const fromMeta = typeof meta.full_name === "string" ? meta.full_name.trim() : "";
    return fromMeta || user?.email?.split("@")[0] || "You";
  }, [user]);
  const initials = useMemo(
    () =>
      displayName
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? "")
        .join("") || "YO",
    [displayName],
  );
  const subjectPreviewLabel = useMemo(() => {
    if (subjects.length === 0) return "Mixed subjects";
    if (subjects.length === 1) return subjectName(subjects[0], isJambWorkspace);
    return `${subjects.length} subjects mixed`;
  }, [subjects, isJambWorkspace]);
  const yearPreviewLabel = useMemo(() => {
    if (years.length === 0) return "All years";
    const sorted = [...years].sort((a, b) => b - a);
    if (sorted.length === 1) return String(sorted[0]);
    if (sorted.length <= 3) return sorted.join(" · ");
    return `${sorted.length} years`;
  }, [years]);

  const toggleSubject = (id: string) => {
    setFormError(null);
    setSubjects((previous) =>
      previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id],
    );
  };
  const toggleYear = (year: number) => {
    setFormError(null);
    setYears((previous) =>
      previous.includes(year) ? previous.filter((item) => item !== year) : [...previous, year],
    );
  };

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refreshData();
    } catch {
      // The data layer exposes its own error state for the retry banner.
    } finally {
      setRefreshing(false);
    }
  }, []);

  const durationValid = !parsedDuration.error;
  const hasEnoughJupebQuestions =
    availableCount === null || (availableCount > 0 && questionCount <= availableCount);
  const canCreate =
    Boolean(user) &&
    !creating &&
    durationValid &&
    effectiveTitle.length > 0 &&
    hasEnoughJupebQuestions &&
    questionCount >= 1 &&
    questionCount <= MAX_QUESTIONS;

  const handleCreate = async () => {
    if (!canCreate || createLockRef.current) return;
    createLockRef.current = true;
    setCreating(true);
    setFormError(null);
    try {
      const quiz = await createCustomSharedQuiz({
        examProgramId: isJambWorkspace ? "jamb" : "jupeb",
        subjects,
        years,
        questionCount,
        durationMinutes: parsedDuration.value,
        title: effectiveTitle,
      });
      setCreatedQuiz(quiz);
      setShareOpen(true);
      toast.success("CBT created — choose how to share it");
    } catch (reason) {
      const message = friendlyErrorMessage(
        reason,
        "Could not create this CBT. Check your setup and try again.",
      );
      setFormError(message);
      toast.error(message);
    } finally {
      createLockRef.current = false;
      setCreating(false);
    }
  };

  const handleCreateAnother = () => {
    setCreatedQuiz(null);
    setShareOpen(false);
    setFormError(null);
    setTitleTouched(false);
    setTitleDraft("");
  };

  const openShareAgain = () => {
    if (!createdQuiz) return;
    setShareOpen(true);
  };

  const jupebBankError = !isJambWorkspace && bankReady && !bankHasData;
  const jupebBankEmpty = !isJambWorkspace && bankReady && bankHasData && jupebPool.length === 0;
  const filteredEmpty = !isJambWorkspace && availableCount === 0;

  return (
    <div className="cbt-page min-h-screen">
      <header className="sticky top-0 z-10 border-b border-border/50 bg-gradient-to-b from-background/95 to-background/80 backdrop-blur-xl">
        <div className="absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-primary/30 to-transparent" />
        <div className="mx-auto flex max-w-2xl items-center gap-2 px-4 py-3">
          <button
            type="button"
            onClick={() => navigate(hubPath)}
            className="flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
          >
            <ArrowLeft className="h-5 w-5" />
            <span className="text-sm font-medium">Shared CBTs</span>
          </button>
          <div className="min-w-0 flex-1 text-center">
            <h1 className="truncate text-sm font-bold">Set up a CBT</h1>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              {isJambWorkspace ? "JAMB" : "JUPEB"} · build it now, share it straight away
            </p>
          </div>
          <div className="h-9 w-9 shrink-0" aria-hidden="true" />
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 py-5">
        {createdQuiz && !shareOpen ? (
          <section
            aria-label="CBT created"
            className="glass-card relative overflow-hidden rounded-3xl p-5 sm:p-6"
          >
            <div className="pointer-events-none absolute -right-16 -top-16 h-40 w-40 rounded-full bg-emerald-500/10 blur-3xl" />
            <div className="relative">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                <Check className="h-3.5 w-3.5" /> CBT created
              </span>
              <h2 className="mt-2.5 break-words text-lg font-bold leading-snug">{createdQuiz.title}</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {createdQuiz.subject_label} · {createdQuiz.question_count} questions ·{" "}
                {formatSharedQuizTimeLimit(createdQuiz.duration_minutes)} · Server graded. Share it now, or
                open the dashboard to track every person who takes it.
              </p>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                <Button type="button" onClick={openShareAgain} className="rounded-xl">
                  <Share2 className="mr-2 h-4 w-4" />
                  Share this CBT
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => navigate(buildSharedQuizPath(createdQuiz.share_token))}
                  className="rounded-xl"
                >
                  <BarChart3 className="mr-2 h-4 w-4" />
                  View dashboard
                </Button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={handleCreateAnother} className="rounded-xl">
                  <Plus className="mr-1.5 h-3.5 w-3.5" />
                  Create another CBT
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => navigate(hubPath)}
                  className="rounded-xl"
                >
                  <Layers className="mr-1.5 h-3.5 w-3.5" />
                  My Shared CBTs
                </Button>
              </div>
            </div>
          </section>
        ) : (
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="min-w-0 space-y-4">
            <div className="cbt-glass animate-in-up rounded-3xl p-4 sm:p-5">
              <div className="flex items-start gap-3">
                <div className="cbt-icon-tile h-11 w-11 shrink-0">
                  <Sparkles className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">Build a CBT without sitting it first</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Pick the subjects and past-question years, set the timer and question count, then share the
                    link or forward it in chat. Learners answer under a server timer and you see each score.
                  </p>
                </div>
              </div>
            </div>

            {jupebBankError && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-destructive/25 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
                <span className="min-w-0 flex-1">
                  {getDataError() ?? "Could not load the JUPEB question bank. Check your connection and retry."}
                </span>
                <button
                  type="button"
                  onClick={() => void handleRefresh()}
                  disabled={refreshing}
                  className="inline-flex items-center gap-1 rounded-lg border border-destructive/30 bg-background px-2.5 py-1 text-[11px] font-semibold text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-60"
                >
                  <RefreshCw className={cn("h-3 w-3", refreshing && "animate-spin")} />
                  Try again
                </button>
              </div>
            )}

            <section className="glass-card rounded-2xl p-4 sm:p-5" aria-label="Subject and year filters">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold">Subjects</h2>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                    Pick one subject for a focused paper, or several to mix them together.
                    {subjects.length === 0 ? " Nothing selected means all subjects mixed." : ""}
                  </p>
                </div>
                {subjects.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSubjects([])}
                    className="shrink-0 rounded-lg border border-border px-2 py-1 text-[10px] font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    All subjects
                  </button>
                )}
              </div>

              <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Subjects">
                {subjectChoices.map((choice) => {
                  const active = subjects.includes(choice.id);
                  return (
                    <button
                      key={choice.id}
                      type="button"
                      onClick={() => toggleSubject(choice.id)}
                      disabled={creating}
                      aria-pressed={active}
                      className="cbt-tile h-9 gap-1.5 px-3 text-xs font-semibold"
                    >
                      <span aria-hidden="true">{choice.icon}</span>
                      {choice.label}
                      {active && <Check className="h-3 w-3" />}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[10px] text-muted-foreground">
                {subjects.length === 0
                  ? `Mixed paper from all ${subjectChoices.length} subjects`
                  : subjects.length === 1
                    ? `Single subject: ${subjectName(subjects[0], isJambWorkspace)}`
                    : `Mixed paper from ${subjects.length} subjects`}
              </p>

              <div className="mt-5 flex items-start justify-between gap-3 border-t border-border/60 pt-4">
                <div>
                  <h2 className="flex items-center gap-1.5 text-sm font-semibold">
                    <CalendarDays className="h-4 w-4 text-primary" />
                    Past-question years
                  </h2>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                    {firstYear}–{lastYear} available. Choose one exam year for a direct paper, or several to
                    combine them.{years.length === 0 ? " Nothing selected means every year." : ""}
                  </p>
                </div>
                {years.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setYears([])}
                    className="shrink-0 rounded-lg border border-border px-2 py-1 text-[10px] font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    All years
                  </button>
                )}
              </div>
              {isJambWorkspace && decadeGroups ? (
                <div className="mt-3 space-y-2" role="group" aria-label="Past-question years">
                  {decadeGroups.map(([decade, decades]) => (
                    <div key={decade} className="flex items-start gap-2">
                      <span className="mt-1.5 w-10 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {decade}s
                      </span>
                      <div className="flex flex-1 flex-wrap gap-1">
                        {decades.map(renderYearChip)}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Past-question years">
                  {yearOptions.map(renderYearChip)}
                </div>
              )}
              <p className="mt-2 text-[10px] text-muted-foreground">
                {years.length === 0
                  ? isJambWorkspace
                    ? `Every past-question year, ${firstYear}–${lastYear}`
                    : `All past-question years with gradable questions · counts update with the subjects you pick`
                  : years.length === 1
                    ? `Direct ${years[0]} paper`
                    : `${years.length} years combined`}
              </p>
            </section>

            <section className="glass-card space-y-4 rounded-2xl p-4 sm:p-5" aria-label="Exam setup">
              <div>
                <label htmlFor="create-cbt-title" className="text-[11px] font-medium text-muted-foreground">
                  Exam title
                </label>
                <input
                  id="create-cbt-title"
                  type="text"
                  value={titleTouched ? titleDraft : defaultTitle}
                  maxLength={160}
                  onChange={(event) => {
                    setTitleTouched(true);
                    setTitleDraft(event.target.value);
                  }}
                  disabled={creating}
                  placeholder="e.g. 2023 Physics Mock CBT"
                  className="mt-1 h-10 w-full rounded-xl border border-border bg-background px-3 text-sm outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/15 disabled:opacity-70"
                />
                <p className="mt-1 text-[10px] text-muted-foreground">
                  Shown to learners on the shared CBT card and exam page.
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="create-cbt-duration" className="text-[11px] font-medium text-muted-foreground">
                    Time limit (minutes)
                  </label>
                  <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                    <Clock3 className="h-3 w-3" />
                    {parsedDuration.error ? "Check time limit" : formatSharedQuizTimeLimit(parsedDuration.value)}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <input
                    id="create-cbt-duration"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={240}
                    step={1}
                    value={durationDraft}
                    onChange={(event) =>
                      setDurationDraft(event.target.value.replace(/[^\d]/g, "").slice(0, 3))
                    }
                    disabled={creating}
                    placeholder="No limit"
                    aria-invalid={Boolean(parsedDuration.error)}
                    aria-describedby={parsedDuration.error ? "create-cbt-duration-error" : undefined}
                    className={cn(
                      "h-9 w-24 rounded-xl border bg-background px-3 text-sm tabular-nums outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/15 disabled:opacity-70",
                      parsedDuration.error ? "border-destructive/50" : "border-border",
                    )}
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {TIMER_PRESETS.map((preset) => {
                      const active = !parsedDuration.error && parsedDuration.value === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setDurationDraft(String(preset))}
                          disabled={creating}
                          aria-pressed={active}
                          className="cbt-tile h-9 px-2.5 text-xs font-semibold"
                        >
                          {preset}m
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => setDurationDraft("")}
                      disabled={creating}
                      aria-pressed={durationDraft.trim() === ""}
                      className={cn(
                        "h-9 rounded-xl border px-2.5 text-xs font-semibold transition-colors disabled:opacity-60",
                        durationDraft.trim() === ""
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-background text-muted-foreground hover:bg-accent",
                      )}
                    >
                      No limit
                    </button>
                  </div>
                </div>
                {parsedDuration.error && (
                  <p id="create-cbt-duration-error" className="mt-1 text-[10px] text-destructive">
                    {parsedDuration.error}
                  </p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-muted-foreground">Question count</span>
                  <span className="text-[10px] text-muted-foreground">
                    {availableCount !== null
                      ? `${availableCount} matching gradable question${availableCount === 1 ? "" : "s"}`
                      : "Checked when you create"}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label="Question count">
                  {COUNT_PRESETS.map((preset) => {
                    const active = questionCount === preset;
                    const unavailable = availableCount !== null && availableCount < preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setQuestionCount(preset)}
                        disabled={creating || unavailable}
                        aria-pressed={active}
                        title={
                          unavailable
                            ? `Only ${availableCount} questions match these filters`
                            : `${preset} questions`
                        }
                        className={cn(
                          "h-9 rounded-xl border px-3 text-xs font-semibold tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                          active
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-background text-muted-foreground hover:bg-accent",
                        )}
                      >
                        {preset}
                      </button>
                    );
                  })}
                  {availableCount !== null && availableCount > 0 && availableCount <= MAX_QUESTIONS && (
                    <button
                      type="button"
                      onClick={() => setQuestionCount(availableCount)}
                      disabled={creating}
                      aria-pressed={questionCount === availableCount}
                      className="cbt-tile h-9 px-3 text-xs font-semibold"
                    >
                      All ({availableCount})
                    </button>
                  )}
                </div>
                {availableCount !== null && availableCount > 0 && questionCount > availableCount && (
                  <p className="mt-1 text-[10px] text-destructive">
                    Only {availableCount} gradable questions match this subject/year filter. Lower the count or
                    widen the filters.
                  </p>
                )}
                {jupebBankEmpty && (
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    The JUPEB bank has no gradable objective questions with valid answer keys yet.
                  </p>
                )}
                {filteredEmpty && (
                  <p className="mt-1 text-[10px] text-amber-700 dark:text-amber-300">
                    No gradable questions match these subject/year filters. Widen the filters to continue.
                  </p>
                )}
                {!isJambWorkspace && !bankReady && (
                  <p className="mt-2 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                    <Loader2 className="h-3 w-3 animate-spin" /> Loading the JUPEB question bank…
                  </p>
                )}
                {isJambWorkspace && (
                  <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
                    JAMB questions are chosen from independently reviewed, published answer keys when you
                    create the CBT. If fewer match, you will be told exactly how many are available.
                  </p>
                )}
              </div>
            </section>

            {formError && (
              <div
                role="alert"
                className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
              >
                {formError}
              </div>
            )}

            <div className="flex items-center justify-center gap-2 pb-1 text-[11px] text-muted-foreground">
              <BookOpen className="h-3.5 w-3.5" />
              <button
                type="button"
                onClick={() => navigate(homePath)}
                className="font-medium hover:text-foreground"
              >
                Back to {isJambWorkspace ? "JAMB" : "JUPEB"} home
              </button>
            </div>
            </div>

            <aside className="animate-in-up space-y-4 self-start lg:sticky lg:top-4" style={{ animationDelay: "90ms" }}>
              <section aria-label="Live challenge preview" className="cbt-glass rounded-3xl p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">Live preview</p>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                    <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />
                    Updates as you edit
                  </span>
                </div>
                <div className="mt-3 rounded-2xl border border-white/50 bg-background/60 p-4 shadow-sm dark:border-white/10">
                  <div className="flex items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-primary to-accent text-xs font-bold text-primary-foreground"
                    >
                      {initials}
                    </span>
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">CBT challenge</p>
                      <p className="truncate text-xs font-semibold">{displayName} challenged them to…</p>
                    </div>
                  </div>
                  <p className="mt-3 break-words text-base font-bold leading-snug">{effectiveTitle}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {subjectPreviewLabel} · {yearPreviewLabel}
                  </p>
                  <div className="mt-3 grid grid-cols-3 gap-1.5 text-center">
                    <div className="rounded-xl border border-border/60 bg-background/70 px-1.5 py-2">
                      <p className="text-base font-extrabold leading-none tabular-nums">{questionCount}</p>
                      <p className="mt-1 text-[9px] font-medium uppercase tracking-wide text-muted-foreground">Questions</p>
                    </div>
                    <div className="rounded-xl border border-border/60 bg-background/70 px-1.5 py-2">
                      <p className="text-base font-extrabold leading-none tabular-nums">
                        {parsedDuration.error ? "—" : formatSharedQuizTimeLimit(parsedDuration.value)}
                      </p>
                      <p className="mt-1 text-[9px] font-medium uppercase tracking-wide text-muted-foreground">Timer</p>
                    </div>
                    <div className="rounded-xl border border-border/60 bg-background/70 px-1.5 py-2">
                      <p className="text-base font-extrabold leading-none text-accent">100%</p>
                      <p className="mt-1 text-[9px] font-medium uppercase tracking-wide text-muted-foreground">Server graded</p>
                    </div>
                  </div>
                  <div aria-hidden="true" className="cbt-cta mt-3 h-9 w-full text-xs opacity-90">
                    <Play className="h-4 w-4" />
                    Accept the challenge
                  </div>
                </div>
                <p className="mt-3 text-center text-[10px] leading-relaxed text-muted-foreground">
                  Anyone with the link sees exactly this card, then the timer starts on their first tap.
                </p>
              </section>

              <div className="glass-card rounded-2xl p-4">
              <div className="flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <span>
                  {effectiveTitle} · {questionCount} question{questionCount === 1 ? "" : "s"} ·{" "}
                  {parsedDuration.error
                    ? "timer not set"
                    : formatSharedQuizTimeLimit(parsedDuration.value)} · answer keys stay on the server.
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleCreate()}
                disabled={!canCreate || !hasEnoughJupebQuestions}
                className="cbt-cta btn-shine mt-3 h-12 w-full text-[15px]"
              >
                {creating ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Building your CBT…
                  </>
                ) : (
                  <>
                    <FileQuestion className="mr-2 h-4 w-4" />
                    Create CBT &amp; share
                  </>
                )}
              </button>
              <p className="mt-2 text-center text-[10px] text-muted-foreground">
                Nothing is created until you tap the button. You will choose how to share it next.
              </p>
            </div>
            </aside>
          </div>
        )}
      </main>

      <ShareQuizDialog
        open={shareOpen}
        existingQuiz={createdQuiz}
        onClose={() => setShareOpen(false)}
        programPath={isJambWorkspace ? "/jamb" : "/"}
      />
    </div>
  );
}
