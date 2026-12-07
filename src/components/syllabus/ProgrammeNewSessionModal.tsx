import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { AlertCircle, CalendarDays, Check, Clock, Plus, X } from "lucide-react";
import type { SyllabusSubjectChoice } from "@/components/syllabus/ProgrammeSyllabusSetup";

interface ProgrammeNewSessionModalProps<T extends string> {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string, subjects: T[], startDate: string, dailyGoalMinutes: number) => boolean | void;
  fixedSubjects?: SyllabusSubjectChoice<T>[];
  /** Every subject that can be selected. Selections survive filtering. */
  selectableSubjects: SyllabusSubjectChoice<T>[];
  /** Subjects currently visible in the grid (for example the chosen stream). */
  visibleSubjects?: SyllabusSubjectChoice<T>[];
  defaultSelectedSubjects?: T[];
  /** Optional programme-specific filter UI rendered above the subject grid. */
  headerSlot?: ReactNode;
  minimumSelections: number;
  maximumSelections: number;
  defaultGoalMinutes?: number;
  /** Prefilled session name so the common path needs no typing. */
  defaultName?: string;
  subjectLabel?: string;
}

function todayLocalDate() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Shared JUPEB/JAMB new-session modal with programme-specific selection rules. */
export function ProgrammeNewSessionModal<T extends string>({
  open,
  onClose,
  onCreate,
  fixedSubjects = [],
  selectableSubjects,
  visibleSubjects,
  defaultSelectedSubjects,
  headerSlot,
  minimumSelections,
  maximumSelections,
  defaultGoalMinutes = 30,
  defaultName = "",
  subjectLabel,
}: ProgrammeNewSessionModalProps<T>) {
  const initialSelected = useMemo(
    () => (defaultSelectedSubjects ?? [])
      .filter((subject) => selectableSubjects.some((item) => item.id === subject))
      .slice(0, maximumSelections),
    [defaultSelectedSubjects, selectableSubjects, maximumSelections],
  );
  const [name, setName] = useState(defaultName);
  const [selected, setSelected] = useState<T[]>(initialSelected);
  const [startDate, setStartDate] = useState(todayLocalDate());
  const [dailyGoal, setDailyGoal] = useState(defaultGoalMinutes);
  const [selectionError, setSelectionError] = useState("");
  const [formError, setFormError] = useState("");
  const wasOpen = useRef(false);

  useEffect(() => {
    // Reset only on the open transition. Catalogue or preference updates while
    // the modal is open must not wipe the subjects the student just picked.
    if (open && !wasOpen.current) {
      setName(defaultName);
      setSelected(initialSelected);
      setSelectionError("");
      setFormError("");
    }
    wasOpen.current = open;
  }, [open, initialSelected, defaultName]);

  if (!open) return null;

  const visible = visibleSubjects ?? selectableSubjects;
  const selectionFull = selected.length >= maximumSelections;

  const handleToggle = (subject: T) => {
    setSelectionError("");
    setFormError("");
    if (selected.includes(subject)) {
      setSelected((previous) => previous.filter((item) => item !== subject));
      return;
    }
    if (selected.length >= maximumSelections) {
      setSelectionError(`You have already selected ${maximumSelections}. Remove one to swap it.`);
      return;
    }
    setSelected((previous) => previous.includes(subject) ? previous : [...previous, subject]);
  };

  const handleCreate = () => {
    setSelectionError("");
    if (!name.trim()) {
      setFormError("Please enter a session name");
      return;
    }
    if (selected.length < minimumSelections || selected.length > maximumSelections) {
      setFormError(
        minimumSelections === maximumSelections
          ? `Please select exactly ${minimumSelections} subjects`
          : `Please select between ${minimumSelections} and ${maximumSelections} subjects`,
      );
      return;
    }
    if (!startDate || !Number.isFinite(Date.parse(startDate))) {
      setFormError("Please choose a valid start date");
      return;
    }
    if (!Number.isInteger(dailyGoal) || dailyGoal < 5 || dailyGoal > 480) {
      setFormError("Daily study goal must be between 5 and 480 minutes");
      return;
    }
    setFormError("");
    const created = onCreate(name.trim(), [...fixedSubjects.map((subject) => subject.id), ...selected], startDate, dailyGoal);
    if (created === false) return;
    setName(defaultName);
    setSelected([]);
    setStartDate(todayLocalDate());
    setDailyGoal(defaultGoalMinutes);
  };

  const allSelected = [...fixedSubjects, ...selectableSubjects.filter((subject) => selected.includes(subject.id))];
  const selectedChoices = selectableSubjects.filter((subject) => selected.includes(subject.id));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="glass-card relative z-50 w-full max-w-md rounded-2xl overflow-hidden">
        <div className="flex items-center justify-between p-5 border-b border-border/60">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <Plus className="w-5 h-5 text-primary" />
            New Study Session
          </h2>
          <button type="button" onClick={onClose} aria-label="Close new study session" className="text-muted-foreground hover:text-foreground p-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="max-h-[calc(100vh-10rem)] overflow-y-auto p-5 space-y-5">
          {headerSlot && <div>{headerSlot}</div>}

          <div className="space-y-2">
            <Label htmlFor="session-name">Session Name</Label>
            <Input
              id="session-name"
              value={name}
              onChange={(event) => { setFormError(""); setName(event.target.value); }}
              placeholder="e.g. Physics Deep Dive"
              className="w-full"
              maxLength={64}
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label>{subjectLabel ?? `Subjects (select ${minimumSelections} or ${maximumSelections})`}</Label>
              <span
                className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
                  selectionFull ? "bg-primary/15 text-primary" : "text-muted-foreground",
                )}
              >
                {selected.length}/{maximumSelections}
              </span>
            </div>

            {selectedChoices.length > 0 && (
              <div className="flex flex-wrap gap-1.5" aria-label="Selected subjects">
                {selectedChoices.map((subject) => (
                  <button
                    key={subject.id}
                    type="button"
                    onClick={() => handleToggle(subject.id)}
                    className="glass-chip inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors hover:border-destructive/50 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                    aria-label={`Remove ${subject.name}`}
                  >
                    <span aria-hidden="true">{subject.icon}</span>
                    <span className="max-w-[8rem] truncate">{subject.name}</span>
                    <X className="h-3 w-3 shrink-0" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}

            {selectionFull && (
              <p className="text-xs text-muted-foreground">
                Selection complete. Remove a subject above to swap it.
              </p>
            )}

            {selectionError && (
              <p role="alert" className="text-sm text-destructive">{selectionError}</p>
            )}

            <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
              {fixedSubjects.map((subject) => (
                <div
                  key={subject.id}
                  className="glass-chip p-3 rounded-xl border-primary bg-primary/10 text-left flex items-center gap-2"
                >
                  <span
                    aria-hidden="true"
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-primary bg-primary text-primary-foreground"
                  >
                    <Check className="h-3 w-3" />
                  </span>
                  <span className="shrink-0 text-lg">{subject.icon}</span>
                  <span className="min-w-0 break-words text-sm font-medium">{subject.name}</span>
                </div>
              ))}
              {visible.map((subject) => {
                const isSelected = selected.includes(subject.id);
                return (
                  <button
                    key={subject.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => handleToggle(subject.id)}
                    className={cn(
                      "glass-chip p-3 rounded-xl transition-all text-left flex items-center gap-2",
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
                    <span className="shrink-0 text-lg">{subject.icon}</span>
                    <span className="min-w-0 break-words text-sm font-medium">{subject.name}</span>
                  </button>
                );
              })}
            </div>

            {visible.length === 0 && (
              <p className="glass-chip rounded-lg p-3 text-sm text-muted-foreground">
                No subjects in this stream are available right now. Switch stream or retry the catalogue.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="start-date">Start Date</Label>
            <div className="relative">
              <CalendarDays className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <input
                id="start-date"
                type="date"
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
                className="w-full h-10 pl-10 rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="daily-goal">Daily Study Goal (minutes)</Label>
            <div className="relative">
              <Clock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                id="daily-goal"
                type="number"
                min={5}
                max={480}
                value={dailyGoal}
                onChange={(event) => setDailyGoal(Number(event.target.value))}
                className="pl-10"
              />
            </div>
          </div>

          <div className="glass-chip rounded-xl p-3 text-sm text-center text-muted-foreground">
            {allSelected.length > 0 ? (
              <span>
                Studying <strong className="text-foreground">{allSelected.map((subject) => subject.name).join(" & ")}</strong>
                {" "}over <strong className="text-foreground">30 days</strong>
                {dailyGoal > 0 && <> — <strong className="text-foreground">{dailyGoal} min/day</strong></>}
              </span>
            ) : (
              <span>Select subjects to begin</span>
            )}
          </div>

          {formError && (
            <div role="alert" className="flex items-center gap-2 text-sm text-destructive bg-destructive/10 p-3 rounded-lg">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {formError}
            </div>
          )}

          <div className="flex gap-3">
            <Button variant="outline" onClick={onClose} className="flex-1">
              Cancel
            </Button>
            <Button onClick={handleCreate} className="flex-1 gap-2 bg-gradient-to-r from-primary to-accent hover:opacity-90">
              <Plus className="w-4 h-4" />
              Create Session
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ProgrammeNewSessionModal;
