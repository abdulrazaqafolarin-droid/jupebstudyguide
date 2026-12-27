import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, CSSProperties } from "react";
import type { LucideIcon } from "lucide-react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Atom,
  BookOpen,
  Camera,
  ChartNoAxesCombined,
  CheckCircle2,
  ChevronRight,
  Cuboid,
  Dna,
  FilePlus2,
  FileText,
  FlaskConical,
  ImagePlus,
  Landmark,
  ListTree,
  Loader2,
  MonitorPlay,
  MousePointerClick,
  PenLine,
  PencilRuler,
  Play,
  Sigma,
  Sparkles,
  StickyNote,
  Table2,
  Workflow,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion, type Variants } from "framer-motion";
import {
  entryStarters,
  findSubjectGuide,
  formatSessionDate,
  guidedLessonPrompt,
  subjectGuides,
  type LessonConfidence,
  type TutorMode,
  type WhiteboardProgram,
  type WhiteboardSession,
} from "@/lib/whiteboard-tutor";
import {
  BOARD_TOOL_CATALOG,
  toolPrompt,
  type BoardToolId,
} from "@/lib/board-tools";
import type { Attachment } from "@/hooks/useAttachment";
import {
  MAX_SUBJECT_FOCUS_TOPICS,
  MAX_SUBJECT_FOCUS_YEARS,
  buildSubjectFocusPrompt,
  normalizeSubjectFocus,
  subjectSyllabusFor,
  type WhiteboardSubjectFocus,
} from "@/lib/whiteboard-subject-focus";
import { cn } from "@/lib/utils";
import { TutorOrb } from "./TutorOrb";

const SUBJECT_ICONS: Record<string, LucideIcon> = {
  physics: Atom,
  chemistry: FlaskConical,
  biology: Dna,
  mathematics: Sigma,
  english: BookOpen,
  government: Landmark,
};

const SUBJECT_HSL: Record<string, string> = {
  physics: "var(--physics)",
  chemistry: "var(--chemistry)",
  biology: "var(--biology)",
  mathematics: "var(--math)",
  english: "var(--primary)",
  government: "var(--accent)",
};

function subjectHsl(id: string): string {
  return SUBJECT_HSL[id] ?? "var(--primary)";
}

const TOOL_ICONS: Record<BoardToolId, LucideIcon> = {
  diagram: Workflow,
  graph: ChartNoAxesCombined,
  geometry3d: Cuboid,
  table: Table2,
  chemistry: FlaskConical,
  interactive: MousePointerClick,
  timeline: ListTree,
  annotate: PencilRuler,
  checkpoint: CheckCircle2,
};

interface BoardLauncherProps {
  program: WhiteboardProgram;
  sessions: WhiteboardSession[];
  sessionsReady: boolean;
  disabled?: boolean;
  value: string;
  onChange: (value: string) => void;
  attachment: Attachment | null;
  processing: boolean;
  onPickFile: (file: File) => void;
  onClearAttachment: () => void;
  /** Send the typed/attached question with the chosen subject context. */
  onAsk: (subject: string | null, focus?: WhiteboardSubjectFocus | null) => void;
  /** Start immediately with a guided prompt or a starter. */
  onStart: (subject: string | null, prompt: string, focus?: WhiteboardSubjectFocus | null) => void;
  onOpenSession: (session: WhiteboardSession) => void;
  onOpenHistory: () => void;
  mode: TutorMode;
  onModeChange: (mode: TutorMode) => void;
  /** Optional lesson setup: confidence, prior knowledge and opening check. */
  confidence?: LessonConfidence;
  onConfidenceChange?: (confidence: LessonConfidence) => void;
  priorKnowledge?: string;
  onPriorKnowledgeChange?: (value: string) => void;
  diagnostic?: boolean;
  onDiagnosticChange?: (value: boolean) => void;
}

const CONFIDENCE_OPTIONS: Array<{ id: LessonConfidence; label: string; hint: string }> = [
  { id: "new", label: "New to it", hint: "Start from first principles" },
  { id: "shaky", label: "A bit shaky", hint: "Add a quick prerequisite check" },
  { id: "confident", label: "Confident", hint: "Move faster and test with an exam twist" },
];

