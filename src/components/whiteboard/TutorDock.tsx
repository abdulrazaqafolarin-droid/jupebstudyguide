import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { CircleDashed, Crosshair, Hand, Pause, Play } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { InkTool } from "./InkLayer";

interface ToolDefinition {
  id: InkTool;
  label: string;
  icon: LucideIcon;
}

/** Only the two tools a student needs on a teaching board. */
const TOOLS: ToolDefinition[] = [
  { id: "hand", label: "Scroll the board", icon: Hand },
  { id: "lasso", label: "Circle something to ask", icon: CircleDashed },
];

interface TutorDockProps {
  tool: InkTool;
  onToolChange: (tool: InkTool) => void;
  /** True while the lesson is paused (voice, chalk and pacing all frozen). */
  paused: boolean;
  /** Pause is only meaningful while a live lesson is actually playing. */
  pauseAvailable: boolean;
  onTogglePause: () => void;
  /** Snap the camera back to the newest writing. */
  onFollowTutor: () => void;
}

/**
 * The teaching dock: scroll, circle-to-ask, pause and follow. Drawing tools
 * are gone — the tutor does the drawing; the student asks. The view control
 * springs up the same glass box the colour palette used to pop out of.
 */
export function TutorDock({
  tool,
  onToolChange,
  paused,
  pauseAvailable,
  onTogglePause,
  onFollowTutor,
}: TutorDockProps) {
  const reduceMotion = useReducedMotion();
  const [viewOpen, setViewOpen] = useState(false);
  const spring = reduceMotion
    ? { duration: 0 }
    : { type: "spring" as const, stiffness: 520, damping: 34 };

  return (
    <>
      <AnimatePresence>
        {viewOpen && (
          <div className="absolute bottom-[4.4rem] left-1/2 z-40 -translate-x-1/2">
            <motion.div
              initial={reduceMotion ? false : { opacity: 0, y: 8, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.96 }}
              transition={spring}
              className="stream-glass-dock flex w-56 flex-col gap-1 rounded-2xl p-2"
              role="group"
              aria-label="Board view"
            >
              <button
                type="button"
                onClick={() => {
                  onFollowTutor();
                  setViewOpen(false);
                }}
                className="flex min-h-10 items-center gap-2 rounded-xl bg-background/10 px-2.5 text-left transition-colors hover:bg-background/20"
              >
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary/20 text-primary">
                  <Crosshair className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11.5px] font-semibold leading-tight text-foreground">
                    Follow the tutor
                  </span>
                  <span className="block text-[9.5px] leading-tight text-muted-foreground">
                    Snap back to the newest step
                  </span>
                </span>
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <div
        className="stream-glass-dock absolute bottom-2.5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-0.5 rounded-full px-1 py-1.5"
        role="toolbar"
        aria-label="Whiteboard tools"
      >
        {TOOLS.map((entry) => {
          const Icon = entry.icon;
          const active = tool === entry.id;
          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => onToolChange(entry.id)}
              aria-label={entry.label}
              aria-pressed={active}
              title={entry.label}
              className={cn(
                "relative grid h-10 w-10 place-items-center rounded-full transition-colors",
                active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {active && (
                <motion.span
                  layoutId="whiteboard-dock-pill"
                  className="absolute inset-0 rounded-full bg-background/85 shadow-sm ring-1 ring-border/60"
                  transition={spring}
                />
              )}
              <Icon className="relative z-10 h-[18px] w-[18px]" strokeWidth={2} />
            </button>
          );
        })}

        <span className="mx-0.5 h-6 w-px bg-border/60" aria-hidden="true" />

        <button
          type="button"
          onClick={onTogglePause}
          disabled={!pauseAvailable}
          aria-label={paused ? "Continue the lesson" : "Pause the lesson"}
          aria-pressed={paused}
          title={paused ? "Continue lesson" : "Pause lesson"}
          className={cn(
            "grid h-10 w-10 place-items-center rounded-full transition-colors",
            paused
              ? "bg-primary/15 text-primary"
              : "text-muted-foreground hover:text-foreground",
            !pauseAvailable && "opacity-35",
          )}
        >
          {paused ? (
            <Play className="h-[18px] w-[18px] fill-current" strokeWidth={2} />
          ) : (
            <Pause className="h-[18px] w-[18px] fill-current" strokeWidth={2} />
          )}
        </button>

        <button
          type="button"
          onClick={() => setViewOpen((open) => !open)}
          aria-label="Board view and follow the tutor"
          aria-expanded={viewOpen}
          title="Follow the tutor"
          className={cn(
            "grid h-10 w-10 place-items-center rounded-full transition-colors",
            viewOpen ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground",
          )}
        >
          <Crosshair className="h-[18px] w-[18px]" strokeWidth={2} />
        </button>
      </div>
    </>
  );
}
