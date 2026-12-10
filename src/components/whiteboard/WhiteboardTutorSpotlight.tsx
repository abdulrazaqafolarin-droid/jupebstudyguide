import { Link } from "react-router-dom";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowRight, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { TutorOrb } from "./TutorOrb";

interface WhiteboardTutorSpotlightProps {
  to: string;
  className?: string;
  /** Tighter copy for dense home screens. */
  compact?: boolean;
}

/**
 * Home-screen entry point for the whiteboard. It is the only place the tutor
 * orb appears outside the workspace, so the feature reads as a live presence
 * rather than another card in the tool grid.
 */
export function WhiteboardTutorSpotlight({ to, className, compact = false }: WhiteboardTutorSpotlightProps) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      whileTap={reduceMotion ? undefined : { scale: 0.985 }}
      transition={{ type: "spring", stiffness: 480, damping: 30 }}
      className={cn("relative", className)}
    >
      <Link
        to={to}
        className="group relative flex items-center gap-3.5 overflow-hidden rounded-2xl border border-primary/25 bg-gradient-to-r from-primary/[0.11] via-card/70 to-accent/[0.11] p-3.5 shadow-sm transition-colors hover:border-primary/40 sm:p-4"
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -left-6 -top-8 h-24 w-24 rounded-full bg-primary/15 blur-2xl"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-10 right-10 h-24 w-24 rounded-full bg-accent/10 blur-2xl"
        />

        <TutorOrb size={compact ? 44 : 52} decorative className="relative" />

        <span className="relative min-w-0 flex-1">
          <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">
            <Sparkles className="h-3 w-3" />
            Live AI tutor
          </span>
          <span className="mt-0.5 block text-[15px] font-bold leading-tight">Whiteboard Tutor</span>
          <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
            {compact
              ? "Ask anything — the tutor explains and draws it out."
              : "Ask anything — your tutor explains out loud and draws each step on the board."}
          </span>
        </span>

        <span className="relative grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary/10 text-primary transition-transform group-hover:translate-x-0.5">
          <ArrowRight className="h-4 w-4" />
        </span>
      </Link>
    </motion.div>
  );
}
