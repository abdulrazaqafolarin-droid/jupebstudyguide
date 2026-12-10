import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { toast } from 'sonner';
import { motion, type Variants, type Transition } from 'framer-motion';
import { useNotificationsContext } from '@/contexts/NotificationsContext';
import { getAllStudyQuestions, getAllStudyQuestionsForSubject, initDataLayer, subscribe } from '@/data/study-questions';
import { preloadHotRoutes } from '@/lib/route-preload';
import { toQuestions } from '@/lib/question-adapter';
import { filterObjectiveQuizQuestions } from '@/lib/quiz-question-filter';
import { Subject, SUBJECT_INFO, Question } from '@/types/question';
import type { DailyTask, StudySessionData } from '@/types/syllabus';
import { SubjectCard } from '@/components/SubjectCard';
import { StudyView } from '@/components/StudyView';
import { QuizMode, QuizResult } from '@/components/QuizMode';
import { QuizSetup, QuizPlan } from '@/components/QuizSetup';
import { DashboardProgressPanel } from '@/components/DashboardProgressPanel';
import { StudyToolkitCarousel } from '@/components/study-toolkit/StudyToolkitCarousel';
import { WhiteboardTutorSpotlight } from '@/components/whiteboard/WhiteboardTutorSpotlight';
import StreakDisplay from '@/components/StreakDisplay';
import AchievementsPanel from '@/components/AchievementsPanel';
import AchievementPopup from '@/components/AchievementPopup';
import SyllabusSetup from '@/components/SyllabusSetup';
import SessionListView from '@/components/SessionListView';
import DailyMissionCard from '@/components/DailyMissionCard';
import { DailyMissionExperience } from '@/components/DailyMissionExperience';
import { MissionReview } from '@/components/MissionReview';
import { useDailyMissions } from '@/hooks/useDailyMissions';
import type { DailyMissionRecord } from '@/lib/daily-mission-engine';
import { suppressEveningReminder } from '@/lib/native-notifications';
import {
  buildSessionName,
  getActiveDailySession,
  getTodayTask,
  suggestElectives,
  todayDateString,
} from '@/lib/daily-mission';
import { useStudyProgress } from '@/hooks/useStudyProgress';
import { useCustomQuestions } from '@/hooks/useCustomQuestions';
import { useStreak } from '@/hooks/useStreak';
import { useAchievements, Achievement } from '@/hooks/useAchievements';
import { useStudySessions } from '@/hooks/useStudySessions';
import { useStatsSync } from '@/hooks/useStatsSync';
import { useStudySessionSync } from '@/hooks/useStudySessionSync';
import { useScoreAwarder } from '@/hooks/useScoreAwarder';
import LeaderboardPanel from '@/components/LeaderboardPanel';
import { useAuth } from '@/contexts/AuthContext';
import { useUserStorage } from '@/hooks/useUserStorage';
import { BookOpen, Brain, Target, Flame, GraduationCap, CalendarDays, FileText, Library, Sparkles, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import rutexLogo from '@/assets/rutex-logo.jpg';
import { Button } from '@/components/ui/button';
import { useProfile } from '@/hooks/useProfile';
import { shouldShowSetupNudge } from '@/lib/onboarding';
import { useExamProgram } from '@/contexts/ExamProgramContext';
import { fetchOnboardingStatus, getCachedOnboardingStatus } from '@/lib/onboardingStatus';
import { cn } from '@/lib/utils';

type ConfettiOptions = import("canvas-confetti").Options;
let confettiLoader: Promise<(options?: ConfettiOptions) => void> | null = null;

function fireConfetti(options: ConfettiOptions) {
  if (typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  confettiLoader ??= import("canvas-confetti").then(({ default: confetti }) => confetti);
  void confettiLoader.then((confetti) => confetti(options)).catch(() => {
    // Celebrations are optional; a missing chunk must never affect study flows.
  });
}

const springBounce: Transition = { type: "spring", stiffness: 300, damping: 12, mass: 0.8 };
const fastSpring: Transition = { type: "spring", stiffness: 400, damping: 15, mass: 0.6 };
const containerVariants: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.08, delayChildren: 0.1 } },
};
const cardVariants: Variants = {
  hidden: { opacity: 0, y: 30, scale: 0.9 },
  show: { opacity: 1, y: 0, scale: 1, transition: springBounce },
};


type View = 'home' | 'study' | 'quiz-setup' | 'quiz' | 'syllabus-setup' | 'syllabus' | 'daily-mission' | 'mission-review';

