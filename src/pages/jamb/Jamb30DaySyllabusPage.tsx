import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import { ProgrammeSyllabusSetup } from "@/components/syllabus/ProgrammeSyllabusSetup";
import { ProgrammeNewSessionModal } from "@/components/syllabus/ProgrammeNewSessionModal";
import { SyllabusSessionCard, type SyllabusSessionDayView, type SyllabusSessionSubjectView } from "@/components/syllabus/SyllabusSessionCard";
import { SyllabusSessionListLayout } from "@/components/syllabus/SyllabusSessionListLayout";
import { SyllabusDayLayout } from "@/components/syllabus/SyllabusDayLayout";
import { SyllabusTopicAccordion } from "@/components/syllabus/SyllabusTopicAccordion";
import { useJamb30DaySessions } from "@/hooks/useJamb30DaySessions";
import { useJambStudyPreferences } from "@/hooks/useJambStudyPreferences";
import { useSubjectStream } from "@/hooks/useSubjectStream";
import { SubjectStreamFilter } from "@/components/subjects/SubjectStreamFilter";
import { getJambFocusSubjects } from "@/lib/jamb-study-preferences";
import JambAITutorPage from "@/pages/jamb/JambAITutorPage";
import { JAMB_SUBJECT_INFO, JAMB_SUBJECTS, JAMB_SUBJECT_TONE_CLASSES, type JambSubject } from "@/lib/jamb-config";
import { getSubjectStream } from "@/lib/subject-streams";
import { getJambSyllabusTopic, type JambSyllabusSubjectId } from "@/lib/jamb-syllabus";
import {
  loadJambSyllabusCatalogue,
  type JambSyllabusSubject,
} from "@/lib/jamb-syllabus-service";
import {
  JAMB_PLAN_DAYS,
  buildJambPlanTopicPool,
  getJambStudySessionProgress,
  getPreferredJambPlanSubjects,
  type JambDailyTask,
  type JambPlanSubject,
  type JambPlanTopic,
  type JambStudySession,
} from "@/lib/jamb-30-day-syllabus";
import type { SyllabusSubjectChoice } from "@/components/syllabus/ProgrammeSyllabusSetup";

const REQUIRED_SUBJECTS: SyllabusSubjectChoice<JambSubject>[] = [
  { id: "use_of_english", name: JAMB_SUBJECT_INFO.use_of_english.label, icon: JAMB_SUBJECT_INFO.use_of_english.icon },
];

const ALL_OPTIONAL_CHOICES: SyllabusSubjectChoice<JambSubject>[] = JAMB_SUBJECTS.map((subject) => ({
  id: subject,
  name: JAMB_SUBJECT_INFO[subject].label,
  icon: JAMB_SUBJECT_INFO[subject].icon,
}));

/**
 * The five subjects with a reviewed static syllabus are always available,
 * even offline. Every other subject appears once its published topics load
 * from the database-backed catalogue.
 */
const STATIC_PLAN_SUBJECTS = new Set<JambSubject>([
  "use_of_english", "mathematics", "physics", "chemistry", "biology",
]);

function jambPlanSubjectClassName(subject: JambSubject): string {
  if (subject === "use_of_english") return "bg-primary/20 text-primary";
  // The legacy five keep their dedicated subject colours.
  if (subject === "mathematics") return "subject-math";
  if (subject === "physics" || subject === "chemistry" || subject === "biology") {
    return `subject-${subject}`;
  }
  return `${JAMB_SUBJECT_TONE_CLASSES[JAMB_SUBJECT_INFO[subject].tone].bg} text-white`;
}

function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function calculateStreak(tasks: JambDailyTask[]) {
  const dates = tasks
    .filter((task) => task.isCompleted && task.completedAt)
    .map((task) => {
      const date = new Date(task.completedAt!);
      date.setHours(0, 0, 0, 0);
      return date.getTime();
    })
    .sort((a, b) => b - a);
  if (dates.length === 0) return 0;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const difference = Math.round((today.getTime() - dates[0]) / (1000 * 60 * 60 * 24));
  if (difference > 1) return 0;

  let streak = 1;
  for (let index = 1; index < dates.length; index += 1) {
    const gap = Math.round((dates[index - 1] - dates[index]) / (1000 * 60 * 60 * 24));
    if (gap === 1) streak += 1;
    else break;
  }
  return streak;
}

