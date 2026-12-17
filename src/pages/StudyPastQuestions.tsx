import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useNavigate, Link } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  ArrowLeft,
  BookOpen,
  Clock,
  Bookmark,
  BookmarkCheck,
  X,
  RotateCcw,
  ChevronRight,
  AlertTriangle,
  Search,
  Shield,
  ShieldCheck,
  Loader2,
  Share2,
} from "lucide-react";
import type { Subject } from "@/types/question";
import type { StudyCategory, StudyQuestion } from "@/types/study-questions";
import { STUDY_SUBJECT_INFO, STUDY_YEARS } from "@/types/study-questions";
import { getDataError, getStudyQuestionsBySubject, initDataLayer, isDataReady, refreshData } from "@/data/study-questions";
import { useStudyQuestions } from "@/hooks/study-questions/useStudyQuestions";
import { useQuestionTimer } from "@/hooks/study-questions/useQuestionTimer";
import { useBookmarks } from "@/hooks/study-questions/useBookmarks";
import { useActivation } from "@/hooks/useActivation";
import { useScoreAwarder } from "@/hooks/useScoreAwarder";
import { StudyCategoryTabs } from "@/components/study-past-questions/StudyCategoryTabs";
import { SubjectCardGrid } from "@/components/study-past-questions/SubjectCardGrid";
import { YearAccordion } from "@/components/study-past-questions/YearAccordion";
import { QuestionViewer } from "@/components/study-past-questions/QuestionViewer";
import { StudyTimer } from "@/components/study-past-questions/StudyTimer";
import { AdminQuestionPanel } from "@/components/study-past-questions/AdminQuestionPanel";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { gradeAnswer, gradeObjectiveAnswer } from "@/lib/answer-scoring";
import { processPendingQuestionEmbeddings } from "@/lib/question-rag-indexer";
import { useAuth } from "@/contexts/AuthContext";
import type { AITutorMessage } from "@/components/AITutor";
import { ShareActivityDialog } from "@/components/share/ShareActivityDialog";
import {
  buildJupebActivitySnapshot,
  ownerFromUser,
  type SharedActivitySnapshot,
} from "@/lib/shared-activity";

type View = "subjects" | "years" | "questions" | "bookmarks";

interface AnswerEntry {
  questionId: string;
  answer: string;
  isCorrect: boolean;
  isGradable?: boolean;
}

const SUBJECTS: Subject[] = ["physics", "chemistry", "biology", "math"];
const CATEGORIES: StudyCategory[] = ["objective", "theory", "practical"];

const PAGE_VARIANTS = {
  initial: { opacity: 0, x: 20 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -20 },
};

const PAGE_TRANSITION = { duration: 0.2, ease: [0.23, 1, 0.32, 1] as const };

function findQuestionById(id: string): StudyQuestion | null {
  for (const year of STUDY_YEARS) {
    for (const s of SUBJECTS) {
      for (const c of CATEGORIES) {
        const qs = getStudyQuestionsBySubject(s, year, c);
        const found = qs.find((q) => q.id === id);
        if (found) return found;
      }
    }
  }
  return null;
}

