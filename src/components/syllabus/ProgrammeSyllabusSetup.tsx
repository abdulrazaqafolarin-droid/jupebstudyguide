import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  GraduationCap,
  Info,
  X,
} from "lucide-react";

export interface SyllabusSubjectChoice<T extends string = string> {
  id: T;
  name: string;
  icon: string;
}

interface ProgrammeSyllabusSetupProps<T extends string> {
  title: string;
  description?: string;
  requiredSubjects: SyllabusSubjectChoice<T>[];
  /** Every subject that can be selected. Selections survive filtering. */
  optionalSubjects: SyllabusSubjectChoice<T>[];
  /** Subjects currently visible in the picker (for example the chosen stream). */
  visibleOptionalSubjects?: SyllabusSubjectChoice<T>[];
  initialOptionalSubjects?: T[];
  minimumOptionalSelections?: number;
  maximumOptionalSelections?: number;
  howItWorksItems?: string[];
  optionalSubjectsHeading?: string;
  notice?: React.ReactNode;
  /** Short plan facts shown in the summary, e.g. "Starts today". */
  startLabel?: string;
  dailyGoalMinutes?: number;
  onSelectionChange?: (subjects: T[]) => void;
  onStart: (subjects: T[]) => void;
  onCancel: () => void;
}

/**
 * Shared JUPEB/JAMB setup surface. Programme rules and syllabus subject data
 * are inputs; measurements, typography, copy hierarchy and interactions stay
 * shared so the two workspaces cannot drift visually.
 *
 * The picker is a decision screen, so the subject selection comes first and
 * the explanatory copy is available but collapsed. Selections are held in the
 * full optional catalogue: changing the stream filter never clears work.
 */
