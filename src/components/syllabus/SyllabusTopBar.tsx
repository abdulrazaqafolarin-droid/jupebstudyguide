import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";

interface SyllabusTopBarProps {
  onBack: () => void;
  /** Page title used when no custom centred node is supplied. */
  title?: string;
  /** Centred slot (for example the current day subject pill). */
  center?: ReactNode;
  /** Trailing actions, right-aligned. */
  right?: ReactNode;
  /** Accessible label for the back control. */
  backLabel?: string;
}

/**
 * One fixed-height glass title bar for every 30-day screen.
 *
 * The centred slot is absolutely positioned across the full bar, so the
 * title/pill stays optically centred no matter how wide the back control or
 * the trailing action is, and it lands in the same place when moving between
 * the session list and a day lesson.
 */
export function SyllabusTopBar({
  onBack,
  title,
  center,
  right,
  backLabel = "Back",
}: SyllabusTopBarProps) {
  return (
    <header className="glass-bar sticky top-0 z-20">
      <div className="relative mx-auto flex h-14 w-full max-w-4xl items-center px-3 sm:px-4">
        <button
          type="button"
          onClick={onBack}
          aria-label={backLabel}
          className={cn(
            "glass-chip relative z-10 inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5",
            "text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60",
          )}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span className="hidden min-[380px]:inline">{backLabel}</span>
        </button>

        <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-14">
          {center ?? (
            <h1 className="truncate bg-gradient-to-r from-primary to-accent bg-clip-text text-base font-bold text-transparent">
              {title}
            </h1>
          )}
        </div>

        {right ? (
          <div className="relative z-10 ml-auto flex shrink-0 items-center gap-2">{right}</div>
        ) : null}
      </div>
    </header>
  );
}

export default SyllabusTopBar;
