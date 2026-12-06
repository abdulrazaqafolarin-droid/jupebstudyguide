import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useTheme } from 'next-themes';
import { toast } from 'sonner';
import { OnboardingShell } from '@/components/onboarding/OnboardingShell';
import { StepWelcome } from '@/components/onboarding/StepWelcome';
import { StepTheme } from '@/components/onboarding/StepTheme';
import { StepStudySetup } from '@/components/onboarding/StepStudySetup';
import { StepJambStudySetup } from '@/components/onboarding/StepJambStudySetup';
import { StepChatPrivacy } from '@/components/onboarding/StepChatPrivacy';
import { StepNotifications } from '@/components/onboarding/StepNotifications';
import { StepFinish } from '@/components/onboarding/StepFinish';
import { useOnboarding } from '@/hooks/useOnboarding';
import { usePushNotificationsContext } from '@/contexts/PushNotificationsContext';
import { useExamProgram } from '@/contexts/ExamProgramContext';
import { useUserStorage } from '@/hooks/useUserStorage';
import { useJambStudyPreferences } from '@/hooks/useJambStudyPreferences';
import { useSubjectStream } from '@/hooks/useSubjectStream';
import { getDominantSubjectStream } from '@/lib/subject-streams';
import type { JambExamTarget } from '@/lib/jamb-study-preferences';
import { normalizeJambStudyPreferences } from '@/lib/jamb-study-preferences';
import { firstIncompleteStep, getOnboardingFlow, privacyValueFromToggle, type OnboardingStepId } from '@/lib/onboarding';
import { normalizeSchoolName, parseSeatNumber } from '@/lib/profile-fields';
import type { Subject } from '@/types/question';
import type { JambScienceSubject } from '@/lib/jamb-study-preferences';
import { Loader2 } from 'lucide-react';

const STEP_CTA: Record<OnboardingStepId, string> = {
  welcome: "Let's go",
  theme: 'Continue',
  study: 'Continue',
  'jamb-study': 'Continue',
  chat: 'Continue',
  notify: 'Turn on reminders',
  finish: 'Start my first mission',
};

/**
 * The onboarding orchestrator. One decision per screen; every "Next" persists
 * that step (one request) before advancing, and a failed save toasts once but
 * never traps the student. Skip leaves the flow marked as seen — the home
 * page nudge offers resuming, and /onboarding stays reachable until the tour
 * is finalized.
 */
