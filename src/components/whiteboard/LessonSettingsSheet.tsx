import {
  CheckCircle2,
  Gauge,
  Languages,
  SlidersHorizontal,
  Sparkles,
  Target,
  Volume2,
  VolumeX,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type {
  LessonLanguage,
  LessonGoal,
  TutorCharacter,
  WhiteboardLessonSettings,
} from "@/lib/whiteboard-tutor";

const LANGUAGES: Array<{ id: LessonLanguage; label: string }> = [
  { id: "en", label: "English" },
  { id: "yo", label: "Yoruba" },
  { id: "ig", label: "Igbo" },
  { id: "ha", label: "Hausa" },
  { id: "fr", label: "French" },
  { id: "ar", label: "Arabic" },
];

const CHARACTERS: Array<{ id: TutorCharacter; label: string; hint: string }> = [
  { id: "patient", label: "Patient", hint: "One idea at a time" },
  { id: "coach", label: "Exam coach", hint: "Marking points and traps" },
  { id: "storyteller", label: "Storyteller", hint: "Everyday analogy first" },
  { id: "examiner", label: "Examiner", hint: "Command words and marks" },
];

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

const GOALS: Array<{ id: LessonGoal; label: string; hint: string }> = [
  { id: "basics", label: "Build basics", hint: "First principles, one move at a time" },
  { id: "review", label: "Revise", hint: "Refresh the method and test recall" },
  { id: "exam", label: "Exam focus", hint: "Command words, marks and traps" },
];

interface LessonSettingsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: WhiteboardLessonSettings;
  onChange: (patch: Partial<WhiteboardLessonSettings>) => void;
  voiceMuted: boolean;
  onToggleVoice: () => void;
  narrationSpeed: number;
  onSpeedChange: (speed: number) => void;
  disabled?: boolean;
}

/**
 * Lesson delivery settings: the board's voice, language, tutor character and
 * density. Everything here is stored on the session so reopening a lesson
 * keeps the same teaching voice.
 */