const Index = () => {
  const navigate = useNavigate();
  const [currentView, setCurrentView] = useState<View>('home');
  const [selectedSubject, setSelectedSubject] = useState<Subject | null>(null);
  const [quizPlan, setQuizPlan] = useState<QuizPlan | null>(null);
  const [currentQuizQuestions, setCurrentQuizQuestions] = useState<Question[]>([]);
  const [selectedDailyMissionId, setSelectedDailyMissionId] = useState<string | null>(null);
  const [missionReviewId, setMissionReviewId] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const { getStats, updateProgress, progress, isLoaded: studyProgressReady } = useStudyProgress();
  const { missions: dailyMissions, todayDate: missionLocalDate, ready: dailyMissionsReady, startMission, updateMission } = useDailyMissions();
  const { customQuestions, refetch: refetchCustomQuestions } = useCustomQuestions();
  const { signOut, user } = useAuth();
  const { programId } = useExamProgram();
  const { profile, loading: profileLoading, syncAchievements } = useProfile();
  const [programmeOnboarding, setProgrammeOnboarding] = useState<{ completedAt: string | null; finalized: boolean } | null>(null);

  useEffect(() => {
    if (!user) { setProgrammeOnboarding(null); return; }
    let cancelled = false;
    const cached = getCachedOnboardingStatus(user.id, programId);
    if (cached?.loaded) setProgrammeOnboarding({ completedAt: cached.completedAt, finalized: cached.finalized });
    fetchOnboardingStatus(user.id, programId)
      .then((status) => {
        if (!cancelled) setProgrammeOnboarding({ completedAt: status.completedAt, finalized: status.finalized });
      })
      .catch((error) => {
        if (!cancelled) console.error('[onboarding] home reminder check failed:', error);
      });
    return () => { cancelled = true; };
  }, [user?.id, programId]);
  const { push: pushNotification } = useNotificationsContext();
  const { 
    currentStreak, 
    isReady: streakReady,
    longestStreak, 
    totalDaysStudied, 
    totalQuestionsAnswered,
    recordStudySession, 
    hasStudiedToday 
  } = useStreak();

  const {
    answerQuestion: awardAnswer,
    correctAnswer: awardCorrect,
    streakDay: awardStreakDay,
    syllabusDay: awardSyllabusDay,
    achievement: awardAchievement,
    quizComplete: awardQuizComplete,
  } = useScoreAwarder();

  useEffect(() => {
    initDataLayer("idle");
    preloadHotRoutes();
    return subscribe(() => setTick(t => t + 1));
  }, []);

  // The raw bank is enough for every count on this screen. Mapping the whole
  // bank into Question objects here would create thousands of throwaway
  // objects on every data change — the main-thread work that stalls the first
  // scroll on a low-end device. Question objects are built only when a subject
  // is actually opened.
  const studyQuestions = useMemo(() => {
    void tick;
    return getAllStudyQuestions();
  }, [tick]);

  // Combine study pipeline questions with custom questions (must be before subjectsStudied)
  const allStudyQuestions = useMemo(() => {
    return toQuestions(studyQuestions);
  }, [studyQuestions]);
  const allQuestions = useMemo(() => {
    return [...allStudyQuestions, ...customQuestions];
  }, [allStudyQuestions, customQuestions]);

  const getAllQuestionsBySubject = useCallback((subject: Subject): Question[] => {
    const builtIn = toQuestions(getAllStudyQuestionsForSubject(subject));
    const custom = customQuestions.filter(q => q.subject === subject);
    return [...builtIn, ...custom];
  }, [customQuestions, tick]);

  // Quick Actions and Quiz use objective MCQs only. The full Subject study
  // route continues to include theory and practical material.
  const getQuizQuestionsBySubject = useCallback((subject: Subject): Question[] => {
    return filterObjectiveQuizQuestions(getAllQuestionsBySubject(subject));
  }, [getAllQuestionsBySubject]);

  // Track previous streak to detect new streak days
  const prevStreakRef = useRef(currentStreak);

  const studiedSubjectSet = useMemo(() => {
    const studied = new Set<Subject>();
    for (const subject of ['physics', 'chemistry', 'biology', 'math'] as Subject[]) {
      if (getStats(getAllStudyQuestionsForSubject(subject)).studied > 0) studied.add(subject);
    }
    return studied;
  }, [getStats, tick]);

  const subjectsStudied = studiedSubjectSet.size;
  
  // Count questions answered correctly at least once (repetitions > 0 in SM-2)
  const totalCorrect = useMemo(() => {
    return Object.values(progress).filter(p => p.repetitions > 0).length;
  }, [progress]);

  // Track consecutive correct answers for Perfect Ten achievement
  const [consecutiveCorrect, setConsecutiveCorrect] = useUserStorage<number>('consecutive-correct', 0);

  // Track actual document upload count (not question count)
  const [documentUploadCount, setDocumentUploadCount] = useUserStorage<number>('document-upload-count', 0);
  const seededRef = useRef(false);
  useEffect(() => {
    if (!seededRef.current && customQuestions.length > 0) {
      const distinctNames = new Set(customQuestions.filter(q => q.document_name && q.document_name !== 'Manual Entry').map(q => q.document_name));
      if (distinctNames.size > documentUploadCount) {
        setDocumentUploadCount(distinctNames.size);
      }
      seededRef.current = true;
    }
  }, [customQuestions, documentUploadCount, setDocumentUploadCount]);

  // Track study session hours for Night Owl & Early Bird achievements
  const [sessionHours, setSessionHours] = useUserStorage<number[]>('session-hours', []);

  // Onboarding: electives chosen in the welcome flow pre-seed the syllabus setup
  const [onboardingElectives] = useUserStorage<Subject[]>(`onboarding-subjects:${programId}`, []);
  // Each exam programme owns its own reminder dismissal and completion state.
  const [nudgeDismissed, setNudgeDismissed] = useUserStorage<boolean>(`onboarding-nudge-dismissed:${programId}`, false);
  const showSetupNudge = !nudgeDismissed && Boolean(programmeOnboarding?.completedAt) && !programmeOnboarding?.finalized;
  const studiedAfterMidnight = useMemo(() =>
    sessionHours.some(h => h >= 0 && h < 5),
    [sessionHours],
  );
  const studiedBefore6am = useMemo(() =>
    sessionHours.some(h => h >= 5 && h < 6),
    [sessionHours],
  );

  // Study sessions (multi-session support)
  const {
    sessions,
    activeSessions,
    createSession,
    completeDay: completeSessionDay,
    canAdvanceToDay: canAdvanceSessionDay,
    renameSession,
    pauseSession,
    resumeSession,
    deleteSession,
    updateSession,
    setSessions,
    isLoaded: studySessionsReady,
  } = useStudySessions();

  // Syllabus completed progress (across all sessions)
  const syllabusCompletedDayCount = useMemo(() => {
    let total = 0;
    for (const s of sessions) {
      total += s.progress.dailyTasks.filter(t => t.isCompleted).length;
    }
    return total;
  }, [sessions]);

  const isSyllabusStarted = sessions.length > 0;

  // Daily Mission widget: surface the active session's current task on home.
  const activeDailySession = useMemo(
    () => getActiveDailySession(sessions),
    [sessions],
  );
  const todayMissionTask = useMemo(
    () => (activeDailySession ? getTodayTask(activeDailySession) : null),
    [activeDailySession],
  );

  // A mission belongs to the plan that created it. Never fall back to another
  // plan's mission for the same date — that was the source of cross-plan
  // completion and history collisions.
  const todayMission = useMemo(() => {
    const todaysMissions = dailyMissions.filter((mission) => mission.localDate === missionLocalDate);
    if (activeDailySession) {
      return todaysMissions.find(
        (mission) => mission.sessionId === activeDailySession.id,
      ) ?? null;
    }
    // With no active plan, only surface a mission when the choice is
    // unambiguous. Never pick one plan's mission at random over another's.
    return todaysMissions.length === 1 ? todaysMissions[0] : null;
  }, [dailyMissions, missionLocalDate, activeDailySession]);

  // Keep the dashboard week strip and previous-mission list inside one plan.
  const activeMissionHistory = useMemo(() => {
    const sessionId = activeDailySession?.id ?? todayMission?.sessionId;
    if (!sessionId) return [];
    return dailyMissions.filter((mission) => mission.sessionId === sessionId);
  }, [dailyMissions, activeDailySession, todayMission]);

  const studiedSubjects = studiedSubjectSet;
  const missionElectives = useMemo(
    () => suggestElectives(studiedSubjects),
    [studiedSubjects],
  );

  const weakQuestionIds = useMemo(
    () => Object.values(progress).filter((entry) => entry.repetitions === 0).map((entry) => entry.questionId),
    [progress],
  );

  const selectedDailyMission = useMemo(
    () => dailyMissions.find((mission) => mission.id === selectedDailyMissionId) ?? todayMission,
    [dailyMissions, selectedDailyMissionId, todayMission],
  );

  const selectedMissionHistory = useMemo(() => {
    if (!selectedDailyMission) return [];
    return dailyMissions.filter((mission) => mission.sessionId === selectedDailyMission.sessionId);
  }, [dailyMissions, selectedDailyMission]);

  // Do not let an unfinished prior-day mission remain the active workspace after local midnight.
  useEffect(() => {
    if (currentView !== 'daily-mission' || !selectedDailyMission) return;
    if (selectedDailyMission.localDate !== missionLocalDate) setCurrentView('home');
  }, [currentView, selectedDailyMission, missionLocalDate]);

  const openMissionForSession = useCallback(async (session: StudySessionData, task: DailyTask) => {
    // Match by plan + date, not by date alone. A newly created plan must not
    // inherit the mission another plan already started today.
    const existing = dailyMissions.find((mission) =>
      mission.localDate === todayDateString() && mission.sessionId === session.id,
    );
    const mission = existing ?? await startMission({
      session,
      task,
      questions: allQuestions,
      weakQuestionIds,
    });
    if (!mission) {
      toast.error('I could not find at least three gradable multiple-choice questions for this topic yet. Please choose another syllabus topic or report the missing question bank coverage.');
      return false;
    }
    setSelectedDailyMissionId(mission.id);
    setCurrentView('daily-mission');
    return true;
  }, [dailyMissions, startMission, allQuestions, weakQuestionIds]);

  const handleStartDailyMission = useCallback(async (subjects: Subject[]) => {
    const session = createSession(buildSessionName(subjects), subjects, todayDateString(), 30);
    const task = session.progress.dailyTasks[0];
    const opened = await openMissionForSession(session, task);
    if (opened) toast.success('Your first guided daily mission is ready.');
  }, [createSession, openMissionForSession]);

  const handleOpenDailyMission = useCallback(() => {
    if (todayMission) {
      setSelectedDailyMissionId(todayMission.id);
      setCurrentView('daily-mission');
      return;
    }
    if (!activeDailySession || !todayMissionTask) return;
    void openMissionForSession(activeDailySession, todayMissionTask);
  }, [todayMission, activeDailySession, todayMissionTask, openMissionForSession]);

  // Previous missions (and today's, after completion) open in a read-only
  // review — a separate view so the pre-midnight guard for unfinished
  // prior-day missions never ejects it.
  const handleOpenMissionReview = useCallback((missionId: string) => {
    setMissionReviewId(missionId);
    setCurrentView('mission-review');
  }, []);

  const autoMissionKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!dailyMissionsReady || !studyProgressReady || !activeDailySession || !todayMissionTask || todayMission) return;
    const key = `${todayDateString()}|${activeDailySession.id}|${todayMissionTask.day}`;
    if (autoMissionKeyRef.current === key) return;
    const pool = allQuestions;
    if (pool.length === 0) {
      autoMissionKeyRef.current = null;
      return;
    }
    autoMissionKeyRef.current = key;
    void startMission({
      session: activeDailySession,
      task: todayMissionTask,
      questions: pool,
      weakQuestionIds,
    }).then((mission) => {
      if (!mission) {
        autoMissionKeyRef.current = null;
        toast.error('Today\'s mission could not be prepared because fewer than three gradable questions are available for this topic.');
      }
    });
  }, [dailyMissionsReady, studyProgressReady, activeDailySession, todayMissionTask, todayMission, startMission, allQuestions, weakQuestionIds]);

  const handleMissionAttempt = useCallback((attempt: DailyMissionRecord["attempts"][number]) => {
    let streak = consecutiveCorrect;
    attempt.answers.forEach(({ questionId, selectedAnswer, isCorrect }) => {
      if (!selectedAnswer.trim()) {
        streak = 0;
        return;
      }
      updateProgress(questionId, isCorrect ? 4 : 1);
      awardAnswer(questionId);
      if (isCorrect) {
        streak++;
        awardCorrect(questionId);
      } else {
        streak = 0;
      }
    });
    setConsecutiveCorrect(streak);
    const answeredCount = attempt.answers.filter((answer) => answer.selectedAnswer.trim()).length;
    if (answeredCount > 0) {
      recordStudySession(answeredCount);
      const hour = new Date().getHours();
      setSessionHours((previous) => previous.includes(hour) ? previous : [...previous, hour].slice(-20));
    }
  }, [consecutiveCorrect, updateProgress, awardAnswer, awardCorrect, setConsecutiveCorrect, recordStudySession, setSessionHours]);

  const handleMissionComplete = useCallback((mission: DailyMissionRecord) => {
    const finalAttempt = mission.attempts[mission.attempts.length - 1];
    if (!finalAttempt || finalAttempt.accuracy < 70) return;
    completeSessionDay(mission.sessionId, mission.syllabusDay, finalAttempt.accuracy);
    awardQuizComplete(mission.id);
    awardSyllabusDay(mission.syllabusDay);
    fireConfetti({ particleCount: 40, spread: 70, origin: { y: 0.6 }, colors: ["#f59e0b", "#fb923c", "#ef4444", "#f97316"] });
    toast.success(`Daily mission complete — ${finalAttempt.accuracy}% accuracy!`);
    // Finished for today — drop tonight's evening check-in reminder.
    void suppressEveningReminder();
  }, [completeSessionDay, awardSyllabusDay, awardQuizComplete]);

  const documentsUploaded = documentUploadCount;

  // Sync newly unlocked achievements to Supabase and award points
  const handleNewAchievement = useCallback((achievement: Achievement) => {
    awardAchievement(achievement.id);
  }, [awardAchievement]);

  const learnedStudyQuestions = useMemo(
    () => getStats(studyQuestions).learned,
    [getStats, studyQuestions],
  );

  const {
    unlockedAchievements,
    lockedAchievements,
    newlyUnlocked,
    clearNewlyUnlocked,
    totalCount: achievementTotalCount,
    stats: achievementStats,
  } = useAchievements({
    totalQuestionsAnswered,
    totalCorrect,
    currentStreak,
    longestStreak,
    totalDaysStudied,
    questionsLearned: learnedStudyQuestions,
    subjectsStudied,
    documentsUploaded,
    syllabusProgress: syllabusCompletedDayCount,
    syllabusCompleted: syllabusCompletedDayCount >= 30,
    studiedAfterMidnight,
    studiedBefore6am,
    consecutiveCorrect,
    onboardingCompleted: Boolean(programmeOnboarding?.completedAt),
  }, handleNewAchievement, profile?.achievements ?? []);

  // Sync unlocked achievements to profiles table
  const prevUnlockedRef = useRef(0);
  useEffect(() => {
    const ids = unlockedAchievements.map(a => a.id);
    if (ids.length > prevUnlockedRef.current && ids.length > 0) {
      syncAchievements(ids);
    }
    prevUnlockedRef.current = ids.length;
  }, [unlockedAchievements, syncAchievements]);

  // Restore/merge the account's cloud sessions before writing aggregates derived from them.
  const cloudStudySessionsReady = useStudySessionSync(sessions, setSessions, studySessionsReady);

  // Push current stats to the public leaderboard only after the cloud read succeeds.
  useStatsSync({
    currentStreak,
    achievementsCount: unlockedAchievements.length,
    syllabus: sessions.length > 0 ? sessions[0].progress : null,
    isReady: !profileLoading && streakReady && studySessionsReady && cloudStudySessionsReady,
  });

  // Shared notification center (single instance via NotificationsProvider)
  const {
    notifications,
    unreadCount,
    markAllRead,
    clear: clearNotifications,
    permission: notifPermission,
    requestPermission: requestNotifPermission,
    updateStreakData,
  } = useNotificationsContext();

  // Sync streak data to the notification provider so the evening nudge is
  // based on current progress. If today's work is already done, drop the
  // scheduled nudge instead of risking a later interruption.
  useEffect(() => {
    const studiedToday = hasStudiedToday();
    updateStreakData({ hasStudiedToday: studiedToday, currentStreak });
    if (studiedToday) void suppressEveningReminder();
  }, [hasStudiedToday, currentStreak, updateStreakData]);

  // Emit a notification each time an achievement is unlocked (de-duped by id).
  useEffect(() => {
    newlyUnlocked.forEach(a => {
      pushNotification({
        kind: 'achievement',
        title: `You earned ${a.name}`,
        body: a.description,
        dedupe: `ach:${a.id}`,
      });
    });
  }, [newlyUnlocked, pushNotification]);

  // Emit when syllabus day count goes up.
  const lastSyllabusDays = useRef<number | null>(null);
  useEffect(() => {
    let completed = 0;
    for (const s of sessions) {
      completed += s.progress.dailyTasks.filter(t => t.isCompleted).length;
    }
    const prev = lastSyllabusDays.current;
    if (prev !== null && completed > prev) {
      pushNotification({
        kind: 'syllabus',
        title: 'Another study day done',
        body: 'You finished another day of your plan. Keep the momentum going.',
        dedupe: `syll:day:${completed}`,
      });
    }
    lastSyllabusDays.current = completed;
  }, [sessions, pushNotification]);

  // Award streak_day when streak increases
  useEffect(() => {
    if (currentStreak > prevStreakRef.current && currentStreak > 0) {
      const d = new Date();
      const todayStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      awardStreakDay(todayStr);

      // Celebration at streak milestones
      const milestones = [3, 7, 14, 30, 50, 100];
      if (milestones.includes(currentStreak)) {
        const count = currentStreak >= 14 ? 60 : 30;
        const spread = currentStreak >= 14 ? 90 : 60;
        fireConfetti({ particleCount: count, spread, origin: { y: 0.6 }, colors: ["#f59e0b", "#fb923c", "#ef4444", "#f97316"] });
        setTimeout(() => fireConfetti({ particleCount: count / 2, spread, origin: { y: 0.5, x: 0.2 }, colors: ["#8b5cf6", "#a78bfa"] }), 150);
        setTimeout(() => fireConfetti({ particleCount: count / 2, spread, origin: { y: 0.5, x: 0.8 }, colors: ["#8b5cf6", "#a78bfa"] }), 300);
      }
    }
    prevStreakRef.current = currentStreak;
  }, [currentStreak, awardStreakDay]);

  // Award achievement points for newly unlocked achievements
  useEffect(() => {
    newlyUnlocked.forEach(a => awardAchievement(a.id));
  }, [newlyUnlocked, awardAchievement]);

  const getRandomFromAll = (count: number, subject?: Subject): Question[] => {
    const source = subject ? getAllQuestionsBySubject(subject) : allQuestions;
    const shuffled = [...source].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, Math.min(count, shuffled.length));
  };

  const overallStats = useMemo(() => getStats(allQuestions), [getStats, allQuestions]);

  const subjectStats = useMemo(() => {
    return (['physics', 'chemistry', 'biology', 'math'] as Subject[]).map(subject => {
      // Counts only need the raw rows; Question objects are built lazily when
      // a subject is opened.
      const stats = getStats(getAllStudyQuestionsForSubject(subject));
      return { subject, stats };
    });
  }, [getStats, tick]);

  const objectiveQuizCounts = useMemo(() => {
    const counts = {} as Record<Subject, number>;
    for (const subject of ['physics', 'chemistry', 'biology', 'math'] as Subject[]) {
      counts[subject] = getQuizQuestionsBySubject(subject).length;
    }
    return counts;
  }, [getQuizQuestionsBySubject]);

  const handleSubjectClick = (subject: Subject) => {
    setSelectedSubject(subject);
    setCurrentView('study');
  };

  const handleStartQuiz = (subject?: Subject) => {
    if (subject) {
      const pool = getQuizQuestionsBySubject(subject);
      if (pool.length === 0) {
        toast.error('No objective multiple-choice questions are available for this subject yet.');
        return;
      }
      const count = Math.min(10, pool.length);
      const shuffled = [...pool].sort(() => Math.random() - 0.5).slice(0, count);
      setSelectedSubject(subject);
      setQuizPlan({ perSubject: { [subject]: count }, uniform: false });
      setCurrentQuizQuestions(shuffled);
      setCurrentView('quiz');
    } else {
      setSelectedSubject(null);
      setQuizPlan(null);
      setCurrentView('quiz-setup');
    }
  };

  const handleQuizComplete = (result: QuizResult) => {
    // Award points for quiz completion
    const sessionId = `session_${Date.now()}`;
    awardQuizComplete(sessionId);

    // Track consecutive correct streak (for Perfect Ten achievement)
    let streak = consecutiveCorrect;
    result.answeredQuestions.forEach(({ questionId, isCorrect }) => {
      updateProgress(questionId, isCorrect ? 4 : 1);
      awardAnswer(questionId);
      if (isCorrect) {
        streak++;
        awardCorrect(questionId);
      } else {
        streak = 0;
      }
    });
    setConsecutiveCorrect(streak);

    // Record study session for streak
    recordStudySession(result.answeredQuestions.length);
    // Track study hour for Night Owl / Early Bird achievements
    const hour = new Date().getHours();
    setSessionHours(prev => {
      if (prev.includes(hour)) return prev;
      return [...prev, hour].slice(-20);
    });
  };


  const handleUploadComplete = () => {
    setDocumentUploadCount(prev => prev + 1);
    refetchCustomQuestions();
  };

  const handleBack = () => {
    setCurrentView('home');
    setSelectedSubject(null);
    setQuizPlan(null);
  };

  // Read-only review of any saved mission (previous days, or today's after
  // completion). Falls through to the dashboard if the id went stale.
  if (currentView === 'mission-review') {
    const reviewMission = dailyMissions.find((mission) => mission.id === missionReviewId);
    if (reviewMission) {
      return (
        <MissionReview
          mission={reviewMission}
          questions={allQuestions}
          onBack={() => setCurrentView('home')}
        />
      );
    }
  }

  // Daily mission experience
  if (currentView === 'daily-mission' && selectedDailyMission) {
    return (
      <DailyMissionExperience
        mission={selectedDailyMission}
        questions={allQuestions}
        history={selectedMissionHistory}
        onBack={() => setCurrentView('home')}
        onUpdate={updateMission}
        onAttemptComplete={handleMissionAttempt}
        onComplete={handleMissionComplete}
      />
    );
  }

  // Study view
  if (currentView === 'study' && selectedSubject) {
    return (
      <StudyView
        questions={getAllQuestionsBySubject(selectedSubject)}
        subject={selectedSubject}
        onBack={handleBack}
        consecutiveCorrect={consecutiveCorrect}
        onConsecutiveAnswer={(isCorrect) => {
          setConsecutiveCorrect(prev => isCorrect ? prev + 1 : 0);
        }}
      />
    );
  }

  // Quiz setup
  if (currentView === 'quiz-setup') {
    const available = {
      physics: getQuizQuestionsBySubject('physics').length,
      chemistry: getQuizQuestionsBySubject('chemistry').length,
      biology: getQuizQuestionsBySubject('biology').length,
      math: getQuizQuestionsBySubject('math').length,
    } as Record<Subject, number>;

    // Pre-seed: when user came in via a subject quick action, only that subject is on.
    const initialAvailable = selectedSubject
      ? ({ ...available, ...Object.fromEntries(
            (['physics','chemistry','biology','math'] as Subject[])
              .filter(s => s !== selectedSubject).map(s => [s, 0])
          ) } as Record<Subject, number>)
      : available;

    return (
      <div className="min-h-screen bg-background p-4 md:p-8">
        <QuizSetup
          available={initialAvailable}
          onStart={(plan) => {
            setQuizPlan(plan);
            setCurrentView('quiz');
          }}
          onBack={handleBack}
        />
      </div>
    );
  }

  // Quiz view
  if (currentView === 'quiz' && (currentQuizQuestions.length > 0 || quizPlan)) {
    const quizQuestions = currentQuizQuestions.length > 0
      ? currentQuizQuestions
      : quizPlan
        ? (Object.entries(quizPlan.perSubject) as Array<[Subject, number]>)
            .flatMap(([subject, count]) => {
              const pool = getQuizQuestionsBySubject(subject);
              return [...pool].sort(() => Math.random() - 0.5).slice(0, Math.min(count, pool.length));
            })
            .sort(() => Math.random() - 0.5)
        : [];

    return (
      <div className="min-h-screen bg-background p-4 md:p-8">
        <QuizMode
          questions={quizQuestions}
          subject={selectedSubject || undefined}
          onComplete={(result) => {
            // Keep QuizMode mounted so its score screen can render after completion.
            handleQuizComplete(result);
          }}
          onExit={() => { setCurrentQuizQuestions([]); handleBack(); }}
        />
      </div>
    );
  }

  // Do not let a student create or edit a plan until their local sessions have
  // hydrated and any legacy syllabus record has been safely converted.
  if ((currentView === 'syllabus-setup' || currentView === 'syllabus') && !studySessionsReady) {
    return (
      <div role="status" aria-live="polite" className="syllabus-glass-page min-h-screen flex items-center justify-center p-6">
        <div className="glass-card rounded-xl px-5 py-4 text-center">
          <p className="text-sm font-medium">Restoring your saved study sessions…</p>
          <p className="mt-1 text-xs text-muted-foreground">Your existing progress is being loaded before you continue.</p>
        </div>
      </div>
    );
  }

  // Syllabus setup view
  if (currentView === 'syllabus-setup') {
    return (
      <div className="syllabus-glass-page min-h-screen p-4 md:p-8 flex items-center justify-center">
        <SyllabusSetup
          initialElectives={onboardingElectives}
          onStart={(combination) => {
            const allSubjects = [...combination.core, ...combination.elective];
            const today = new Date().toISOString().split('T')[0];
            const session = createSession(
              `${allSubjects.map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(' + ')} Plan`,
              allSubjects,
              today,
              30,
            );
            setCurrentView('syllabus');
          }}
          onCancel={handleBack}
        />
      </div>
    );
  }

  // Syllabus multi-session list view
  if (currentView === 'syllabus') {
    return (
      <SessionListView
        sessions={sessions}
        onCreateSession={(name, subjects, startDate, dailyGoal) => {
          createSession(name, subjects, startDate, dailyGoal);
        }}
        onCompleteDay={(sessionId, day, mastery) => {
          if (mastery < 70) {
            toast.error('You need at least 70% mastery to complete this day.');
            return;
          }
          completeSessionDay(sessionId, day, mastery);
          awardSyllabusDay(day);
        }}
        canAdvanceToDay={canAdvanceSessionDay}
        onRenameSession={renameSession}
        onPauseSession={pauseSession}
        onResumeSession={resumeSession}
        onDeleteSession={deleteSession}
        onBack={handleBack}
      />
    );
  }

  // Home view
  return (
    <div className="min-h-screen bg-background">
      {/* Achievement Popup */}
      <AchievementPopup 
        achievements={newlyUnlocked} 
        onClose={clearNewlyUnlocked} 
      />
      
      {/* Hero Section */}
      <header className="relative overflow-hidden min-h-[60vh] flex items-center">
        {/* Animated mesh gradient background */}
        <div className="absolute left-0 -top-1/2 h-[200%] w-[200%] bg-gradient-to-br from-primary/15 via-background to-accent/10 animate-mesh" style={{ willChange: 'transform' }} />
        <div className="absolute inset-0 bg-gradient-to-t from-background via-transparent to-background/20" />
        <div className="absolute inset-0 chalk-texture opacity-30" />
        
        {/* Floating decorative orbs */}
        <div className="absolute top-20 left-10 w-72 h-72 rounded-full bg-primary/5 blur-3xl animate-float" style={{ willChange: 'transform' }} />
        <div className="absolute bottom-10 right-10 w-96 h-96 rounded-full bg-accent/5 blur-3xl animate-float" style={{ willChange: 'transform', animationDelay: '-3s' }} />
        
        {/* Subtle grid */}
        <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:64px_64px]" />
        

        
        <div className="relative w-full max-w-4xl mx-auto px-4 py-16 md:py-24">
          <div className="text-center">
            {/* Streak Badge */}
            <div className="flex justify-center mb-6 animate-in-up stagger-1">
              <StreakDisplay 
                currentStreak={currentStreak}
                longestStreak={longestStreak}
                totalDaysStudied={totalDaysStudied}
                hasStudiedToday={hasStudiedToday()}
                compact
              />
            </div>
            
            {/* Badge */}
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-primary/10 border border-primary/20 mb-6 animate-in-up stagger-2">
              <GraduationCap className="w-5 h-5 text-primary" />
              <span className="text-sm font-medium text-primary">JUPEB Past Questions</span>
            </div>
            
            {/* Heading */}
            <h1 className="text-4xl md:text-6xl font-bold mb-4 leading-[1.1] animate-in-up stagger-3">
              Master Your Exams with
              <span className="text-gradient-gold block mt-2">Spaced Repetition</span>
            </h1>
            
            {/* Subtitle */}
            <p className="text-lg md:text-xl text-muted-foreground max-w-2xl mx-auto mb-10 animate-in-up stagger-4">
              Study Physics, Chemistry, Biology & Mathematics past questions with scientifically proven 
              learning techniques. Never forget what you've learned.
            </p>

            {/* CTAs */}
            <div className="flex flex-wrap justify-center gap-4 animate-in-up stagger-5">
              <Button
                size="lg"
                onClick={() => isSyllabusStarted ? setCurrentView('syllabus') : setCurrentView('syllabus-setup')}
                className="bg-gradient-to-r from-primary to-accent text-primary-foreground hover:opacity-90 hover:scale-105 active:scale-95 transition-all duration-200 glow-gold animate-pulse-glow shadow-lg shadow-primary/25"
              >
                <CalendarDays className="w-5 h-5 mr-2" />
                {isSyllabusStarted ? 'Continue 30-Day Syllabus' : '30-Day Syllabus Plan'}
              </Button>
              <Button
                size="lg"
                variant="outline"
                onClick={() => handleStartQuiz()}
                className="border-primary/40 text-primary hover:bg-primary/10 hover:border-primary hover:scale-105 active:scale-95 transition-all duration-200"
              >
                <Target className="w-5 h-5 mr-2" />
                Quick Quiz
              </Button>
              <Button
                size="lg"
                variant="outline"
                onClick={() => navigate('/past-questions')}
                className="border-accent/40 text-accent hover:bg-accent/10 hover:border-accent hover:scale-105 active:scale-95 transition-all duration-200"
              >
                <BookOpen className="w-5 h-5 mr-2" />
                Past Questions
              </Button>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 pt-8">
        {/* Finish-setup nudge — shown only when the welcome flow was skipped */}
        {showSetupNudge && (
          <section className="mb-6 animate-in-up">
            <div className="bg-gradient-to-r from-primary/10 to-accent/10 rounded-2xl border border-primary/20 p-4 flex items-center gap-3">
              <span className="w-10 h-10 rounded-full bg-primary/15 flex items-center justify-center shrink-0">
                <Sparkles className="w-5 h-5 text-primary" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">Finish setting up</p>
                <p className="text-xs text-muted-foreground">Theme, study plan &amp; chat — about 1 minute.</p>
              </div>
              <Button
                size="sm"
                onClick={() => navigate('/onboarding')}
                className="bg-gradient-to-r from-primary to-accent text-primary-foreground hover:opacity-90 transition-opacity rounded-lg h-9 px-3 text-xs shrink-0"
              >
                Finish
              </Button>
              <button
                onClick={() => setNudgeDismissed(true)}
                aria-label="Dismiss setup reminder"
                className="p-1.5 text-muted-foreground hover:text-foreground transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </section>
        )}

        {/* Study toolkit — reuses the five-slide showcase from the subscription screen. */}
        <StudyToolkitCarousel
          compact
          headingLevel="h2"
          eyebrow="Study toolkit"
          title="More ways to prepare"
          description="Swipe or use the arrows to explore your study tools."
          ariaLabel="Study toolkit"
          className="mt-0 mb-6"
        />

        {/* Whiteboard Tutor — the AI workspace gets a dedicated entry, not a toast. */}
        <WhiteboardTutorSpotlight to="/whiteboard" className="mb-6 animate-in-up" />

        {/* Daily Mission */}
        <DailyMissionCard
          session={activeDailySession}
          todayTask={todayMissionTask}
          todayMission={todayMission}
          history={activeMissionHistory}
          suggestedElectives={missionElectives}
          onStartMission={handleStartDailyMission}
          onOpenMission={handleOpenDailyMission}
          onOpenMissionReview={handleOpenMissionReview}
        />

        {/* JUPEB mastery values inside the shared programme progress panel. */}
        <DashboardProgressPanel
          progress={overallStats.learnedPercentage}
          progressText={`${Math.round(overallStats.learnedPercentage)}%`}
          progressLabel="Mastered"
          metrics={[
            { label: "Total Questions", value: overallStats.total, icon: BookOpen, palette: "primary" },
            { label: "Studied", value: overallStats.studied, icon: Brain, palette: "physics" },
            { label: "Mastered", value: overallStats.learned, icon: Target, palette: "accent" },
            { label: "Due Today", value: overallStats.dueToday, icon: Flame, palette: "destructive" },
          ]}
          ariaLabel="JUPEB overall study progress"
        />
        
        {/* Streak & Achievements Row */}
        <section className="mb-12 grid gap-4 md:grid-cols-2 animate-in-up stagger-2">
          <StreakDisplay 
            currentStreak={currentStreak}
            longestStreak={longestStreak}
            totalDaysStudied={totalDaysStudied}
            hasStudiedToday={hasStudiedToday()}
          />
          <AchievementsPanel 
            unlockedAchievements={unlockedAchievements}
            lockedAchievements={lockedAchievements}
            totalCount={achievementTotalCount}
            stats={achievementStats}
          />
        </section>

        {/* Live Leaderboard */}
        <section className="mb-12 animate-in-up stagger-3">
          <LeaderboardPanel stats={achievementStats} />
        </section>

        {/* Subject Cards */}
        <section className="animate-in-up stagger-4">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-2xl font-bold">Subjects</h2>
            <div className="flex items-center gap-4">
              {customQuestions.length > 0 && (
                <span className="text-sm text-primary flex items-center gap-1">
                  <FileText className="w-4 h-4" />
                  +{customQuestions.length} custom
                </span>
              )}
              <motion.span
                className="text-sm text-muted-foreground inline-flex items-center gap-1"
                key={allQuestions.length}
                initial={{ scale: 1 }}
                animate={{ scale: [1, 1.15, 1] }}
                transition={{ duration: 0.4, ease: "easeOut" }}
              >
                <span className="tabular-nums font-semibold text-foreground">{allQuestions.length}</span>
                <span>questions total</span>
              </motion.span>
            </div>
          </div>

          <motion.div
            className="grid gap-4 md:grid-cols-2 lg:grid-cols-4"
            variants={containerVariants}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, margin: "-50px" }}
          >
            {subjectStats.map(({ subject, stats }) => (
              <motion.div key={subject} variants={cardVariants}>
                <SubjectCard
                  subject={subject}
                  questionCount={stats.total}
                  studiedCount={stats.studied}
                  learnedCount={stats.learned}
                  onClick={() => handleSubjectClick(subject)}
                />
              </motion.div>
            ))}
          </motion.div>
        </section>

        {/* Quick Actions */}
        <section className="mt-12">
          <h2 className="text-2xl font-bold mb-6">Quick Actions</h2>
          <motion.div
            className="grid gap-4 md:grid-cols-2 lg:grid-cols-5"
            variants={containerVariants}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, margin: "-50px" }}
          >
            {(['physics', 'chemistry', 'biology', 'math'] as Subject[]).map(subject => {
              const info = SUBJECT_INFO[subject];
              const objectiveCount = objectiveQuizCounts[subject];
              return (
                <motion.button
                  key={subject}
                  onClick={() => handleStartQuiz(subject)}
                  className={cn(
                    'p-4 rounded-xl border transition-all duration-300',
                    'hover:-translate-y-1 hover:shadow-lg',
                    subject === 'physics' && 'border-physics/30 hover:border-physics hover:bg-physics/5',
                    subject === 'chemistry' && 'border-chemistry/30 hover:border-chemistry hover:bg-chemistry/5',
                    subject === 'biology' && 'border-biology/30 hover:border-biology hover:bg-biology/5',
                    subject === 'math' && 'border-math/30 hover:border-math hover:bg-math/5',
                  )}
                  variants={cardVariants}
                  whileHover={{ scale: 1.05, y: -4, transition: fastSpring }}
                  whileTap={{ scale: 0.95, transition: fastSpring }}
                >
                  <span className="text-2xl">{info.icon}</span>
                  <p className="font-medium mt-2">{info.name} Quiz</p>
                  <p className="text-xs text-muted-foreground">{objectiveCount} objective available · up to 10 per quiz</p>
                </motion.button>
              );
            })}
            <motion.button
              onClick={() => toast("Textbook upload coming soon!")}
              className="p-4 rounded-xl border border-primary/30 transition-all duration-300 hover:-translate-y-1 hover:shadow-lg hover:border-primary hover:bg-primary/5"
              variants={cardVariants}
              whileHover={{ scale: 1.05, y: -4, transition: fastSpring }}
              whileTap={{ scale: 0.95, transition: fastSpring }}
            >
              <Library className="w-7 h-7 mx-auto text-primary" />
              <p className="font-medium mt-2">Upload Textbook</p>
              <p className="text-xs text-muted-foreground">PDF for AI reference</p>
            </motion.button>
          </motion.div>
        </section>

        {/* Tips */}
        <section className="mt-12 bg-card rounded-2xl border border-border p-6 chalk-texture">
          <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <Brain className="w-5 h-5 text-primary" />
            Study Tips
          </h3>
          <ul className="space-y-3 text-sm text-muted-foreground">
            <li className="flex gap-2">
              <span className="text-primary">1.</span>
              <span><strong>Consistency beats intensity</strong> - Study a little every day rather than cramming.</span>
            </li>
            <li className="flex gap-2">
              <span className="text-primary">2.</span>
              <span><strong>Review due questions first</strong> - The spaced repetition algorithm knows when you're about to forget.</span>
            </li>
            <li className="flex gap-2">
              <span className="text-primary">3.</span>
              <span><strong>Rate honestly</strong> - If you didn't know it, mark it as hard. The system will show it again sooner.</span>
            </li>
            <li className="flex gap-2">
              <span className="text-primary">4.</span>
              <span><strong>Understand, don't memorize</strong> - Read the explanations carefully to truly learn.</span>
            </li>
          </ul>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-border py-8">
        <div className="flex flex-col items-center gap-3">
          <img src={rutexLogo} alt="Rutex Logo" className="w-10 h-10 rounded-lg object-cover" />
          <p className="text-xs text-muted-foreground">Built by <span className="font-semibold text-foreground">Rutex</span></p>
              <p className="text-xs text-muted-foreground">JUPEB Past Questions • 2014–2025</p>
        </div>
      </footer>
    </div>
  );
};

export default Index;
