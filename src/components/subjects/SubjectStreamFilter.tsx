import { type KeyboardEvent } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  FlaskConical,
  LayoutGrid,
  Palette,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { JAMB_QUESTION_BANK_SUBJECTS } from "@/lib/jamb-config";
import {
  SUBJECT_STREAM_META,
  getStreamSubjectCounts,
  type SubjectStream,
  type SubjectStreamFilterValue,
} from "@/lib/subject-streams";
import { cn } from "@/lib/utils";

const STREAM_ICONS = {
  science: FlaskConical,
  arts: Palette,
  commercial: TrendingUp,
} as const;

const PILL_SPRING = { type: "spring" as const, stiffness: 420, damping: 34, mass: 0.8 };
const PRESS_SPRING = { type: "spring" as const, stiffness: 520, damping: 32 };

interface SubjectStreamFilterProps {
  value: SubjectStreamFilterValue;
  onChange: (value: SubjectStreamFilterValue) => void;
  /** Optional question counts. When omitted, the picker shows subject counts. */
  counts?: Partial<Record<SubjectStream, number>>;
  countLabel?: string;
  totalCount?: number;
  /** Context-specific heading, e.g. "Browse by stream" inside the planner. */
  title?: string;
  subtitle?: string;
  className?: string;
}

/**
 * A single blended liquid-glass dock for the three JAMB streams. The active
 * stream is marked by a sliding glass pill and a gold icon, not by three
 * different accent colours, so the surface stays visually unified.
 */
export function SubjectStreamFilter({
  value,
  onChange,
  counts,
  countLabel = "questions",
  totalCount = JAMB_QUESTION_BANK_SUBJECTS.length,
  title = "Choose your stream",
  subtitle = "English is compulsory in every stream.",
  className,
}: SubjectStreamFilterProps) {
  const reduce = useReducedMotion();
  const subjectCounts = getStreamSubjectCounts();
  const showingQuestionCounts = counts !== undefined;
  const unit = showingQuestionCounts ? countLabel : "subjects";
  const activeIndex =
    value === "all"
      ? -1
      : SUBJECT_STREAM_META.findIndex((meta) => meta.id === value);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.key !== "ArrowLeft" &&
      event.key !== "ArrowRight" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }

    event.preventDefault();
    const currentIndex = activeIndex < 0 ? 0 : activeIndex;
    let nextIndex = currentIndex;
    if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + SUBJECT_STREAM_META.length) % SUBJECT_STREAM_META.length;
    } else if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % SUBJECT_STREAM_META.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = SUBJECT_STREAM_META.length - 1;
    }

    onChange(SUBJECT_STREAM_META[nextIndex].id);
    event.currentTarget
      .querySelectorAll<HTMLButtonElement>('[role="radio"]')
      .item(nextIndex)
      ?.focus();
  };

  return (
    <section
      className={cn(
        "stream-glass-dock relative w-full overflow-hidden rounded-[28px] p-3 sm:p-4",
        className,
      )}
    >
      <div className="relative">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="stream-glass-icon flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-primary">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-semibold leading-none">{title}</p>
              <p className="mt-1 text-[11px] leading-tight text-muted-foreground">
                {subtitle}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onChange("all")}
            aria-pressed={value === "all"}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-semibold transition-colors duration-200",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              value === "all"
                ? "border-primary/35 bg-primary/10 text-primary"
                : "border-white/50 bg-white/35 text-muted-foreground hover:text-foreground dark:border-white/10 dark:bg-white/5",
            )}
          >
            <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
            All subjects
            <span
              className={cn(
                "rounded-full px-1.5 py-0.5 text-[10px] tabular-nums",
                value === "all" ? "bg-primary/15 text-primary" : "bg-foreground/5 text-muted-foreground",
              )}
            >
              {totalCount}
            </span>
          </button>
        </div>

        <div
          className="stream-glass-track relative mt-3 grid grid-cols-3 rounded-[22px] p-1.5"
          role="radiogroup"
          aria-label="Filter subjects by stream"
          onKeyDown={handleKeyDown}
        >
          <motion.div
            aria-hidden="true"
            className="stream-glass-pill pointer-events-none absolute inset-y-1.5 left-1.5 w-[calc((100%-0.75rem)/3)] overflow-hidden rounded-[18px]"
            initial={false}
            animate={{
              x: `${Math.max(0, activeIndex) * 100}%`,
              opacity: activeIndex >= 0 ? 1 : 0,
            }}
            transition={reduce ? { duration: 0 } : PILL_SPRING}
          >
            {!reduce && activeIndex >= 0 && (
              <motion.span
                key={activeIndex}
                className="absolute inset-y-0 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/70 to-transparent dark:via-white/25"
                initial={{ x: "-140%", opacity: 0 }}
                animate={{ x: "240%", opacity: [0, 0.55, 0] }}
                transition={{ duration: 0.85, ease: "easeOut" }}
              />
            )}
          </motion.div>

          {SUBJECT_STREAM_META.map((meta, index) => {
            const Icon = STREAM_ICONS[meta.id];
            const active = value === meta.id;
            const count = counts?.[meta.id] ?? subjectCounts[meta.id];

            return (
              <motion.button
                key={meta.id}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={`${meta.label}, ${count.toLocaleString()} ${unit}`}
                title={meta.description}
                tabIndex={active || (value === "all" && index === 0) ? 0 : -1}
                onClick={() => onChange(meta.id)}
                whileTap={reduce ? undefined : { scale: 0.96 }}
                transition={PRESS_SPRING}
                className={cn(
                  "relative z-10 flex min-h-[104px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-[18px] px-1.5 py-3 text-center transition-colors duration-200",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                  active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "stream-glass-icon flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] text-primary transition-transform duration-200",
                    active && "scale-105",
                  )}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="max-w-full break-words text-[11px] font-semibold leading-tight">
                  {meta.shortLabel}
                </span>
                <span
                  className={cn(
                    "text-[10px] tabular-nums leading-none",
                    active ? "text-foreground/70" : "text-muted-foreground",
                  )}
                >
                  {count.toLocaleString()} {unit}
                </span>
              </motion.button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
