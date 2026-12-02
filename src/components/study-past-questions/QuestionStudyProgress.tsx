import { motion } from "framer-motion";
import { Grid3X3 } from "lucide-react";

interface QuestionStudyProgressProps {
  questionLabel: string;
  answeredLabel: string;
  progress: number;
  onJump: () => void;
}

export function QuestionStudyProgress({
  questionLabel,
  answeredLabel,
  progress,
  onJump,
}: QuestionStudyProgressProps) {
  const safeProgress = Math.max(0, Math.min(100, progress));

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="truncate text-xs tabular-nums text-muted-foreground">{questionLabel}</span>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{answeredLabel}</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted/50">
          <motion.div
            className="h-full rounded-full bg-gradient-to-r from-primary to-accent"
            initial={false}
            animate={{ width: `${safeProgress}%` }}
            transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1] }}
          />
        </div>
      </div>
      <button
        type="button"
        onClick={onJump}
        className="shrink-0 rounded-lg p-2 transition-colors hover:bg-accent active:scale-[0.97]"
        aria-label="Jump to question"
      >
        <Grid3X3 className="h-5 w-5 text-muted-foreground" />
      </button>
    </div>
  );
}