export default function StudyPastQuestions() {
  useEffect(() => {
    initDataLayer("idle");
  }, []);

  const navigate = useNavigate();
  const { user } = useAuth();
  const {
    selectedSubject,
    selectedYear,
    selectedCategory,
    questions,
    selectSubject,
    selectYear,
    selectCategory,
    reset,
    tick: cacheTick,
  } = useStudyQuestions();
  const timer = useQuestionTimer();
  const { bookmarks, toggle, isBookmarked } = useBookmarks();
  const { status: activationStatus } = useActivation();
  const {
    answerQuestion: awardAnswer,
    correctAnswer: awardCorrect,
    quizComplete: awardQuizComplete,
  } = useScoreAwarder();
  // Guarantees one XP grant per quiz attempt even if both manual submit
  // and timer-expiry paths fire.
  const awardedRef = useRef(false);

  const [view, setView] = useState<View>("subjects");
  const [quizComplete, setQuizComplete] = useState(false);
  const [quizResults, setQuizResults] = useState<AnswerEntry[]>([]);
  const [userAnswers, setUserAnswers] = useState<Record<string, string>>({});
  const [aiConversations, setAiConversations] = useState<Record<string, AITutorMessage[]>>({});
  const [shareSnapshot, setShareSnapshot] = useState<SharedActivitySnapshot | null>(null);
  const [selectedBookmarkId, setSelectedBookmarkId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<StudyQuestion[]>([]);
  const [showSearch, setShowSearch] = useState(false);
  const [searchSubjectFilter, setSearchSubjectFilter] = useState<Subject[]>(SUBJECTS);

  const isAdmin = activationStatus.is_admin;
  const dataError = getDataError();

  // As soon as an administrator opens the question bank, resume any queued
  // initial backfill or previously deferred Gemini indexing jobs.
  useEffect(() => {
    if (isAdmin) {
      void processPendingQuestionEmbeddings().catch((indexError) => {
        console.warn("[Question RAG] Could not resume pending index jobs:", indexError);
      });
    }
  }, [isAdmin]);

  const [adminPanelOpen, setAdminPanelOpen] = useState(false);
  const [selectedAdminQuestion, setSelectedAdminQuestion] = useState<StudyQuestion | null>(null);
  const [overrideQuestions, setOverrideQuestions] = useState<Map<string, StudyQuestion>>(new Map());
  const [deletedQuestionIds, setDeletedQuestionIds] = useState<Set<string>>(new Set());
  const [addedQuestions, setAddedQuestions] = useState<StudyQuestion[]>([]);

  const effectiveQuestions = useMemo(() => {
    const base = questions.filter(q => !deletedQuestionIds.has(q.id));
    const mapped = base.map(q => overrideQuestions.get(q.id) || q);
    return [...mapped, ...addedQuestions];
  }, [questions, overrideQuestions, deletedQuestionIds, addedQuestions]);

  const openAdminPanel = useCallback((q?: StudyQuestion) => {
    setSelectedAdminQuestion(q || null);
    setAdminPanelOpen(true);
  }, []);

  const handleQuestionUpdated = useCallback((updated: StudyQuestion) => {
    setOverrideQuestions(prev => {
      const next = new Map(prev);
      next.set(updated.id, updated);
      return next;
    });
    setUserAnswers(prev => {
      const next = { ...prev };
      delete next[updated.id];
      return next;
    });
    refreshData();
  }, []);

  const handleQuestionDeleted = useCallback((id: string) => {
    setDeletedQuestionIds(prev => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    setUserAnswers(prev => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    refreshData();
  }, []);

  const handleQuestionAdded = useCallback((added: StudyQuestion) => {
    setAddedQuestions(prev => [...prev, added]);
    refreshData();
  }, []);
  const subjectFilteredResults = useMemo(() =>
    searchResults.filter(q => searchSubjectFilter.includes(q.subject)),
    [searchResults, searchSubjectFilter]
  );
  const searchInputRef = useRef<HTMLInputElement>(null);

  const tabCounts = useMemo(() => {
    const counts: Record<string, number> = { objective: 0, theory: 0, practical: 0 };
    for (const year of STUDY_YEARS) {
      for (const s of SUBJECTS) {
        for (const c of CATEGORIES) {
          counts[c] += getStudyQuestionsBySubject(s, year, c).length;
        }
      }
    }
    return counts as Record<StudyCategory, number>;
  }, [cacheTick]);

  const subjectCounts = useMemo(() => {
    const counts: Partial<Record<Subject, number>> = {};
    for (const s of SUBJECTS) {
      counts[s] = 0;
      for (const year of STUDY_YEARS) {
        counts[s]! += getStudyQuestionsBySubject(s, year, selectedCategory).length;
      }
    }
    return counts as Record<Subject, number>;
  }, [selectedCategory, cacheTick]);

  const yearCounts = useMemo(() => {
    if (!selectedSubject) return {} as Record<number, number>;
    const counts: Record<number, number> = {};
    for (const year of STUDY_YEARS) {
      counts[year] = getStudyQuestionsBySubject(selectedSubject, year, selectedCategory).length;
    }
    return counts;
  }, [selectedSubject, selectedCategory, cacheTick]);

  // Only show years that actually contain questions for the selected
  // subject and category. This avoids empty year tabs for category gaps.
  const availableYears = useMemo(() => {
    if (!selectedSubject) return [];
    return STUDY_YEARS.filter(
      (year) => getStudyQuestionsBySubject(selectedSubject, year, selectedCategory).length > 0
    );
  }, [selectedSubject, selectedCategory, cacheTick]);

  const yearCategoryCounts = useMemo(() => {
    if (!selectedSubject) return {} as Record<number, Record<StudyCategory, number>>;
    const result: Record<number, Record<StudyCategory, number>> = {};
    for (const year of STUDY_YEARS) {
      result[year] = { objective: 0, theory: 0, practical: 0 };
      for (const cat of CATEGORIES) {
        result[year][cat] = getStudyQuestionsBySubject(selectedSubject, year, cat).length;
      }
    }
    return result;
  }, [selectedSubject, cacheTick]);

  // The in-memory bank is shared by the page hook; cacheTick re-renders this
  // screen when the data layer completes or changes its load/error state.
  const questionLoadError = getDataError();
  const totalAvailableQuestions = tabCounts.objective + tabCounts.theory + tabCounts.practical;

  const bookmarkedQuestions = useMemo(() => {
    return bookmarks
      .map((b) => ({ bookmark: b, question: findQuestionById(b.questionId) }))
      .filter((entry) => entry.question !== null)
      .map((entry) => entry.question!) as StudyQuestion[];
  }, [bookmarks]);

  const selectedBookmarkQuestion = useMemo(() => {
    if (!selectedBookmarkId) return null;
    return bookmarkedQuestions.find((q) => q.id === selectedBookmarkId) ?? null;
  }, [selectedBookmarkId, bookmarkedQuestions]);

  const handleSearch = useCallback((query: string) => {
    setSearchQuery(query);
    if (query.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    const q = query.toLowerCase();
    const results: StudyQuestion[] = [];
    for (const year of STUDY_YEARS) {
      for (const s of SUBJECTS) {
        for (const c of CATEGORIES) {
          for (const question of getStudyQuestionsBySubject(s, year, c)) {
            if (
              question.question.toLowerCase().includes(q) ||
              (question.topic && question.topic.toLowerCase().includes(q)) ||
              (question.explanation && question.explanation.toLowerCase().includes(q)) ||
              (question.correctAnswer && question.correctAnswer.toLowerCase().includes(q))
            ) {
              results.push(question);
              if (results.length >= 50) break;
            }
          }
          if (results.length >= 50) break;
        }
        if (results.length >= 50) break;
      }
      if (results.length >= 50) break;
    }
    setSearchResults(results);
  }, []);

  const debounceRef = useRef<ReturnType<typeof setTimeout>>();
  const handleSearchInput = useCallback((value: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (value.trim().length < 2) {
      handleSearch(value);
      return;
    }
    debounceRef.current = setTimeout(() => handleSearch(value), 250);
  }, [handleSearch]);

  const handleSubjectSelect = (subject: Subject) => {
    selectSubject(subject);
    setView("years");
  };

  const handleYearSelect = (year: number | null) => {
    selectYear(year);
    if (year !== null) {
      setAiConversations({});
      setShareSnapshot(null);
      setView("questions");
    }
  };

  const handleBack = () => {
    if (view === "years") {
      setView("subjects");
      reset();
    } else if (view === "questions") {
      setView("years");
      timer.stop();
      setQuizComplete(false);
      setQuizResults([]);
      setUserAnswers({});
      setAiConversations({});
      setShareSnapshot(null);
      awardedRef.current = false;
    } else if (view === "bookmarks") {
      setSelectedBookmarkId(null);
      setView("subjects");
    }
  };

  const handleAnswer = (questionId: string, answer: string) => {
    setUserAnswers((prev) => ({ ...prev, [questionId]: answer }));
  };

  const handleAIConversationChange = useCallback(
    (questionId: string, messages: AITutorMessage[]) => {
      const snapshotMessages = messages
        .filter((message) => message.content.trim().length > 0)
        .map((message) => ({ role: message.role, content: message.content }));
      setAiConversations((previous) => {
        const existing = previous[questionId];
        if (
          snapshotMessages.length === 0 &&
          (!existing || existing.length === 0)
        ) {
          return previous;
        }
        if (
          existing &&
          existing.length === snapshotMessages.length &&
          existing.every(
            (message, index) =>
              message.role === snapshotMessages[index]?.role &&
              message.content === snapshotMessages[index]?.content,
          )
        ) {
          return previous;
        }
        const next = { ...previous };
        if (snapshotMessages.length === 0) delete next[questionId];
        else next[questionId] = snapshotMessages;
        return next;
      });
    },
    [],
  );

  const handleOpenShare = useCallback(() => {
    if (!selectedSubject || selectedYear === null || effectiveQuestions.length === 0) {
      return;
    }
    const results = quizComplete
      ? quizResults
      : effectiveQuestions.map((question) => {
          const answer = userAnswers[question.id] ?? "";
          const graded = question.category === "objective"
            ? gradeObjectiveAnswer(answer, question.correctAnswer, question.options)
            : gradeAnswer(answer, question.correctAnswer);
          return {
            questionId: question.id,
            answer,
            isCorrect: graded.isCorrect,
            isGradable: graded.isGradable,
          };
        });
    const subjectLabel =
      STUDY_SUBJECT_INFO[selectedSubject].subject.charAt(0).toUpperCase() +
      STUDY_SUBJECT_INFO[selectedSubject].subject.slice(1);
    const categoryLabel =
      selectedCategory.charAt(0).toUpperCase() + selectedCategory.slice(1);
    setShareSnapshot(
      buildJupebActivitySnapshot({
        questions: effectiveQuestions,
        subject: selectedSubject,
        subjectLabel,
        year: selectedYear,
        category: selectedCategory,
        answers: userAnswers,
        results,
        aiChats: aiConversations,
        owner: ownerFromUser(user),
        title: `${subjectLabel} ${selectedYear} · ${categoryLabel}`,
      }),
    );
  }, [
    selectedSubject,
    selectedYear,
    selectedCategory,
    effectiveQuestions,
    quizComplete,
    quizResults,
    userAnswers,
    aiConversations,
    user,
  ]);

  const awardForResults = (results: AnswerEntry[]) => {
    if (awardedRef.current) return;
    awardedRef.current = true;
    // XP parity with the home quiz flow: server dedupes by reference id,
    // so re-attempting the same questions never double-awards.
    const sessionId = `past-questions_${Date.now()}`;
    awardQuizComplete(sessionId);
    for (const r of results) {
      awardAnswer(r.questionId);
      if (r.isCorrect) awardCorrect(r.questionId);
    }
  };

  const handleComplete = (results: AnswerEntry[]) => {
    setQuizResults(results);
    setQuizComplete(true);
    timer.stop();
    awardForResults(results);
  };

  useEffect(() => {
    if (timer.state === "expired" && !quizComplete && effectiveQuestions.length > 0) {
      const results = effectiveQuestions.map((q) => {
        const answer = userAnswers[q.id] || "";
        const { isCorrect, isGradable } = q.category === "objective"
          ? gradeObjectiveAnswer(answer, q.correctAnswer, q.options)
          : gradeAnswer(answer, q.correctAnswer);
        return { questionId: q.id, answer, isCorrect, isGradable };
      });
      setQuizResults(results);
      setQuizComplete(true);
      awardForResults(results);
    }
  }, [timer.state, quizComplete, effectiveQuestions, userAnswers]);

  const correctCount = quizResults.filter((r) => r.isGradable !== false && r.isCorrect).length;
  const totalCount = quizResults.filter((r) => r.isGradable !== false).length;
  const score = totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : null;

  useEffect(() => {
    if (!quizComplete || score === null || score < 70) return;

    let cancelled = false;
    let secondBurst: number | undefined;
    void import("canvas-confetti").then(({ default: confetti }) => {
      if (cancelled || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      confetti({
        particleCount: 26,
        angle: 60,
        spread: 55,
        origin: { x: 0, y: 0.7 },
        colors: ["#8b5cf6", "#6366f1", "#a78bfa"],
      });
      confetti({
        particleCount: 26,
        angle: 120,
        spread: 55,
        origin: { x: 1, y: 0.7 },
        colors: ["#8b5cf6", "#6366f1", "#a78bfa"],
      });
      secondBurst = window.setTimeout(() => {
        if (cancelled) return;
        confetti({ particleCount: 12, spread: 45, origin: { x: 0.5, y: 0.65 } });
      }, 180);
    }).catch(() => {
      // Keep quiz completion successful even if the optional effect fails.
    });

    return () => {
      cancelled = true;
      if (secondBurst) window.clearTimeout(secondBurst);
    };
  }, [quizComplete, score]);

  const resetQuizState = useCallback(() => {
    timer.stop();
    setQuizComplete(false);
    setQuizResults([]);
    setUserAnswers({});
    setAiConversations({});
    setShareSnapshot(null);
    awardedRef.current = false;
  }, [timer]);

  const handleRestartQuiz = () => {
    resetQuizState();
    setView("years");
  };

  const categoryLabel =
    selectedCategory.charAt(0).toUpperCase() + selectedCategory.slice(1);
  const subjectLabel = selectedSubject
    ? STUDY_SUBJECT_INFO[selectedSubject].subject.charAt(0).toUpperCase() +
      STUDY_SUBJECT_INFO[selectedSubject].subject.slice(1)
    : "";

  const hasTimerRunning =
    timer.state === "running" || timer.state === "paused";

  return (
    <div className="min-h-screen bg-background">
      {!isDataReady() && (
        <div className="mx-auto flex max-w-2xl items-center gap-2 px-4 pt-3 text-xs text-muted-foreground" role="status" aria-live="polite">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          Loading JUPEB questions…
        </div>
      )}
      {dataError && (
        <div className="mx-auto flex max-w-2xl flex-col gap-3 px-4 pt-3 sm:flex-row sm:items-center sm:justify-between" role="alert">
          <p className="text-sm text-destructive">{dataError}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => { void refreshData(); }}>
            Retry loading questions
          </Button>
        </div>
      )}
      {view === "subjects" && (
        <>
   <header className="sticky top-0 z-10 bg-gradient-to-b from-background/95 to-background/80 backdrop-blur-xl border-b border-border/50">
            <div className="absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-primary/30 to-transparent" />
            <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-2">
              {showSearch ? (
                <div className="flex items-center gap-2 w-full">
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => handleSearchInput(e.target.value)}
                    placeholder="Search questions..."
                    className="flex-1 bg-secondary/50 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 border border-border/40"
                    autoFocus
                  />
                  <button
                    onClick={() => { setShowSearch(false); setSearchQuery(""); setSearchResults([]); }}
                    className="flex-shrink-0 p-2 rounded-xl hover:bg-accent transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <>
                  <button
                    onClick={() => navigate(-1)}
                    className="flex-shrink-0 flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors rounded-xl px-2 py-1.5 hover:bg-accent/50"
                  >
                    <ArrowLeft className="w-5 h-5" />
                    <span className="text-sm font-medium hidden sm:inline">Back</span>
                  </button>
                  <div className="flex-1 text-center">
                    <h1 className="text-sm font-bold bg-gradient-to-r from-foreground to-foreground/70 bg-clip-text">Study Past Questions</h1>
                    <p className="text-[10px] text-muted-foreground/60 -mt-0.5">JUPEB Exam Prep</p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => { setShowSearch(true); setTimeout(() => searchInputRef.current?.focus(), 100); }}
                      className="flex-shrink-0 p-2 rounded-xl hover:bg-accent transition-colors active:scale-95"
                      aria-label="Search questions"
                    >
                      <Search className="w-[18px] h-[18px] text-muted-foreground" />
                    </button>
                    <button
                      onClick={() => setView("bookmarks")}
                      className="flex-shrink-0 p-2 rounded-xl hover:bg-accent transition-colors active:scale-95"
                      aria-label="View bookmarked questions"
                    >
                      <Bookmark className="w-[18px] h-[18px] text-muted-foreground" />
                    </button>
                    {isAdmin && (
                      <button
                        onClick={() => openAdminPanel()}
                        className="flex-shrink-0 p-2 rounded-xl hover:bg-accent transition-colors active:scale-95"
                        aria-label="Admin: Manage questions"
                      >
                        <Shield className="w-[18px] h-[18px] text-muted-foreground" />
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </header>

          <main className="max-w-2xl mx-auto px-4 py-6 space-y-6">
            <AnimatePresence mode="wait">
              {showSearch && searchQuery.length >= 2 ? (
                <motion.div
                  key="search-results"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="space-y-2"
                >
                  <div className="flex items-center gap-1.5 flex-wrap mb-2">
                    {SUBJECTS.map(s => {
                      const info = STUDY_SUBJECT_INFO[s];
                      const isActive = searchSubjectFilter.includes(s);
                      const count = searchResults.filter(q => q.subject === s).length;
                      return (
                        <button
                          key={s}
                          onClick={() => setSearchSubjectFilter(prev =>
                            isActive ? prev.filter(x => x !== s) : [...prev, s]
                          )}
                          className={cn(
                            'flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition-all',
                            isActive
                              ? 'bg-primary/10 text-primary ring-1 ring-primary/20'
                              : 'bg-secondary/50 text-muted-foreground hover:bg-secondary'
                          )}
                        >
                          {info.icon}
                          <span className="capitalize">{s}</span>
                          <span className={cn('text-[10px]', isActive ? 'opacity-70' : 'opacity-40')}>
                            {count}
                          </span>
                        </button>
                      );
                    })}
                    {searchSubjectFilter.length < SUBJECTS.length && (
                      <button
                        onClick={() => setSearchSubjectFilter(SUBJECTS)}
                        className="text-[10px] text-muted-foreground hover:text-foreground underline underline-offset-2"
                      >
                        Clear filter
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mb-2">
                    {subjectFilteredResults.length === 0 ? "No questions found" : `${subjectFilteredResults.length} question(s) found`}
                  </p>
                  {subjectFilteredResults.map((q) => {
                    const info = STUDY_SUBJECT_INFO[q.subject];
                    return (
                      <button
                        key={q.id}
                        onClick={() => {
                          selectSubject(q.subject);
                          selectYear(q.year);
                          setShowSearch(false);
                          setSearchQuery("");
                          setSearchResults([]);
                          setView("questions");
                        }}
                        className="w-full flex items-start gap-3 p-3 rounded-xl bg-card border text-left hover:bg-accent/50 transition-colors active:scale-[0.97]"
                      >
                        <span className="text-lg mt-0.5">{info.icon}</span>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium line-clamp-2">{q.question}</p>
                          <div className="flex items-center gap-2 mt-1 text-xs text-muted-foreground">
                            <span className="tabular-nums">{q.year}</span>
                            <span className="capitalize">{q.category}</span>
                            {q.topic && <><span className="text-muted-foreground/40">&middot;</span><span className="truncate">{q.topic}</span></>}
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0 mt-1" />
                      </button>
                    );
                  })}
                </motion.div>
              ) : (
              <motion.div
                key="subjects"
                initial={PAGE_VARIANTS.initial}
                animate={PAGE_VARIANTS.animate}
                exit={PAGE_VARIANTS.exit}
                transition={PAGE_TRANSITION}
                className="space-y-6"
              >
                {!isDataReady() ? (
                  <div className="flex flex-col items-center justify-center py-20 text-center gap-3" role="status">
                    <Loader2 className="h-6 w-6 animate-spin text-primary" />
                    <p className="text-sm text-muted-foreground">Loading JUPEB questions…</p>
                  </div>
                ) : totalAvailableQuestions === 0 ? (
                  <div className="rounded-2xl border border-border/60 bg-card p-6 text-center space-y-3">
                    <AlertTriangle className="h-7 w-7 text-muted-foreground mx-auto" />
                    <p className="font-semibold">Questions could not be loaded</p>
                    <p className="text-sm text-muted-foreground">
                      {questionLoadError || "No JUPEB questions were returned. Check your connection and sign-in, then retry."}
                    </p>
                    <Button type="button" onClick={() => { void refreshData(); }}>
                      <RotateCcw className="h-4 w-4 mr-2" />
                      Retry loading questions
                    </Button>
                  </div>
                ) : (
                  <>
                    <StudyCategoryTabs
                      value={selectedCategory}
                      onChange={selectCategory}
                      counts={tabCounts}
                    />
                    <SubjectCardGrid
                      onSelect={handleSubjectSelect}
                      counts={subjectCounts}
                    />
                  </>
                )}
              </motion.div>
              )}
            </AnimatePresence>
          </main>
        </>
      )}

      {view === "years" && (
        <>
           <header className="sticky top-0 z-10 bg-gradient-to-b from-background/95 to-background/80 backdrop-blur-xl border-b border-border/50">
            <div className="absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-primary/30 to-transparent" />
            <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-2">
              <button
                onClick={handleBack}
                className="flex-shrink-0 flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors rounded-xl px-2 py-1.5 hover:bg-accent/50"
              >
                <ArrowLeft className="w-5 h-5" />
                <span className="text-sm font-medium">Back</span>
              </button>
              <h1 className="flex-1 text-center text-sm font-bold truncate">
                {categoryLabel}
              </h1>
              <div className="flex-shrink-0 w-9" />
            </div>
          </header>

          <main className="max-w-2xl mx-auto px-4 py-6 space-y-6">
            <AnimatePresence mode="wait">
              <motion.div
                key="years"
                initial={PAGE_VARIANTS.initial}
                animate={PAGE_VARIANTS.animate}
                exit={PAGE_VARIANTS.exit}
                transition={PAGE_TRANSITION}
                className="space-y-6"
              >
                <div className="rounded-2xl bg-card border p-4">
                  <StudyTimer
                    state={timer.state}
                    formatted={timer.formatted}
                    progress={timer.progress}
                    duration={timer.duration}
                    noTimer={timer.noTimer}
                    onStart={timer.start}
                    onPause={timer.pause}
                    onResume={timer.resume}
                    onStop={timer.stop}
                    onToggleNoTimer={timer.toggleNoTimer}
                  />
                </div>

                <div className="rounded-2xl bg-card border p-4">
                  <h2 className="text-sm font-semibold mb-2 text-muted-foreground">Subject</h2>
                  <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
                    {SUBJECTS.map((s) => {
                      const info = STUDY_SUBJECT_INFO[s];
                      const isActive = selectedSubject === s;
                      const subjCount = subjectCounts[s] ?? 0;
                      return (
                        <button
                          key={s}
                          onClick={() => selectSubject(s)}
                          className={cn(
                            "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-all",
                            isActive
                              ? "bg-primary text-primary-foreground"
                              : "bg-secondary/50 text-muted-foreground hover:bg-secondary hover:text-foreground"
                          )}
                        >
                          <span>{info.icon}</span>
                          <span className="tabular-nums">{subjCount}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <h2 className="text-sm font-semibold mb-3 text-muted-foreground">
                    Select Year
                  </h2>
                  <YearAccordion
                    years={availableYears}
                    counts={yearCounts}
                    categoryCounts={yearCategoryCounts}
                    selectedYear={selectedYear}
                    onSelectYear={handleYearSelect}
                  />
                </div>
              </motion.div>
            </AnimatePresence>
          </main>
        </>
      )}

      {view === "questions" && (
        <>
           <header className="sticky top-0 z-10 bg-gradient-to-b from-background/95 to-background/80 backdrop-blur-xl border-b border-border/50">
            <div className="absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-primary/30 to-transparent" />
            <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-2">
              <button
                onClick={handleBack}
                className="flex-shrink-0 flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors rounded-xl px-2 py-1.5 hover:bg-accent/50"
              >
                <ArrowLeft className="w-5 h-5" />
                <span className="text-sm font-medium">Back</span>
              </button>
              <h1 className="flex-1 text-center text-sm font-bold truncate">
                {subjectLabel} &mdash; {selectedYear}
              </h1>
              <div className="flex-shrink-0 flex items-center gap-2">
                {effectiveQuestions.length > 0 && (
                  <button
                    type="button"
                    onClick={handleOpenShare}
                    className="flex-shrink-0 p-2 rounded-lg transition-all active:scale-95 hover:bg-accent text-muted-foreground hover:text-foreground"
                    title="Share year activity"
                    aria-label="Share year activity"
                  >
                    <Share2 className="h-[18px] w-[18px]" />
                  </button>
                )}
                {isAdmin && (
                  <button
                    onClick={() => openAdminPanel()}
                    className={cn(
                      "flex-shrink-0 p-2 rounded-lg transition-all active:scale-95",
                      adminPanelOpen
                        ? "bg-primary/10 text-primary ring-1 ring-primary/20"
                        : "hover:bg-accent text-muted-foreground hover:text-foreground"
                    )}
                    title="Admin: Manage Questions"
                  >
                    {adminPanelOpen ? <ShieldCheck className="h-[18px] w-[18px]" /> : <Shield className="h-[18px] w-[18px]" />}
                  </button>
                )}
                {hasTimerRunning && (
                  <div className="flex items-center gap-1.5 text-xs tabular-nums text-muted-foreground bg-secondary/50 rounded-lg px-2.5 py-1 border border-border/30">
                    <Clock className="h-3.5 w-3.5" />
                    <span>{timer.formatted}</span>
                  </div>
                )}
                {timer.state === "expired" && (
                  <div className="flex items-center gap-1.5 text-xs tabular-nums text-destructive font-medium bg-destructive/10 rounded-lg px-2.5 py-1 border border-destructive/20">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>Time&rsquo;s up</span>
                  </div>
                )}
              </div>
            </div>
          </header>

           <main className="max-w-2xl mx-auto px-4 py-6 pb-28">
            <AnimatePresence mode="wait">
                  {!quizComplete ? (
                <motion.div
                  key="questions"
                  initial={PAGE_VARIANTS.initial}
                  animate={PAGE_VARIANTS.animate}
                  exit={PAGE_VARIANTS.exit}
                  transition={PAGE_TRANSITION}
                >
                      {effectiveQuestions.length === 0 && !isDataReady() ? (
                        <div className="flex flex-col items-center justify-center py-20 text-center gap-3" role="status">
                          <Loader2 className="h-6 w-6 animate-spin text-primary" />
                          <p className="text-sm text-muted-foreground">Loading questions…</p>
                        </div>
                      ) : effectiveQuestions.length === 0 ? (
                        <div className="rounded-2xl border border-border/60 bg-card p-6 text-center space-y-3">
                          <AlertTriangle className="h-7 w-7 text-muted-foreground mx-auto" />
                          <p className="font-semibold">Questions could not be loaded</p>
                          <p className="text-sm text-muted-foreground">
                            {questionLoadError || "No questions were returned for this subject and year. Please retry."}
                          </p>
                          <Button type="button" onClick={() => { void refreshData(); }}>
                            <RotateCcw className="h-4 w-4 mr-2" />
                            Retry loading questions
                          </Button>
                        </div>
                      ) : (
                      <>
                      <QuestionViewer
                        questions={effectiveQuestions}
                        subject={selectedSubject!}
                        timer={{
                          state: timer.state,
                          formatted: timer.formatted,
                          progress: timer.progress,
                          remaining: timer.remaining,
                        }}
                        onAnswer={handleAnswer}
                        onComplete={handleComplete}
                        onRestart={resetQuizState}
                        isBookmarked={(id) => isBookmarked(id)}
                        onToggleBookmark={(id) => toggle(id)}
                        aiConversations={aiConversations}
                        onAIConversationChange={handleAIConversationChange}
                      />

                      {/* Progress bar */}
                      <div className="mt-4 flex items-center gap-3">
                        <div className="flex-1 h-1.5 bg-muted/50 rounded-full overflow-hidden">
                          <motion.div
                            className="h-full rounded-full bg-gradient-to-r from-primary to-accent"
                            initial={{ width: 0 }}
                            animate={{ width: `${(Object.keys(userAnswers).length / effectiveQuestions.length) * 100}%` }}
                            transition={{ type: "spring", stiffness: 200, damping: 20 }}
                          />
                        </div>
                        <span className="text-xs text-muted-foreground whitespace-nowrap tabular-nums">
                          {Object.keys(userAnswers).length}/{effectiveQuestions.length}
                        </span>
                      </div>
                      </>
                      )}
                </motion.div>
              ) : (
                <motion.div
                  key="results"
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={PAGE_TRANSITION}
                  className="space-y-6"
                >
                  <div className="relative overflow-hidden rounded-2xl border border-border/60 bg-gradient-to-br from-card to-secondary/30 p-8 text-center">
                    <div className="absolute inset-0 bg-gradient-to-br from-primary/5 via-transparent to-accent/5" />
                    <div className="relative z-10">
                      <div className="text-6xl font-bold bg-gradient-to-r from-primary to-accent bg-clip-text text-transparent">{score === null ? "—" : `${score}%`}</div>
                      <p className="text-muted-foreground mt-2">
                        {correctCount} of {totalCount} gradable questions correct
                      </p>
                      {totalCount > 0 ? (
                        <>
                          <div className="mt-6 mx-auto max-w-xs h-3 rounded-full bg-muted/50 overflow-hidden ring-1 ring-border/20">
                            <motion.div
                              className="h-full rounded-full bg-gradient-to-r from-primary to-accent"
                              initial={{ width: 0 }}
                              animate={{ width: `${score ?? 0}%` }}
                              transition={{ duration: 0.8, ease: [0.23, 1, 0.32, 1] }}
                            />
                          </div>
                          <p className="text-xs text-muted-foreground mt-4">
                            {(score ?? 0) >= 70 ? "Excellent work! " : (score ?? 0) >= 50 ? "Good effort! " : "Keep practicing! "}
                            {(score ?? 0) >= 70 ? "🎉" : (score ?? 0) >= 50 ? "💪" : "📚"}
                          </p>
                        </>
                      ) : (
                        <p className="text-xs text-muted-foreground mt-4">
                          This attempt has no verified answer keys, so no percentage score was calculated.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2 max-h-[40vh] overflow-y-auto pr-1 scrollbar-thin">
                    {quizResults.map((r, i) => {
                      const q = effectiveQuestions[i];
                      if (!q) return null;
                      return (
                        <motion.div
                          key={r.questionId}
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ delay: i * 0.03 }}
                          className={cn(
                            "p-4 rounded-xl border transition-all",
                            r.isGradable === false
                              ? "border-border bg-muted/30"
                              : r.isCorrect
                                ? "border-emerald-500/20 bg-gradient-to-r from-emerald-500/5 to-transparent"
                                : "border-red-500/20 bg-gradient-to-r from-red-500/5 to-transparent"
                          )}
                        >
                          <div className="flex items-start gap-3">
                            <div className={cn(
                              "shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold mt-0.5",
                              r.isGradable === false
                                ? "bg-muted text-muted-foreground"
                                : r.isCorrect ? "bg-emerald-500/20 text-emerald-500" : "bg-red-500/20 text-red-500"
                            )}>
                              {i + 1}
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium">{q.question}</p>
                              <div className="flex items-center gap-2 mt-1.5 text-xs">
                                <span className="text-muted-foreground">Your answer:</span>
                                <span className={cn(
                                  "font-mono font-medium px-1.5 py-0.5 rounded",
                                  r.isGradable === false
                                    ? "text-muted-foreground bg-muted"
                                    : r.isCorrect
                                      ? "text-emerald-500 bg-emerald-500/10"
                                      : "text-red-500 bg-red-500/10"
                                )}>
                                  {r.answer || "(skipped)"}
                                </span>
                              </div>
                              {r.isGradable === false ? (
                                <p className="text-xs mt-1 text-muted-foreground">
                                  Not scored — no verified answer key matches the listed options.
                                </p>
                              ) : q.correctAnswer && !r.isCorrect && (
                                <p className="text-xs mt-1 text-muted-foreground">
                                  Correct: <span className="text-emerald-500 font-mono font-medium">{q.correctAnswer}</span>
                                </p>
                              )}
                              {q.explanation && (
                                <p className="text-xs text-muted-foreground/70 mt-2 pt-2 border-t border-border/30 leading-relaxed">
                                  {q.explanation}
                                </p>
                              )}
                            </div>
                          </div>
                        </motion.div>
                      );
                    })}
                  </div>

                  <div className="flex gap-3 justify-center pt-2 flex-wrap">
                    <Button
                      onClick={handleRestartQuiz}
                      className="flex items-center gap-2"
                    >
                      <RotateCcw className="h-4 w-4" />
                      Try Another Year
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => setView("subjects")}
                    >
                      <ArrowLeft className="h-4 w-4" />
                      Back to Subjects
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => setView("subjects")}
                    >
                      <BookOpen className="h-4 w-4" />
                      All Subjects
                    </Button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </main>
        </>
      )}

      {view === "bookmarks" && (
        <>
           <header className="sticky top-0 z-10 bg-background/95 backdrop-blur border-b border-border">
            <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-2">
              {selectedBookmarkId ? (
                <button
                  onClick={() => setSelectedBookmarkId(null)}
                  className="flex-shrink-0 flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors"
                  style={{ transitionProperty: "color", transitionDuration: "160ms", transitionTimingFunction: "ease-out" }}
                >
                  <ArrowLeft className="w-5 h-5" />
                  <span className="text-sm font-medium">Back</span>
                </button>
              ) : (
                <button
                  onClick={handleBack}
                  className="flex-shrink-0 flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors"
                  style={{ transitionProperty: "color", transitionDuration: "160ms", transitionTimingFunction: "ease-out" }}
                >
                  <ArrowLeft className="w-5 h-5" />
                  <span className="text-sm font-medium">Back</span>
                </button>
              )}
              <h1 className="flex-1 text-center text-sm font-semibold truncate">
                {selectedBookmarkId ? "Question" : "Bookmarked Questions"}
              </h1>
              <div className="flex-shrink-0 w-9" />
            </div>
          </header>

          <main className="max-w-2xl mx-auto px-4 py-6">
            <AnimatePresence mode="wait">
              {selectedBookmarkQuestion ? (
                <motion.div
                  key="bookmark-detail"
                  initial={PAGE_VARIANTS.initial}
                  animate={PAGE_VARIANTS.animate}
                  exit={PAGE_VARIANTS.exit}
                  transition={PAGE_TRANSITION}
                  className="space-y-5"
                >
                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-primary/10 text-primary font-medium">
                      {STUDY_SUBJECT_INFO[selectedBookmarkQuestion.subject].icon}{" "}
                      {selectedBookmarkQuestion.subject.charAt(0).toUpperCase() +
                        selectedBookmarkQuestion.subject.slice(1)}
                    </span>
                    <span className="tabular-nums">{selectedBookmarkQuestion.year}</span>
                    <span className="capitalize">{selectedBookmarkQuestion.category}</span>
                  </div>

                  <div className="space-y-4">
                    <p className="text-base font-medium leading-relaxed">
                      {selectedBookmarkQuestion.question}
                    </p>

                    {selectedBookmarkQuestion.options && (
                      <div className="space-y-2">
                        {selectedBookmarkQuestion.options.map((opt) => {
                          const isCorrect =
                            opt.label === selectedBookmarkQuestion.correctAnswer;
                          return (
                            <div
                              key={opt.label}
                              className={cn(
                                "flex items-center gap-3 px-4 py-3 rounded-xl border text-sm",
                                isCorrect
                                  ? "border-green-500/30 bg-green-50/50 dark:bg-green-950/20"
                                  : "border-border bg-card"
                              )}
                            >
                              <span
                                className={cn(
                                  "flex-shrink-0 w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold",
                                  isCorrect
                                    ? "bg-green-600 text-white"
                                    : "bg-muted text-muted-foreground"
                                )}
                              >
                                {opt.label}
                              </span>
                              {opt.text}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {selectedBookmarkQuestion.correctAnswer && (
                      <div className="p-4 rounded-xl bg-green-50/50 dark:bg-green-950/20 border border-green-500/30">
                        <p className="text-xs font-medium text-green-700 dark:text-green-300 mb-1">
                          Correct Answer: {selectedBookmarkQuestion.correctAnswer}
                        </p>
                      </div>
                    )}

                    {selectedBookmarkQuestion.explanation && (
                      <div className="p-4 rounded-xl bg-card border">
                        <p className="text-xs font-medium text-muted-foreground mb-1">
                          Explanation
                        </p>
                        <p className="text-sm leading-relaxed">
                          {selectedBookmarkQuestion.explanation}
                        </p>
                      </div>
                    )}

                    {selectedBookmarkQuestion.answerGuide && (
                      <div className="p-4 rounded-xl bg-card border">
                        <p className="text-xs font-medium text-muted-foreground mb-1">
                          Answer Guide
                        </p>
                        <p className="text-sm leading-relaxed whitespace-pre-line">
                          {selectedBookmarkQuestion.answerGuide}
                        </p>
                      </div>
                    )}
                  </div>

                  <button
                    onClick={() => toggle(selectedBookmarkQuestion.id)}
                    className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-destructive/10 text-destructive text-sm font-medium hover:bg-destructive/20 transition-colors active:scale-[0.97]"
                    style={{ transitionProperty: "color, background-color", transitionDuration: "160ms", transitionTimingFunction: "ease-out" }}
                  >
                    <BookmarkCheck className="h-4 w-4" />
                    Remove Bookmark
                  </button>
                </motion.div>
              ) : (
                <motion.div
                  key="bookmark-list"
                  initial={PAGE_VARIANTS.initial}
                  animate={PAGE_VARIANTS.animate}
                  exit={PAGE_VARIANTS.exit}
                  transition={PAGE_TRANSITION}
                  className="space-y-4"
                >
                  {bookmarkedQuestions.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-20 text-center">
                      <Bookmark className="h-12 w-12 text-muted-foreground/40 mb-4" />
                      <p className="text-muted-foreground font-medium">
                        No bookmarked questions yet
                      </p>
                      <p className="text-xs text-muted-foreground/60 mt-1 mb-4">
                        Bookmark questions while studying to review them later
                      </p>
                      <Button asChild variant="outline" size="sm">
                        <Link to="/past-questions">Go Study & Bookmark Questions</Link>
                      </Button>
                    </div>
                  ) : (
                    bookmarkedQuestions.map((q) => {
                      const info = STUDY_SUBJECT_INFO[q.subject];
                      return (
                        <motion.button
                          key={q.id}
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          onClick={() => setSelectedBookmarkId(q.id)}
                          className="w-full flex items-start gap-4 p-4 rounded-xl bg-card border text-left hover:bg-accent/50 transition-colors active:scale-[0.97]"
                          style={{ transitionProperty: "color, background-color", transitionDuration: "160ms", transitionTimingFunction: "ease-out" }}
                        >
                          <span className="text-xl mt-0.5">{info.icon}</span>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium line-clamp-2">
                              {q.question}
                            </p>
                            <div className="flex items-center gap-2 mt-2 text-xs text-muted-foreground">
                              <span className="tabular-nums">{q.year}</span>
                              <span className="capitalize">{q.category}</span>
                              {q.topic && (
                                <>
                                  <span className="text-muted-foreground/40">&middot;</span>
                                  <span className="truncate">{q.topic}</span>
                                </>
                              )}
                            </div>
                          </div>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              toggle(q.id);
                            }}
                            className="flex-shrink-0 p-1.5 rounded-lg hover:bg-accent transition-colors active:scale-[0.97]"
                            style={{ transitionProperty: "color, background-color", transitionDuration: "160ms", transitionTimingFunction: "ease-out" }}
                            aria-label="Remove bookmark"
                          >
                            <X className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                          </button>
                        </motion.button>
                      );
                    })
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </main>
        </>
      )}
      {shareSnapshot && (
        <ShareActivityDialog
          open
          snapshot={shareSnapshot}
          onClose={() => setShareSnapshot(null)}
          programPath="/past-questions"
        />
      )}
      {isAdmin && (
        <AdminQuestionPanel
          question={selectedAdminQuestion}
          questions={effectiveQuestions}
          subject={selectedSubject || "chemistry"}
          year={selectedYear || 2025}
          category={selectedCategory}
          onQuestionUpdated={handleQuestionUpdated}
          onQuestionDeleted={handleQuestionDeleted}
          onQuestionAdded={handleQuestionAdded}
          isOpen={adminPanelOpen}
          onClose={() => setAdminPanelOpen(false)}
        />
      )}
    </div>
  );
}