export function ProgrammeSyllabusSetup<T extends string>({
  title,
  description = "Master the entire syllabus with our AI-guided learning program",
  requiredSubjects,
  optionalSubjects,
  visibleOptionalSubjects,
  initialOptionalSubjects = [],
  minimumOptionalSelections = 0,
  maximumOptionalSelections = optionalSubjects.length,
  howItWorksItems = [
    "Your selected syllabus topics are arranged into daily lessons.",
    "Each day has specific learning objectives.",
    "Show your understanding before advancing.",
    "The AI tutor can help explain difficult concepts.",
  ],
  optionalSubjectsHeading,
  notice,
  startLabel,
  dailyGoalMinutes,
  onSelectionChange,
  onStart,
  onCancel,
}: ProgrammeSyllabusSetupProps<T>) {
  const validInitial = initialOptionalSubjects.filter((subject) =>
    optionalSubjects.some((item) => item.id === subject),
  );
  const [selected, setSelected] = useState<T[]>(validInitial.slice(0, maximumOptionalSelections));
  const [selectionError, setSelectionError] = useState("");
  const [formError, setFormError] = useState("");

  const visibleSubjects = visibleOptionalSubjects ?? optionalSubjects;
  const selectionFull = maximumOptionalSelections > 0 && selected.length >= maximumOptionalSelections;

  const updateSelection = (next: T[]) => {
    setSelected(next);
    onSelectionChange?.(next);
  };

  const toggleSubject = (subject: T) => {
    setSelectionError("");
    setFormError("");
    if (selected.includes(subject)) {
      updateSelection(selected.filter((item) => item !== subject));
      return;
    }
    if (selected.length >= maximumOptionalSelections) {
      setSelectionError(`You have already selected ${maximumOptionalSelections}. Remove one to swap it.`);
      return;
    }
    updateSelection([...selected, subject]);
  };

  const handleStart = () => {
    setSelectionError("");
    if (selected.length < minimumOptionalSelections || selected.length > maximumOptionalSelections) {
      setFormError(
        minimumOptionalSelections === maximumOptionalSelections
          ? `Select exactly ${minimumOptionalSelections} optional subjects to continue.`
          : `Select between ${minimumOptionalSelections} and ${maximumOptionalSelections} optional subjects to continue.`,
      );
      return;
    }
    setFormError("");
    onStart([...requiredSubjects.map((subject) => subject.id), ...selected]);
  };

  const totalSelected = requiredSubjects.length + selected.length;
  const selectedChoices = selected
    .map((id) => optionalSubjects.find((subject) => subject.id === id))
    .filter((subject): subject is SyllabusSubjectChoice<T> => Boolean(subject));

  return (
    <section className="glass-card max-w-lg mx-auto rounded-2xl">
      <div className="p-6 pb-4 text-center">
        <div className="stream-glass-icon mx-auto w-16 h-16 rounded-full flex items-center justify-center mb-4 text-primary">
          <GraduationCap className="w-8 h-8" />
        </div>
        <h2 className="text-2xl font-bold">{title}</h2>
        <p className="text-sm text-muted-foreground mt-1.5">{description}</p>
      </div>

      <div className="px-6 pb-6 space-y-5">
        {notice && (
          <div className="glass-chip flex gap-3 rounded-xl p-4 text-sm text-muted-foreground">
            <Info className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <div>{notice}</div>
          </div>
        )}

        {requiredSubjects.length > 0 && (
          <div className="space-y-3">
            <h4 className="text-sm font-medium text-muted-foreground flex items-center gap-2">
              <BookOpen className="w-4 h-4" />
              Core Subjects (Required)
            </h4>
            <div className={cn("grid gap-3", requiredSubjects.length > 1 && "grid-cols-2")}>
              {requiredSubjects.map((subject) => (
                <div
                  key={subject.id}
                  className={cn(
                    "glass-chip p-4 rounded-xl border-primary/50 bg-primary/10",
                    "flex items-center gap-3",
                  )}
                >
                  <span className="shrink-0 text-2xl">{subject.icon}</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium leading-snug break-words">{subject.name}</p>
                    <p className="text-xs text-muted-foreground">Included automatically</p>
                  </div>
                  <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                </div>
              ))}
            </div>
          </div>
        )}

        {optionalSubjects.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h4 className="min-w-0 text-sm font-medium leading-snug text-muted-foreground flex items-center gap-2">
                <Calendar className="w-4 h-4" />
                {optionalSubjectsHeading ?? (
                  minimumOptionalSelections === maximumOptionalSelections && minimumOptionalSelections > 0
                    ? `Choose exactly ${minimumOptionalSelections} additional subjects`
                    : "Elective Subjects (Select if applicable)"
                )}
              </h4>
              <span
                className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
                  selectionFull ? "bg-primary/15 text-primary" : "text-muted-foreground",
                )}
              >
                {selected.length}/{maximumOptionalSelections}
              </span>
            </div>

            {selectedChoices.length > 0 && (
              <div className="flex flex-wrap gap-2" aria-label="Selected subjects">
                {selectedChoices.map((subject) => (
                  <button
                    key={subject.id}
                    type="button"
                    onClick={() => toggleSubject(subject.id)}
                    className="glass-chip inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors hover:border-destructive/50 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                    aria-label={`Remove ${subject.name}`}
                  >
                    <span aria-hidden="true">{subject.icon}</span>
                    <span className="max-w-[10rem] truncate">{subject.name}</span>
                    <X className="h-3 w-3 shrink-0" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}

            {selectionFull && (
              <p className="text-xs text-muted-foreground">
                Selection complete. Tap a selected subject to remove it, then pick another.
              </p>
            )}

            {selectionError && (
              <p role="alert" className="text-sm text-destructive">{selectionError}</p>
            )}

            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
              {visibleSubjects.map((subject) => {
                const isSelected = selected.includes(subject.id);
                return (
                  <button
                    key={subject.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => toggleSubject(subject.id)}
                    className={cn(
                      "glass-chip p-4 rounded-xl transition-all text-left",
                      "flex items-center gap-3",
                      isSelected
                        ? "border-primary bg-primary/15 shadow-[0_0_0_1px_hsl(var(--primary)/0.4)]"
                        : "hover:border-primary/50",
                      !isSelected && selectionFull && "opacity-70",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border",
                        isSelected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-primary/60",
                      )}
                    >
                      {isSelected && <Check className="h-3 w-3" />}
                    </span>
                    <span className="shrink-0 text-2xl">{subject.icon}</span>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium leading-snug break-words">{subject.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {isSelected ? "Selected" : selectionFull ? "Swap for a selected subject" : "Tap to select"}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {visibleSubjects.length === 0 && (
              <p className="glass-chip rounded-xl p-3 text-sm text-muted-foreground">
                No subjects in this stream are available right now. Switch stream or retry the catalogue.
              </p>
            )}
          </div>
        )}

        {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}

        <div className="glass-chip rounded-xl p-4 text-center">
          <p className="text-sm">
            You will study <span className="font-bold text-primary">{totalSelected} {totalSelected === 1 ? "subject" : "subjects"}</span> over{" "}
            <span className="font-bold text-primary">30 days</span>
          </p>
          {(startLabel || dailyGoalMinutes) && (
            <p className="mt-1 text-xs text-muted-foreground">
              {[startLabel, dailyGoalMinutes ? `${dailyGoalMinutes} min per day` : null]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
        </div>

        <div className="flex gap-3">
          <Button variant="outline" onClick={onCancel} className="flex-1">
            Cancel
          </Button>
          <Button onClick={handleStart} className="flex-1 gap-2 bg-gradient-to-r from-primary to-accent hover:opacity-90">
            Start Learning
            <ChevronRight className="w-4 h-4" />
          </Button>
        </div>

        <details className="group glass-chip rounded-xl">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl p-4 text-sm font-medium [&::-webkit-details-marker]:hidden">
            <Info className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            How it works
            <ChevronDown
              className="ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <ul className="space-y-1 px-4 pb-4 text-sm text-muted-foreground">
            {howItWorksItems.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <span className="text-primary" aria-hidden="true">•</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </details>
      </div>
    </section>
  );
}

export default ProgrammeSyllabusSetup;
