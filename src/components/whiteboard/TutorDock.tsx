import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  CircleDashed,
  Eraser,
  Hand,
  Highlighter,
  PenLine,
  Redo2,
  Trash2,
  Undo2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { INK_COLORS, inkColorCss, type InkColorKey } from "@/lib/whiteboard-tutor";
import type { InkTool } from "./InkLayer";

interface ToolDefinition {
  id: InkTool;
  label: string;
  icon: LucideIcon;
}

const TOOLS: ToolDefinition[] = [
  { id: "hand", label: "Scroll and select", icon: Hand },
  { id: "pen", label: "Pen", icon: PenLine },
  { id: "marker", label: "Highlighter", icon: Highlighter },
  { id: "lasso", label: "Circle something to ask", icon: CircleDashed },
  { id: "eraser", label: "Eraser", icon: Eraser },
];

interface TutorDockProps {
  tool: InkTool;
  onToolChange: (tool: InkTool) => void;
  color: InkColorKey;
  onColorChange: (color: InkColorKey) => void;
  canUndo: boolean;
  onUndo: () => void;
  canRedo: boolean;
  onRedo: () => void;
  canClear: boolean;
  onClear: () => void;
  /** Colour palette visibility; tapping the active pen/highlighter toggles it. */
  paletteOpen: boolean;
}

/**
 * The iOS-style dock: one glass pill, a spring pill that slides to the active
 * tool, and a colour palette that springs up from behind it. History and clear
 * sit on the right so the destructive action is never next to the pen.
 */
export function TutorDock({
  tool,
  onToolChange,
  color,
  onColorChange,
  canUndo,
  onUndo,
  canRedo,
  onRedo,
  canClear,
  onClear,
  paletteOpen,
}: TutorDockProps) {
  const reduceMotion = useReducedMotion();
  const showPalette = paletteOpen && (tool === "pen" || tool === "marker");
  const spring = reduceMotion
    ? { duration: 0 }
    : { type: "spring" as const, stiffness: 520, damping: 34 };

  return (
    <>
      <AnimatePresence>
        {showPalette && (
          <div className="absolute bottom-[4.4rem] left-1/2 z-40 -translate-x-1/2">
            <motion.div
              initial={reduceMotion ? false : { opacity: 0, y: 8, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.96 }}
              transition={spring}
              className="stream-glass-dock flex items-center gap-1 rounded-full px-2 py-1.5"
              role="group"
              aria-label="Ink colour"
            >
              {INK_COLORS.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  onClick={() => onColorChange(entry.key)}
                  aria-label={`${entry.label} ink`}
                  aria-pressed={color === entry.key}
                  className={cn(
                    "grid h-9 w-9 place-items-center rounded-full transition-transform active:scale-90",
                    color === entry.key && "bg-foreground/10",
                  )}
                >
                  <span
                    className={cn(
                      "h-5 w-5 rounded-full border-2",
                      color === entry.key ? "border-foreground/70" : "border-white/60",
                    )}
                    style={{ backgroundColor: inkColorCss(entry.key) }}
                  />
                </button>
              ))}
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
              {entry.id === "pen" && (
                <span
                  className="absolute bottom-1 right-1 z-10 h-1.5 w-1.5 rounded-full ring-1 ring-background"
                  style={{ backgroundColor: inkColorCss(color) }}
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}

        <span className="mx-0.5 h-6 w-px bg-border/60" aria-hidden="true" />

        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Undo stroke"
          title="Undo"
          className="grid h-9 w-9 place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground disabled:opacity-30"
        >
          <Undo2 className="h-[17px] w-[17px]" strokeWidth={2} />
        </button>
        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label="Redo stroke"
          title="Redo"
          className="grid h-9 w-9 place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground disabled:opacity-30"
        >
          <Redo2 className="h-[17px] w-[17px]" strokeWidth={2} />
        </button>
        <button
          type="button"
          onClick={onClear}
          disabled={!canClear}
          aria-label="Clear board ink"
          title="Clear ink"
          className="grid h-9 w-9 place-items-center rounded-full text-muted-foreground transition-colors hover:text-destructive disabled:opacity-30"
        >
          <Trash2 className="h-[17px] w-[17px]" strokeWidth={2} />
        </button>
      </div>
    </>
  );
}
