import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Plus, Trash2, X } from "lucide-react";
import { formatSessionDate, type WhiteboardSession } from "@/lib/whiteboard-tutor";
import { cn } from "@/lib/utils";

interface HistoryDrawerProps {
  open: boolean;
  sessions: WhiteboardSession[];
  onClose: () => void;
  onOpen: (session: WhiteboardSession) => void;
  onDelete: (id: string) => void;
  onNew: () => void;
}

/**
 * Lesson history as a native-style sheet: slides in from the right, scrim
 * behind, tap a lesson to reopen it (transcript, board and ink all restored).
 */
export function HistoryDrawer({
  open,
  sessions,
  onClose,
  onOpen,
  onDelete,
  onNew,
}: HistoryDrawerProps) {
  const reduceMotion = useReducedMotion();

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[70] flex justify-end"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
        >
          <button
            type="button"
            className="absolute inset-0 bg-foreground/35 backdrop-blur-[2px]"
            onClick={onClose}
            aria-label="Close lesson history"
          />
          <motion.aside
            initial={reduceMotion ? { opacity: 0 } : { x: "100%" }}
            animate={reduceMotion ? { opacity: 1 } : { x: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { x: "100%" }}
            transition={{ type: "spring", stiffness: 380, damping: 36 }}
            className="relative flex h-full w-[88%] max-w-sm flex-col border-l border-border/60 bg-card/95 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl backdrop-blur-2xl"
            role="dialog"
            aria-modal="true"
            aria-label="Lesson history"
          >
            <header className="flex items-center justify-between px-4 pb-2 pt-[max(1rem,env(safe-area-inset-top))]">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-primary">Whiteboard</p>
                <h2 className="text-lg font-bold">Lesson history</h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="grid h-9 w-9 place-items-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
                aria-label="Close"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
              {sessions.length === 0 ? (
                <div className="mt-10 px-6 text-center">
                  <p className="text-sm font-medium">No lessons yet</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Start a lesson from a subject tile or a photo and it will be saved here.
                  </p>
                </div>
              ) : (
                <ul className="space-y-1.5">
                  {sessions.map((session) => (
                    <li key={session.id}>
                      <div
                        className={cn(
                          "group flex w-full items-center gap-2 rounded-xl border border-transparent px-2 py-2 transition-colors",
                          "hover:border-border/60 hover:bg-secondary/50",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => onOpen(session)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="truncate text-[13px] font-semibold">{session.title}</p>
                          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                            {[session.subject, formatSessionDate(session.updatedAt)]
                              .filter(Boolean)
                              .join(" · ")}
                            {session.board ? ` · ${session.board.steps.length} notes` : ""}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDelete(session.id)}
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted-foreground/70 transition-colors hover:bg-destructive/10 hover:text-destructive"
                          aria-label={`Delete ${session.title}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border-t border-border/50 px-3 pt-3">
              <button
                type="button"
                onClick={onNew}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-transform active:scale-[0.98]"
              >
                <Plus className="h-4 w-4" />
                New lesson
              </button>
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
