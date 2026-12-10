import { useReducedMotion } from "framer-motion";
import type { CSSProperties } from "react";
import { PenLine, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

export type TutorOrbState = "idle" | "thinking" | "speaking" | "drawing" | "error";

interface TutorOrbProps {
  state?: TutorOrbState;
  /** Rendered diameter in CSS pixels. */
  size?: number;
  className?: string;
  /** Decorative orbs (headers, banners) should not be announced twice. */
  decorative?: boolean;
}

const STATE_LABELS: Record<TutorOrbState, string> = {
  idle: "Tutor is ready",
  thinking: "Tutor is thinking",
  speaking: "Tutor is explaining",
  drawing: "Tutor is drawing on the board",
  error: "Tutor hit a problem",
};

/**
 * The tutor's presence. Original to this app: a warm glass orb with blinking
 * eyes that swaps to a waveform while explaining and a pen while drawing.
 * Every loop is transform/opacity only and is frozen under reduced motion.
 */
export function TutorOrb({ state = "idle", size = 44, className, decorative = false }: TutorOrbProps) {
  const reduceMotion = useReducedMotion();

  return (
    <span
      className={cn(
        "tutor-orb shrink-0",
        reduceMotion && "tutor-orb--still",
        state === "error" && "tutor-orb--error",
        className,
      )}
      style={{ "--orb-size": `${size}px` } as CSSProperties}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : STATE_LABELS[state]}
      aria-hidden={decorative || undefined}
    >
      {state === "speaking" ? (
        <span className="tutor-orb__bars" aria-hidden="true">
          <span className="tutor-orb__bar" />
          <span className="tutor-orb__bar" />
          <span className="tutor-orb__bar" />
          <span className="tutor-orb__bar" />
        </span>
      ) : state === "thinking" ? (
        <span className="tutor-orb__dots" aria-hidden="true">
          <span className="tutor-orb__dot" />
          <span className="tutor-orb__dot" />
          <span className="tutor-orb__dot" />
        </span>
      ) : state === "drawing" ? (
        <span className="tutor-orb__glyph" aria-hidden="true">
          <PenLine size={Math.max(14, size * 0.38)} strokeWidth={2.4} />
        </span>
      ) : state === "error" ? (
        <span className="tutor-orb__glyph" aria-hidden="true">
          <Sparkles size={Math.max(14, size * 0.34)} strokeWidth={2.2} />
        </span>
      ) : (
        <span className="tutor-orb__face" aria-hidden="true">
          <span className="tutor-orb__eye" />
          <span className="tutor-orb__eye" />
        </span>
      )}
    </span>
  );
}