export function LessonSettingsSheet({
  open,
  onOpenChange,
  settings,
  onChange,
  voiceMuted,
  onToggleVoice,
  narrationSpeed,
  onSpeedChange,
  disabled = false,
}: LessonSettingsSheetProps) {
  const language = settings.language ?? "en";
  const character = settings.character ?? "patient";
  const goal = settings.goal ?? "basics";
  const density = settings.density ?? "comfortable";
  const confidence = settings.confidence;
  const diagnostic = settings.diagnostic !== false;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <SlidersHorizontal className="h-4 w-4 text-primary" />
            Lesson settings
          </DialogTitle>
          <DialogDescription>
            Change how the tutor teaches and speaks. The board keeps the same lesson.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <section>
            <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              <Volume2 className="h-3 w-3" />
              Teaching voice
            </p>
            <button
              type="button"
              onClick={onToggleVoice}
              disabled={disabled}
              className={cn(
                "flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-colors",
                voiceMuted
                  ? "border-border/60 bg-secondary/40"
                  : "border-primary/35 bg-primary/[0.07]",
              )}
            >
              <span className="flex items-center gap-2">
                <span
                  className={cn(
                    "grid h-8 w-8 place-items-center rounded-full",
                    voiceMuted ? "bg-secondary text-muted-foreground" : "bg-primary/15 text-primary",
                  )}
                >
                  {voiceMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                </span>
                <span>
                  <span className="block text-[12px] font-semibold">
                    {voiceMuted ? "Voice is off" : "Voice is on"}
                  </span>
                  <span className="block text-[10px] text-muted-foreground">
                    Fish Audio teaching voice · server-side key
                  </span>
                </span>
              </span>
              <span
                className={cn(
                  "relative h-5 w-9 rounded-full transition-colors",
                  voiceMuted ? "bg-muted-foreground/25" : "bg-primary",
                )}
                aria-hidden="true"
              >
                <span
                  className={cn(
                    "absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-[left]",
                    voiceMuted ? "left-0.5" : "left-[18px]",
                  )}
                />
              </span>
            </button>
          </section>

          <section>
            <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              <Gauge className="h-3 w-3" />
              Narration speed
            </p>
            <div className="grid grid-cols-5 gap-1">
              {SPEEDS.map((speed) => (
                <button
                  key={speed}
                  type="button"
                  onClick={() => onSpeedChange(speed)}
                  className={cn(
                    "min-h-8 rounded-lg border text-[11px] font-semibold tabular-nums transition-colors",
                    Math.abs(narrationSpeed - speed) < 0.001
                      ? "border-primary/45 bg-primary/10 text-primary"
                      : "border-border/60 bg-background/55 text-muted-foreground hover:bg-secondary",
                  )}
                >
                  {speed}x
                </button>
              ))}
            </div>
          </section>

          <section>
            <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              <Target className="h-3 w-3" />
              Lesson goal
            </p>
            <div className="grid gap-1.5">
              {GOALS.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => onChange({ goal: entry.id })}
                  className={cn(
                    "flex items-center justify-between rounded-xl border px-3 py-2 text-left transition-colors",
                    goal === entry.id
                      ? "border-primary/45 bg-primary/[0.07]"
                      : "border-border/60 bg-background/55 hover:bg-secondary",
                  )}
                >
                  <span>
                    <span className="block text-[11.5px] font-semibold">{entry.label}</span>
                    <span className="block text-[9.5px] text-muted-foreground">{entry.hint}</span>
                  </span>
                  {goal === entry.id && (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  )}
                </button>
              ))}
            </div>
          </section>

          <section>
            <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              <Sparkles className="h-3 w-3" />
              Preparation for the next fresh lesson
            </p>
            <div className="space-y-2.5 rounded-xl border border-border/60 bg-background/45 p-2.5">
              <div>
                <p className="mb-1 text-[10.5px] font-semibold text-foreground/85">Confidence</p>
                <div className="flex flex-wrap gap-1" role="group" aria-label="Confidence before the lesson">
                  {([
                    { id: "new", label: "New to it" },
                    { id: "shaky", label: "A bit shaky" },
                    { id: "confident", label: "Confident" },
                  ] as const).map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => onChange({ confidence: entry.id })}
                      disabled={disabled}
                      aria-pressed={confidence === entry.id}
                      className={cn(
                        "min-h-8 rounded-full border px-2.5 text-[11px] font-semibold transition-colors",
                        confidence === entry.id
                          ? "border-primary/45 bg-primary/10 text-primary"
                          : "border-border/60 bg-background/55 text-muted-foreground hover:bg-secondary",
                      )}
                    >
                      {entry.label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="block">
                <span className="mb-1 block text-[10.5px] font-semibold text-foreground/85">
                  What you already know (optional)
                </span>
                <input
                  type="text"
                  value={settings.priorKnowledge ?? ""}
                  maxLength={160}
                  disabled={disabled}
                  onChange={(event) => onChange({ priorKnowledge: event.target.value.slice(0, 160) })}
                  placeholder="The tutor verifies this, never assumes it"
                  aria-label="Prior knowledge for this lesson"
                  className="h-9 w-full rounded-xl border border-border/60 bg-background/70 px-2.5 text-[11.5px] outline-none placeholder:text-muted-foreground/60 focus:border-primary/45 disabled:opacity-60"
                />
              </label>
              <button
                type="button"
                onClick={() => onChange({ diagnostic: !diagnostic })}
                disabled={disabled}
                aria-pressed={diagnostic}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors disabled:opacity-60",
                  diagnostic ? "border-primary/35 bg-primary/[0.06]" : "border-border/60 bg-background/55",
                )}
              >
                <span>
                  <span className="block text-[11px] font-semibold">Opening diagnostic check</span>
                  <span className="block text-[9.5px] text-muted-foreground">
                    Verify shaky assumptions with a fresh check before leaning on them
                  </span>
                </span>
                <span
                  className={cn(
                    "relative h-5 w-9 shrink-0 rounded-full transition-colors",
                    diagnostic ? "bg-primary" : "bg-muted-foreground/25",
                  )}
                  aria-hidden="true"
                >
                  <span
                    className={cn(
                      "absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-[left]",
                      diagnostic ? "left-[18px]" : "left-0.5",
                    )}
                  />
                </span>
              </button>
            </div>
          </section>

          <section>
            <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              <Languages className="h-3 w-3" />
              Lesson language
            </p>
            <div className="flex flex-wrap gap-1">
              {LANGUAGES.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => onChange({ language: entry.id })}
                  className={cn(
                    "min-h-8 rounded-full border px-2.5 text-[11px] font-semibold transition-colors",
                    language === entry.id
                      ? "border-primary/45 bg-primary/10 text-primary"
                      : "border-border/60 bg-background/55 text-muted-foreground hover:bg-secondary",
                  )}
                >
                  {entry.label}
                </button>
              ))}
            </div>
          </section>

          <section>
            <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              <Sparkles className="h-3 w-3" />
              Tutor character
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {CHARACTERS.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => onChange({ character: entry.id })}
                  className={cn(
                    "rounded-xl border px-2.5 py-2 text-left transition-colors",
                    character === entry.id
                      ? "border-primary/45 bg-primary/[0.07]"
                      : "border-border/60 bg-background/55 hover:bg-secondary",
                  )}
                >
                  <span className="block text-[11px] font-semibold">{entry.label}</span>
                  <span className="block text-[9.5px] leading-tight text-muted-foreground">
                    {entry.hint}
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section>
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Board density
            </p>
            <div className="flex gap-1">
              {(["comfortable", "compact"] as const).map((entry) => (
                <button
                  key={entry}
                  type="button"
                  onClick={() => onChange({ density: entry })}
                  className={cn(
                    "min-h-8 flex-1 rounded-lg border text-[11px] font-semibold capitalize transition-colors",
                    density === entry
                      ? "border-primary/45 bg-primary/10 text-primary"
                      : "border-border/60 bg-background/55 text-muted-foreground hover:bg-secondary",
                  )}
                >
                  {entry}
                </button>
              ))}
            </div>
          </section>

          <p className="text-[10px] leading-relaxed text-muted-foreground">
            Voice keys stay on the server. Turning voice off stops narration immediately; the
            board keeps teaching.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