interface JambDayLessonProps {
  sessionId: string;
  task: JambDailyTask;
  canAdvance: boolean;
  onBack: () => void;
  onComplete: (masteryScore: number) => void;
  updateDayNotes: (sessionId: string, day: number, notes: string) => void;
  updateDayObjectives: (sessionId: string, day: number, indexes: number[]) => void;
}

function JambDayLesson({
  sessionId,
  task,
  canAdvance,
  onBack,
  onComplete,
  updateDayNotes,
  updateDayObjectives,
}: JambDayLessonProps) {
  const [teachingTopic, setTeachingTopic] = useState<JambPlanTopic | null>(null);
  const [teachingCompleted, setTeachingCompleted] = useState(false);
  const subjectInfo = JAMB_SUBJECT_INFO[task.subject];
  const persistNotes = useCallback(
    (notes: string) => updateDayNotes(sessionId, task.day, notes),
    [sessionId, task.day, updateDayNotes],
  );
  const persistObjectives = useCallback(
    (indexes: number[]) => updateDayObjectives(sessionId, task.day, indexes),
    [sessionId, task.day, updateDayObjectives],
  );

  const topicsContent = task.topics.length > 0 ? (
    <div className="space-y-4">
      {task.topics.map((topic) => (
        <SyllabusTopicAccordion
          key={topic.id}
          id={topic.id}
          title={topic.title}
          tag={`Topic ${topic.number}`}
          description={topic.sectionTitle}
          subtopics={topic.outline}
          actionLabel="Start Learning This Topic"
          onStart={() => setTeachingTopic(topic)}
        />
      ))}
    </div>
  ) : (
    <div className="text-center py-8">
      <h3 className="font-medium mb-2">Review Day</h3>
      <p className="text-sm text-muted-foreground">
        Practice past questions and review concepts from previous days.
      </p>
    </div>
  );

  // Topics from the reviewed static syllabus pass their real id so the tutor
  // can quote the source outline; database-backed topics pass the topic title,
  // which is how the tutor receives catalogue topics everywhere else.
  const staticTopic = teachingTopic
    ? getJambSyllabusTopic(
        (teachingTopic.subject === "mathematics" ? "math" : teachingTopic.subject) as JambSyllabusSubjectId,
        teachingTopic.id,
      )
    : undefined;

  const tutorOverlay = teachingTopic ? (
    <JambAITutorPage
      embeddedSubject={teachingTopic.subject}
      embeddedTopicId={staticTopic ? teachingTopic.id : teachingTopic.title}
      embeddedDay={task.day}
      onClose={() => setTeachingTopic(null)}
      onComplete={() => {
        setTeachingCompleted(true);
        setTeachingTopic(null);
      }}
    />
  ) : undefined;

  return (
    <SyllabusDayLayout
      day={task.day}
      subjectName={subjectInfo.label}
      subjectIcon={subjectInfo.icon}
      subjectClassName={jambPlanSubjectClassName(task.subject)}
      isCompleted={task.isCompleted}
      masteryScore={task.masteryScore}
      canAdvance={canAdvance || task.isCompleted}
      topics={topicsContent}
      topicCount={task.topics.length}
      learningObjectives={task.learningObjectives}
      checkpointQuestions={task.checkpointQuestions}
      onComplete={onComplete}
      onBack={onBack}
      fullScreenOverlay={tutorOverlay}
      markAllObjectivesComplete={teachingCompleted}
      notesValue={task.notes ?? ""}
      onNotesChange={persistNotes}
      completedObjectiveIndexes={task.completedObjectiveIndexes ?? []}
      onObjectivesChange={persistObjectives}
    />
  );
}

interface JambPlanCardProps {
  session: JambStudySession;
  canAdvanceToDay: (sessionId: string, day: number) => boolean;
  onCompleteDay: (sessionId: string, day: number, masteryScore: number) => void;
  onRename: (id: string, name: string) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onDelete: (id: string) => void;
  updateDayNotes: (sessionId: string, day: number, notes: string) => void;
  updateDayObjectives: (sessionId: string, day: number, indexes: number[]) => void;
}

