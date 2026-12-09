import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check, Minus, X } from "lucide-react";

export interface QuestionJumpGridItem {
  id: string;
  label: string;
  answered: boolean;
}

interface QuestionJumpGridProps {
  isOpen: boolean;
  items: QuestionJumpGridItem[];
  currentIndex: number;
  onClose: () => void;
  onSelect: (index: number) => void;
}

export function QuestionJumpGrid({
  isOpen,
  items,
  currentIndex,
  onClose,
  onSelect,
}: QuestionJumpGridProps) {
  const reduceMotion = useReducedMotion();
  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={reduceMotion ? false : { scale: 0.94, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { scale: 0.94, opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.2, ease: [0.23, 1, 0.32, 1] }}
            role="dialog"
            aria-modal="true"
            aria-label="Jump to question"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-border bg-card p-5 shadow-xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Jump to Question</h3>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close question navigator"
                className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-5 gap-2">
              {items.map((item, index) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelect(index)}
                  aria-label={`Jump to question ${item.label}`}
                  aria-current={currentIndex === index ? "step" : undefined}
                  className={`flex aspect-square w-full items-center justify-center rounded-lg border text-xs font-medium transition-all active:scale-[0.95] ${
                    currentIndex === index
                      ? "border-primary bg-primary/10 text-primary ring-2 ring-primary ring-offset-2 ring-offset-background"
                      : item.answered
                        ? "border-green-500/30 bg-green-500/20 text-green-700 dark:text-green-300"
                        : "border-border bg-secondary/50 text-muted-foreground hover:bg-secondary"
                  }`}
                >
                  {item.answered && currentIndex !== index ? <Check className="h-3.5 w-3.5" /> : item.label}
                </button>
              ))}
            </div>
            <div className="mt-4 flex items-center gap-4 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Check className="h-3 w-3 text-green-500" /> Answered
              </span>
              <span className="inline-flex items-center gap-1">
                <Minus className="h-3 w-3" /> Unanswered
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
