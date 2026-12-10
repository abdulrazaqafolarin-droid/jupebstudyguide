import { Link } from "react-router-dom";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { TutorOrb } from "./TutorOrb";

interface WhiteboardTutorSpotlightProps {
  to: string;
  className?: string;
  /** Tighter copy for dense home screens. */
  compact?: boolean;
}

/**
 * Home-screen entry point for the whiteboard. It carries the same slate-and-
 * paper language as the board's own entry: the tutor card is the only dark
 * surface on the dashboard, and its little board is already mid-explanation.
 * Original art only — nothing here is borrowed from another product.
 */
export function WhiteboardTutorSpotlight({ to, className, compact = false }: WhiteboardTutorSpotlightProps) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      whileTap={reduceMotion ? undefined : { scale: 0.988 }}
      transition={{ type: "spring", stiffness: 480, damping: 30 }}
      className={cn("relative", className)}
    >
      <Link
        to={to}
        className={cn("wb-spotlight group", compact && "wb-spotlight--compact")}
        aria-label="Open your board — Whiteboard Tutor"
      >
        <span className="wb-spotlight-grid" aria-hidden="true" />
        <span className="wb-spotlight-glow" aria-hidden="true" />

        <span className="wb-spotlight-copy">
          <span className="wb-spotlight-eyebrow">
            <span className="wb-live-dot" aria-hidden="true" />
            Live AI tutor
          </span>
          <span className="wb-spotlight-title">Whiteboard Tutor</span>
          <span className="wb-spotlight-sub">
            {compact
              ? "Ask anything. Watch it get drawn."
              : "Ask anything. Your tutor explains while the board fills in."}
          </span>
          <span className="wb-spotlight-cta">
            Open your board
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </span>

        <span className="wb-spotlight-art" aria-hidden="true">
          <span className="wb-spotlight-paper">
            <span className="wb-spotlight-eq">F = ma</span>
            <span className="wb-spotlight-line" />
            <span className="wb-spotlight-line wb-spotlight-line--short" />
            <svg className="wb-spotlight-plot" viewBox="0 0 90 40" fill="none">
              <path
                d="M8 4v32h74"
                stroke="currentColor"
                strokeOpacity="0.28"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
              <path
                d="M14 32c16-25 34-24 58-5"
                stroke="hsl(var(--accent))"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <circle cx="53" cy="17" r="2.6" fill="hsl(var(--primary))" />
            </svg>
          </span>
          <TutorOrb size={compact ? 38 : 46} className="wb-spotlight-orb" decorative />
        </span>

        <span className="wb-spotlight-sheen" aria-hidden="true" />
      </Link>
    </motion.div>
  );
}
