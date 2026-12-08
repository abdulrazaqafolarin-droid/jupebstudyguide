import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Brain, CheckCircle2, Flame, RotateCcw, Sparkles, Target } from "lucide-react";
import type { Question } from "@/types/question";
import { useStudyProgress } from "@/hooks/useStudyProgress";
import { useStreak } from "@/hooks/useStreak";
import { Flashcard } from "./Flashcard";
import { Button } from "./ui/button";

interface DueReviewProps {
  questions: Question[];
  onBack: () => void;
}

interface ReviewResult {
  questionId: string;
  quality: number;
}

/**
 * Cross-subject review session for questions whose spaced-repetition date has
 * passed. The queue is frozen when the session starts so answering a card does
 * not reshuffle the deck underneath the student; cards answered "didn't know"
 * are offered again because they are scheduled for immediate review.
 */
export function DueReview({ questions, onBack }: DueReviewProps) {
  const { progress, getDueQuestions, getStats, updateProgress, isLoaded } = useStudyProgress();
  const { recordStudySession } = useStreak();

  const [queue, setQueue] = useState<Question[] | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [results, setResults] = useState<ReviewResult[]>([]);

  const stats = useMemo(() => getStats(questions), [getStats, questions]);

  // Build the deck once the stored schedules have hydrated. Most-overdue cards
  // come first so a short session clears the oldest debt. An empty deck is
  // rebuilt while nothing has been answered, because the question bank can
  // finish loading after the schedules on a direct visit to /review.
  useEffect(() => {
    if (!isLoaded) return;
    const due = getDueQuestions(questions).slice().sort((a, b) => {
      const aDue = progress[a.id]?.nextReview.getTime() ?? 0;
      const bDue = progress[b.id]?.nextReview.getTime() ?? 0;
      return aDue - bDue;
    });
    setQueue((previous) => {
      if (previous === null) return due;
      if (previous.length === 0 && results.length === 0) return due;
      return previous;
    });
  }, [getDueQuestions, isLoaded, progress, questions, results.length]);

  const total = queue?.length ?? 0;
  const current = queue && currentIndex < queue.length ? queue[currentIndex] : null;
  const complete = queue !== null && currentIndex >= total;
  const recalled = results.filter((result) => result.quality >= 3).length;
  const missed = results.filter((result) => result.quality < 3);
  const progressPercent = total > 0 ? Math.min(100, (results.length / total) * 100) : 0;

  const handleAnswer = useCallback((quality: number) => {
    if (!current) return;
    updateProgress(current.id, quality);
    recordStudySession(1);
    setResults((previous) => [...previous, { questionId: current.id, quality }]);
    setCurrentIndex((previous) => previous + 1);
  }, [current, recordStudySession, updateProgress]);

  const retryMissed = useCallback(() => {
    if (!queue || missed.length === 0) return;
    const missedIds = new Set(missed.map((result) => result.questionId));
    setQueue(queue.filter((question) => missedIds.has(question.id)));
    setResults([]);
    setCurrentIndex(0);
  }, [missed, queue]);

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur-lg">
        <div className="mx-auto max-w-4xl px-4 py-4">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onBack}
              className="flex items-center gap-2 rounded-lg text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
            >
              <ArrowLeft className="h-5 w-5" />
              <span>Back</span>
            </button>

            <div className="inline-flex min-w-0 items-center gap-2 rounded-full bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary">
              <Brain className="h-4 w-4 shrink-0" />
              <span className="truncate">Due review</span>
            </div>

            <span className="min-w-[4.5rem] text-right text-sm font-medium tabular-nums text-muted-foreground">
              {queue === null || total === 0 ? "" : `${Math.min(results.length + 1, total)} / ${total}`}
            </span>
          </div>

          {total > 0 && (
            <div
              className="mt-3 h-1.5 overflow-hidden rounded-full bg-secondary"
              role="progressbar"
              aria-label="Review progress"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={results.length}
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-primary to-accent transition-[width] duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8">
        {queue === null ? (
          <div className="py-16 text-center text-muted-foreground" role="status" aria-live="polite">
            <Sparkles className="mx-auto mb-3 h-6 w-6 animate-pulse text-primary" />
            <p>Loading your review queue…</p>
          </div>
        ) : total === 0 ? (
          <div className="animate-scale-in px-4 py-16 text-center">
            <div className="mb-6 inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/15 text-accent">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <h1 className="mb-3 text-3xl font-bold">Nothing due right now</h1>
            <p className="mx-auto mb-8 max-w-md text-lg text-muted-foreground">
              {stats.newCount > 0
                ? `${stats.newCount.toLocaleString()} questions are still new. Study a subject to start scheduling reviews.`
                : "You're all caught up. Cards return here when their next review date arrives."}
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <Button onClick={onBack} size="lg">
                <Target className="mr-2 h-4 w-4" />
                Choose a subject
              </Button>
            </div>
          </div>
        ) : complete ? (
          <div className="animate-scale-in px-4 py-12 text-center">
            <div className="mb-6 inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/15 text-primary">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <h1 className="mb-3 text-3xl font-bold">
              {missed.length > 0 ? "Review round complete" : "All caught up"}
            </h1>
            <p className="mx-auto mb-2 max-w-md text-lg text-muted-foreground">
              You recalled {recalled} of {total} {total === 1 ? "card" : "cards"}.
            </p>
            <p className="mx-auto mb-8 max-w-md text-sm text-muted-foreground">
              Remembered cards return on their next scheduled date. Cards you
              missed come back immediately.
            </p>

            <div className="mb-8 inline-flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-border bg-card px-6 py-4">
              <span className="inline-flex items-center gap-2 text-sm font-medium text-accent">
                <CheckCircle2 className="h-4 w-4" />
                {recalled} remembered
              </span>
              <span className="inline-flex items-center gap-2 text-sm font-medium text-destructive">
                <Flame className="h-4 w-4" />
                {missed.length} to revisit
              </span>
            </div>

            <div className="flex flex-wrap justify-center gap-3">
              {missed.length > 0 && (
                <Button onClick={retryMissed} size="lg">
                  <RotateCcw className="mr-2 h-4 w-4" />
                  Review {missed.length} missed
                </Button>
              )}
              <Button onClick={onBack} size="lg" variant={missed.length > 0 ? "outline" : "default"}>
                Back to home
              </Button>
            </div>
          </div>
        ) : current ? (
          <div className="animate-in-up">
            <div className="mb-6 text-center">
              <p className="text-sm text-muted-foreground">
                Most overdue first. Rate honestly — your answer sets the next
                review date.
              </p>
            </div>
            <Flashcard key={current.id} question={current} onAnswer={handleAnswer} />
          </div>
        ) : null}
      </main>
    </div>
  );
}

export default DueReview;
