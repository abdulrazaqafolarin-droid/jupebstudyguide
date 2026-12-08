import { motion, useReducedMotion } from "framer-motion";
import {
  BarChart3,
  Lightbulb,
  PenLine,
  RefreshCw,
  Target,
  BookOpen,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { CompanionActionIcon, CompanionQuickAction } from "@/lib/companion";

const ACTION_ICONS: Record<CompanionActionIcon, typeof PenLine> = {
  target: Target,
  pen: PenLine,
  refresh: RefreshCw,
  lightbulb: Lightbulb,
  book: BookOpen,
  chart: BarChart3,
};

interface CompanionQuickActionsProps {
  actions: CompanionQuickAction[];
  onAction: (action: CompanionQuickAction) => void;
  disabled?: boolean;
  className?: string;
}

/**
 * Kito's contextual suggestion chips. Actions either send a prepared prompt
 * or navigate (whiteboard, due-question review), so the tutor doubles as the
 * app's study launcher.
 */
export function CompanionQuickActions({
  actions,
  onAction,
  disabled = false,
  className,
}: CompanionQuickActionsProps) {
  const reduceMotion = useReducedMotion();
  return (
    <div
      className={cn("grid w-full grid-cols-2 gap-2", className)}
      role="group"
      aria-label="Suggested next steps"
    >
      {actions.map((action, index) => {
        const Icon = ACTION_ICONS[action.icon] ?? Lightbulb;
        return (
          <motion.button
            key={action.id}
            type="button"
            onClick={() => onAction(action)}
            disabled={disabled}
            whileHover={disabled || reduceMotion ? undefined : { scale: 1.03, borderColor: "hsla(38, 92%, 50%, 0.4)" }}
            whileTap={disabled || reduceMotion ? undefined : { scale: 0.97 }}
            initial={reduceMotion ? false : { opacity: 0, y: 10, scale: 0.95 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1, transition: { type: "spring", stiffness: 200, damping: 24, delay: 0.05 * index } }}
            className={cn(
              "flex min-h-12 items-start gap-1.5 rounded-lg border border-white/10 bg-white/[0.03]",
              "p-2 text-left text-xs transition-colors",
              "hover:bg-primary/[0.06] hover:text-foreground",
              "disabled:cursor-not-allowed disabled:opacity-50",
            )}
          >
            <Icon className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
            <span className="min-w-0">
              <span className="block font-medium leading-tight text-foreground">{action.label}</span>
              <span className="mt-0.5 block text-[10px] leading-tight text-muted-foreground">
                {action.description}
              </span>
            </span>
          </motion.button>
        );
      })}
    </div>
  );
}
