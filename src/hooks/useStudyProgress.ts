import { useState, useEffect, useCallback } from 'react';
import { StudyProgress, Question } from '@/types/question';
import { useUserStorage } from './useUserStorage';

const MIN_EASE_FACTOR = 1.3;
const INITIAL_EASE_FACTOR = 2.5;
const EMPTY_PROGRESS: Record<string, StudyProgress> = {};

type StoredProgress = Record<string, Omit<StudyProgress, 'lastReviewed' | 'nextReview'> & {
  lastReviewed: string;
  nextReview: string;
}>;

export const useStudyProgress = () => {
  const [stored, setStored, { isReady, reset: resetStorage }] = useUserStorage<StoredProgress>(
    'study-progress',
    {},
  );

  // Hydrate Date objects for consumers.
  const [progress, setProgress] = useState<Record<string, StudyProgress>>({});
  // Storage readiness and date hydration are separate effects. Consumers that
  // build a review queue must wait for the dates, or they will see an empty
  // schedule for one render and cache the wrong deck.
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    if (!isReady) {
      setProgress(EMPTY_PROGRESS);
      setHydrated(false);
      return;
    }

    const hydratedProgress: Record<string, StudyProgress> = {};
    for (const k in stored) {
      hydratedProgress[k] = {
        ...stored[k],
        lastReviewed: new Date(stored[k].lastReviewed),
        nextReview: new Date(stored[k].nextReview),
      };
    }
    setProgress(hydratedProgress);
    setHydrated(true);
  }, [stored, isReady]);

  const persist = useCallback(
    (next: Record<string, StudyProgress>) => {
      const serialized: StoredProgress = {};
      for (const k in next) {
        serialized[k] = {
          ...next[k],
          lastReviewed: next[k].lastReviewed.toISOString(),
          nextReview: next[k].nextReview.toISOString(),
        };
      }
      setStored(serialized);
    },
    [setStored],
  );

  const updateProgress = useCallback((questionId: string, quality: number) => {
    if (!isReady || !questionId || !Number.isFinite(quality)) return;
    setProgress(prev => {
      const existing = prev[questionId];
      const now = new Date();
      let newProgress: StudyProgress;

      if (!existing) {
        const interval = quality >= 3 ? 1 : 0;
        newProgress = {
          questionId,
          lastReviewed: now,
          nextReview: new Date(now.getTime() + interval * 86_400_000),
          repetitions: quality >= 3 ? 1 : 0,
          easeFactor: INITIAL_EASE_FACTOR,
          interval,
          isLearned: false,
        };
      } else {
        let { repetitions, easeFactor, interval } = existing;

        if (quality < 3) {
          repetitions = 0;
          interval = 0;
        } else {
          if (repetitions === 0) interval = 1;
          else if (repetitions === 1) interval = 6;
          else interval = Math.round(interval * easeFactor);
          repetitions += 1;
        }

        easeFactor = easeFactor + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02));
        if (easeFactor < MIN_EASE_FACTOR) easeFactor = MIN_EASE_FACTOR;

        newProgress = {
          questionId,
          lastReviewed: now,
          nextReview: new Date(now.getTime() + interval * 86_400_000),
          repetitions,
          easeFactor,
          interval,
          isLearned: repetitions >= 3 && interval >= 7,
        };
      }

      const next = { ...prev, [questionId]: newProgress };
      persist(next);
      return next;
    });
  }, [persist, isReady]);

  const visibleProgress = isReady ? progress : EMPTY_PROGRESS;

  /**
   * Questions scheduled for spaced-repetition review. A question only becomes
   * "due" after it has been studied once; never-seen questions are new work,
   * not due revisions, so they are excluded here (see getNewQuestions).
   */
  const getDueQuestions = useCallback(<T extends Pick<Question, 'id'>>(questions: T[]): T[] => {
    const now = new Date();
    return questions.filter(q => {
      const p = visibleProgress[q.id];
      return Boolean(p) && p.nextReview <= now;
    });
  }, [visibleProgress]);

  /** Questions the student has not attempted yet — new material, not revisions. */
  const getNewQuestions = useCallback(<T extends Pick<Question, 'id'>>(questions: T[]): T[] => (
    questions.filter(q => !visibleProgress[q.id])
  ), [visibleProgress]);

  const getStats = useCallback((questions: Pick<Question, 'id'>[]) => {
    const total = questions.length;
    const studied = questions.filter(q => visibleProgress[q.id]).length;
    const learned = questions.filter(q => visibleProgress[q.id]?.isLearned).length;
    const dueToday = getDueQuestions(questions).length;
    const newCount = getNewQuestions(questions).length;
    return {
      total,
      studied,
      learned,
      dueToday,
      newCount,
      studiedPercentage: total > 0 ? (studied / total) * 100 : 0,
      learnedPercentage: total > 0 ? (learned / total) * 100 : 0,
    };
  }, [visibleProgress, getDueQuestions, getNewQuestions]);

  const getQuestionProgress = useCallback(
    (questionId: string): StudyProgress | undefined => visibleProgress[questionId],
    [visibleProgress],
  );

  const resetProgress = useCallback(() => {
    resetStorage();
    setProgress({});
  }, [resetStorage]);

  return {
    progress: visibleProgress,
    updateProgress,
    getDueQuestions,
    getNewQuestions,
    getStats,
    getQuestionProgress,
    resetProgress,
    isLoaded: isReady && hydrated,
  };
};
