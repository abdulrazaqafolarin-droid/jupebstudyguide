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
  Share2,
  ShieldCheck,
  Trophy,
  WifiOff,
  XCircle,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
  buildSharedQuizUrl,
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

let confettiPromise: Promise<typeof import("canvas-confetti").default> | null = null;

function fireCelebration(): void {
  if (typeof window === "undefined") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  confettiPromise ??= import("canvas-confetti").then((module) => module.default);
  void confettiPromise
    .then((confetti) =>
      confetti({
        particleCount: 130,
        spread: 80,
        startVelocity: 38,
        origin: { y: 0.6 },
        disableForReducedMotion: true,
      }),
    )
    .catch(() => undefined);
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
    <article className="glass-card rounded-2xl p-4 sm:p-5">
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
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);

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

  // Desktop accelerators: 1–4 / A–E answer, arrows move between questions,
  // Enter advances (or opens the submit dialog on the last question).
  useEffect(() => {
    if (!payload || payload.attempt.status !== "in_progress") return;
    const handler = (event: KeyboardEvent) => {
      if (submittingRef.current) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      const isEditable = target?.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if (isEditable || event.metaKey || event.ctrlKey || event.altKey) return;
      const questions = payload.questions ?? [];
      const currentIndex = Math.max(
        0,
        questions.findIndex((question) => question.sequence === currentSequence),
      );
      const current = questions[currentIndex];
      if (!current) return;
      const key = event.key.toLowerCase();
      // Bare keys are free game; on focused buttons let native activation win.
      const onButton = tag === "BUTTON" || tag === "A";
      if (!onButton && /^[1-5]$/.test(key)) {
        const option = current.options[Number(key) - 1];
        if (option) {
          event.preventDefault();
          handleSelect(current.sequence, option.label);
        }
        return;
      }
      if (!onButton && ["a", "b", "c", "d", "e"].includes(key)) {
        const option = current.options[["a", "b", "c", "d", "e"].indexOf(key)];
        if (option) {
          event.preventDefault();
          handleSelect(current.sequence, option.label);
        }
        return;
      }
      if (key === "arrowright" || key === "arrowleft") {
        event.preventDefault();
        const delta = key === "arrowright" ? 1 : -1;
        const next = questions[Math.min(questions.length - 1, Math.max(0, currentIndex + delta))];
        if (next) setCurrentSequence(next.sequence);
        return;
      }
      if (!onButton && key === "enter") {
        event.preventDefault();
        if (currentIndex === questions.length - 1) setConfirmSubmitOpen(true);
        else setCurrentSequence(questions[currentIndex + 1].sequence);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload, currentSequence, submitting]);

  const submitAttempt = useCallback(async (expired = false, skipConfirm = false): Promise<boolean> => {
    const attemptId = attemptIdRef.current;
    if (!attemptId || submittingRef.current) return false;
    if (!expired && !skipConfirm) {
      setConfirmSubmitOpen(true);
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
    return (
      <SharedQuizResult
        quiz={quiz}
        attempt={attempt}
        result={result}
        review={review}
        autoSubmitted={autoSubmitted}
        onBack={onBack}
      />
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
      <section className="glass-card animate-in-up rounded-2xl p-4">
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
              ? "animate-pulse border-destructive/40 bg-destructive/10 text-destructive"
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
          <div
            className="cbt-seg-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={totalQuestions}
            aria-valuenow={answeredCount}
            aria-label={`${answeredCount} of ${totalQuestions} questions answered`}
          >
            {questions.map((question) => {
              const answered = Boolean(answers[String(question.sequence)]);
              const isCurrent = question.sequence === currentQuestion?.sequence;
              return (
                <span
                  key={question.sequence}
                  className={cn(
                    "cbt-seg",
                    answered ? "cbt-seg--done" : isCurrent ? "cbt-seg--current" : "",
                  )}
                />
              );
            })}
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
        <section
          key={currentQuestion?.sequence ?? "question"}
          className="glass-card animate-question-in rounded-2xl p-4 sm:p-5"
        >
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
                  pulse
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

          <p className="mt-3 hidden items-center gap-2 text-[10px] text-muted-foreground sm:flex" aria-hidden="true">
            <kbd className="rounded-md border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px]">1</kbd>
            <kbd className="rounded-md border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px]">2</kbd>
            <kbd className="rounded-md border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px]">3</kbd>
            <kbd className="rounded-md border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px]">4</kbd>
            <span>answer</span>
            <kbd className="rounded-md border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px]">←</kbd>
            <kbd className="rounded-md border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px]">→</kbd>
            <span>move</span>
            <kbd className="rounded-md border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px]">Enter</kbd>
            <span>next / submit</span>
          </p>
          <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
            Answers autosave as you go. Only your name, score and time are shown to {ownerName}; you can review the full corrections after submitting.
          </p>
        </section>
      )}

      <AlertDialog open={confirmSubmitOpen} onOpenChange={setConfirmSubmitOpen}>
        <AlertDialogContent className="rounded-2xl border-border/70">
          <AlertDialogHeader>
            <AlertDialogTitle>Submit CBT?</AlertDialogTitle>
            <AlertDialogDescription>
              You will not be able to change your answers afterwards.
              {answeredCount}/{totalQuestions} questions answered.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep working</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmSubmitOpen(false);
                void submitAttempt(false, true);
              }}
            >
              Submit CBT
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}


interface SharedQuizResultProps {
  quiz: SharedQuizMeta;
  attempt: SharedQuizAttemptPayload["attempt"];
  result: SharedQuizAttemptPayload["result"] | null;
  review: SharedQuizReviewQuestion[];
  autoSubmitted: boolean;
  onBack?: () => void;
}

function SharedQuizResult({ quiz, attempt, result, review, autoSubmitted, onBack }: SharedQuizResultProps) {
  const score = result?.score ?? null;
  const message = resultMessage(score);
  const ownerName = quiz.owner.displayName || "the sharer";
  const [ringProgress, setRingProgress] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setRingProgress(score ?? 0));
    return () => window.cancelAnimationFrame(frame);
  }, [score]);

  useEffect(() => {
    if (score !== null && score >= 70) fireCelebration();
  }, [score]);

  const handleShare = async () => {
    const url = buildSharedQuizUrl(quiz.share_token);
    const line = score === null
      ? `I just finished "${quiz.title}" on Rutex`
      : `I scored ${score}% on "${quiz.title}" on Rutex`;
    const text = `${line} — beat me:`;
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: quiz.title, text: `${text} ${url}` });
        return;
      }
      throw new Error("share unavailable");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      try {
        await navigator.clipboard.writeText(`${text} ${url}`);
        setCopied(true);
        toast.success("Link copied — send the challenge!");
        window.setTimeout(() => setCopied(false), 2500);
      } catch {
        toast.error("Could not copy the link");
      }
    }
  };

  return (
    <div className="space-y-5">
      <section className="cbt-glass relative overflow-hidden rounded-3xl p-6 text-center md:p-8">
        <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-primary/10 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-16 -left-16 h-48 w-48 rounded-full bg-accent/10 blur-3xl" />
        <div className="relative">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-primary">
            {attempt.status === "expired" || autoSubmitted ? (
              <>
                <Clock3 className="h-3.5 w-3.5" /> Time up — submitted automatically
              </>
            ) : (
              <>
                <Trophy className="h-3.5 w-3.5" /> CBT submitted
              </>
            )}
          </div>
          <h1 className="mt-4 text-2xl font-extrabold tracking-tight sm:text-3xl">{message.title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{message.body}</p>

          <div className="animate-score-ring-in mx-auto my-6 w-fit">
            <ProgressRing progress={ringProgress} size={164} strokeWidth={12}>
              <div className="text-center">
                <span className="bg-gradient-to-br from-primary to-accent bg-clip-text text-4xl font-extrabold tabular-nums text-transparent">
                  {score === null ? "—" : `${Math.round(ringProgress)}%`}
                </span>
                <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Score</p>
              </div>
            </ProgressRing>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
            <div className="rounded-2xl border border-white/50 bg-background/60 p-3.5 text-center dark:border-white/10">
              <p className="text-2xl font-extrabold tabular-nums text-primary">{result?.total ?? quiz.question_count}</p>
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Questions</p>
            </div>
            <div className="rounded-2xl border border-white/50 bg-background/60 p-3.5 text-center dark:border-white/10">
              <p className="text-2xl font-extrabold tabular-nums text-accent">{result?.correct ?? 0}</p>
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Correct</p>
            </div>
            <div className="rounded-2xl border border-white/50 bg-background/60 p-3.5 text-center dark:border-white/10">
              <p className="text-2xl font-extrabold tabular-nums text-destructive">{result?.wrong ?? 0}</p>
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Incorrect</p>
            </div>
            <div className="rounded-2xl border border-white/50 bg-background/60 p-3.5 text-center dark:border-white/10">
              <p className="text-2xl font-extrabold tabular-nums">{formatDurationWords(result?.time_spent_seconds ?? 0)}</p>
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Time used</p>
            </div>
          </div>

          <p className="mt-4 flex items-center justify-center gap-1.5 text-xs leading-relaxed text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-primary" />
            Your score is now visible to {ownerName}.
          </p>

          <button type="button" onClick={() => void handleShare()} className="cbt-cta mt-5 h-12 w-full text-sm sm:text-base">
            {copied ? <CheckCircle2 className="h-5 w-5" /> : <Share2 className="h-5 w-5" />}
            {copied ? "Challenge link copied" : "Challenge a friend with this CBT"}
          </button>
          {onBack && (
            <Button type="button" variant="ghost" onClick={onBack} className="mt-2 w-full rounded-xl">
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
