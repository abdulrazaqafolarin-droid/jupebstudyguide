import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  WifiOff,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { UserAvatar } from "@/components/UserAvatar";
import { ProgressRing } from "@/components/ProgressRing";
import { QuestionMath } from "@/components/QuestionMath";
import { QuestionOptionButton } from "@/components/QuestionOptionButton";
import { QuestionImage } from "@/components/QuestionImage";
import { ExplanationImages } from "@/components/ExplanationImages";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { friendlyErrorMessage } from "@/lib/user-facing-error";
import {
  saveSharedQuizAnswer,
  startSharedQuiz,
  submitSharedQuiz,
  type SharedQuizAttemptPayload,
  type SharedQuizMeta,
  type SharedQuizQuestionPublic,
  type SharedQuizReviewQuestion,
} from "@/lib/shared-quiz";
import {
  clearSharedQuizDraft,
  filterSharedQuizDraft,
  readSharedQuizDraft,
  writeSharedQuizDraft,
} from "@/lib/shared-quiz-draft";

function isBrowserOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

interface SharedQuizRunnerProps {
  quiz: SharedQuizMeta;
  onBack?: () => void;
}

function formatTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const base = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  return hours > 0 ? `${hours}:${base}` : base;
}

function formatDurationWords(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  if (minutes === 0) return `${seconds}s`;
  if (seconds === 0) return `${minutes}m`;
  return `${minutes}m ${seconds}s`;
}

function resultMessage(score: number | null): { title: string; body: string } {
  if (score === null) return { title: "Submitted", body: "Your answers were recorded." };
  if (score >= 80) return { title: "Excellent work", body: "You have a strong grip on this practice set." };
  if (score >= 60) return { title: "Solid effort", body: "Review the corrections below to lock in the rest." };
  if (score >= 40) return { title: "Keep pushing", body: "The review below shows exactly what to revisit." };
  return { title: "Keep practising", body: "Use the answer review to study each correction carefully." };
}