function JambPlanCard({
  session,
  canAdvanceToDay,
  onCompleteDay,
  onRename,
  onPause,
  onResume,
  onDelete,
  updateDayNotes,
  updateDayObjectives,
}: JambPlanCardProps) {
  const { completedDays, percentage } = getJambStudySessionProgress(session.progress.dailyTasks);

  const subjects: SyllabusSessionSubjectView[] = session.subjects.map((subject) => ({
    id: subject,
    name: JAMB_SUBJECT_INFO[subject].label,
    icon: JAMB_SUBJECT_INFO[subject].icon,
    progress: session.progress.subjectProgress[subject] ?? 0,
  }));

  const days: SyllabusSessionDayView[] = session.progress.dailyTasks.map((task) => ({
    day: task.day,
    isCompleted: task.isCompleted,
    canAccess: canAdvanceToDay(session.id, task.day),
    isCurrent: task.day === session.progress.currentDay,
    subjectName: JAMB_SUBJECT_INFO[task.subject].label,
    subjectIcon: JAMB_SUBJECT_INFO[task.subject].icon,
  }));

  return (
    <SyllabusSessionCard
      id={session.id}
      name={session.name}
      status={session.status}
      currentDay={session.progress.currentDay}
      totalDays={JAMB_PLAN_DAYS}
      startDate={session.startDate}
      completedDays={completedDays}
      streak={calculateStreak(session.progress.dailyTasks)}
      progressPercent={percentage}
      subjects={subjects}
      days={days}
      onRename={onRename}
      onPause={onPause}
      onResume={onResume}
      onDelete={onDelete}
      dateRangeInclusive
      renderDay={(day, onBack) => {
        const task = session.progress.dailyTasks.find((item) => item.day === day);
        if (!task) return null;
        return (
          <JambDayLesson
            sessionId={session.id}
            updateDayNotes={updateDayNotes}
            updateDayObjectives={updateDayObjectives}
            task={task}
            canAdvance={canAdvanceToDay(session.id, day)}
            onBack={onBack}
            onComplete={(masteryScore) => {
              onCompleteDay(session.id, day, masteryScore);
              onBack();
            }}
          />
        );
      }}
    />
  );
}

