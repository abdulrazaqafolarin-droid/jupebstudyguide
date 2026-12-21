import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft, Bookmark, BookmarkCheck, BookOpen, Bot, Sparkles,
  CalendarDays, FileCheck2, Loader2, Search, Share2, Shield, ShieldAlert, X,
} from "lucide-react";
import {
  useJambPracticeProgress,
  type JambAnswerFeedback,
  type JambSavedAnswer,
} from "@/hooks/useJambPracticeProgress";
import { useJambBookmarks } from "@/hooks/useJambBookmarks";
import { useActivation } from "@/hooks/useActivation";
import { supabase } from "@/integrations/supabase/client";
import {
  JAMB_QUESTION_BANK_SUBJECTS, JAMB_SUBJECT_INFO, JAMB_INITIAL_QUESTION_PAGE_SIZE, JAMB_TARGET_EXAM_YEAR,
} from "@/lib/jamb-config";
import {
  compareJambQuestionOrder, getJambQuestionYearSummaries, getJambPublishedQuestionById, getJambSubjectSummaries,
  invalidateJambQuestionSearchCache, JambSchemaUnavailableError, searchJambQuestions,
  searchJambQuestionsGlobal, type JambQuestion, type JambSubjectSummary,
} from "@/lib/jamb-question-service";
import { YearAccordion } from "@/components/study-past-questions/YearAccordion";
import { SubjectCardGrid } from "@/components/study-past-questions/SubjectCardGrid";
import { QuestionOptions } from "@/components/study-past-questions/QuestionOptions";
import { QuestionJumpGrid } from "@/components/study-past-questions/QuestionJumpGrid";
import { QuestionStudyProgress } from "@/components/study-past-questions/QuestionStudyProgress";
import { QuestionStudyNavigation } from "@/components/study-past-questions/QuestionStudyNavigation";
import { QuestionMath } from "@/components/QuestionMath";
import { ExplanationImages } from "@/components/ExplanationImages";
import { QuestionPrompt } from "@/components/QuestionPrompt";
import { Button } from "@/components/ui/button";
import { AITutor, type AITutorMessage, type AITutorQuestion } from "@/components/AITutor";
import { useAuth } from "@/contexts/AuthContext";
import { ShareActivityDialog } from "@/components/share/ShareActivityDialog";
import {
  buildJambActivitySnapshot,
  ownerFromUser,
  type SharedActivitySnapshot,
} from "@/lib/shared-activity";
import { Input } from "@/components/ui/input";
import { JambAdminQuestionPanel } from "@/components/study-past-questions/JambAdminQuestionPanel";
import { getStreamQuestionCounts, getVisibleJambSubjects } from "@/lib/subject-streams";
import { SubjectStreamFilter } from "@/components/subjects/SubjectStreamFilter";
import { useSubjectStream } from "@/hooks/useSubjectStream";
import { friendlyErrorMessage } from "@/lib/user-facing-error";
import { toast } from "sonner";

type JambSubject = (typeof JAMB_QUESTION_BANK_SUBJECTS)[number];
type View = "subjects" | "years" | "questions" | "bookmarks";

const PAGE_VARIANTS = {
  initial: { opacity: 0, x: 20 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -20 },
};
const PAGE_TRANSITION = { duration: 0.2, ease: [0.23, 1, 0.32, 1] as const };

const JAMB_SUBJECT_CARD_ITEMS = JAMB_QUESTION_BANK_SUBJECTS.map((subject) => ({
  subject,
  label: JAMB_SUBJECT_INFO[subject].label,
  icon: JAMB_SUBJECT_INFO[subject].icon,
  description: JAMB_SUBJECT_INFO[subject].description,
  badge: subject === "use_of_english" ? "Compulsory" : undefined,
}));

function isJambSubject(value: string | null | undefined): value is JambSubject {
  return Boolean(value && JAMB_QUESTION_BANK_SUBJECTS.includes(value as JambSubject));
}

function parseJambAnswerFeedback(data: unknown): JambAnswerFeedback {
  const payload = (data ?? {}) as Record<string, unknown>;
  return {
    gradable: payload.gradable === true,
    isCorrect: payload.gradable === true ? payload.is_correct === true : undefined,
    correctOption: typeof payload.correct_option === "string" ? payload.correct_option : undefined,
    explanation: typeof payload.explanation === "string" ? payload.explanation : undefined,
    explanationImages: Array.isArray(payload.explanation_images)
      ? payload.explanation_images.filter((url: unknown): url is string => typeof url === "string")
      : undefined,
    message: typeof payload.message === "string" ? payload.message : undefined,
  };
}

async function requestJambAnswerFeedback(
  questionId: string,
  selectedOption: string,
): Promise<JambAnswerFeedback> {
  const { data, error } = await supabase.functions.invoke("exam-practice", {
    body: {
      action: "check-answer",
      exam_program_id: "jamb",
      question_id: questionId,
      selected_option: selectedOption,
    },
  });
  if (error) throw error;
  return parseJambAnswerFeedback(data);
}

function feedbackForSavedAnswer(
  questionId: string,
  answer: string,
  liveFeedbacks: Record<string, JambAnswerFeedback>,
  savedAnswers: Record<string, JambSavedAnswer>,
): JambAnswerFeedback | undefined {
  if (!answer) return undefined;
  if (liveFeedbacks[questionId]) return liveFeedbacks[questionId];
  const saved = savedAnswers[questionId];
  return saved?.selected === answer ? saved.feedback : undefined;
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor];
      cursor += 1;
      await worker(item);
    }
  });
  await Promise.all(workers);
}

export default function JambPastQuestionsPage() {
  const { user } = useAuth();
  const { stream, setStream } = useSubjectStream();
  const [searchParams, setSearchParams] = useSearchParams();
  const routeParams = useParams();
  const requestedSubject = routeParams.subject?.toLowerCase() ?? searchParams.get("subject")?.toLowerCase();
  const requestedYear = Number(searchParams.get("year")) || null;
  const [subject, setSubject] = useState<JambSubject>(isJambSubject(requestedSubject) ? requestedSubject : "physics");
  const [view, setView] = useState<View>(
    isJambSubject(requestedSubject) ? (requestedYear ? "questions" : "years") : "subjects",
  );
  const [summaries, setSummaries] = useState<JambSubjectSummary[]>([]);
  const [loadingSummaries, setLoadingSummaries] = useState(true);
  const [years, setYears] = useState<number[]>([]);
  const [yearCounts, setYearCounts] = useState<Record<number, number>>({});
  const [year, setYear] = useState<number | null>(requestedYear);
  const [expandedYear, setExpandedYear] = useState<number | null>(requestedYear);
  const [search, setSearch] = useState("");
  const [showGlobalSearch, setShowGlobalSearch] = useState(false);
  const [globalSearchTerm, setGlobalSearchTerm] = useState("");
  const [globalSearchResults, setGlobalSearchResults] = useState<JambQuestion[]>([]);
  const [globalSearchCount, setGlobalSearchCount] = useState(0);
  const [globalSearchLoading, setGlobalSearchLoading] = useState(false);
  const [globalSearchError, setGlobalSearchError] = useState<string | null>(null);
  const [globalSearchRetry, setGlobalSearchRetry] = useState(0);
  const [questions, setQuestions] = useState<JambQuestion[]>([]);
  const [bookmarkQuestions, setBookmarkQuestions] = useState<JambQuestion[]>([]);
  const [count, setCount] = useState(0);
  const [offset, setOffset] = useState(0);
  const [activeQuestionIndex, setActiveQuestionIndex] = useState(0);
  const [showQuestionGrid, setShowQuestionGrid] = useState(false);
  const pendingQuestionIndexRef = useRef(0);
  const answerCheckSequenceRef = useRef<Record<string, number>>({});
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [loadingYears, setLoadingYears] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [schemaUnavailable, setSchemaUnavailable] = useState(false);
  const [authRevision, setAuthRevision] = useState(0);
  const authUserIdRef = useRef<string | null | undefined>(undefined);
  const [feedbacks, setFeedbacks] = useState<Record<string, JambAnswerFeedback>>({});
  const [checking, setChecking] = useState<Record<string, boolean>>({});
  const [tutorQuestion, setTutorQuestion] = useState<AITutorQuestion | null>(null);
  const [showTutor, setShowTutor] = useState(false);
  const [aiConversations, setAiConversations] = useState<Record<string, AITutorMessage[]>>({});
  const [shareSnapshot, setShareSnapshot] = useState<SharedActivitySnapshot | null>(null);
  const [sharingActivity, setSharingActivity] = useState(false);
  const { bookmarks, toggle: toggleJambBookmark, isReady: bookmarksReady } = useJambBookmarks();
  const { savedAnswers, saveAnswer: savePracticeAnswer, recordAnswerFeedback, isReady: practiceProgressReady } = useJambPracticeProgress();
  const { status: activationStatus } = useActivation();
  const isAdmin = activationStatus.is_admin;
  const [adminPanelOpen, setAdminPanelOpen] = useState(false);
  const [selectedAdminQuestion, setSelectedAdminQuestion] = useState<JambQuestion | null>(null);

  const openAdminPanel = () => {
    // The subject/year screens open the same JUPEB-style manager without
    // carrying a stale question selected from a previous subject or year.
    const currentQuestion = view === "questions"
      ? questions[activeQuestionIndex] ?? null
      : null;
    setSelectedAdminQuestion(currentQuestion);
    setAdminPanelOpen(true);
  };

  const handleAdminQuestionUpdated = (updated: JambQuestion) => {
    invalidateJambQuestionSearchCache();
    setQuestions((previous) => previous.map((question) =>
      question.id === updated.id ? { ...question, ...updated } : question,
    ).sort(compareJambQuestionOrder));
    setBookmarkQuestions((previous) => previous.map((question) =>
      question.id === updated.id ? { ...question, ...updated } : question,
    ));
  };

  const handleAdminQuestionDeleted = (id: string) => {
    invalidateJambQuestionSearchCache();
    setQuestions((previous) => previous.filter((question) => question.id !== id));
    setBookmarkQuestions((previous) => previous.filter((question) => question.id !== id));
    setCount((previous) => Math.max(0, previous - 1));
    setActiveQuestionIndex((previous) => Math.max(0, Math.min(previous, questions.length - 2)));
    setSelectedAdminQuestion(null);
  };

  const handleAdminQuestionAdded = (added: JambQuestion) => {
    invalidateJambQuestionSearchCache();
    setQuestions((previous) => [...previous, added].sort(compareJambQuestionOrder));
    setCount((previous) => previous + 1);
    setSubject(added.subject);
    setYear(added.year);
    setExpandedYear(added.year);
    setSearch("");
    setOffset(0);
    setActiveQuestionIndex(0);
    setView("questions");
    setSelectedAdminQuestion(added);
  };

  const handleAdminQuestionsReordered = (reordered: JambQuestion[]) => {
    invalidateJambQuestionSearchCache();
    const positions = new Map(reordered.map((question) => [question.id, question.sortOrder]));
    setQuestions((previous) => previous.map((question) => {
      const position = positions.get(question.id);
      return position === undefined ? question : { ...question, sortOrder: position };
    }).sort(compareJambQuestionOrder));
  };

  // Follow the same account-aware refresh model as JUPEB. An early empty or
  // failed JAMB read must not leave stale counts/questions on the screen after
  // Supabase restores a session or the learner changes accounts.
  useEffect(() => {
    let mounted = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      const nextUserId = session?.user.id ?? null;
      const previousUserId = authUserIdRef.current;
      authUserIdRef.current = nextUserId;
      if (previousUserId === undefined || previousUserId === nextUserId) return;

      invalidateJambQuestionSearchCache();
      setSummaries([]);
      setYears([]);
      setYearCounts({});
      setQuestions([]);
      setBookmarkQuestions([]);
      setCount(0);
      setOffset(0);
      setActiveQuestionIndex(0);
      setSelected({});
      setFeedbacks({});
      setChecking({});
      setAiConversations({});
      setShowTutor(false);
      setTutorQuestion(null);
      setShareSnapshot(null);
      setGlobalSearchResults([]);
      setGlobalSearchCount(0);
      setGlobalSearchError(null);
      setError(null);
      setSchemaUnavailable(false);

      if (nextUserId) {
        setLoadingSummaries(true);
        setAuthRevision((revision) => revision + 1);
      } else {
        setLoadingSummaries(false);
      }
    });

    // Seed the account ref if the listener's INITIAL_SESSION event has already
    // fired before this page mounted. The service itself waits for getSession()
    // before sending any question-bank query.
    void supabase.auth.getSession().then(({ data }) => {
      if (mounted && authUserIdRef.current === undefined) {
        authUserIdRef.current = data.session?.user.id ?? null;
      }
    }).catch(() => {
      // The summary loader surfaces session errors in the visible retry state.
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingSummaries(true);
    getJambSubjectSummaries()
      .then((rows) => { if (active) setSummaries(rows); })
      .catch((reason: unknown) => {
        if (!active) return;
        setSchemaUnavailable(reason instanceof JambSchemaUnavailableError);
        setError(friendlyErrorMessage(reason, "Could not load JAMB subject coverage. Please try again."));
      })
      .finally(() => { if (active) setLoadingSummaries(false); });
    return () => { active = false; };
  }, [authRevision]);

  const retryQuestionBankLoad = () => {
    invalidateJambQuestionSearchCache();
    setLoadingSummaries(true);
    setError(null);
    setSchemaUnavailable(false);
    setAuthRevision((revision) => revision + 1);
  };

  useEffect(() => {
    if (view !== "years") return;
    let active = true;
    setLoadingYears(true);
    setError(null);
    getJambQuestionYearSummaries(subject)
      .then(({ years: available, counts }) => {
        if (active) {
          setYears(available);
          setYearCounts(counts);
          setSchemaUnavailable(false);
          setExpandedYear((previous) => previous !== null && available.includes(previous) ? previous : null);
        }
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setYears([]);
        setYearCounts({});
        setSchemaUnavailable(reason instanceof JambSchemaUnavailableError);
        setError(friendlyErrorMessage(reason, "Could not load the available years. Please try again."));
      })
      .finally(() => { if (active) setLoadingYears(false); });
    return () => { active = false; };
  }, [subject, view, authRevision]);

  useEffect(() => {
    if (view !== "questions") return;
    let active = true;
    setLoading(true);
    setError(null);
    searchJambQuestions({
      subject,
      year,
      search,
      offset,
      limit: JAMB_INITIAL_QUESTION_PAGE_SIZE,
    })
      .then((result) => {
        if (!active) return;
        setQuestions(result.questions);
        setCount(result.count);
        setActiveQuestionIndex(Math.min(pendingQuestionIndexRef.current, Math.max(0, result.questions.length - 1)));
        pendingQuestionIndexRef.current = 0;
        setSchemaUnavailable(false);
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setQuestions([]);
        setCount(0);
        setActiveQuestionIndex(0);
        pendingQuestionIndexRef.current = 0;
        setSchemaUnavailable(reason instanceof JambSchemaUnavailableError);
        setError(friendlyErrorMessage(reason, "Could not load JAMB questions. Please try again."));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [subject, year, search, offset, view, authRevision]);

  useEffect(() => {
    if (view !== "bookmarks" || !bookmarksReady) return;
    let active = true;
    setLoading(true);
    setError(null);
    if (bookmarks.length === 0) {
      setBookmarkQuestions([]);
      setLoading(false);
      return () => { active = false; };
    }
    Promise.all(bookmarks.map((id) => getJambPublishedQuestionById(id)))
      .then((rows) => {
        if (active) setBookmarkQuestions(rows.filter((row): row is JambQuestion => Boolean(row)));
      })
      .catch((reason: unknown) => {
        if (active) setError(friendlyErrorMessage(reason, "Could not load your JAMB bookmarks. Please try again."));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [view, bookmarks, bookmarksReady, authRevision]);

  useEffect(() => {
    const query = globalSearchTerm.trim();
    if (!showGlobalSearch || query.length < 2) {
      setGlobalSearchResults([]);
      setGlobalSearchCount(0);
      setGlobalSearchError(null);
      setGlobalSearchLoading(false);
      return;
    }

    let active = true;
    const controller = new AbortController();
    // Let the learner finish typing before touching the question bank. The
    // cleanup aborts any superseded request so stale searches cannot pile up.
    setGlobalSearchLoading(true);
    setGlobalSearchError(null);
    const timer = window.setTimeout(() => {
      searchJambQuestionsGlobal({ search: query, limit: 60, signal: controller.signal })
        .then((result) => {
          if (!active) return;
          setGlobalSearchResults(result.questions);
          setGlobalSearchCount(result.count);
          setGlobalSearchError(null);
        })
        .catch((reason: unknown) => {
          if (!active || controller.signal.aborted) return;
          setGlobalSearchResults([]);
          setGlobalSearchCount(0);
          setGlobalSearchError(friendlyErrorMessage(
            reason,
            "Could not search JAMB questions. Check your connection and try again.",
          ));
        })
        .finally(() => {
          if (active) setGlobalSearchLoading(false);
        });
    }, 300);
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [showGlobalSearch, globalSearchTerm, authRevision, globalSearchRetry]);

  useEffect(() => {
    const next = new URLSearchParams(searchParams);
    if (view === "subjects") {
      next.delete("subject");
      next.delete("year");
    } else {
      next.set("subject", subject);
      if (view === "questions" && year) next.set("year", String(year));
      else next.delete("year");
    }
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
  }, [view, subject, year, searchParams, setSearchParams]);

  const subjectInfo = JAMB_SUBJECT_INFO[subject];
  const pageNumber = Math.floor(offset / JAMB_INITIAL_QUESTION_PAGE_SIZE) + 1;
  const totalPages = Math.max(1, Math.ceil(count / JAMB_INITIAL_QUESTION_PAGE_SIZE));
  const totalPublished = summaries.reduce((sum, row) => sum + row.count, 0);
  const subjectCounts = JAMB_QUESTION_BANK_SUBJECTS.reduce<Partial<Record<JambSubject, number>>>((counts, item) => {
    counts[item] = summaries.find((row) => row.subject === item)?.count ?? 0;
    return counts;
  }, {});
  const visibleSubjectItems = useMemo(() => {
    const bySubject = new Map(JAMB_SUBJECT_CARD_ITEMS.map((item) => [item.subject, item]));
    return getVisibleJambSubjects(stream)
      .map((item) => bySubject.get(item))
      .filter((item): item is (typeof JAMB_SUBJECT_CARD_ITEMS)[number] => Boolean(item));
  }, [stream]);
  const streamQuestionCounts = useMemo(
    () => getStreamQuestionCounts(subjectCounts),
    [subjectCounts],
  );
  const visibleQuestions = view === "bookmarks" ? bookmarkQuestions : questions;
  const empty = !loading && visibleQuestions.length === 0;
  const activeQuestion = questions[activeQuestionIndex];
  const answeredOnPage = questions.filter((question) =>
    Boolean(selected[question.id] ?? savedAnswers[question.id]?.selected),
  ).length;

  const chooseSubject = (nextSubject: JambSubject) => {
    setSubject(nextSubject);
    setYear(null);
    setExpandedYear(null);
    setSearch("");
    setOffset(0);
    setActiveQuestionIndex(0);
    pendingQuestionIndexRef.current = 0;
    setSelected({});
    setAiConversations({});
    setShowTutor(false);
    setTutorQuestion(null);
    setShareSnapshot(null);
    setView("years");
  };

  const chooseYear = (nextYear: number | null) => {
    setYear(nextYear);
    setSearch("");
    setOffset(0);
    setActiveQuestionIndex(0);
    pendingQuestionIndexRef.current = 0;
    setSelected({});
    setAiConversations({});
    setShowTutor(false);
    setTutorQuestion(null);
    setShareSnapshot(null);
    setShowQuestionGrid(false);
    setView("questions");
  };

  const handleBack = () => {
    if (view === "subjects") return;
    if (view === "years") {
      setView("subjects");
      setYear(null);
      setExpandedYear(null);
      return;
    }
    if (view === "questions") {
      if (search) {
        setSearch("");
        setOffset(0);
        setActiveQuestionIndex(0);
        return;
      }
      setView("years");
      setYear(null);
      setExpandedYear(null);
      setShowQuestionGrid(false);
      return;
    }
    setView("subjects");
  };

  const saveAnswer = async (questionId: string, answer: string) => {
    const requestSequence = (answerCheckSequenceRef.current[questionId] ?? 0) + 1;
    answerCheckSequenceRef.current[questionId] = requestSequence;
    setSelected((previous) => ({ ...previous, [questionId]: answer }));
    setFeedbacks((previous) => {
      const next = { ...previous };
      delete next[questionId];
      return next;
    });
    savePracticeAnswer(questionId, answer);
    setChecking((previous) => ({ ...previous, [questionId]: true }));
    try {
      const checkedFeedback = await requestJambAnswerFeedback(questionId, answer);
      if (answerCheckSequenceRef.current[questionId] !== requestSequence) return;
      setFeedbacks((previous) => ({
        ...previous,
        [questionId]: checkedFeedback,
      }));
      recordAnswerFeedback(questionId, answer, checkedFeedback);
    } catch (reason) {
      if (answerCheckSequenceRef.current[questionId] !== requestSequence) return;
      setFeedbacks((previous) => ({
        ...previous,
        [questionId]: {
          gradable: false,
          message: reason instanceof Error ? reason.message : "Answer checking is temporarily unavailable.",
        },
      }));
    } finally {
      if (answerCheckSequenceRef.current[questionId] === requestSequence) {
        setChecking((previous) => ({ ...previous, [questionId]: false }));
      }
    }
  };

  const goToQuestion = (index: number) => {
    if (index < 0 || index >= questions.length) return;
    setActiveQuestionIndex(index);
    setShowQuestionGrid(false);
  };

  const goToNextQuestion = useCallback(() => {
    if (activeQuestionIndex < questions.length - 1) {
      setActiveQuestionIndex((value) => value + 1);
      return;
    }
    if (offset + JAMB_INITIAL_QUESTION_PAGE_SIZE < count) {
      pendingQuestionIndexRef.current = 0;
      setOffset((value) => value + JAMB_INITIAL_QUESTION_PAGE_SIZE);
    }
  }, [activeQuestionIndex, questions.length, offset, count]);

  const goToPreviousQuestion = useCallback(() => {
    if (activeQuestionIndex > 0) {
      setActiveQuestionIndex((value) => value - 1);
      return;
    }
    if (offset > 0) {
      pendingQuestionIndexRef.current = JAMB_INITIAL_QUESTION_PAGE_SIZE - 1;
      setOffset((value) => Math.max(0, value - JAMB_INITIAL_QUESTION_PAGE_SIZE));
    }
  }, [activeQuestionIndex, offset]);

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

  const handleOpenShare = useCallback(async () => {
    if (questions.length === 0 || sharingActivity) return;
    if (!practiceProgressReady) {
      toast.error("Your saved JAMB progress is still loading. Please try again in a moment.");
      return;
    }
    setSharingActivity(true);
    try {
      // The page shows one 20-question page at a time, but a year share must
      // contain every question in that year (with unattempted ones included).
      const PAGE_SIZE = 500;
      const byId = new Map<string, JambQuestion>();
      let expected = Infinity;
      let nextOffset = 0;
      while (byId.size < expected) {
        const page = await searchJambQuestions({
          subject,
          year,
          offset: nextOffset,
          limit: PAGE_SIZE,
        });
        expected = page.count;
        for (const question of page.questions) byId.set(question.id, question);
        if (page.questions.length === 0) break;
        nextOffset += page.questions.length;
        if (nextOffset >= expected) break;
      }
      const allQuestions = [...byId.values()];
      if (allQuestions.length === 0) {
        toast.error("No questions were found to share for this year.");
        return;
      }
      const answers: Record<string, string> = {};
      const shareFeedbacks: Record<string, JambAnswerFeedback> = {};
      const unansweredFeedback: JambQuestion[] = [];
      for (const question of allQuestions) {
        const answer = selected[question.id] ?? savedAnswers[question.id]?.selected ?? "";
        answers[question.id] = answer;
        const known = feedbackForSavedAnswer(question.id, answer, feedbacks, savedAnswers);
        if (known) shareFeedbacks[question.id] = known;
        else if (answer) unansweredFeedback.push(question);
      }
      // Saved answers restored from old/cloud progress may not carry their
      // reviewed feedback yet. Resolve those before snapshotting so the shared
      // year keeps correctness/explanations after reloads and on new devices.
      let unverifiedCount = 0;
      if (unansweredFeedback.length > 0) {
        await runWithConcurrency(unansweredFeedback, 4, async (question) => {
          try {
            const checked = await requestJambAnswerFeedback(question.id, answers[question.id]);
            shareFeedbacks[question.id] = checked;
            recordAnswerFeedback(question.id, answers[question.id], checked);
            setFeedbacks((previous) => ({ ...previous, [question.id]: checked }));
          } catch (reason) {
            unverifiedCount += 1;
            console.warn("[JAMB share] Could not verify a saved answer:", question.id, reason);
          }
        });
      }
      if (unverifiedCount > 0) {
        toast.error(
          `${unverifiedCount} saved answer${unverifiedCount === 1 ? "" : "s"} could not be checked. ` +
          "Sharing the year with the available results.",
        );
      }
      setShareSnapshot(
        buildJambActivitySnapshot({
          questions: allQuestions,
          subject,
          subjectLabel: JAMB_SUBJECT_INFO[subject].label,
          year,
          answers,
          feedbacks: shareFeedbacks,
          aiChats: aiConversations,
          owner: ownerFromUser(user),
          title: `${JAMB_SUBJECT_INFO[subject].label} ${year ?? "All Years"}`,
        }),
      );
    } catch (error) {
      toast.error(friendlyErrorMessage(error, "Could not prepare this year for sharing. Please try again."));
    } finally {
      setSharingActivity(false);
    }
  }, [
    questions,
    sharingActivity,
    subject,
    year,
    selected,
    savedAnswers,
    feedbacks,
    aiConversations,
    user,
    recordAnswerFeedback,
    practiceProgressReady,
  ]);

  // Match JUPEB's arrow-key navigation without hijacking arrow keys while a
  // learner is typing in search or any editable control.
  useEffect(() => {
    if (view !== "questions") return;
    const handleQuestionNavigation = (event: KeyboardEvent) => {
      if (showQuestionGrid || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target;
      if (target instanceof HTMLElement &&
          target.closest("input, textarea, select, [contenteditable='true']")) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        goToPreviousQuestion();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        goToNextQuestion();
      }
    };
    window.addEventListener("keydown", handleQuestionNavigation);
    return () => window.removeEventListener("keydown", handleQuestionNavigation);
  }, [view, showQuestionGrid, goToNextQuestion, goToPreviousQuestion]);

  const renderQuestionCard = (question: JambQuestion) => {
    const bookmarked = bookmarksReady && bookmarks.includes(question.id);
    const current = selected[question.id] ?? savedAnswers[question.id]?.selected ?? "";
    const feedback = feedbackForSavedAnswer(question.id, current, feedbacks, savedAnswers);
    return (
      <article key={question.id} className="rounded-2xl border border-border bg-card p-4 chalk-texture sm:p-5">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-muted-foreground">
            <span className="rounded-full bg-primary/10 px-2.5 py-1 text-primary">{question.year}</span>
            <span>{JAMB_SUBJECT_INFO[question.subject].label}</span>
            {question.topic && <><span className="text-muted-foreground/40">·</span><span>{question.topic}</span></>}
            {question.sourceQuestionNumber && (
              <span>· Source Q{question.sourceQuestionNumber.replace(/^Q/i, "")}</span>
            )}
          </div>
          <button
            type="button"
            onClick={() => toggleJambBookmark(question.id)}
            aria-pressed={bookmarked}
            aria-label={bookmarked ? "Remove bookmark" : "Bookmark question"}
            className="shrink-0 rounded-lg p-2 transition-colors hover:bg-accent active:scale-95"
          >
            {bookmarked
              ? <BookmarkCheck className="h-5 w-5 text-primary" />
              : <Bookmark className="h-5 w-5 text-muted-foreground" />}
          </button>
        </div>

        <QuestionPrompt
          question={question}
          alt={JAMB_SUBJECT_INFO[question.subject].label + " question illustration"}
          className="mb-4"
          textClassName="text-base font-medium leading-relaxed"
        />
        <QuestionOptions
          options={question.options}
          selectedOption={current}
          feedback={feedback}
          disabled={Boolean(checking[question.id])}
          onSelect={(optionLabel) => void saveAnswer(question.id, optionLabel)}
        />

        {current && (
          <div className="mt-3 rounded-xl border border-border bg-muted/50 p-3 text-xs leading-relaxed" aria-live="polite">
            {checking[question.id] ? (
              <span className="text-muted-foreground">Checking reviewed answer key…</span>
            ) : feedback?.gradable ? (
              <div className={feedback.isCorrect ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}>
                <strong>{feedback.isCorrect ? "Correct!" : "Not quite. Correct option: " + feedback.correctOption}</strong>
                {feedback.explanation && <p className="mt-1 text-foreground"><QuestionMath content={feedback.explanation} /></p>}
                <ExplanationImages urls={feedback.explanationImages} />
              </div>
            ) : (
              <span className="text-muted-foreground">
                Your choice ({current}) is saved. {feedback?.message ?? "Select an option to check your saved response against the currently approved answer key."}
              </span>
            )}
          </div>
        )}

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={() => {
              setTutorQuestion({
              id: question.id,
              subject: question.subject,
              year: question.year,
              topic: question.topic,
              question: question.question,
              options: question.options,
              correctAnswer: feedback?.gradable ? feedback.correctOption ?? "" : "",
              explanation: feedback?.gradable ? feedback.explanation ?? "" : "",
              });
              setShowTutor(true);
            }}
            className="inline-flex items-center gap-2 text-sm text-primary hover:text-primary/80 transition-colors font-medium bg-primary/5 hover:bg-primary/10 px-3 py-1.5 rounded-lg"
          >
            <Bot className="h-4 w-4" />
            <span>Need a deeper explanation?</span>
            <Sparkles className="h-3 w-3 text-accent" />
          </button>
        </div>
      </article>
    );
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-10 bg-gradient-to-b from-background/95 to-background/80 backdrop-blur-xl border-b border-border/50">
        <div className="absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-primary/30 to-transparent" />
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-2">
          {view === "subjects" ? (
            <>
              <Link
                to="/jamb"
                aria-label="Back to JAMB home"
                className="flex-shrink-0 flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors rounded-xl px-2 py-1.5 hover:bg-accent/50"
              >
                <ArrowLeft className="w-5 h-5" />
                <span className="text-sm font-medium hidden sm:inline">Back</span>
              </Link>
              <div className="flex-1 text-center">
                <h1 className="text-sm font-bold bg-gradient-to-r from-foreground to-foreground/70 bg-clip-text">Study Past Questions</h1>
                <p className="text-[10px] text-muted-foreground/60 -mt-0.5">JAMB UTME Exam Prep</p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => { setShowGlobalSearch(true); setGlobalSearchTerm(""); setGlobalSearchResults([]); }}
                  className="flex-shrink-0 p-2 rounded-xl hover:bg-accent transition-colors active:scale-95"
                  aria-label="Search questions"
                >
                  <Search className="w-[18px] h-[18px] text-muted-foreground" />
                </button>
                <button
                  type="button"
                  onClick={() => setView("bookmarks")}
                  className="flex-shrink-0 p-2 rounded-xl hover:bg-accent transition-colors active:scale-95"
                  aria-label="View bookmarked questions"
                >
                  <Bookmark className="w-[18px] h-[18px] text-muted-foreground" />
                </button>
                {isAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={openAdminPanel}
                      className="flex-shrink-0 p-2 rounded-xl hover:bg-accent transition-colors active:scale-95"
                      aria-label="Admin: Manage questions"
                      title="Admin: Manage questions"
                    >
                      <Shield className="w-[18px] h-[18px] text-muted-foreground" />
                    </button>
                    <Link
                      to="/admin/jamb-questions"
                      className="flex-shrink-0 p-2 rounded-xl hover:bg-accent transition-colors active:scale-95"
                      aria-label="Admin: Source import and review"
                      title="Admin: Source import and review"
                    >
                      <FileCheck2 className="w-[18px] h-[18px] text-muted-foreground" />
                    </Link>
                  </>
                )}
              </div>
            </>
          ) : view === "years" ? (
            <>
              <button
                type="button"
                onClick={handleBack}
                className="flex-shrink-0 flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors rounded-xl px-2 py-1.5 hover:bg-accent/50"
              >
                <ArrowLeft className="w-5 h-5" />
                <span className="text-sm font-medium">Back</span>
              </button>
              <h1 className="flex-1 text-center text-sm font-bold truncate">{subjectInfo.label} · Select Year</h1>
              {isAdmin ? (
                <div className="flex flex-shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={openAdminPanel}
                    className="rounded-lg p-2 transition-colors hover:bg-accent active:scale-95"
                    aria-label="Admin: Manage questions"
                    title="Admin: Manage questions"
                  >
                    <Shield className="h-[18px] w-[18px] text-muted-foreground" />
                  </button>
                  <Link
                    to="/admin/jamb-questions"
                    className="rounded-lg p-2 transition-colors hover:bg-accent active:scale-95"
                    aria-label="Admin: Source import and review"
                    title="Admin: Source import and review"
                  >
                    <FileCheck2 className="h-[18px] w-[18px] text-muted-foreground" />
                  </Link>
                </div>
              ) : <div className="flex-shrink-0 w-9" />}
            </>
          ) : view === "questions" ? (
            <>
              <button
                type="button"
                onClick={handleBack}
                className="flex-shrink-0 flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors rounded-xl px-2 py-1.5 hover:bg-accent/50"
              >
                <ArrowLeft className="w-5 h-5" />
                <span className="text-sm font-medium">Back</span>
              </button>
              <h1 className="flex-1 text-center text-sm font-bold truncate">{subjectInfo.label} · {year ?? "All Years"}</h1>
              <div className="flex flex-shrink-0 items-center gap-1">
                {questions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleOpenShare()}
                    disabled={sharingActivity}
                    className="flex-shrink-0 rounded-lg p-2 transition-all hover:bg-accent active:scale-95 text-muted-foreground hover:text-foreground disabled:opacity-60"
                    aria-label="Share year activity"
                    title={sharingActivity ? "Preparing year activity..." : "Share year activity"}
                  >
                    {sharingActivity ? <Loader2 className="h-[18px] w-[18px] animate-spin" /> : <Share2 className="h-[18px] w-[18px]" />}
                  </button>
                )}
                {isAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={openAdminPanel}
                      className={`flex-shrink-0 rounded-lg p-2 transition-all hover:bg-accent active:scale-95 ${adminPanelOpen ? "bg-primary/10 text-primary" : ""}`}
                      aria-label="Admin: Manage questions"
                      title="Admin: Manage questions"
                    >
                      <Shield className="h-[18px] w-[18px] text-muted-foreground" />
                    </button>
                    <Link
                      to="/admin/jamb-questions"
                      className="flex-shrink-0 rounded-lg p-2 transition-colors hover:bg-accent active:scale-95"
                      aria-label="Admin: Source import and review"
                      title="Admin: Source import and review"
                    >
                      <FileCheck2 className="h-[18px] w-[18px] text-muted-foreground" />
                    </Link>
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleBack}
                className="flex-shrink-0 flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors rounded-xl px-2 py-1.5 hover:bg-accent/50"
              >
                <ArrowLeft className="w-5 h-5" />
                <span className="text-sm font-medium">Back</span>
              </button>
              <h1 className="flex-1 text-center text-sm font-semibold truncate">Bookmarked Questions</h1>
              <div className="flex-shrink-0 w-9" />
            </>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-6 px-4 py-6 pb-28">
        {showGlobalSearch && (
          <motion.section initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} className="space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input autoFocus aria-label="Search JAMB questions" value={globalSearchTerm} onChange={(event) => setGlobalSearchTerm(event.target.value)} placeholder="Search JAMB questions..." className="border-border/50 bg-secondary/30 pl-9 pr-10" />
              <button type="button" onClick={() => { setShowGlobalSearch(false); setGlobalSearchTerm(""); setGlobalSearchResults([]); setGlobalSearchCount(0); setGlobalSearchError(null); }} aria-label="Close search" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-accent">
                <X className="h-4 w-4" />
              </button>
            </div>
            {globalSearchTerm.trim().length >= 2 && (globalSearchLoading ? (
              <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
            ) : globalSearchError ? (
              <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
                <p className="text-destructive">{globalSearchError}</p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={() => setGlobalSearchRetry((value) => value + 1)}
                >
                  Retry search
                </Button>
              </div>
            ) : globalSearchResults.length === 0 ? (
              <p className="py-5 text-center text-sm text-muted-foreground">No questions found</p>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">
                  {globalSearchCount > globalSearchResults.length
                    ? `Showing ${globalSearchResults.length} of ${globalSearchCount.toLocaleString()} matching questions`
                    : `${globalSearchCount.toLocaleString()} question${globalSearchCount === 1 ? "" : "s"} found`}
                </p>
                {globalSearchResults.map((question) => (
                  <button key={question.id} type="button" onClick={() => {
                    const inYear = globalSearchResults.filter((item) => item.subject === question.subject && item.year === question.year);
                    pendingQuestionIndexRef.current = Math.max(0, inYear.findIndex((item) => item.id === question.id));
                    setSubject(question.subject); setYear(question.year); setExpandedYear(question.year);
                    setSearch(globalSearchTerm.trim()); setOffset(0); setSelected({}); setAiConversations({}); setShowTutor(false); setTutorQuestion(null); setShareSnapshot(null);
                    setView("questions"); setShowGlobalSearch(false);
                  }} className="w-full rounded-xl border border-border bg-card p-3 text-left transition-colors hover:bg-accent/50">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-primary">{JAMB_SUBJECT_INFO[question.subject].icon} {JAMB_SUBJECT_INFO[question.subject].label}</span>
                      <span className="text-xs tabular-nums text-muted-foreground">{question.year}</span>
                    </div>
                    <p className="line-clamp-2 text-sm">{question.question}</p>
                  </button>
                ))}
              </div>
            ))}
          </motion.section>
        )}
        <AnimatePresence mode="wait">
          {view === "subjects" && (
            <motion.section
              key="subjects"
              initial={PAGE_VARIANTS.initial}
              animate={PAGE_VARIANTS.animate}
              exit={PAGE_VARIANTS.exit}
              transition={PAGE_TRANSITION}
              className="space-y-6"
            >
              {schemaUnavailable && (
                <div className="flex gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
                  <ShieldAlert className="h-5 w-5 shrink-0 text-amber-600" />
                  <div>
                    <p className="font-semibold">JAMB database unavailable</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">JAMB questions are temporarily unavailable.</p>
                    <Button variant="outline" size="sm" className="mt-3" onClick={retryQuestionBankLoad} disabled={loadingSummaries}>
                      {loadingSummaries ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                      Retry loading
                    </Button>
                  </div>
                </div>
              )}
              {error && !schemaUnavailable && (
                <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
                  <p className="text-destructive">{error}</p>
                  <Button variant="outline" size="sm" className="mt-3" onClick={retryQuestionBankLoad} disabled={loadingSummaries}>
                    {loadingSummaries ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                    Retry loading
                  </Button>
                </div>
              )}
              {!loadingSummaries && !error && totalPublished === 0 && (
                <div role="status" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
                  <p>No JAMB questions are visible to this session yet. Check that JAMB access is active, then retry the question-bank load.</p>
                  <Button variant="outline" size="sm" className="mt-3" onClick={retryQuestionBankLoad}>
                    Retry loading
                  </Button>
                </div>
              )}

              <div className="flex items-center justify-between">
                <h2 className="text-2xl font-bold">Subjects</h2>
                <span className="text-xs text-muted-foreground">{totalPublished.toLocaleString()} questions total</span>
              </div>
              <SubjectStreamFilter
                value={stream}
                onChange={setStream}
                counts={loadingSummaries ? undefined : streamQuestionCounts}
                countLabel="questions"
                className="mb-4"
              />
              <SubjectCardGrid
                items={visibleSubjectItems}
                counts={subjectCounts}
                countsReady={!loadingSummaries}
                onSelect={chooseSubject}
              />

            </motion.section>
          )}

          {view === "years" && (
            <motion.section
              key={"years-" + subject}
              initial={PAGE_VARIANTS.initial}
              animate={PAGE_VARIANTS.animate}
              exit={PAGE_VARIANTS.exit}
              transition={PAGE_TRANSITION}
              className="space-y-6"
            >
              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="mb-3 flex items-center gap-2">
                  <span className="text-2xl">{subjectInfo.icon}</span>
                  <div>
                    <h2 className="text-sm font-semibold text-muted-foreground">Subject</h2>
                    <p className="font-semibold">{subjectInfo.label}</p>
                  </div>
                </div>
                <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
                  {JAMB_QUESTION_BANK_SUBJECTS.map((item) => {
                    const isActive = subject === item;
                    const subjectCount = summaries.find((row) => row.subject === item)?.count;
                    return (
                      <button
                        type="button"
                        key={item}
                        onClick={() => chooseSubject(item)}
                        aria-pressed={isActive}
                        className={[
                          "flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-all",
                          isActive ? "bg-primary text-primary-foreground" : "bg-secondary/50 text-muted-foreground hover:bg-secondary hover:text-foreground",
                        ].join(" ")}
                      >
                        <span>{JAMB_SUBJECT_INFO[item].icon}</span>
                        <span>{JAMB_SUBJECT_INFO[item].label}</span>
                        <span className="opacity-70 tabular-nums">{subjectCount === undefined ? "…" : subjectCount}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {schemaUnavailable && (
                <div className="flex gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
                  <ShieldAlert className="h-5 w-5 shrink-0 text-amber-600" />
                  <div>
                    <p className="font-semibold">JAMB database unavailable</p>
                    <p className="mt-1 text-xs text-muted-foreground">JAMB questions are temporarily unavailable.</p>
                  </div>
                </div>
              )}
              {error && !schemaUnavailable && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}

              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-muted-foreground">Select Year</h2>
                <button type="button" onClick={() => chooseYear(null)} className="text-xs font-semibold text-primary hover:underline">All available years</button>
              </div>

              {loadingYears ? (
                <div className="flex justify-center py-12"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>
              ) : years.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border p-10 text-center">
                  <CalendarDays className="mx-auto mb-3 h-9 w-9 text-muted-foreground/50" />
                  <h3 className="font-semibold">No published {subjectInfo.label} years yet</h3>
                  
                  <Button variant="outline" className="mt-4" onClick={() => setView("subjects")}>Back to subjects</Button>
                </div>
              ) : (
                <YearAccordion
                  years={years}
                  counts={yearCounts}
                  selectedYear={expandedYear}
                  onSelectYear={setExpandedYear}
                  onViewYear={chooseYear}
                />
              )}
            </motion.section>
          )}

          {view === "questions" && (
            <motion.section
              key={"questions-" + subject + "-" + (year ?? "all")}
              initial={PAGE_VARIANTS.initial}
              animate={PAGE_VARIANTS.animate}
              exit={PAGE_VARIANTS.exit}
              transition={PAGE_TRANSITION}
              className="space-y-5"
            >
              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="text-2xl">{subjectInfo.icon}</span>
                    <div className="min-w-0">
                      <h2 className="font-semibold">{subjectInfo.label}</h2>
                      <p className="text-xs text-muted-foreground">{year ?? "All available years"}</p>
                    </div>
                  </div>
                  <button type="button" onClick={() => setView("years")} className="text-xs font-semibold text-primary hover:underline">Change year</button>
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(event) => { setSearch(event.target.value); setOffset(0); setActiveQuestionIndex(0); pendingQuestionIndexRef.current = 0; }}
                    placeholder="Search questions..."
                    className="border-border/50 bg-secondary/30 pl-9"
                  />
                  {search && (
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => { setSearch(""); setOffset(0); setActiveQuestionIndex(0); pendingQuestionIndexRef.current = 0; }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-accent"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

              {schemaUnavailable && (
                <div className="flex gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
                  <ShieldAlert className="h-5 w-5 shrink-0 text-amber-600" />
                  <div><p className="font-semibold">JAMB database unavailable</p><p className="mt-1 text-xs text-muted-foreground">JAMB questions are temporarily unavailable.</p></div>
                </div>
              )}
              {error && !schemaUnavailable && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}

              {loading ? (
                <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>
              ) : empty ? (
                <div className="rounded-2xl border border-dashed border-border p-10 text-center">
                  <BookOpen className="mx-auto mb-3 h-9 w-9 text-muted-foreground/50" />
                  <h3 className="font-semibold">No published {subjectInfo.label} questions yet</h3>
                  
                  <Button variant="outline" className="mt-4" onClick={() => setView("years")}>Back to years</Button>
                </div>
              ) : activeQuestion ? (
                <>
                  <QuestionJumpGrid
                    isOpen={showQuestionGrid}
                    items={questions.map((item, index) => ({
                      id: item.id,
                      label: String(offset + index + 1),
                      answered: Boolean(selected[item.id] ?? savedAnswers[item.id]?.selected),
                    }))}
                    currentIndex={activeQuestionIndex}
                    onClose={() => setShowQuestionGrid(false)}
                    onSelect={goToQuestion}
                  />
                  <QuestionStudyProgress
                    questionLabel={`Question ${offset + activeQuestionIndex + 1} of ${count.toLocaleString()}`}
                    answeredLabel={`${answeredOnPage}/${questions.length} on this page`}
                    progress={count > 0 ? ((offset + activeQuestionIndex + 1) / count) * 100 : 0}
                    onJump={() => setShowQuestionGrid(true)}
                  />

                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{count.toLocaleString()} published questions</span>
                    <span>Page {pageNumber} of {totalPages}</span>
                  </div>

                  <AnimatePresence mode="wait">
                    <motion.div
                      key={activeQuestion.id}
                      initial={{ opacity: 0, x: 24 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -24 }}
                      transition={PAGE_TRANSITION}
                    >
                      {renderQuestionCard(activeQuestion)}
                    </motion.div>
                  </AnimatePresence>

                  <QuestionStudyNavigation
                    onPrevious={goToPreviousQuestion}
                    onNext={goToNextQuestion}
                    previousDisabled={activeQuestionIndex === 0 && offset === 0}
                    nextDisabled={activeQuestionIndex === questions.length - 1 && offset + JAMB_INITIAL_QUESTION_PAGE_SIZE >= count}
                    progressLabel={`${answeredOnPage}/${questions.length}`}
                  />
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>{answeredOnPage} of {questions.length} loaded questions answered</span>
                    <span>Page {pageNumber}/{totalPages}</span>
                  </div>
                </>
              ) : null}
            </motion.section>
          )}

          {view === "bookmarks" && (
            <motion.section
              key="bookmarks"
              initial={PAGE_VARIANTS.initial}
              animate={PAGE_VARIANTS.animate}
              exit={PAGE_VARIANTS.exit}
              transition={PAGE_TRANSITION}
              className="space-y-5"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold">Bookmarked Questions</h2>
                  <p className="text-xs text-muted-foreground">Your saved JAMB questions only</p>
                </div>
                <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">{bookmarks.length} saved</span>
              </div>
              {!bookmarksReady ? (
                <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>
              ) : loading ? (
                <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>
              ) : empty ? (
                <div className="rounded-2xl border border-dashed border-border p-10 text-center">
                  <Bookmark className="mx-auto mb-3 h-9 w-9 text-muted-foreground/50" />
                  <h3 className="font-semibold">No JAMB bookmarks yet</h3>
                  
                  <Button className="mt-4" onClick={() => setView("subjects")}>Browse subjects</Button>
                </div>
              ) : (
                <div className="space-y-4">
                  {bookmarkQuestions.map((question) => renderQuestionCard(question))}
                </div>
              )}
            </motion.section>
          )}
        </AnimatePresence>

      </main>

      {isAdmin && (
        <JambAdminQuestionPanel
          question={selectedAdminQuestion}
          questions={questions}
          subject={subject}
          year={year ?? selectedAdminQuestion?.year ?? expandedYear ?? years[years.length - 1] ?? JAMB_TARGET_EXAM_YEAR}
          category="objective"
          onQuestionUpdated={handleAdminQuestionUpdated}
          onQuestionDeleted={handleAdminQuestionDeleted}
          onQuestionAdded={handleAdminQuestionAdded}
          onQuestionsReordered={handleAdminQuestionsReordered}
          isOpen={adminPanelOpen}
          onClose={() => setAdminPanelOpen(false)}
        />
      )}
      {tutorQuestion && (
        <AITutor
          question={tutorQuestion}
          isOpen={showTutor}
          onClose={() => setShowTutor(false)}
          examProgramId="jamb"
          initialMessages={aiConversations[tutorQuestion.id] ?? []}
          onMessagesChange={(messages, questionId) =>
            handleAIConversationChange(questionId, messages)
          }
        />
      )}
      {shareSnapshot && (
        <ShareActivityDialog
          open
          snapshot={shareSnapshot}
          onClose={() => setShareSnapshot(null)}
          programPath="/jamb/past-questions"
        />
      )}
    </div>
  );
}
