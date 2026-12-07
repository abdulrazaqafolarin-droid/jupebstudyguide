import { useEffect, useState, type ReactNode } from "react";
import { ArrowRight, BookOpen, CheckCircle, Lock, MessageCircle, Sparkles, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { SyllabusTopBar } from "@/components/syllabus/SyllabusTopBar";
import QuestionMath from "@/components/QuestionMath";

interface SyllabusDayLayoutProps {
  day: number;
  totalDays?: number;
  subjectName: string;
  subjectIcon: string;
  subjectClassName?: string;
  isCompleted: boolean;
  masteryScore?: number;
  canAdvance: boolean;
  topics: ReactNode;
  topicCount: number;
  dailyGoalMinutes?: number;
  learningObjectives: string[];
  checkpointQuestions: string[];
  onComplete: (masteryScore: number) => void;
  onBack: () => void;
  /** Day to offer once this lesson is completed, or null on the final day. */
  nextDay?: number | null;
  onStartNextDay?: () => void;
  /** Opens the tutor for the topic behind a self-check question. */
  onCheckpointAsk?: (index: number) => void;
  fullScreenOverlay?: ReactNode;
  markAllObjectivesComplete?: boolean;
  notesValue?: string;
  onNotesChange?: (notes: string) => void;
  completedObjectiveIndexes?: number[];
  onObjectivesChange?: (indexes: number[]) => void;
}

/**
 * The shared JUPEB/JAMB day-lesson frame. Topic data and tutor behaviour are
 * supplied by each programme; the UI, order, font scale and controls are one
 * implementation.
 */
export function SyllabusDayLayout({
  day,
  totalDays = 30,
  subjectName,
  subjectIcon,
  subjectClassName,
  isCompleted,
  masteryScore,
  canAdvance,
  topics,
  topicCount,
  dailyGoalMinutes,
  learningObjectives,
  checkpointQuestions,
  onComplete,
  onBack,
  nextDay,
  onStartNextDay,
  onCheckpointAsk,
  fullScreenOverlay,
  markAllObjectivesComplete = false,
  notesValue,
  onNotesChange,
  completedObjectiveIndexes,
  onObjectivesChange,
}: SyllabusDayLayoutProps) {
  const [localAssessment, setLocalAssessment] = useState<Record<string, boolean>>({});
  const [localNotes, setLocalNotes] = useState("");
  const [showMasteryCheck, setShowMasteryCheck] = useState(false);
  const selfAssessment = completedObjectiveIndexes !== undefined
    ? Object.fromEntries(completedObjectiveIndexes.map((index) => [`obj-${index}`, true]))
    : localAssessment;
  const notes = notesValue ?? localNotes;
  const checkedCount = Object.values(selfAssessment).filter(Boolean).length;
  const requiredObjectives = Math.ceil(learningObjectives.length * 0.7);
  const masteryThresholdMet = learningObjectives.length === 0 || checkedCount >= requiredObjectives;

  const toggleObjective = (index: number) => {
    const key = `obj-${index}`;
    const next = { ...selfAssessment, [key]: !selfAssessment[key] };
    setLocalAssessment(next);
    onObjectivesChange?.(
      Object.entries(next)
        .filter(([entry, checked]) => entry.startsWith("obj-") && checked)
        .map(([entry]) => Number(entry.slice(4)))
        .sort((left, right) => left - right),
    );
    setShowMasteryCheck(false);
  };

  useEffect(() => {
    if (markAllObjectivesComplete) {
      const indexes = learningObjectives.map((_, index) => index);
      setLocalAssessment(Object.fromEntries(indexes.map((index) => [`obj-${index}`, true])));
      onObjectivesChange?.(indexes);
    }
  }, [markAllObjectivesComplete, learningObjectives, onObjectivesChange]);

  const complete = () => {
    const score = learningObjectives.length > 0
      ? (checkedCount / learningObjectives.length) * 100
      : 100;
    onComplete(Math.round(score));
  };

  if (fullScreenOverlay) return <>{fullScreenOverlay}</>;

  if (!canAdvance && !isCompleted) {
    return (
      <div className="syllabus-glass-page min-h-screen flex items-center justify-center p-4">
        <div className="glass-card max-w-md text-center rounded-2xl">
          <CardContent className="pt-6 pb-6">
            <span className="stream-glass-icon mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full text-muted-foreground">
              <Lock className="h-8 w-8" />
            </span>
            <h2 className="text-xl font-bold mb-2">Day Locked</h2>
            <p className="text-muted-foreground mb-4">
              Complete the previous day with at least 70% mastery to unlock this day.
            </p>
            <Button onClick={onBack}>Go Back</Button>
          </CardContent>
        </div>
      </div>
    );
  }

  return (
    <div className="syllabus-glass-page min-h-screen">
      <SyllabusTopBar
        onBack={onBack}
        center={(
          <span className={cn(
            "truncate rounded-full px-3 py-1.5 text-sm font-medium shadow-[inset_0_1px_0_hsl(0_0%_100%/0.3)]",
            subjectClassName ?? `subject-${subjectName.toLowerCase().replace(/\s+/g, "-")}`,
          )}>
            {subjectIcon} Day {day} of {totalDays}
          </span>
        )}
        right={isCompleted ? (
          <span className="flex items-center gap-1 text-xs font-medium text-accent">
            <CheckCircle className="w-4 h-4" /> Completed
          </span>
        ) : undefined}
      />

      <main className="max-w-4xl mx-auto px-4 py-8 space-y-6">
        <section className="glass-card rounded-2xl border-primary/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-3">
              <span className="stream-glass-icon flex h-10 w-10 items-center justify-center rounded-full text-primary">
                <BookOpen className="w-5 h-5" />
              </span>
              <div>
                <h2 className="text-xl">Day {day} Learning Plan</h2>
                <p className="text-sm text-muted-foreground font-normal">
                  {topicCount > 0 ? `${topicCount} topic(s) to cover` : "Review and practice day"}
                  {dailyGoalMinutes ? ` · ${dailyGoalMinutes} min target` : ""}
                </p>
              </div>
            </CardTitle>
          </CardHeader>
          <CardContent>{topics}</CardContent>
        </section>

        <section className="glass-card rounded-2xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Target className="w-5 h-5 text-primary" />
              Learning Objectives
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2.5">
              {learningObjectives.map((objective, index) => (
                <label key={index} className={cn(
                  "glass-chip flex cursor-pointer items-start gap-3 rounded-xl px-3 py-2.5 transition-colors",
                  selfAssessment[`obj-${index}`]
                    ? "border-accent/50"
                    : "hover:border-primary/50",
                )}>
                  <input
                    type="checkbox"
                    checked={Boolean(selfAssessment[`obj-${index}`])}
                    onChange={() => toggleObjective(index)}
                    className="mt-1 rounded border-border"
                  />
                  <span className={cn(
                    "text-sm transition-colors",
                    selfAssessment[`obj-${index}`]
                      ? "text-accent line-through"
                      : "text-foreground group-hover:text-primary",
                  )}>
                    <QuestionMath inline content={objective} />
                  </span>
                </label>
              ))}
            </div>

            <div className="mt-4">
              <Progress
                value={learningObjectives.length > 0 ? (checkedCount / learningObjectives.length) * 100 : 0}
                className="h-2"
              />
              <p className="text-xs text-muted-foreground mt-2 text-center">
                {checkedCount} of {learningObjectives.length} objectives checked · {requiredObjectives} needed to complete this day
              </p>
            </div>
          </CardContent>
        </section>

        <section className="glass-card rounded-2xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <MessageCircle className="w-5 h-5 text-primary" />
              Self-Check Questions
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {checkpointQuestions.map((question, index) => (
              <div key={index} className="glass-chip p-4 rounded-xl">
                <p className="text-sm font-medium mb-2">
                  <QuestionMath inline content={question} />
                </p>
                {onCheckpointAsk ? (
                  <button
                    type="button"
                    onClick={() => onCheckpointAsk(index)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-primary transition-colors hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 rounded"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    Ask the AI tutor about this
                  </button>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Start learning a topic above to get help with this question.
                  </p>
                )}
              </div>
            ))}
          </CardContent>
        </section>

        <section className="glass-card rounded-2xl">
          <CardHeader>
            <CardTitle className="text-lg">Your Notes</CardTitle>
          </CardHeader>
          <CardContent>
            {notesValue !== undefined && (
              <p className="text-xs text-muted-foreground mb-2">Saved automatically to this study session.</p>
            )}
            <Textarea
              value={notes}
              onChange={(event) => {
                const value = event.target.value;
                if (onNotesChange) onNotesChange(value);
                else setLocalNotes(value);
              }}
              maxLength={5000}
              placeholder="Write your notes, key insights, or questions here..."
              className="min-h-[120px]"
            />
          </CardContent>
        </section>

        {!isCompleted && (
          <div className="sticky bottom-20 z-10">
            <div className="glass-card rounded-2xl p-2">
              <Button
                onClick={() => masteryThresholdMet ? complete() : setShowMasteryCheck(true)}
                disabled={learningObjectives.length > 0 && checkedCount === 0}
                className="w-full py-6 text-lg gap-2 bg-gradient-to-r from-primary to-accent hover:opacity-90"
              >
                <CheckCircle className="w-5 h-5" />
                Complete Day {day}
              </Button>
            </div>
            {showMasteryCheck && !masteryThresholdMet && (
              <p className="text-center text-sm text-destructive mt-2">
                Mark at least {requiredObjectives} of {learningObjectives.length} objectives ({Math.round((requiredObjectives / Math.max(1, learningObjectives.length)) * 100)}%) to complete this day.
              </p>
            )}
          </div>
        )}

        {isCompleted && (
          <div className="space-y-4 py-4 text-center">
            <div className="glass-chip inline-flex items-center gap-2 px-4 py-2 rounded-full border-accent/50 text-accent">
              <CheckCircle className="w-5 h-5" />
              <span className="font-medium">Day Completed — {masteryScore ?? 100}% Mastery</span>
            </div>
            {nextDay && onStartNextDay ? (
              <div>
                <Button
                  onClick={onStartNextDay}
                  className="gap-2 bg-gradient-to-r from-primary to-accent hover:opacity-90"
                >
                  Start Day {nextDay}
                  <ArrowRight className="w-4 h-4" />
                </Button>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                You have finished the final day of this plan.
              </p>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

export default SyllabusDayLayout;
