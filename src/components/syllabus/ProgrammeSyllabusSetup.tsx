import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { BookOpen, Calendar, ChevronRight, GraduationCap, Info } from "lucide-react";

export interface SyllabusSubjectChoice<T extends string = string> {
  id: T;
  name: string;
  icon: string;
}

interface ProgrammeSyllabusSetupProps<T extends string> {
  title: string;
  description?: string;
  requiredSubjects: SyllabusSubjectChoice<T>[];
  optionalSubjects: SyllabusSubjectChoice<T>[];
  initialOptionalSubjects?: T[];
  minimumOptionalSelections?: number;
  maximumOptionalSelections?: number;
  howItWorksItems?: string[];
  optionalSubjectsHeading?: string;
  notice?: React.ReactNode;
  onStart: (subjects: T[]) => void;
  onCancel: () => void;
}

/**
 * Shared JUPEB/JAMB setup surface. Programme rules and syllabus subject data
 * are inputs; measurements, typography, copy hierarchy and interactions stay
 * shared so the two workspaces cannot drift visually.
 */
export function ProgrammeSyllabusSetup<T extends string>({
  title,
  description = "Master the entire syllabus with our AI-guided learning program",
  requiredSubjects,
  optionalSubjects,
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
  onStart,
  onCancel,
}: ProgrammeSyllabusSetupProps<T>) {
  const validInitial = initialOptionalSubjects.filter((subject) =>
    optionalSubjects.some((item) => item.id === subject),
  );
  const [selected, setSelected] = useState<T[]>(validInitial.slice(0, maximumOptionalSelections));
  const [error, setError] = useState("");

  const toggleSubject = (subject: T) => {
    setError("");
    if (selected.includes(subject)) {
      setSelected((previous) => previous.filter((item) => item !== subject));
      return;
    }
    if (selected.length >= maximumOptionalSelections) {
      setError(`Select no more than ${maximumOptionalSelections} optional subjects.`);
      return;
    }
    setSelected((previous) => previous.includes(subject) ? previous : [...previous, subject]);
  };

  const handleStart = () => {
    if (selected.length < minimumOptionalSelections || selected.length > maximumOptionalSelections) {
      setError(
        minimumOptionalSelections === maximumOptionalSelections
          ? `Select exactly ${minimumOptionalSelections} optional subjects to continue.`
          : `Select between ${minimumOptionalSelections} and ${maximumOptionalSelections} optional subjects to continue.`,
      );
      return;
    }
    onStart([...requiredSubjects.map((subject) => subject.id), ...selected]);
  };

  const totalSelected = requiredSubjects.length + selected.length;

  return (
    <section className="glass-card max-w-lg mx-auto rounded-2xl">
      <div className="p-6 text-center">
        <div className="stream-glass-icon mx-auto w-16 h-16 rounded-full flex items-center justify-center mb-4 text-primary">
          <GraduationCap className="w-8 h-8" />
        </div>
        <h2 className="text-2xl font-bold">{title}</h2>
        <p className="text-sm text-muted-foreground mt-1.5">{description}</p>
      </div>

      <div className="px-6 pb-6 space-y-6">
        {notice && (
          <div className="glass-chip flex gap-3 rounded-xl p-4 text-sm text-muted-foreground">
            <Info className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <div>{notice}</div>
          </div>
        )}

        <div className="glass-chip rounded-xl p-4 flex gap-3">
          <Info className="w-5 h-5 text-primary flex-shrink-0 mt-0.5" />
          <div className="text-sm">
            <p className="font-medium text-foreground">How it works:</p>
            <ul className="text-muted-foreground mt-1 space-y-1">
              {howItWorksItems.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="text-primary" aria-hidden="true">•</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {requiredSubjects.length > 0 && (
          <div className="space-y-3">
            <h4 className="text-sm font-medium text-muted-foreground flex items-center gap-2">
              <BookOpen className="w-4 h-4" />
              Core Subjects (Required)
            </h4>
            <div className="grid grid-cols-2 gap-3">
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
                    <p className="text-xs text-muted-foreground">Required</p>
                  </div>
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
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {selected.length}/{maximumOptionalSelections} selected
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
              {optionalSubjects.map((subject) => {
                const isSelected = selected.includes(subject.id);
                const limitReached = !isSelected && selected.length >= maximumOptionalSelections;
                return (
                  <button
                    key={subject.id}
                    type="button"
                    aria-pressed={isSelected}
                    disabled={limitReached}
                    onClick={() => toggleSubject(subject.id)}
                    className={cn(
                      "glass-chip p-4 rounded-xl transition-all text-left",
                      "flex items-center gap-3",
                      isSelected
                        ? "border-primary bg-primary/15 shadow-[0_0_0_1px_hsl(var(--primary)/0.4)]"
                        : "hover:border-primary/50",
                      limitReached && "opacity-50 cursor-not-allowed",
                    )}
                  >
                    <Checkbox checked={isSelected} className="pointer-events-none shrink-0" />
                    <span className="shrink-0 text-2xl">{subject.icon}</span>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium leading-snug break-words">{subject.name}</p>
                      <p className="text-xs text-muted-foreground">{isSelected ? "Selected" : "Tap to select"}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

        <div className="glass-chip rounded-xl p-4">
          <p className="text-sm text-center">
            You will study <span className="font-bold text-primary">{totalSelected} subjects</span> over{" "}
            <span className="font-bold text-primary">30 days</span>
          </p>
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
      </div>
    </section>
  );
}

export default ProgrammeSyllabusSetup;
