import { useCallback, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { ProgrammeSyllabusSetup } from "@/components/syllabus/ProgrammeSyllabusSetup";
import { ProgrammeNewSessionModal } from "@/components/syllabus/ProgrammeNewSessionModal";
import { SyllabusSessionCard, type SyllabusSessionDayView, type SyllabusSessionSubjectView } from "@/components/syllabus/SyllabusSessionCard";
import { SyllabusSessionListLayout } from "@/components/syllabus/SyllabusSessionListLayout";
import { SyllabusDayLayout } from "@/components/syllabus/SyllabusDayLayout";
import { SyllabusTopicAccordion } from "@/components/syllabus/SyllabusTopicAccordion";
import { useJamb30DaySessions } from "@/hooks/useJamb30DaySessions";
import { useJambStudyPreferences } from "@/hooks/useJambStudyPreferences";
import JambAITutorPage from "@/pages/jamb/JambAITutorPage";
import { JAMB_SYLLABUS } from "@/lib/jamb-syllabus";
import { JAMB_SUBJECT_INFO } from "@/lib/jamb-config";
import {
  JAMB_PLAN_DAYS,
  getJambStudySessionProgress,
  getPreferredJambPlanSubjects,
  toJambPlanSubject,
  type JambDailyTask,
  type JambPlanSubject,
  type JambPlanTopic,
  type JambStudySession,
} from "@/lib/jamb-30-day-syllabus";
import type { SyllabusSubjectChoice } from "@/components/syllabus/ProgrammeSyllabusSetup";

const JAMB_SUBJECT_CHOICES: SyllabusSubjectChoice<JambPlanSubject>[] =
  (Object.keys(JAMB_SYLLABUS) as JambPlanSubject[]).map((id) => ({
    id,
    name: JAMB_SYLLABUS[id].label,
    icon: JAMB_SYLLABUS[id].icon,
  }));

const REQUIRED_SUBJECTS: SyllabusSubjectChoice<JambPlanSubject>[] =
  JAMB_SUBJECT_CHOICES.filter((subject) => subject.id === "use_of_english");
const OPTIONAL_SUBJECTS: SyllabusSubjectChoice<JambPlanSubject>[] =
  JAMB_SUBJECT_CHOICES.filter((subject) => subject.id !== "use_of_english");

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
  const syllabusSubject = JAMB_SYLLABUS[task.subject];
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

  const tutorOverlay = teachingTopic ? (
    <JambAITutorPage
      embeddedSubject={teachingTopic.subject}
      embeddedTopicId={teachingTopic.id}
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
      subjectName={syllabusSubject.label}
      subjectIcon={syllabusSubject.icon}
      subjectClassName={task.subject === "use_of_english" ? "bg-primary/20 text-primary" : `subject-${task.subject}`}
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
    name: JAMB_SYLLABUS[subject].label,
    icon: JAMB_SYLLABUS[subject].icon,
    progress: session.progress.subjectProgress[subject] ?? 0,
  }));

  const days: SyllabusSessionDayView[] = session.progress.dailyTasks.map((task) => ({
    day: task.day,
    isCompleted: task.isCompleted,
    canAccess: canAdvanceToDay(session.id, task.day),
    isCurrent: task.day === session.progress.currentDay,
    subjectName: JAMB_SYLLABUS[task.subject].label,
    subjectIcon: JAMB_SYLLABUS[task.subject].icon,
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

  const preferredPlanSubjects = useMemo(
    () => getPreferredJambPlanSubjects(preferences.subjects).slice(0, 3),
    [preferences.subjects],
  );
  const unsupportedFocusSubjects = useMemo(
    () => preferences.subjects.filter((subject) => !toJambPlanSubject(subject)),
    [preferences.subjects],
  );

  const sortedSessions = useMemo(
    () => [...sessions].sort((left, right) => right.createdAt.localeCompare(left.createdAt)),
    [sessions],
  );

  const handleCreate = (
    name: string,
    subjects: JambPlanSubject[],
    startDate: string,
    dailyGoalMinutes: number,
  ) => {
    try {
      createSession(name, subjects, startDate, dailyGoalMinutes);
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
    const unsupportedLabels = unsupportedFocusSubjects
      .map((subject) => JAMB_SUBJECT_INFO[subject].label)
      .join(", ");

    return (
      <div className="min-h-screen bg-background p-4 md:p-8 flex flex-col items-center justify-center gap-4">
        <ProgrammeSyllabusSetup<JambPlanSubject>
          title="30-Day JAMB Syllabus"
          description={
            preferredPlanSubjects.length > 0
              ? "Build a focused 30-day revision plan. The subjects from your onboarding focus that have verified daily content are already selected."
              : "Build a focused 30-day revision plan around your four JAMB subjects."
          }
          notice={
            unsupportedFocusSubjects.length > 0
              ? (
                <>
                  The 30-day planner currently has verified daily content for Use of English,
                  Mathematics, Physics, Chemistry and Biology.{" "}
                  <span className="font-medium text-foreground">{unsupportedLabels}</span>{" "}
                  {unsupportedFocusSubjects.length === 1 ? "is" : "are"} still available in the full
                  syllabus and question bank.
                </>
              )
              : undefined
          }
          howItWorksItems={[
            "Use of English is included automatically.",
            "Choose exactly three additional JAMB subjects.",
            ...(preferredPlanSubjects.length > 0
              ? ["Your onboarding focus is pre-selected where verified 30-day content exists."]
              : []),
            "Your selected syllabus topics are arranged across 30 daily lessons.",
            "Use the learning objectives and AI tutor to guide each study day.",
          ]}
          optionalSubjectsHeading="Choose 3 additional subjects"
          requiredSubjects={REQUIRED_SUBJECTS}
          optionalSubjects={OPTIONAL_SUBJECTS}
          initialOptionalSubjects={preferredPlanSubjects}
          minimumOptionalSelections={3}
          maximumOptionalSelections={3}
          onStart={(subjects) => {
            createSession(
              "JAMB 30-Day Syllabus",
              subjects,
              localDateKey(),
              preferences.dailyGoalMinutes,
            );
          }}
          onCancel={() => navigate("/jamb")}
        />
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
        <ProgrammeNewSessionModal<JambPlanSubject>
          open={showNewSession}
          onClose={() => setShowNewSession(false)}
          onCreate={handleCreate}
          fixedSubjects={REQUIRED_SUBJECTS}
          selectableSubjects={OPTIONAL_SUBJECTS}
          defaultSelectedSubjects={preferredPlanSubjects}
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
