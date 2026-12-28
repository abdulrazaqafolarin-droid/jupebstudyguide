import { useId, useState } from "react";
import {
  BookOpenCheck,
  Coffee,
  GraduationCap,
  Layers,
  MessageCircle,
  MessagesSquare,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DISCUSS_MODE_CHOICES,
  buildDiscussModePrompt,
  buildTeachTutorPrompt,
  type DiscussModeChoiceId,
} from "@/lib/tutor-modes";

interface TutorModeActionsProps {
  /** Sends the selected flow's prompt as the student's next turn. */
  onPrompt: (prompt: string) => void;
  disabled?: boolean;
  compact?: boolean;
  /** Optional topic/lesson context so mode prompts stay relevant. */
  topicContext?: string | null;
  className?: string;
}

const CHOICE_ICONS: Record<DiscussModeChoiceId, typeof MessageCircle> = {
  normal: BookOpenCheck,
  build_up: Layers,
  gossip: Coffee,
};

/**
 * Always-available teaching-flow controls. Kept in the composer (not only on
 * empty starter screens) so students can switch into Discuss mode or Teach the
 * tutor at any point in an ongoing conversation.
 */
export function TutorModeActions({
  onPrompt,
  disabled = false,
  compact = false,
  topicContext,
  className,
}: TutorModeActionsProps) {
  const [discussOpen, setDiscussOpen] = useState(false);
  const panelId = useId();
  const context = topicContext?.trim() || null;

  return (
    <div
      data-tutor-mode-actions=""
      className={cn("w-full space-y-1.5", className)}
    >
      <div
        role="group"
        aria-label="Teaching modes"
        className="flex flex-wrap items-center gap-1.5"
      >
        <button
          type="button"
          onClick={() => setDiscussOpen((open) => !open)}
          disabled={disabled}
          aria-expanded={discussOpen}
          aria-controls={panelId}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/[0.06] font-semibold text-primary transition-colors hover:bg-primary/[0.12] disabled:cursor-not-allowed disabled:opacity-50",
            compact ? "px-2.5 py-1 text-[10.5px]" : "px-3 py-1.5 text-xs",
            discussOpen && "bg-primary/[0.14]",
          )}
        >
          <MessagesSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Discuss
        </button>
        <button
          type="button"
          onClick={() => {
            setDiscussOpen(false);
            onPrompt(buildTeachTutorPrompt(context));
          }}
          disabled={disabled}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/70 font-semibold text-foreground/85 transition-colors hover:border-primary/35 hover:bg-primary/[0.06] disabled:cursor-not-allowed disabled:opacity-50",
            compact ? "px-2.5 py-1 text-[10.5px]" : "px-3 py-1.5 text-xs",
          )}
        >
          <GraduationCap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Teach the tutor
        </button>
      </div>

      {discussOpen && (
        <div
          id={panelId}
          role="group"
          aria-label="Choose a discussion style"
          className="rounded-2xl border border-primary/25 bg-card/95 p-2 shadow-[0_14px_34px_-24px_hsl(var(--foreground)/0.55)] backdrop-blur"
        >
          <div className="mb-1.5 flex items-start justify-between gap-2 px-0.5">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-foreground">
                Discuss mode
              </p>
              <p className="text-[10px] leading-snug text-muted-foreground">
                Choose how you want to talk. The tutor will announce the mode before starting.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDiscussOpen(false)}
              aria-label="Close discussion choices"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className={cn("grid gap-1.5", compact ? "grid-cols-1" : "sm:grid-cols-3")}>
            {DISCUSS_MODE_CHOICES.map((choice) => {
              const Icon = CHOICE_ICONS[choice.id];
              return (
                <button
                  key={choice.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    setDiscussOpen(false);
                    onPrompt(buildDiscussModePrompt(choice.id, context));
                  }}
                  className="flex min-w-0 items-start gap-2 rounded-xl border border-border/60 bg-background/60 px-2.5 py-2 text-left transition-colors hover:border-primary/35 hover:bg-primary/[0.06] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[11px] font-semibold leading-snug text-foreground">
                      {choice.label}
                    </span>
                    <span className="mt-0.5 block text-[10px] leading-snug text-muted-foreground">
                      {choice.description}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export default TutorModeActions;