/**
 * The board's home. It reads as a place rather than a menu: a chalkboard hero,
 * one ask box that actually sends, the lessons a student can resume, and
 * subject shelves whose prompts are written per subject. Everything that looks
 * tappable does something real.
 */
export function BoardLauncher({
  program,
  sessions,
  sessionsReady,
  disabled = false,
  value,
  onChange,
  attachment,
  processing,
  onPickFile,
  onClearAttachment,
  onAsk,
  onStart,
  onOpenSession,
  onOpenHistory,
  mode,
  onModeChange,
  confidence,
  onConfidenceChange,
  priorKnowledge = "",
  onPriorKnowledgeChange,
  diagnostic = true,
  onDiagnosticChange,
}: BoardLauncherProps) {
  const reduceMotion = useReducedMotion();
  const guides = subjectGuides(program);
  const [subject, setSubject] = useState<string | null>(null);
  const [exploreId, setExploreId] = useState<string | null>(null);
  const [selectedTopics, setSelectedTopics] = useState<string[]>([]);
  const [selectedYears, setSelectedYears] = useState<number[]>([]);
  const activeGuide = findSubjectGuide(program, subject);
  const selectedLabel = activeGuide?.label ?? null;
  const exploreGuide = exploreId ? findSubjectGuide(program, exploreId) : null;
  const exploredSyllabus = exploreGuide ? subjectSyllabusFor(program, exploreGuide.id) : null;
  const exploreFocus = normalizeSubjectFocus(selectedTopics, selectedYears);
  const startsWithExploreFocus =
    Boolean(exploreGuide) && activeGuide?.id === exploreGuide?.id;
  const currentFocus: WhiteboardSubjectFocus | null =
    startsWithExploreFocus &&
    (exploreFocus.syllabusTopics.length > 0 || exploreFocus.pastQuestionYears.length > 0)
      ? exploreFocus
      : null;
  const starters = entryStarters(program, subject);
  const primaryGuide = activeGuide ?? guides[0] ?? null;
  const recents = sessions.slice(0, 3);

  useEffect(() => {
    setExploreId(null);
    setSubject(null);
    setSelectedTopics([]);
    setSelectedYears([]);
  }, [program]);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const askRef = useRef<HTMLElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = "0px";
    node.style.height = `${Math.min(node.scrollHeight, 120)}px`;
  }, [value]);

  const canSend = !disabled && !processing && (value.trim().length > 0 || Boolean(attachment));

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) onPickFile(file);
  };

  const chooseSubjectContext = (next: string | null) => {
    setSubject(next);
    if (!next || exploreGuide?.label !== next) {
      setExploreId(null);
      setSelectedTopics([]);
      setSelectedYears([]);
    }
  };

  const openSubject = (guideId: string) => {
    const guide = findSubjectGuide(program, guideId);
    if (!guide) return;
    if (exploreId !== guide.id) {
      setSelectedTopics([]);
      setSelectedYears([]);
    }
    setSubject(guide.label);
    setExploreId(guide.id);
  };

  const toggleTopic = (title: string) => {
    setSelectedTopics((previous) => {
      if (previous.includes(title)) return previous.filter((entry) => entry !== title);
      if (previous.length >= MAX_SUBJECT_FOCUS_TOPICS) return previous;
      return [...previous, title];
    });
  };

  const toggleYear = (year: number) => {
    setSelectedYears((previous) => {
      if (previous.includes(year)) return previous.filter((entry) => entry !== year);
      if (previous.length >= MAX_SUBJECT_FOCUS_YEARS) return previous;
      return [...previous, year].sort((a, b) => b - a);
    });
  };

  const clearFocus = () => {
    setSelectedTopics([]);
    setSelectedYears([]);
  };

  const startGuided = () => {
    if (!primaryGuide) return;
    const usesFocus = Boolean(currentFocus) && activeGuide?.id === exploreId;
    const prompt = usesFocus
      ? buildSubjectFocusPrompt({
          program,
          subject: primaryGuide.id,
          topics: currentFocus?.syllabusTopics,
          years: currentFocus?.pastQuestionYears,
        })
      : guidedLessonPrompt(primaryGuide.label, program);
    onStart(primaryGuide.label, prompt, usesFocus ? currentFocus : null);
  };

  const startWithExploreFocus = () => {
    if (!exploreGuide || disabled) return;
    const request = value.trim();
    if (!request && !currentFocus) {
      onStart(
        exploreGuide.label,
        guidedLessonPrompt(exploreGuide.label, program),
        null,
      );
      return;
    }
    onStart(
      exploreGuide.label,
      buildSubjectFocusPrompt({
        program,
        subject: exploreGuide.id,
        topics: selectedTopics,
        years: selectedYears,
        request,
      }),
      currentFocus,
    );
  };

  const focusAsk = () => {
    textareaRef.current?.focus({ preventScroll: true });
    askRef.current?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "nearest",
    });
  };

  const startRequest = (request: string) => {
    if (!currentFocus) {
      onStart(selectedLabel, request, null);
      return;
    }
    onStart(
      selectedLabel,
      buildSubjectFocusPrompt({
        program,
        subject: selectedLabel,
        topics: currentFocus.syllabusTopics,
        years: currentFocus.pastQuestionYears,
        request,
      }),
      currentFocus,
    );
  };

  const submit = () => {
    if (!canSend) return;
    onAsk(selectedLabel, currentFocus);
  };

  const container: Variants = {
    hidden: {},
    show: { transition: { staggerChildren: reduceMotion ? 0 : 0.055, delayChildren: 0.03 } },
  };
  const rise: Variants = {
    hidden: { opacity: 0, y: reduceMotion ? 0 : 12 },
    show: {
      opacity: 1,
      y: 0,
      transition: { type: "spring", stiffness: 320, damping: 30 },
    },
  };

  return (
    <motion.div
      className="wb-home"
      variants={container}
      initial={reduceMotion ? false : "hidden"}
      animate="show"
    >
      <motion.section variants={rise} aria-labelledby="wb-hero-title" className="wb-hero">
        <span className="wb-hero-grid" aria-hidden="true" />
        <span className="wb-hero-glow" aria-hidden="true" />

        <div className="wb-hero-inner">
          <div className="wb-hero-copy">
            <div className="wb-hero-eyebrow-row">
              <p className="wb-eyebrow">
                <span className="wb-live-dot" aria-hidden="true" />
                Your 1:1 AI tutor
              </p>
              <TutorOrb size={38} decorative className="sm:hidden" />
            </div>

            <h2 id="wb-hero-title" className="wb-hero-title">
              Every step,
              <br />
              <span className="wb-hero-title__accent">
                drawn out.
                <svg className="wb-title-underline" viewBox="0 0 180 12" fill="none" aria-hidden="true">
                  <path
                    d="M3 8c34-6 94-7 174-3"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                  />
                </svg>
              </span>
            </h2>

            <p className="wb-hero-sub">
              Ask anything. Your tutor works it out on the board, step by step.
            </p>

            <div className="wb-hero-actions">
              <button
                type="button"
                onClick={startGuided}
                disabled={disabled || !primaryGuide}
                className="wb-cta"
              >
                <span>{primaryGuide ? `Start with ${primaryGuide.label}` : "Start a lesson"}</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button type="button" onClick={focusAsk} disabled={disabled} className="wb-secondary">
                Ask first
                <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="wb-hero-art" aria-hidden="true">
            <div className="wb-art-float">
              <div className="wb-art-paper">
                <span className="wb-art-kicker">Step 2 of 4</span>
                <svg className="wb-art-plot" viewBox="0 0 132 64" fill="none">
                  <path
                    d="M10 6v50h114"
                    stroke="currentColor"
                    strokeOpacity="0.28"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                  <path
                    d="M18 50c24-40 54-40 104-8"
                    stroke="hsl(var(--accent))"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                  />
                  <circle cx="84" cy="26" r="3.4" fill="hsl(var(--primary))" />
                  <path
                    d="M84 26c8-8 15-10 22-9"
                    stroke="currentColor"
                    strokeOpacity="0.5"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeDasharray="3 4"
                  />
                </svg>
                <p className="wb-art-eq">v = u + at</p>
                <span className="wb-art-tag">a stays constant</span>
              </div>
              <TutorOrb size={58} className="wb-art-orb" decorative />
              <span className="wb-art-pencil" />
            </div>
          </div>
        </div>
      </motion.section>

      <motion.section
        ref={askRef}
        variants={rise}
        aria-labelledby="wb-ask-title"
        className="wb-ask"
      >
        <div className="wb-ask-head">
          <div className="min-w-0">
            <h3 id="wb-ask-title" className="wb-ask-title">
              What should we work through?
            </h3>
            <p className="wb-ask-sub">Ask your own question, or pick a subject to start guided.</p>
          </div>
          {processing && (
            <span className="wb-ask-status" role="status">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Reading your file
            </span>
          )}
        </div>

        <div className="wb-modes" role="group" aria-label="Lesson style">
          <button
            type="button"
            onClick={() => onModeChange("notes")}
            aria-pressed={mode === "notes"}
            className={cn("wb-mode", mode === "notes" && "wb-mode--on")}
          >
            <StickyNote className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              <strong>Board notes</strong>
              <small>See the finished steps together</small>
            </span>
          </button>
          <button
            type="button"
            onClick={() => onModeChange("live")}
            aria-pressed={mode === "live"}
            className={cn("wb-mode", mode === "live" && "wb-mode--on")}
          >
            <MonitorPlay className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              <strong>Live lesson</strong>
              <small>Write, pause and answer checkpoints</small>
            </span>
          </button>
        </div>

        {onConfidenceChange && (
          <div className="mt-2.5 space-y-2 rounded-2xl border border-border/60 bg-card/45 px-3 py-2.5" aria-label="Lesson setup">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Confidence before the lesson">
              <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                How ready do you feel?
              </span>
              {CONFIDENCE_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onConfidenceChange(option.id)}
                  aria-pressed={confidence === option.id}
                  title={option.hint}
                  className={cn("wb-chip", confidence === option.id && "wb-chip--on")}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <label className="block">
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                What do you already know? (optional)
              </span>
              <input
                type="text"
                value={priorKnowledge}
                maxLength={160}
                onChange={(event) => onPriorKnowledgeChange?.(event.target.value)}
                placeholder="One line the tutor should check, not assume"
                aria-label="Prior knowledge for this lesson"
                className="h-9 w-full rounded-xl border border-border/60 bg-background/70 px-2.5 text-[12px] outline-none placeholder:text-muted-foreground/60 focus:border-primary/45"
              />
            </label>
            {onDiagnosticChange && (
              <button
                type="button"
                onClick={() => onDiagnosticChange(!diagnostic)}
                aria-pressed={diagnostic}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors",
                  diagnostic ? "border-primary/35 bg-primary/[0.06]" : "border-border/60 bg-background/55",
                )}
              >
                <span>
                  <span className="block text-[11px] font-semibold">Opening diagnostic check</span>
                  <span className="block text-[9.5px] text-muted-foreground">
                    {mode === "live"
                      ? "Starts with a fast prerequisite check before assuming a level"
                      : "Woven into the first steps without adding checkpoints"}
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
            )}
          </div>
        )}

        <div className="wb-chips" role="group" aria-label="Subject context">
          <button
            type="button"
            onClick={() => chooseSubjectContext(null)}
            aria-pressed={!subject}
            className={cn("wb-chip", !subject && "wb-chip--on")}
          >
            Any
          </button>
          {guides.map((guide) => (
            <button
              key={guide.id}
              type="button"
              onClick={() => chooseSubjectContext(guide.label)}
              aria-pressed={activeGuide?.id === guide.id}
              className={cn("wb-chip", activeGuide?.id === guide.id && "wb-chip--on")}
            >
              {guide.label}
            </button>
          ))}
        </div>

        {attachment && (
          <div className="wb-attach">
            {attachment.preview ? (
              <img src={attachment.preview} alt="" className="wb-attach-thumb" />
            ) : (
              <span className="wb-attach-icon">
                <FileText className="h-4 w-4" />
              </span>
            )}
            <span className="wb-attach-name">{attachment.name}</span>
            <button
              type="button"
              onClick={onClearAttachment}
              className="wb-attach-x"
              aria-label="Remove attachment"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="wb-ask-box">
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
            rows={1}
            placeholder={
              attachment
                ? "Tell the tutor what to do with this file…"
                : selectedLabel
                  ? `Ask a ${selectedLabel} question…`
                  : "Ask anything — e.g. why does a projectile curve?"
            }
            aria-label="Ask the whiteboard tutor a question"
            className="wb-ask-textarea"
          />

          <div className="wb-ask-tools">
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={pick}
            />
            <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={pick} />
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.docx,.txt,.md,.markdown,.csv,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
              className="hidden"
              onChange={pick}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={disabled || processing}
              className="wb-tool"
              aria-label="Attach a PDF or document"
              title="Attach a file"
            >
              <FilePlus2 className="h-[18px] w-[18px]" />
            </button>
            <button
              type="button"
              onClick={() => cameraRef.current?.click()}
              disabled={disabled || processing}
              className="wb-tool"
              aria-label="Take a photo of the question"
              title="Take a photo"
            >
              <Camera className="h-[18px] w-[18px]" />
            </button>
            <button
              type="button"
              onClick={() => galleryRef.current?.click()}
              disabled={disabled || processing}
              className="wb-tool"
              aria-label="Choose a photo from the gallery"
              title="Choose a photo"
            >
              <ImagePlus className="h-[18px] w-[18px]" />
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={!canSend}
              className={cn("wb-send", canSend && "wb-send--ready")}
              aria-label="Send to the tutor"
            >
              {processing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowUp className="h-4 w-4" strokeWidth={2.6} />
              )}
            </button>
          </div>
        </div>

        <p className="wb-ask-hint">
          {processing
            ? "Reading your file…"
            : mode === "live"
              ? "Live lesson writes one step at a time and pauses for checkpoints."
              : "Your tutor will draw the key steps as it answers."}
        </p>
      </motion.section>

      <motion.section variants={rise} aria-labelledby="wb-tools-title" className="wb-section">
        <header className="wb-section-head">
          <div>
            <h3 id="wb-tools-title" className="wb-section-title">
              Teach with a tool
            </h3>
            <p className="wb-section-sub">
              Start from any board tool your tutor can draw with.
            </p>
          </div>
        </header>

        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {BOARD_TOOL_CATALOG.map((tool) => {
            const Icon = TOOL_ICONS[tool.id];
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => startRequest(toolPrompt(tool.id, program, selectedLabel))}
                disabled={disabled}
                className="group flex items-start gap-2 rounded-xl border border-border/60 bg-card/60 px-2.5 py-2 text-left transition-colors hover:border-primary/35 hover:bg-primary/[0.05] disabled:opacity-50"
                aria-label={`${tool.label}: ${tool.description}`}
              >
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-secondary/80 text-muted-foreground transition-colors group-hover:bg-primary/12 group-hover:text-primary">
                  <Icon className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11.5px] font-semibold leading-tight">{tool.label}</span>
                  <span className="mt-0.5 block text-[9.5px] leading-snug text-muted-foreground">
                    {tool.description}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </motion.section>

      {sessionsReady && recents.length > 0 && (
        <motion.section variants={rise} aria-labelledby="wb-recent-title" className="wb-section">
          <header className="wb-section-head">
            <h3 id="wb-recent-title" className="wb-section-title">
              Pick up where you left off
            </h3>
            <button type="button" onClick={onOpenHistory} className="wb-see-all">
              All lessons
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </header>

          <div className="wb-recents">
            {recents.map((session) => {
              const notes = session.board?.steps.length ?? 0;
              const date = formatSessionDate(session.updatedAt);
              const fullMeta = [session.subject, notes > 0 ? `${notes} notes` : null, date]
                .filter(Boolean)
                .join(" · ");
              // Cards are narrow in the three-up grid; a compact "20m" keeps
              // the line from orphaning "ago". The full label stays available
              // to screen readers.
              const shortDate = date === "Just now" ? "Now" : date.replace(/ ago$/, "");
              const meta = [session.subject, notes > 0 ? `${notes} notes` : null, shortDate]
                .filter(Boolean)
                .join(" · ");
              return (
                <motion.button
                  key={session.id}
                  type="button"
                  whileTap={reduceMotion ? undefined : { scale: 0.98 }}
                  transition={{ type: "spring", stiffness: 480, damping: 32 }}
                  onClick={() => onOpenSession(session)}
                  className="wb-recent"
                  aria-label={`Resume ${session.title}${fullMeta ? ` — ${fullMeta}` : ""}`}
                >
                  <span className="wb-recent-board" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                    <span className="wb-recent-board-dot" />
                  </span>
                  <span className="min-w-0 flex-1 text-left">
                    <span className="wb-recent-title">{session.title}</span>
                    <span className="wb-recent-meta">{meta}</span>
                  </span>
                  <span className="wb-recent-play" aria-hidden="true">
                    <Play className="h-3.5 w-3.5" />
                  </span>
                </motion.button>
              );
            })}
          </div>
        </motion.section>
      )}

      <motion.section variants={rise} aria-labelledby="wb-subjects-title" className="wb-section">
        <header className="wb-section-head">
          <div>
            <h3 id="wb-subjects-title" className="wb-section-title">
              Choose a subject
            </h3>
            <p className="wb-section-sub">
              Open a subject to browse its syllabus, pick past-question years and add your prompt or file.
            </p>
          </div>
        </header>

        <div className={cn("wb-subjects", guides.length === 4 && "wb-subjects--4")}>
          {guides.map((guide) => {
            const Icon = SUBJECT_ICONS[guide.id] ?? Sparkles;
            const isOpen = exploreGuide?.id === guide.id;
            return (
              <motion.button
                key={guide.id}
                type="button"
                whileTap={reduceMotion ? undefined : { scale: 0.97 }}
                transition={{ type: "spring", stiffness: 480, damping: 30 }}
                onClick={() => openSubject(guide.id)}
                disabled={disabled}
                className={cn("wb-subject", isOpen && "wb-subject--on")}
                style={{ "--subject": subjectHsl(guide.id) } as CSSProperties}
                aria-label={`${guide.label} syllabus and past questions`}
                aria-expanded={isOpen}
                aria-controls="wb-subject-focus"
              >
                <span className="wb-subject-icon" aria-hidden="true">
                  <Icon className="h-[17px] w-[17px]" strokeWidth={1.9} />
                </span>
                <span className="wb-subject-label">{guide.label}</span>
                <span className="wb-subject-blurb">{guide.blurb}</span>
                <ArrowUpRight className="wb-subject-arrow" aria-hidden="true" />
              </motion.button>
            );
          })}
        </div>

        {exploreGuide && exploredSyllabus && (
          <motion.div
            id="wb-subject-focus"
            initial={reduceMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="wb-focus"
            style={{ "--subject": subjectHsl(exploreGuide.id) } as CSSProperties}
            aria-label={`${exploreGuide.label} lesson setup`}
          >
            <header className="wb-focus-head">
              <div className="min-w-0">
                <p className="wb-focus-kicker">Set up your lesson</p>
                <h4 className="wb-focus-title">{exploreGuide.label}</h4>
                <p className="wb-focus-sub">{exploreGuide.blurb}. Pick what to cover, or leave it open for your tutor.</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setExploreId(null);
                  setSelectedTopics([]);
                  setSelectedYears([]);
                }}
                className="wb-focus-close"
                aria-label="Close subject setup"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </header>

            <div className="wb-focus-grid">
              <section className="wb-focus-box" aria-labelledby="wb-syllabus-title">
                <div className="wb-focus-box-head">
                  <span className="wb-focus-box-icon" aria-hidden="true">
                    <ListTree className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h5 id="wb-syllabus-title" className="wb-focus-box-title">
                      Syllabus
                    </h5>
                    <p className="wb-focus-box-hint">
                      {exploredSyllabus.sections.length > 0
                        ? `Choose up to ${MAX_SUBJECT_FOCUS_TOPICS} topics to shape the lesson.`
                        : "No local topics listed yet."}
                    </p>
                  </div>
                  {selectedTopics.length > 0 && (
                    <span className="wb-focus-count">{selectedTopics.length} selected</span>
                  )}
                </div>

                {exploredSyllabus.note ? (
                  <p className="wb-focus-empty">{exploredSyllabus.note}</p>
                ) : (
                  <div className="wb-focus-scroll">
                    {exploredSyllabus.sections.map((section) => (
                      <div key={section.id} className="wb-focus-section">
                        {exploredSyllabus.sections.length > 1 && (
                          <p className="wb-focus-section-title">{section.title}</p>
                        )}
                        <ul className="wb-focus-list">
                          {section.topics.map((topic) => {
                            const checked = selectedTopics.includes(topic.title);
                            const limitReached =
                              !checked && selectedTopics.length >= MAX_SUBJECT_FOCUS_TOPICS;
                            return (
                              <li key={topic.id}>
                                <label
                                  className={cn(
                                    "wb-focus-topic",
                                    checked && "wb-focus-topic--on",
                                    limitReached && "wb-focus-topic--disabled",
                                  )}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={disabled || processing || limitReached}
                                    onChange={() => toggleTopic(topic.title)}
                                    aria-label={topic.title}
                                    className="sr-only"
                                  />
                                  <span className="wb-focus-check" aria-hidden="true">
                                    {checked && <CheckCircle2 className="h-3.5 w-3.5" />}
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className="wb-focus-topic-title">{topic.title}</span>
                                    {topic.detail && (
                                      <span className="wb-focus-topic-detail">{topic.detail}</span>
                                    )}
                                  </span>
                                </label>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="wb-focus-box" aria-labelledby="wb-past-years-title">
                <div className="wb-focus-box-head">
                  <span className="wb-focus-box-icon" aria-hidden="true">
                    <BookOpen className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h5 id="wb-past-years-title" className="wb-focus-box-title">
                      Past Questions
                    </h5>
                    <p className="wb-focus-box-hint">
                      {exploreGuide.id === "government" && program === "jamb"
                        ? "Pick years for exam-style practice questions."
                        : `Choose up to ${MAX_SUBJECT_FOCUS_YEARS} years to focus on.`}
                    </p>
                  </div>
                  {selectedYears.length > 0 && (
                    <span className="wb-focus-count">{selectedYears.length} selected</span>
                  )}
                </div>

                <div className="wb-focus-years" role="group" aria-label="Past-question years">
                  {exploredSyllabus.years.map((year) => {
                    const selected = selectedYears.includes(year);
                    return (
                      <button
                        key={year}
                        type="button"
                        onClick={() => toggleYear(year)}
                        disabled={
                          disabled ||
                          processing ||
                          (!selected && selectedYears.length >= MAX_SUBJECT_FOCUS_YEARS)
                        }
                        aria-pressed={selected}
                        className={cn("wb-chip", selected && "wb-chip--on")}
                      >
                        {year}
                      </button>
                    );
                  })}
                </div>
                <p className="wb-focus-box-foot">
                  Your tutor uses these years for question style and difficulty, and will not invent a specific paper.
                </p>
              </section>
            </div>

            <section className="wb-focus-box" aria-labelledby="wb-focus-prompt-title">
              <div className="wb-focus-box-head">
                <span className="wb-focus-box-icon" aria-hidden="true">
                  <FileText className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <h5 id="wb-focus-prompt-title" className="wb-focus-box-title">
                    Your prompt or file (optional)
                  </h5>
                  <p className="wb-focus-box-hint">
                    Say exactly what to teach, or attach a PDF, document or photo to work from.
                  </p>
                </div>
              </div>

              <div className="wb-focus-prompt">
                <textarea
                  value={value}
                  onChange={(event) => onChange(event.target.value)}
                  rows={2}
                  maxLength={600}
                  placeholder={`E.g. Teach me the hardest parts of ${exploreGuide.label}, or ask about your attached file…`}
                  aria-label={`Prompt or instructions for ${exploreGuide.label}`}
                  className="wb-focus-textarea"
                />
                <div className="wb-focus-actions">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      disabled={disabled || processing}
                      className="wb-tool"
                      aria-label="Attach a file to this subject"
                      title="Attach a file"
                    >
                      <FilePlus2 className="h-[18px] w-[18px]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => cameraRef.current?.click()}
                      disabled={disabled || processing}
                      className="wb-tool"
                      aria-label="Take a photo for this subject"
                      title="Take a photo"
                    >
                      <Camera className="h-[18px] w-[18px]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => galleryRef.current?.click()}
                      disabled={disabled || processing}
                      className="wb-tool"
                      aria-label="Choose a photo for this subject"
                      title="Choose a photo"
                    >
                      <ImagePlus className="h-[18px] w-[18px]" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={startWithExploreFocus}
                    disabled={disabled || processing}
                    className="wb-cta wb-focus-start"
                  >
                    <span>Start {exploreGuide.label} lesson</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
                {attachment && (
                  <div className="wb-attach wb-focus-attach">
                    {attachment.preview ? (
                      <img src={attachment.preview} alt="" className="wb-attach-thumb" />
                    ) : (
                      <span className="wb-attach-icon">
                        <FileText className="h-4 w-4" />
                      </span>
                    )}
                    <span className="wb-attach-name">{attachment.name}</span>
                    <button
                      type="button"
                      onClick={onClearAttachment}
                      className="wb-attach-x"
                      aria-label="Remove subject attachment"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
                {(selectedTopics.length > 0 || selectedYears.length > 0) && (
                  <div className="wb-focus-summary">
                    <span>
                      {selectedTopics.length > 0 && `${selectedTopics.length} topic${selectedTopics.length === 1 ? "" : "s"}`}
                      {selectedTopics.length > 0 && selectedYears.length > 0 ? " · " : ""}
                      {selectedYears.length > 0 && `${selectedYears.length} year${selectedYears.length === 1 ? "" : "s"}`}
                    </span>
                    <button type="button" onClick={clearFocus} className="wb-focus-clear">
                      Clear choices
                    </button>
                  </div>
                )}
              </div>
            </section>
          </motion.div>
        )}
      </motion.section>

      <motion.section variants={rise} aria-labelledby="wb-starters-title" className="wb-section">
        <header className="wb-section-head">
          <h3 id="wb-starters-title" className="wb-section-title">
            Try asking
          </h3>
          <span className="wb-context-pill">{selectedLabel ?? "Any subject"}</span>
        </header>

        <AnimatePresence mode="wait" initial={false}>
          <motion.ul
            key={selectedLabel ?? "any"}
            initial={reduceMotion ? false : { opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -5 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="wb-starters"
          >
            {starters.map((starter) => (
              <li key={starter}>
                <button
                  type="button"
                  onClick={() => startRequest(starter)}
                  disabled={disabled}
                  className="wb-starter"
                >
                  <Sparkles className="wb-starter-icon" aria-hidden="true" />
                  <span className="min-w-0 flex-1">{starter}</span>
                  <ArrowRight className="wb-starter-arrow" aria-hidden="true" />
                </button>
              </li>
            ))}
          </motion.ul>
        </AnimatePresence>
      </motion.section>

      <p className="wb-home-foot">
        <PenLine className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Once the lesson starts, circle any step you want to ask about.</span>
      </p>
    </motion.div>
  );
}
