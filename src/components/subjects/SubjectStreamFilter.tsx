import { FlaskConical, Palette, TrendingUp } from "lucide-react";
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

interface SubjectStreamFilterProps {
  value: SubjectStreamFilterValue;
  onChange: (value: SubjectStreamFilterValue) => void;
  /** Optional question counts. When omitted, the picker shows subject counts. */
  counts?: Partial<Record<SubjectStream, number>>;
  countLabel?: string;
  totalCount?: number;
  className?: string;
}

/**
 * Compact three-way stream picker used above subject/question lists.
 * English is compulsory, so it is pinned inside every stream rather than
 * being treated as a fourth choice.
 */
export function SubjectStreamFilter({
  value,
  onChange,
  counts,
  countLabel = "questions",
  totalCount = JAMB_QUESTION_BANK_SUBJECTS.length,
  className,
}: SubjectStreamFilterProps) {
  const subjectCounts = getStreamSubjectCounts();
  const showingQuestionCounts = counts !== undefined;
  const unit = showingQuestionCounts ? countLabel : "subjects";

  return (
    <div
      className={cn(
        "w-full min-w-0 rounded-2xl border border-border/60 bg-card/70 p-3 sm:p-4",
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Choose your stream</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            English is compulsory in every stream.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onChange("all")}
          aria-pressed={value === "all"}
          className={cn(
            "ml-auto shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
            value === "all"
              ? "border-primary bg-primary/10 text-primary"
              : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground",
          )}
        >
          All subjects ({totalCount})
        </button>
      </div>

      <div
        className="mt-3 grid min-w-0 grid-cols-3 gap-2"
        role="group"
        aria-label="Filter subjects by stream"
      >
        {SUBJECT_STREAM_META.map((meta) => {
          const Icon = STREAM_ICONS[meta.id];
          const active = value === meta.id;
          const count = counts?.[meta.id] ?? subjectCounts[meta.id];

          return (
            <button
              key={meta.id}
              type="button"
              onClick={() => onChange(meta.id)}
              aria-pressed={active}
              aria-label={`${meta.label}, ${count.toLocaleString()} ${unit}`}
              title={meta.description}
              className={cn(
                "group flex min-h-[78px] min-w-0 flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                active
                  ? meta.activeClassName
                  : cn(
                      "border-border/60 bg-background/50 text-foreground",
                      meta.hoverClassName,
                    ),
              )}
            >
              <span
                className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-lg",
                  active ? "bg-background/60" : meta.iconClassName,
                )}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="break-words text-[11px] font-semibold leading-tight">
                {meta.shortLabel}
              </span>
              <span className="whitespace-normal text-[10px] tabular-nums opacity-70">
                {count.toLocaleString()} {unit}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