export default function Onboarding() {
  const navigate = useNavigate();
  const { programId, isJambWorkspace } = useExamProgram();
  const reduce = useReducedMotion();
  const { theme, setTheme } = useTheme();
  const { subscribe, permission, isSubscribed } = usePushNotificationsContext();
  const { loading, flow, data, displayName, isReplay, profileSchoolName, profileSeatNumber, saveStep, complete } = useOnboarding();
  const [, setStoredElectives] = useUserStorage<string[]>(`onboarding-subjects:${programId}`, []);
  const [, setStoredDailyGoal] = useUserStorage<number>(`onboarding-daily-goal:${programId}`, 30);
  const { preferences: storedJambPreferences, setPreferences: setStoredJambPreferences, isReady: jambPreferencesReady } = useJambStudyPreferences();
  const { setStream: setStoredSubjectStream } = useSubjectStream();
  const workspaceFlow = useMemo(() => getOnboardingFlow(flow, programId), [flow, programId]);

  const [stepIdx, setStepIdx] = useState(0);
  const [dir, setDir] = useState(1);
  const [requesting, setRequesting] = useState(false);
  const [saving, setSaving] = useState(false);

  // Draft choices. Theme follows the live global theme unless the student
  // explicitly picks one this session — so a profile-restored preference on
  // a fresh device is never clobbered by a stale mount-time snapshot.
  const [userPickedTheme, setUserPickedTheme] = useState<'dark' | 'light' | null>(null);
  const effectiveTheme: 'dark' | 'light' =
    userPickedTheme ?? (theme === 'light' || theme === 'dark' ? theme : 'dark');
  const [electives, setElectives] = useState<Subject[]>([]);
  const [examTarget, setExamTarget] = useState('this-session');
  const [dailyGoal, setDailyGoal] = useState(30);
  const [jambSubjects, setJambSubjects] = useState<JambScienceSubject[]>([]);
  const [jambExamTarget, setJambExamTarget] = useState<JambExamTarget>('this-session');
  const [jambDailyGoal, setJambDailyGoal] = useState<15 | 30 | 60>(30);
  const [schoolName, setSchoolName] = useState('');
  const [seatNumber, setSeatNumber] = useState('');
  const [chatOnline, setChatOnline] = useState(true);
  const [chatReceipts, setChatReceipts] = useState(true);
  const [chatDiscover, setChatDiscover] = useState(true);

  // Seed once the profile row lands: resume/replay must restore saved
  // choices, and the starting step must be the first incomplete one (the
  // initial state ran while flow was still empty).
  const seededRef = useRef(false);
  useEffect(() => {
    if (loading || (programId === 'jamb' && !jambPreferencesReady) || workspaceFlow.length === 0 || seededRef.current) return;
    seededRef.current = true;
    const target = isReplay ? workspaceFlow[0] : firstIncompleteStep(workspaceFlow, data.completedSteps ?? []);
    setStepIdx(Math.max(0, workspaceFlow.indexOf(target)));
    setElectives((data.subjects ?? []).filter((s): s is Subject => s === 'biology' || s === 'math'));
    setExamTarget(data.examTarget ?? 'this-session');
    setDailyGoal(data.dailyGoalMinutes ?? 30);
    const jambPreferences = normalizeJambStudyPreferences(data.jambStudy ?? storedJambPreferences);
    setJambSubjects(jambPreferences.subjects);
    setJambExamTarget(jambPreferences.examTarget);
    setJambDailyGoal(jambPreferences.dailyGoalMinutes);
    setSchoolName(data.schoolName ?? profileSchoolName ?? '');
    setSeatNumber(data.examSeatNumber ?? profileSeatNumber ?? '');
    setChatOnline(data.chat?.online ?? true);
    setChatReceipts(data.chat?.receipts ?? true);
    setChatDiscover(data.chat?.discover ?? true);
  }, [loading, workspaceFlow, data, isReplay, profileSchoolName, profileSeatNumber, programId, jambPreferencesReady, storedJambPreferences]);

  const step = workspaceFlow[stepIdx];
  const goHome = useCallback(
    () => navigate(isJambWorkspace ? '/jamb' : '/', { replace: true }),
    [navigate, isJambWorkspace],
  );

  const advance = useCallback(() => {
    setDir(1);
    setStepIdx((i) => Math.min(i + 1, workspaceFlow.length - 1));
  }, [workspaceFlow.length]);

  const handleBack = useCallback(() => {
    setDir(-1);
    setStepIdx((i) => Math.max(i - 1, 0));
  }, []);

  /** Persist current step, then advance. Failures toast once but never block. */
  const persistAndAdvance = useCallback(
    async (stepId: OnboardingStepId, patch: Parameters<typeof saveStep>[1] = {}, extra: Record<string, unknown> = {}) => {
      setSaving(true);
      const ok = await saveStep(stepId, patch, extra);
      setSaving(false);
      if (!ok) toast.error("Couldn't save that — you can change it in Settings later.");
      advance();
    },
    [saveStep, advance],
  );

  const handleCta = useCallback(async () => {
    if (!step || saving) return;
    switch (step) {
      case 'welcome':
        await persistAndAdvance('welcome');
        break;
      case 'theme':
        await persistAndAdvance('theme', {}, { theme_preference: effectiveTheme });
        break;
      case 'study': {
        const subjects = ['physics', 'chemistry', ...electives];
        setStoredElectives(electives);
        setStoredDailyGoal(dailyGoal);
        // The seat field is optional, but a half-typed number must not be
        // silently saved — stay on the step and say why.
        const seat = parseSeatNumber(seatNumber);
        if (seat.status === 'invalid') {
          toast.error('Exam seat number should be the last 3 or 4 digits of your ID card.');
          return;
        }
        const school = normalizeSchoolName(schoolName);
        await persistAndAdvance(
          'study',
          {
            subjects,
            examTarget,
            dailyGoalMinutes: dailyGoal,
            schoolName: school ?? undefined,
            examSeatNumber: seat.status === 'valid' ? seat.value : undefined,
          },
          // Same request also writes the real profile columns, so the tag
          // and seat number exist the moment the tour ends.
          {
            school_name: school,
            exam_seat_number: seat.status === 'valid' ? seat.value : null,
          },
        );
        break;
      }
      case 'jamb-study': {
        const seat = parseSeatNumber(seatNumber);
        if (seat.status === 'invalid') {
          toast.error('Exam seat number should be the last 3 or 4 digits of your ID card.');
          return;
        }
        const school = normalizeSchoolName(schoolName);
        setStoredJambPreferences({ subjects: jambSubjects, examTarget: jambExamTarget, dailyGoalMinutes: jambDailyGoal });
        // Keep the device stream aligned with what the student just chose, so
        // stats, missions and the subject walls open on their focus stream.
        const focusStream = getDominantSubjectStream(jambSubjects);
        if (focusStream) setStoredSubjectStream(focusStream);
        await persistAndAdvance(
          'jamb-study',
          {
            jambStudy: {
              subjects: jambSubjects,
              examTarget: jambExamTarget,
              dailyGoalMinutes: jambDailyGoal,
            },
            schoolName: school ?? undefined,
            examSeatNumber: seat.status === 'valid' ? seat.value : undefined,
          },
          programId === 'jupeb'
            ? { school_name: school, exam_seat_number: seat.status === 'valid' ? seat.value : null }
            : {},
        );
        break;
      }
      case 'chat': {
        const extra = {
          privacy_online_status: privacyValueFromToggle(chatOnline),
          privacy_read_receipts: privacyValueFromToggle(chatReceipts),
          privacy_activity_status: privacyValueFromToggle(chatDiscover),
        };
        const ok = await saveStep('chat', { chat: { online: chatOnline, receipts: chatReceipts, discover: chatDiscover } }, extra);
        if (!ok) toast.error("Couldn't save your chat settings — update them in Settings.");
        advance();
        break;
      }
      case 'notify': {
        if (permission !== 'granted' && !isSubscribed) {
          setRequesting(true);
          try {
            await subscribe();
          } catch {
            toast.error("Couldn't enable reminders — allow notifications in your browser settings.");
          }
          setRequesting(false);
        }
        await persistAndAdvance('notify');
        break;
      }
      case 'finish': {
        setSaving(true);
        const ok = await complete(true);
        setSaving(false);
        if (!ok) toast.error("Couldn't save that — showing your setup anyway.");
        goHome();
        break;
      }
    }
  }, [step, saving, persistAndAdvance, saveStep, advance, effectiveTheme, electives, dailyGoal, examTarget, jambSubjects, jambExamTarget, jambDailyGoal, schoolName, seatNumber, chatOnline, chatReceipts, chatDiscover, permission, isSubscribed, subscribe, complete, goHome, setStoredElectives, setStoredDailyGoal, setStoredJambPreferences, setStoredSubjectStream]);

  const handleSkip = useCallback(async () => {
    // In a replay the student already finalized once — skipping must not
    // un-finalize them and re-trigger the home nudge.
    await complete(isReplay);
    if (!isReplay) toast.success('Setup saved — finish it anytime from your home page.');
    goHome();
  }, [complete, goHome, isReplay]);

  const handleBrowseClassmates = useCallback(async () => {
    await complete(isReplay);
    navigate(isJambWorkspace ? '/jamb/discover' : '/discover');
  }, [complete, navigate, isReplay, isJambWorkspace]);

  if (loading || !step) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-primary" />
      </div>
    );
  }

  const notificationsGranted = permission === 'granted' || isSubscribed;
  const ctaLabel = step === 'finish' && isJambWorkspace
    ? 'Open JAMB workspace'
    : step === 'notify' && notificationsGranted
      ? 'Continue'
      : STEP_CTA[step];

  return (
    <OnboardingShell
      stepIndex={stepIdx}
      stepCount={workspaceFlow.length}
      ctaLabel={ctaLabel}
      ctaDisabled={saving || requesting}
      onCta={handleCta}
      onBack={stepIdx > 0 ? handleBack : undefined}
      onSkip={step === 'finish' ? undefined : handleSkip}
      secondary={
        step === 'notify' && !notificationsGranted ? (
          <div className="text-center">
            <button
              onClick={() => persistAndAdvance('notify')}
              className="text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              Maybe later
            </button>
          </div>
        ) : undefined
      }
    >
      <AnimatePresence mode="wait">
        <motion.div
          key={step}
          initial={reduce ? { opacity: 0 } : { opacity: 0, transform: `translateX(${dir * 40}px)` }}
          animate={{ opacity: 1, transform: 'translateX(0px)' }}
          transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1] }}
        >
          {step === 'welcome' && <StepWelcome displayName={displayName} programLabel={isJambWorkspace ? "JAMB / UTME" : "JUPEB"} />}
          {step === 'theme' && (
            <StepTheme
              selected={effectiveTheme}
              onSelect={(t) => {
                setUserPickedTheme(t);
                setTheme(t);
              }}
            />
          )}
          {step === 'study' && (
            <StepStudySetup
              electives={electives}
              examTarget={examTarget}
              dailyGoalMinutes={dailyGoal}
              schoolName={schoolName}
              examSeatNumber={seatNumber}
              onToggleElective={(s) =>
                setElectives((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]))
              }
              onExamTarget={setExamTarget}
              onDailyGoal={setDailyGoal}
              onSchoolName={setSchoolName}
              onExamSeatNumber={setSeatNumber}
            />
          )}
          {step === 'jamb-study' && (
            <StepJambStudySetup
              subjects={jambSubjects}
              examTarget={jambExamTarget}
              dailyGoalMinutes={jambDailyGoal}
              schoolName={schoolName}
              examSeatNumber={seatNumber}
              onToggleSubject={(subject) => setJambSubjects((previous) =>
                previous.includes(subject) ? previous.filter((item) => item !== subject) : [...previous, subject]
              )}
              onExamTarget={setJambExamTarget}
              onDailyGoal={setJambDailyGoal}
              onSchoolName={setSchoolName}
              onExamSeatNumber={setSeatNumber}
            />
          )}
          {step === 'chat' && (
            <StepChatPrivacy
              programLabel={isJambWorkspace ? "JAMB" : "JUPEB"}
              online={chatOnline}
              receipts={chatReceipts}
              discover={chatDiscover}
              onOnlineChange={setChatOnline}
              onReceiptsChange={setChatReceipts}
              onDiscoverChange={setChatDiscover}
              onBrowseClassmates={handleBrowseClassmates}
            />
          )}
          {step === 'notify' && (
            <StepNotifications
              granted={notificationsGranted}
              requesting={requesting}
              onRequest={handleCta}
            />
          )}
          {step === 'finish' && (
            <StepFinish
              displayName={displayName}
              theme={effectiveTheme}
              subjectCount={isJambWorkspace ? jambSubjects.length : 2 + electives.length}
              studyPlanEnabled={!isJambWorkspace}
              chatEnabled={chatOnline || chatReceipts || chatDiscover}
            />
          )}
        </motion.div>
      </AnimatePresence>
    </OnboardingShell>
  );
}