function ReviewCard({ question }: { question: SharedQuizReviewQuestion }) {
  return (
    <article className="rounded-2xl border border-border bg-card p-4 chalk-texture sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">Question {question.sequence}</h3>
        <span className={cn(
          "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold",
          question.is_correct
            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            : "bg-destructive/10 text-destructive",
        )}>
          {question.is_correct ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
          {question.is_correct ? "Correct" : question.selected_option ? "Incorrect" : "Not answered"}
        </span>
      </div>
      <div className="mt-3 text-sm font-medium leading-relaxed">
        <QuestionMath content={question.prompt} />
      </div>
      <QuestionImage
        imageUrl={question.imageUrl ?? undefined}
        imageUrls={question.imageUrls}
        alt="Question illustration"
      />
      <div className="mt-4 space-y-2">
        {question.options.map((option) => {
          const selected = question.selected_option === option.label;
          const correct = question.correct_answer === option.label;
          const incorrectSelection = selected && !correct;
          return (
            <QuestionOptionButton
              key={option.label}
              label={option.label}
              state={correct ? "correct" : incorrectSelection ? "incorrect" : selected ? "selected" : "default"}
              selected={selected}
              disabled
              contentClassName="break-words text-pretty"
            >
              <span className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1">
                <span className="min-w-0 flex-1"><QuestionMath content={option.text} inline /></span>
                {selected && <span className="text-[10px] font-semibold uppercase text-muted-foreground">Your answer</span>}
                {correct && <span className="text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">Correct answer</span>}
              </span>
            </QuestionOptionButton>
          );
        })}
      </div>
      {question.explanation && (
        <div className="mt-4 rounded-xl border border-border/50 bg-secondary/30 p-3">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Explanation</p>
          <div className="text-sm leading-relaxed">
            <QuestionMath content={question.explanation} />
          </div>
          <ExplanationImages urls={question.explanation_images} />
        </div>
      )}
    </article>
  );
}

export function SharedQuizRunner({ quiz, onBack }: SharedQuizRunnerProps) {
  const [payload, setPayload] = useState<SharedQuizAttemptPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const answersRef = useRef<Record<string, string>>({});
  const [currentSequence, setCurrentSequence] = useState(1);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [isOffline, setIsOffline] = useState<boolean>(() => !isBrowserOnline());
  const [pendingCount, setPendingCount] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [autoSubmitted, setAutoSubmitted] = useState(false);

  const mountedRef = useRef(true);
  const attemptIdRef = useRef<string | null>(null);
  const submittingRef = useRef(false);
  const clockOffsetRef = useRef(0);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingSavesRef = useRef(0);
  const pendingAnswersRef = useRef<Record<string, string>>({});
  const saveErrorToastRef = useRef(false);
  const autoSubmitRef = useRef(false);
  const autoRetryRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const [autoRetryTick, setAutoRetryTick] = useState(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    attemptIdRef.current = payload?.attempt.id ?? null;
  }, [payload?.attempt.id]);

  const discardDraft = useCallback((attemptId: string) => {
    pendingAnswersRef.current = {};
    setPendingCount(0);
    clearSharedQuizDraft(attemptId);
  }, []);

  const enqueueSave = useCallback((attemptId: string, sequence: number, label: string) => {
    setSaveState("saving");
    pendingSavesRef.current += 1;
    saveQueueRef.current = saveQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        const key = String(sequence);
        // A newer selection superseded this task, or the browser is offline:
        // leave the latest answer in pendingAnswersRef for a later flush.
        if (pendingAnswersRef.current[key] !== label || !isBrowserOnline()) return;
        try {
          const response = await saveSharedQuizAnswer({
            attemptId,
            sequence,
            selectedOption: label,
          });
          if (!mountedRef.current) return;
          if (response.expired && response.attempt) {
            pendingAnswersRef.current = {};
            clearSharedQuizDraft(attemptId);
            setPendingCount(0);
            setPayload((previous) => previous ? {
              ...previous,
              attempt: response.attempt!,
              result: response.result ?? null,
              review: response.review,
              server_now: response.server_now ?? previous.server_now,
            } : previous);
            setAutoSubmitted(true);
            saveErrorToastRef.current = false;
            setSaveState("saved");
            toast.info("Time is up — your saved answers were submitted automatically.");
            return;
          }
          if (pendingAnswersRef.current[key] === label) {
            const nextPending = { ...pendingAnswersRef.current };
            delete nextPending[key];
            pendingAnswersRef.current = nextPending;
            writeSharedQuizDraft(attemptId, nextPending);
            setPendingCount(Object.keys(nextPending).length);
          }
          saveErrorToastRef.current = false;
          if (Object.keys(pendingAnswersRef.current).length === 0) setSaveState("saved");
        } catch (error) {
          console.warn("[SharedQuizRunner] Could not save answer:", error);
          if (!mountedRef.current) return;
          setSaveState("error");
          if (!isBrowserOnline()) {
            setIsOffline(true);
            return;
          }
          if (!saveErrorToastRef.current) {
            saveErrorToastRef.current = true;
            toast.error(friendlyErrorMessage(
              error,
              "Could not save that answer. It is kept on this device and will retry when you reconnect.",
            ));
          }
        }
      })
      .finally(() => {
        pendingSavesRef.current = Math.max(0, pendingSavesRef.current - 1);
        if (!mountedRef.current || pendingSavesRef.current > 0) return;
        if (Object.keys(pendingAnswersRef.current).length === 0) {
          setSaveState("saved");
        }
      });
  }, []);

  const flushPendingAnswers = useCallback(() => {
    const attemptId = attemptIdRef.current;
    if (!attemptId || !isBrowserOnline()) return;
    const entries = Object.entries(pendingAnswersRef.current)
      .sort(([a], [b]) => Number(a) - Number(b));
    if (entries.length === 0) {
      setSaveState((previous) => previous === "error" ? "idle" : previous);
      return;
    }
    setSaveState("saving");
    for (const [key, label] of entries) {
      if (pendingAnswersRef.current[key] === label) {
        enqueueSave(attemptId, Number(key), label);
      }
    }
  }, [enqueueSave]);

  const loadAttempt = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setSubmitError(null);
    setAutoSubmitted(false);
    autoSubmitRef.current = false;
    pendingSavesRef.current = 0;
    pendingAnswersRef.current = {};
    saveErrorToastRef.current = false;
    saveQueueRef.current = Promise.resolve();
    try {
      const data = await startSharedQuiz({ quizId: quiz.id });
      if (!mountedRef.current) return;
      clockOffsetRef.current = new Date(data.server_now).getTime() - Date.now();
      const initialAnswers = data.answers && typeof data.answers === "object" ? data.answers : {};
      let nextAnswers: Record<string, string> = { ...initialAnswers };
      let restoredPending: Record<string, string> = {};
      if (data.attempt.status === "in_progress") {
        restoredPending = filterSharedQuizDraft(
          readSharedQuizDraft(data.attempt.id),
          data.questions ?? [],
        );
        writeSharedQuizDraft(data.attempt.id, restoredPending);
        pendingAnswersRef.current = restoredPending;
        nextAnswers = { ...initialAnswers, ...restoredPending };
        setPendingCount(Object.keys(restoredPending).length);
      } else {
        clearSharedQuizDraft(data.attempt.id);
        setPendingCount(0);
      }
      answersRef.current = nextAnswers;
      setAnswers(nextAnswers);
      setPayload(data);
      attemptIdRef.current = data.attempt.id;
      setSaveState("idle");
      if (data.attempt.status === "in_progress") {
        const firstSequence = data.questions?.[0]?.sequence ?? 1;
        const firstUnanswered = data.questions?.find(
          (question) => !nextAnswers[String(question.sequence)],
        )?.sequence;
        setCurrentSequence(firstUnanswered ?? firstSequence);
        if (Object.keys(restoredPending).length > 0) {
          if (isBrowserOnline()) {
            const entries = Object.entries(restoredPending)
              .sort(([a], [b]) => Number(a) - Number(b));
            for (const [key, label] of entries) {
              enqueueSave(data.attempt.id, Number(key), label);
            }
          } else {
            setIsOffline(true);
          }
        }
      }
    } catch (error) {
      if (!mountedRef.current) return;
      setLoadError(friendlyErrorMessage(error, "Could not open this CBT practice. Please try again."));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [quiz.id, enqueueSave]);

  useEffect(() => {
    void loadAttempt();
  }, [loadAttempt]);

  const submitAttempt = useCallback(async (expired = false, skipConfirm = false): Promise<boolean> => {
    const attemptId = attemptIdRef.current;
    if (!attemptId || submittingRef.current) return false;
    if (!expired && !skipConfirm && !window.confirm("Submit this CBT practice? You will not be able to change your answers afterwards.")) {
      return false;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    try {
      // Let autosaves settle before the server locks and grades the attempt.
      await saveQueueRef.current.catch(() => undefined);
      const response = await submitSharedQuiz({
        attemptId,
        answers: answersRef.current,
      });
      if (!mountedRef.current) return true;
      discardDraft(attemptId);
      autoRetryRef.current = 0;
      setPayload((previous) => previous ? {
        ...previous,
        attempt: response.attempt,
        result: response.result ?? null,
        review: response.review,
        server_now: response.server_now,
      } : previous);
      setSaveState("idle");
      if (response.attempt.status === "expired") {
        setAutoSubmitted(true);
        toast.info("Time is up — your saved answers were submitted automatically.");
      } else if (!response.idempotent_replay) {
        toast.success("CBT submitted");
      }
      return true;
    } catch (error) {
      if (!mountedRef.current) return false;
      const message = friendlyErrorMessage(error, "Submission failed. Your saved answers are safe — please try again.");
      setSubmitError(message);
      toast.error(message);
      return false;
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  }, [discardDraft]);

  useEffect(() => {
    const attempt = payload?.attempt;
    if (!attempt || attempt.status !== "in_progress" || !attempt.expires_at) {
      setSecondsLeft(null);
      return;
    }
    const expiresAtMs = new Date(attempt.expires_at).getTime();
    const compute = () => Math.max(
      0,
      Math.ceil((expiresAtMs - (Date.now() + clockOffsetRef.current)) / 1000),
    );
    setSecondsLeft(compute());
    const interval = window.setInterval(() => setSecondsLeft(compute()), 500);
    return () => window.clearInterval(interval);
  }, [payload?.attempt.expires_at, payload?.attempt.status]);

  useEffect(() => {
    if (
      !payload ||
      payload.attempt.status !== "in_progress" ||
      secondsLeft === null ||
      secondsLeft > 0 ||
      autoSubmitRef.current
    ) {
      return;
    }
    autoSubmitRef.current = true;
    void submitAttempt(true).then((ok) => {
      // The timer hit zero and the network dropped: keep retrying a few times
      // so saved answers are never silently left unsubmitted.
      if (ok || !mountedRef.current || autoRetryRef.current >= 3) return;
      autoRetryRef.current += 1;
      const attempt = autoRetryRef.current;
      if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        autoSubmitRef.current = false;
        setAutoRetryTick((tick) => tick + 1);
      }, 4000 * attempt);
    });
  }, [payload, secondsLeft, submitAttempt, autoRetryTick]);

  useEffect(() => {
    const handleOffline = () => {
      setIsOffline(true);
      if (Object.keys(pendingAnswersRef.current).length > 0) setSaveState("error");
    };
    const handleResume = () => {
      const online = isBrowserOnline();
      setIsOffline(!online);
      if (!online) return;
      flushPendingAnswers();
      if (autoRetryRef.current > 0 && payload?.attempt.status === "in_progress" && secondsLeft === 0) {
        autoRetryRef.current = 0;
        autoSubmitRef.current = false;
        setAutoRetryTick((tick) => tick + 1);
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") handleResume();
    };
    window.addEventListener("online", handleResume);
    window.addEventListener("offline", handleOffline);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("online", handleResume);
      window.removeEventListener("offline", handleOffline);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [flushPendingAnswers, payload?.attempt.status, secondsLeft]);

  const handleSelect = useCallback((sequence: number, label: string) => {
    if (!payload || payload.attempt.status !== "in_progress" || submittingRef.current) return;
    if (secondsLeft !== null && secondsLeft <= 0) return;
    const attemptId = attemptIdRef.current;
    if (!attemptId) return;
    const next = { ...answersRef.current, [String(sequence)]: label };
    answersRef.current = next;
    setAnswers(next);
    const nextPending = { ...pendingAnswersRef.current, [String(sequence)]: label };
    pendingAnswersRef.current = nextPending;
    writeSharedQuizDraft(attemptId, nextPending);
    setPendingCount(Object.keys(nextPending).length);
    saveErrorToastRef.current = false;
    if (!isBrowserOnline()) {
      setIsOffline(true);
      setSaveState("idle");
      return;
    }
    enqueueSave(attemptId, sequence, label);
  }, [payload, secondsLeft, enqueueSave]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-border/60 bg-card px-6 py-16 text-sm text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
        Loading your CBT practice…
      </div>
    );
  }

  if (loadError || !payload) {
    return (
      <div className="rounded-2xl border border-border/60 bg-card p-6 text-center">
        <AlertTriangle className="mx-auto h-9 w-9 text-destructive" />
        <p className="mt-3 text-base font-semibold">CBT unavailable</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {loadError ?? "This CBT practice could not be opened."}
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button type="button" variant="outline" onClick={() => void loadAttempt()} className="rounded-xl">
            <RefreshCw className="mr-2 h-4 w-4" />
            Try again
          </Button>
          {onBack && (
            <Button type="button" variant="ghost" onClick={onBack} className="rounded-xl">
              Back
            </Button>
          )}
        </div>
      </div>
    );
  }

  const attempt = payload.attempt;
  const isInProgress = attempt.status === "in_progress";
  const questions: SharedQuizQuestionPublic[] = payload.questions ?? [];
  const result = payload.result ?? null;
  const review = payload.review ?? [];
  const ownerName = quiz.owner.displayName || "the sharer";

  if (!isInProgress) {
    const score = result?.score ?? null;
    const message = resultMessage(score);
    return (
      <div className="space-y-5">
        <section className="relative overflow-hidden rounded-2xl border border-border bg-card p-6 text-center chalk-texture md:p-8">
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-primary/10 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-16 -left-16 h-48 w-48 rounded-full bg-accent/10 blur-3xl" />
          <div className="relative">
            <div className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
              {attempt.status === "expired" || autoSubmitted ? (
                <>
                  <Clock3 className="h-3.5 w-3.5" /> Time up — submitted automatically
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" /> CBT submitted
                </>
              )}
            </div>
            <h1 className="text-2xl font-bold">{message.title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{message.body}</p>

            <ProgressRing
              progress={score ?? 0}
              size={160}
              strokeWidth={12}
              className="mx-auto my-6"
            >
              <div className="text-center">
                <span className="bg-gradient-to-br from-primary to-accent bg-clip-text text-4xl font-bold text-transparent">
                  {score === null ? "—" : `${score}%`}
                </span>
                <p className="mt-0.5 text-xs text-muted-foreground">Score</p>
              </div>
            </ProgressRing>

            <div className="grid grid-cols-2 gap-3 text-left sm:grid-cols-4">
              <div className="rounded-xl border border-primary/10 bg-gradient-to-br from-primary/10 to-primary/5 p-3.5 text-center">
                <p className="text-2xl font-bold text-primary tabular-nums">{result?.total ?? quiz.question_count}</p>
                <p className="text-xs text-muted-foreground">Questions</p>
              </div>
              <div className="rounded-xl border border-accent/10 bg-gradient-to-br from-accent/10 to-accent/5 p-3.5 text-center">
                <p className="text-2xl font-bold text-accent tabular-nums">{result?.correct ?? 0}</p>
                <p className="text-xs text-muted-foreground">Correct</p>
              </div>
              <div className="rounded-xl border border-destructive/10 bg-gradient-to-br from-destructive/10 to-destructive/5 p-3.5 text-center">
                <p className="text-2xl font-bold text-destructive tabular-nums">{result?.wrong ?? 0}</p>
                <p className="text-xs text-muted-foreground">Incorrect</p>
              </div>
              <div className="rounded-xl border border-border bg-secondary/40 p-3.5 text-center">
                <p className="text-2xl font-bold tabular-nums">
                  {formatDurationWords(result?.time_spent_seconds ?? 0)}
                </p>
                <p className="text-xs text-muted-foreground">Time used</p>
              </div>
            </div>

            <p className="mt-4 flex items-center justify-center gap-1.5 text-xs leading-relaxed text-muted-foreground">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-primary" />
              Your score is now visible to {ownerName}.
            </p>
            {onBack && (
              <Button type="button" onClick={onBack} className="mt-5 w-full rounded-xl" size="lg">
                Back to quiz page
              </Button>
            )}
          </div>
        </section>

        {review.length > 0 && (
          <section className="space-y-4">
            <header className="px-1">
              <h2 className="text-xl font-bold">Answer review</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Compare your answers with the correct options and read the explanations.
              </p>
            </header>
            {review.map((question) => (
              <ReviewCard key={question.sequence} question={question} />
            ))}
          </section>
        )}
      </div>
    );
  }

  const currentIndex = Math.max(
    0,
    questions.findIndex((question) => question.sequence === currentSequence),
  );
  const currentQuestion = questions[currentIndex] ?? questions[0];
  const answeredCount = Object.keys(answers).length;
  const totalQuestions = questions.length || quiz.question_count;
  const selected = currentQuestion ? answers[String(currentQuestion.sequence)] ?? null : null;
  const timerLow = secondsLeft !== null && secondsLeft <= 60;
  const timeUp = secondsLeft !== null && secondsLeft <= 0;

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-border/70 bg-card p-4 chalk-texture">
        <div className="flex flex-wrap items-start gap-3">
          <UserAvatar
            url={quiz.owner.avatarUrl}
            name={quiz.owner.displayName}
            className="h-10 w-10 shrink-0"
          />
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-primary">CBT practice</p>
            <h1 className="mt-0.5 text-base font-bold leading-snug sm:text-lg">{quiz.title}</h1>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Shared by {quiz.owner.displayName || "Rutex learner"} · {quiz.subject_label}
            </p>
          </div>
          <div className={cn(
            "flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-bold tabular-nums",
            timerLow
              ? "border-destructive/40 bg-destructive/10 text-destructive"
              : "border-primary/20 bg-primary/10 text-primary",
          )}>
            <Clock3 className="h-4 w-4" />
            {attempt.expires_at
              ? secondsLeft === null
                ? "—:—"
                : formatTimer(secondsLeft)
              : "No limit"}
          </div>
        </div>

        <div className="mt-4 space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>
              Question <span className="font-semibold text-foreground">{currentQuestion?.sequence ?? currentIndex + 1}</span> of {totalQuestions}
            </span>
            <span className="flex flex-wrap items-center justify-end gap-2">
              <span className="tabular-nums font-medium">{answeredCount}/{totalQuestions} answered</span>
              {isOffline ? (
                <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400" role="status">
                  <WifiOff className="h-3 w-3" /> Offline
                </span>
              ) : saveState === "saving" ? (
                <span className="inline-flex items-center gap-1 text-primary">
                  <Loader2 className="h-3 w-3 animate-spin" /> Saving…
                </span>
              ) : saveState === "saved" && pendingCount === 0 ? (
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" /> Saved
                </span>
              ) : (saveState === "error" || pendingCount > 0) ? (
                <span className="inline-flex items-center gap-1 text-destructive">
                  <AlertTriangle className="h-3 w-3" /> Save pending
                </span>
              ) : null}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-gradient-to-r from-primary to-accent transition-all duration-300"
              style={{ width: `${totalQuestions > 0 ? (answeredCount / totalQuestions) * 100 : 0}%` }}
            />
          </div>
        </div>

        {isOffline && (
          <div role="status" className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-800 dark:text-amber-200">
            <WifiOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>You're offline. Answers stay saved on this device and sync automatically when you're back online.</span>
          </div>
        )}
        {!isOffline && saveState === "error" && pendingCount > 0 && (
          <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-[11px] text-destructive">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1">
              {pendingCount} {pendingCount === 1 ? "answer hasn't" : "answers haven't"} synced yet. They're safe on this device.
            </span>
            <button
              type="button"
              onClick={flushPendingAnswers}
              className="rounded-lg border border-destructive/30 bg-background px-2.5 py-1 font-semibold text-destructive transition-colors hover:bg-destructive/10"
            >
              Retry sync
            </button>
          </div>
        )}

        <div className="mt-4">
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Question navigator
          </p>
          <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-10">
            {questions.map((question) => {
              const isCurrent = question.sequence === currentQuestion?.sequence;
              const isAnswered = Boolean(answers[String(question.sequence)]);
              return (
                <button
                  key={question.sequence}
                  type="button"
                  onClick={() => setCurrentSequence(question.sequence)}
                  disabled={submitting}
                  aria-label={`Question ${question.sequence}${isAnswered ? ", answered" : ", unanswered"}`}
                  aria-current={isCurrent ? "step" : undefined}
                  className={cn(
                    "flex h-8 items-center justify-center rounded-lg border text-xs font-semibold tabular-nums transition-colors",
                    isCurrent
                      ? "border-primary bg-primary text-primary-foreground shadow-sm"
                      : isAnswered
                        ? "border-primary/30 bg-primary/10 text-primary hover:bg-primary/20"
                        : "border-border bg-background text-muted-foreground hover:bg-accent",
                  )}
                >
                  {question.sequence}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {currentQuestion && (
        <section className="rounded-2xl border border-border bg-card p-4 chalk-texture sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-primary">
              Question {currentQuestion.sequence}
            </span>
            {currentQuestion.topic && (
              <span className="rounded-full bg-secondary px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                {currentQuestion.topic}
              </span>
            )}
            {currentQuestion.year && (
              <span className="rounded-full bg-secondary px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                {currentQuestion.year}
              </span>
            )}
            {currentQuestion.sourceReference && (
              <span className="truncate rounded-full bg-secondary px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                {currentQuestion.sourceReference}
              </span>
            )}
          </div>

          <div className="mt-3 text-sm font-medium leading-relaxed sm:text-base">
            <QuestionMath content={currentQuestion.prompt} />
          </div>
          <QuestionImage
            imageUrl={currentQuestion.imageUrl ?? undefined}
            imageUrls={currentQuestion.imageUrls}
            alt="CBT question illustration"
          />

          <div className="mt-4 space-y-2">
            {currentQuestion.options.map((option) => {
              const isSelected = selected === option.label;
              return (
                <QuestionOptionButton
                  key={option.label}
                  label={option.label}
                  state={isSelected ? "selected" : "default"}
                  selected={isSelected}
                  disabled={submitting || timeUp}
                  onClick={() => handleSelect(currentQuestion.sequence, option.label)}
                  contentClassName="break-words text-pretty"
                >
                  <QuestionMath content={option.text} inline />
                </QuestionOptionButton>
              );
            })}
          </div>

          {submitError && (
            <div role="alert" className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              <span className="min-w-0 flex-1">{submitError}</span>
              <button
                type="button"
                onClick={() => void submitAttempt(true, true)}
                disabled={submitting}
                className="rounded-lg border border-destructive/30 bg-background px-2.5 py-1 font-semibold text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50"
              >
                {submitting ? "Retrying…" : "Retry submission"}
              </button>
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-border/60 pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setCurrentSequence(questions[Math.max(0, currentIndex - 1)]?.sequence ?? currentQuestion.sequence)}
              disabled={currentIndex <= 0 || submitting}
              className="rounded-xl"
            >
              <ArrowLeft className="mr-1.5 h-4 w-4" />
              Previous
            </Button>
            {currentIndex < questions.length - 1 ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setCurrentSequence(questions[Math.min(questions.length - 1, currentIndex + 1)]?.sequence ?? currentQuestion.sequence)}
                disabled={submitting}
                className="rounded-xl"
              >
                Next
                <ArrowRight className="ml-1.5 h-4 w-4" />
              </Button>
            ) : (
              <Button
                type="button"
                onClick={() => void submitAttempt(false)}
                disabled={submitting}
                className="rounded-xl"
              >
                {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                Submit CBT
              </Button>
            )}
            {currentIndex < questions.length - 1 && (
              <Button
                type="button"
                onClick={() => void submitAttempt(false)}
                disabled={submitting}
                className="ml-auto rounded-xl"
              >
                {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                Submit CBT
              </Button>
            )}
          </div>

          <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
            Answers autosave as you go. Only your name, score and time are shown to {ownerName}; you can review the full corrections after submitting.
          </p>
        </section>
      )}
    </div>
  );
}
