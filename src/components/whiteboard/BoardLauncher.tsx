import type { LucideIcon } from "lucide-react";
import { Atom, BookOpen, Camera, Dna, FlaskConical, Landmark, Play, Sigma } from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { updateGlassTilt, resetGlassTilt } from "@/lib/glassTilt";
import { launcherPrompt, type WhiteboardProgram } from "@/lib/whiteboard-tutor";
import { cn } from "@/lib/utils";
import { TutorOrb } from "./TutorOrb";

interface LauncherTile {
  id: string;
  label: string;
  icon: LucideIcon;
  surface: string;
  iconClass: string;
}

const JUPEB_SUBJECT_TILES: LauncherTile[] = [
  {
    id: "physics",
    label: "Physics",
    icon: Atom,
    surface: "bg-gradient-to-br from-physics/30 via-physics/5 to-card border-physics/30",
    iconClass: "text-physics",
  },
  {
    id: "chemistry",
    label: "Chemistry",
    icon: FlaskConical,
    surface: "bg-gradient-to-br from-chemistry/30 via-chemistry/5 to-card border-chemistry/30",
    iconClass: "text-chemistry",
  },
  {
    id: "biology",
    label: "Biology",
    icon: Dna,
    surface: "bg-gradient-to-br from-biology/30 via-biology/5 to-card border-biology/30",
    iconClass: "text-biology",
  },
  {
    id: "mathematics",
    label: "Maths",
    icon: Sigma,
    surface: "bg-gradient-to-br from-math/30 via-math/5 to-card border-math/30",
    iconClass: "text-math",
  },
];

const JAMB_SUBJECT_TILES: LauncherTile[] = [
  {
    id: "english",
    label: "English",
    icon: BookOpen,
    surface: "bg-gradient-to-br from-primary/30 via-primary/5 to-card border-primary/30",
    iconClass: "text-primary",
  },
  {
    id: "mathematics",
    label: "Maths",
    icon: Sigma,
    surface: "bg-gradient-to-br from-math/30 via-math/5 to-card border-math/30",
    iconClass: "text-math",
  },
  {
    id: "physics",
    label: "Physics",
    icon: Atom,
    surface: "bg-gradient-to-br from-physics/30 via-physics/5 to-card border-physics/30",
    iconClass: "text-physics",
  },
  {
    id: "chemistry",
    label: "Chemistry",
    icon: FlaskConical,
    surface: "bg-gradient-to-br from-chemistry/30 via-chemistry/5 to-card border-chemistry/30",
    iconClass: "text-chemistry",
  },
  {
    id: "biology",
    label: "Biology",
    icon: Dna,
    surface: "bg-gradient-to-br from-biology/30 via-biology/5 to-card border-biology/30",
    iconClass: "text-biology",
  },
  {
    id: "government",
    label: "Government",
    icon: Landmark,
    surface: "bg-gradient-to-br from-accent/30 via-accent/5 to-card border-accent/30",
    iconClass: "text-accent",
  },
];

interface BoardLauncherProps {
  program: WhiteboardProgram;
  recentTitle?: string | null;
  onStart: (subject: string, prompt: string) => void;
  onPhoto: () => void;
  onResume: () => void;
}

/**
 * The board's home state, built like an iPhone home screen: squircle icons in
 * a four-column grid, labels underneath, spring press and a mouse-only tilt.
 * Tapping a tile starts the lesson immediately — no extra confirmation sheet.
 */
export function BoardLauncher({ program, recentTitle, onStart, onPhoto, onResume }: BoardLauncherProps) {
  const reduceMotion = useReducedMotion();
  const subjects = program === "jamb" ? JAMB_SUBJECT_TILES : JUPEB_SUBJECT_TILES;

  const container = {
    hidden: {},
    show: { transition: { staggerChildren: reduceMotion ? 0 : 0.045, delayChildren: 0.05 } },
  };
  const item = {
    hidden: { opacity: 0, y: reduceMotion ? 0 : 14, scale: reduceMotion ? 1 : 0.94 },
    show: {
      opacity: 1,
      y: 0,
      scale: 1,
      transition: { type: "spring" as const, stiffness: 420, damping: 28 },
    },
  };

  const renderTile = (
    { tile, onClick, hint }: { tile: LauncherTile; onClick: () => void; hint: string },
  ) => {
    const Icon = tile.icon;
    return (
      <motion.button
        key={tile.id}
        type="button"
        variants={item}
        whileTap={reduceMotion ? undefined : { scale: 0.92 }}
        transition={{ type: "spring", stiffness: 520, damping: 30 }}
        onClick={onClick}
        className="group flex flex-col items-center gap-2 text-center outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background rounded-2xl"
        aria-label={hint}
      >
        <span
          onPointerMove={updateGlassTilt}
          onPointerLeave={resetGlassTilt}
          className={cn("launcher-tile grid aspect-square w-full place-items-center", tile.surface)}
          style={{
            transform: "perspective(560px) rotateX(var(--glass-tilt-y, 0deg)) rotateY(var(--glass-tilt-x, 0deg))",
          }}
        >
          <Icon className={cn("h-7 w-7 sm:h-8 sm:w-8", tile.iconClass)} strokeWidth={1.9} />
        </span>
        <span className="w-full truncate text-[11px] font-medium leading-tight text-foreground/75">
          {tile.label}
        </span>
      </motion.button>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col justify-center">
      <div className="mb-5 text-center sm:mb-7">
        <TutorOrb size={56} className="mx-auto mb-3" decorative />
        <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
          What should we work through?
        </h2>
        <p className="mx-auto mt-1.5 max-w-sm text-sm text-muted-foreground">
          Tap a subject and your tutor will talk it through while drawing the lesson on the board.
        </p>
      </div>

      <motion.div
        variants={container}
        initial={reduceMotion ? false : "hidden"}
        animate="show"
        className="mx-auto grid w-full max-w-md grid-cols-4 gap-x-3 gap-y-5 sm:max-w-xl sm:grid-cols-6 sm:gap-x-5"
      >
        {subjects.map((tile) =>
          renderTile({
            tile,
            onClick: () => onStart(tile.label, launcherPrompt(tile.label, program)),
            hint: `Start a ${tile.label} lesson`,
          }),
        )}

        {renderTile({
          tile: {
            id: "photo",
            label: "Photo",
            icon: Camera,
            surface: "bg-gradient-to-br from-foreground/10 via-card to-card border-foreground/10",
            iconClass: "text-foreground/70",
          },
          onClick: onPhoto,
          hint: "Solve a question from a photo",
        })}

        {recentTitle &&
          renderTile({
            tile: {
              id: "resume",
              label: "Resume",
              icon: Play,
              surface: "bg-gradient-to-br from-accent/30 via-accent/5 to-card border-accent/30",
              iconClass: "text-accent",
            },
            onClick: onResume,
            hint: `Resume ${recentTitle}`,
          })}
      </motion.div>

      <p className="mx-auto mt-6 max-w-xs text-center text-[11px] leading-relaxed text-muted-foreground/80">
        Write on the board with your finger, then ask a follow-up whenever something is unclear.
      </p>
    </div>
  );
}