export default function Jamb30DaySyllabusPage() {
  const navigate = useNavigate();
  const [showNewSession, setShowNewSession] = useState(false);
  const { preferences, isReady: preferencesReady } = useJambStudyPreferences();
  const { stream, setStream } = useSubjectStream();
  const [catalogue, setCatalogue] = useState<{
    loading: boolean;
    error: string | null;
    subjects: JambSyllabusSubject[];
  }>({ loading: true, error: null, subjects: [] });
  const {
    sessions,
    createSession,
    deleteSession,
    completeDay,
    canAdvanceToDay,
    renameSession,
    pauseSession,
    resumeSession,
    updateDayNotes,
    updateDayObjectives,
    isLoaded,
  } = useJamb30DaySessions();

  const loadCatalogue = useCallback((force = false) => {
    setCatalogue((previous) => ({ ...previous, loading: true, error: null }));
    loadJambSyllabusCatalogue(force)
      .then((data) => {
        setCatalogue({ loading: false, error: null, subjects: data.subjects });
      })
      .catch((reason: unknown) => {
        setCatalogue({
          loading: false,
          error: reason instanceof Error ? reason.message : "The verified syllabus catalogue could not be loaded.",
          subjects: [],
        });
      });
  }, []);

  useEffect(() => { loadCatalogue(); }, [loadCatalogue]);

  // Subjects the student can plan with: the always-available static five plus
  // every catalogue subject that has published topics.
  const availableOptionalSubjects = useMemo(() => {
    const withCatalogueTopics = new Set(
      catalogue.subjects.filter((subject) => subject.topicCount > 0).map((subject) => subject.id),
    );
    return ALL_OPTIONAL_CHOICES.filter((choice) =>
      STATIC_PLAN_SUBJECTS.has(choice.id) || withCatalogueTopics.has(choice.id),
    );
  }, [catalogue.subjects]);

  const streamOptionalSubjects = useMemo(
    () => stream === "all"
      ? availableOptionalSubjects
      : availableOptionalSubjects.filter((choice) => getSubjectStream(choice.id) === stream),
    [availableOptionalSubjects, stream],
  );

  const focusPrefill = useMemo(() => {
    const focusOptional = getJambFocusSubjects(preferences)
      .filter((subject) => subject !== "use_of_english");
    const selectable = new Set(streamOptionalSubjects.map((choice) => choice.id));
    return getPreferredJambPlanSubjects(focusOptional)
      .filter((subject) => selectable.has(subject))
      .slice(0, 3);
  }, [preferences, streamOptionalSubjects]);

  const sortedSessions = useMemo(
    () => [...sessions].sort((left, right) => right.createdAt.localeCompare(left.createdAt)),
    [sessions],
  );

  const buildPool = useCallback(
    (subjects: JambSubject[]) => buildJambPlanTopicPool(subjects, catalogue.subjects),
    [catalogue.subjects],
  );

  const handleStart = (subjects: JambSubject[]) => {
    try {
      createSession("JAMB 30-Day Syllabus", subjects, localDateKey(), preferences.dailyGoalMinutes, buildPool(subjects));
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Could not create the study session.");
    }
  };

  const handleCreate = (
    name: string,
    subjects: JambPlanSubject[],
    startDate: string,
    dailyGoalMinutes: number,
  ) => {
    try {
      createSession(name, subjects, startDate, dailyGoalMinutes, buildPool(subjects));
      setShowNewSession(false);
      toast.success("Study session created.");
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Could not create the study session.");
    }
  };

  const handleCompleteDay = (sessionId: string, day: number, masteryScore: number) => {
    if (masteryScore < 70) {
      toast.error("You need at least 70% mastery to complete this day.");
      return;
    }
    completeDay(sessionId, day, masteryScore);
    toast.success(`Day ${day} completed.`);
  };

  if (!isLoaded || !preferencesReady) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <div className="bg-card border border-border rounded-xl px-5 py-4 text-center shadow-sm">
          <p className="text-sm font-medium">Restoring your saved study sessions…</p>
        </div>
      </div>
    );
  }

  if (sessions.length === 0) {
    const catalogueNotice = catalogue.error
      ? "The core subjects below always work offline. Additional subjects need the verified online syllabus catalogue."
      : undefined;

    return (
      <div className="min-h-screen bg-background p-4 md:p-8 flex flex-col items-center justify-center gap-4">
        <div className="w-full max-w-lg space-y-4">
          <SubjectStreamFilter value={stream} onChange={setStream} />
          {catalogueNotice && (
            <div className="flex items-start justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-muted-foreground">
              <span>{catalogueNotice}</span>
              <button
                type="button"
                onClick={() => loadCatalogue(true)}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/40 px-2.5 py-1 font-semibold text-amber-600 transition-colors hover:bg-amber-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
              >
                <RefreshCw className="h-3 w-3" /> Retry
              </button>
            </div>
          )}
          <ProgrammeSyllabusSetup<JambSubject>
            key={`${stream}:${catalogue.loading ? "loading" : catalogue.error ? "error" : "ready"}`}
            title="30-Day JAMB Syllabus"
            description="Build a focused 30-day revision plan around your four JAMB subjects — every JAMB subject is available."
            howItWorksItems={[
              "Use of English is included automatically.",
              "Choose exactly three additional subjects — all 25 JAMB syllabuses are covered.",
              ...(focusPrefill.length > 0
                ? ["Your onboarding focus is pre-selected for this stream."]
                : []),
              "Your selected syllabus topics are arranged across 30 daily lessons.",
              "Use the learning objectives and AI tutor to guide each study day.",
            ]}
            notice={catalogueNotice}
            optionalSubjectsHeading="Choose 3 additional subjects"
            requiredSubjects={REQUIRED_SUBJECTS}
            optionalSubjects={streamOptionalSubjects}
            initialOptionalSubjects={focusPrefill}
            minimumOptionalSelections={3}
            maximumOptionalSelections={3}
            onStart={handleStart}
            onCancel={() => navigate("/jamb")}
          />
        </div>
      </div>
    );
  }

  return (
    <SyllabusSessionListLayout
      sessionsCount={sortedSessions.length}
      programmeName="JAMB"
      onBack={() => navigate("/jamb")}
      onNewSession={() => setShowNewSession(true)}
      modal={(
        <ProgrammeNewSessionModal<JambSubject>
          open={showNewSession}
          onClose={() => setShowNewSession(false)}
          onCreate={handleCreate}
          fixedSubjects={REQUIRED_SUBJECTS}
          selectableSubjects={streamOptionalSubjects}
          defaultSelectedSubjects={focusPrefill}
          headerSlot={<SubjectStreamFilter value={stream} onChange={setStream} className="mb-1" />}
          minimumSelections={3}
          maximumSelections={3}
          defaultGoalMinutes={preferences.dailyGoalMinutes}
          subjectLabel="Subjects (select three)"
        />
      )}
    >
      {sortedSessions.map((session) => (
        <JambPlanCard
          key={session.id}
          session={session}
          canAdvanceToDay={canAdvanceToDay}
          onCompleteDay={handleCompleteDay}
          onRename={renameSession}
          onPause={pauseSession}
          onResume={resumeSession}
          onDelete={deleteSession}
          updateDayNotes={updateDayNotes}
          updateDayObjectives={updateDayObjectives}
        />
      ))}
    </SyllabusSessionListLayout>
  );
}
