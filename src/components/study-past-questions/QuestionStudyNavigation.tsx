import { motion } from "framer-motion";
import { ChevronLeft, ChevronRight, Send } from "lucide-react";

interface QuestionStudyNavigationProps {
  onPrevious: () => void;
  onNext: () => void;
  previousDisabled?: boolean;
  nextDisabled?: boolean;
  progressLabel?: string;
  submitLabel?: string;
  onSubmit?: () => void;
}

export function QuestionStudyNavigation({
  onPrevious,
  onNext,
  previousDisabled = false,
  nextDisabled = false,
  progressLabel,
  submitLabel,
  onSubmit,
}: QuestionStudyNavigationProps) {
  const canSubmit = Boolean(submitLabel && onSubmit);

  return (
    <div className="fixed bottom-[calc(3.75rem+env(safe-area-inset-bottom))] left-0 right-0 z-20 border-t border-border bg-background/95 backdrop-blur-lg">
      <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-4 py-3">
        <button
          type="button"
          onClick={onPrevious}
          disabled={previousDisabled}
          className="flex items-center gap-1.5 rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-medium transition-colors hover:bg-accent active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-30"
        >
          <ChevronLeft className="h-4 w-4" />
          Previous
        </button>
        <div className="flex items-center gap-2">
          {progressLabel && (
            <span className="text-xs tabular-nums text-muted-foreground">{progressLabel}</span>
          )}
          {canSubmit ? (
            <motion.button
              type="button"
              initial={{ scale: 0.95 }}
              animate={{ scale: 1 }}
              onClick={onSubmit}
              className="flex items-center gap-1.5 rounded-xl bg-green-600 px-5 py-2.5 text-sm font-medium text-white shadow-lg shadow-green-600/25 transition-colors hover:bg-green-700 active:scale-[0.97]"
            >
              <Send className="h-4 w-4" />
              {submitLabel}
            </motion.button>
          ) : (
            <button
              type="button"
              onClick={onNext}
              disabled={nextDisabled}
              className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-30"
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
