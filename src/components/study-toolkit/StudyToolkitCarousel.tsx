import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Pause,
  PenLine,
  Play,
  TrendingUp,
  Users,
  Zap,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { motion, useReducedMotion } from "framer-motion";
import { useOnScreen } from "@/hooks/useOnScreen";
import { usePageActivity } from "@/hooks/usePageActivity";
import { useScrollCache } from "@/hooks/useScrollCache";
import { resetGlassTilt, updateGlassTilt } from "@/lib/glassTilt";
import type { ExamProgramId } from "@/lib/exam-program";
import { cn } from "@/lib/utils";

/**
 * Every slide leads somewhere real. Routes are per-programme so the JUPEB and
 * JAMB dashboards each open their own surface.
 */
const STUDY_TOOLKIT_SLIDES = [
  {
    id: "questions",
    icon: BookOpen,
    title: "Past-question library",
    description: "Practise with the full published question bank for your selected programme.",
    detail: "Find questions, practise by subject and build familiarity with the exam.",
    accent: "primary",
    eyebrow: "A library built for practice",
    artworkCaption: "Explore by subject",
    actionLabel: "Open library",
    route: { jupeb: "/past-questions", jamb: "/jamb/past-questions" },
  },
  {
    id: "progress",
    icon: TrendingUp,
    title: "Study progress tracking",
    description: "Keep track of your learning, revision and areas that need more attention.",
    detail: "See how your preparation is moving and know which topics deserve another look.",
    accent: "accent",
    eyebrow: "See how far you have come",
    artworkCaption: "Keep your momentum",
    actionLabel: "Open stats",
    route: { jupeb: "/stats", jamb: "/jamb/stats" },
  },
  {
    id: "cbt",
    icon: Zap,
    title: "Quizzes and CBT practice",
    description: "Build speed and confidence with practice sessions and exam-style tests.",
    detail: "Test what you know and get comfortable answering under exam-style conditions.",
    accent: "violet",
    eyebrow: "Turn practice into confidence",
    artworkCaption: "Practise with purpose",
    actionLabel: "Start practice",
    route: { jupeb: "/past-questions", jamb: "/jamb/cbt/setup" },
  },
  {
    id: "revision",
    icon: Check,
    title: "Revision cards",
    description: "Revisit important questions and strengthen long-term recall.",
    detail: "Keep key ideas close and make revision easier to return to.",
    accent: "sky",
    eyebrow: "Make important ideas stick",
    artworkCaption: "Recall it with confidence",
    actionLabel: "Review due",
    route: { jupeb: "/past-questions?review=due", jamb: "/jamb/past-questions?review=due" },
  },
  {
    id: "whiteboard",
    icon: PenLine,
    title: "Whiteboard working",
    description: "Sketch problems by hand and ask Kito to check your working.",
    detail: "Draw, annotate and reason visually — then get a hint, not the answer.",
    accent: "primary",
    eyebrow: "Think it through on canvas",
    artworkCaption: "Sketch, then check",
    actionLabel: "Open whiteboard",
    route: { jupeb: "/whiteboard", jamb: "/jamb/whiteboard" },
  },
  {
    id: "community",
    icon: Users,
    title: "Friends and classmates",
    description: "Chat, connect and stay in touch with people preparing alongside you.",
    detail: "Share the journey, exchange ideas and keep each other motivated.",
    accent: "amber",
    eyebrow: "Better together",
    artworkCaption: "Learn alongside others",
    actionLabel: "Open friends",
    route: { jupeb: "/friends", jamb: "/jamb/friends" },
  },
] as const;

type StudyToolkitSlide = (typeof STUDY_TOOLKIT_SLIDES)[number];

/** Shared count so plan copy never drifts from the actual slide list. */
export const STUDY_TOOLKIT_SLIDE_COUNT = STUDY_TOOLKIT_SLIDES.length;

const accentStyles: Record<
  StudyToolkitSlide["accent"],
  { wash: string; dot: string }
> = {
  primary: {
    wash: "from-primary/10 via-primary/[0.04] to-transparent",
    dot: "bg-primary",
  },
  accent: {
    wash: "from-accent/10 via-accent/[0.04] to-transparent",
    dot: "bg-accent",
  },
  violet: {
    wash: "from-violet-500/10 via-violet-500/[0.04] to-transparent",
    dot: "bg-violet-500",
  },
  sky: {
    wash: "from-sky-500/10 via-sky-500/[0.04] to-transparent",
    dot: "bg-sky-500",
  },
  amber: {
    wash: "from-amber-500/10 via-amber-500/[0.04] to-transparent",
    dot: "bg-amber-500",
  },
};

function ToolkitArtwork({ benefit }: { benefit: StudyToolkitSlide }) {
  const Icon = benefit.icon;
  return (
    <div className={cn("benefit-artwork", `benefit-artwork--${benefit.id}`)} aria-hidden="true">
      <span className="benefit-artwork-orbit benefit-artwork-orbit--outer" />
      <span className="benefit-artwork-orbit benefit-artwork-orbit--inner" />
      <span className="benefit-artwork-icon">
        <Icon className="h-9 w-9 sm:h-11 sm:w-11" strokeWidth={1.7} />
      </span>
      <span className="benefit-artwork-spark benefit-artwork-spark--one" />
      <span className="benefit-artwork-spark benefit-artwork-spark--two" />
    </div>
  );
}

interface StudyToolkitCarouselProps {
  compact?: boolean;
  /** Optional visibility provided by a parent observer. */
  active?: boolean;
  className?: string;
  headingLevel?: "h2" | "h3" | "h4";
  eyebrow?: string;
  title?: string;
  description?: string;
  ariaLabel?: string;
  /** Selects each slide's destination route. */
  programId?: ExamProgramId;
}

/**
 * The five-slide study toolkit showcase. It is shared by the subscription
 * screen and the JUPEB/JAMB home pages, so the slides, artwork, navigation
 * and glass motion exist in exactly one place.
 *
 * At rest the showcase keeps its full glass, ambient loops and autoplay. While
 * the page is actually moving, those loops yield to the scroll and resume as
 * soon as it settles, so the page stays smooth without changing the look.
 */
export function StudyToolkitCarousel({
  compact = false,
  active,
  className,
  headingLevel = "h4",
  eyebrow = "The rest of your toolkit",
  title = "Explore what else is included",
  description = "Swipe or use the arrows to explore.",
  ariaLabel = "Explore the rest of your study tools",
  programId = "jupeb",
}: StudyToolkitCarouselProps) {
  const navigate = useNavigate();
  const [sectionRef, sectionVisible] = useOnScreen<HTMLElement>("0px", active === undefined);
  useScrollCache(sectionRef);
  const pageBusy = usePageActivity();
  const inView = active ?? sectionVisible;
  const reduceMotionPreference = useReducedMotion();
  const reduceMotion = Boolean(reduceMotionPreference);

  const [activeIndex, setActiveIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isHoverPaused, setIsHoverPaused] = useState(false);
  const [isFocusPaused, setIsFocusPaused] = useState(false);
  const swipeStartX = useRef<number | null>(null);
  const benefits = STUDY_TOOLKIT_SLIDES;
  const count = benefits.length;
  const Heading = headingLevel;

  const goToNext = useCallback(() => {
    setActiveIndex((current) => (current + 1) % count);
  }, [count]);

  const goToPrevious = useCallback(() => {
    setActiveIndex((current) => (current - 1 + count) % count);
  }, [count]);

  const autoPlayActive =
    isPlaying && !isHoverPaused && !isFocusPaused && !reduceMotion && inView && !pageBusy;

  useEffect(() => {
    if (!autoPlayActive) return;
    const timer = window.setInterval(goToNext, 5600);
    return () => window.clearInterval(timer);
  }, [autoPlayActive, goToNext]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    swipeStartX.current = event.clientX;
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (swipeStartX.current === null) return;
    const distance = event.clientX - swipeStartX.current;
    swipeStartX.current = null;
    if (Math.abs(distance) < 48) return;
    if (distance < 0) goToNext();
    else goToPrevious();
  };

  const handlePointerCancel = () => {
    swipeStartX.current = null;
  };

  return (
    <section
      ref={sectionRef}
      aria-label={ariaLabel}
      className={cn(
        // At rest the slideshow is fully live; while the page moves, the
        // ambient loops yield so they never compete with the scroll.
        "relative mt-7",
        !inView && "subscription-idle",
        pageBusy && "subscription-scrolling",
        className,
      )}
    >
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-primary">
            <span className="h-1.5 w-1.5 rounded-full bg-primary shadow-[0_0_8px_hsl(var(--primary)/0.6)]" />
            {eyebrow}
          </span>
          <Heading className="mt-1 text-balance text-lg font-bold tracking-tight sm:text-xl">
            {title}
          </Heading>
          <p className="mt-1 text-xs text-muted-foreground">{description}</p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <span className="rounded-full border border-border/70 bg-background/65 px-3 py-1.5 text-[10px] font-bold tabular-nums text-muted-foreground">
            {String(activeIndex + 1).padStart(2, "0")} <span className="mx-1 opacity-50">/</span> {String(count).padStart(2, "0")}
          </span>
          <button
            type="button"
            onClick={() => setIsPlaying((playing) => !playing)}
            disabled={reduceMotion}
            aria-label={reduceMotion ? "Automatic slideshow motion disabled by reduced motion preference" : isPlaying ? "Pause slideshow" : "Play slideshow"}
            aria-pressed={isPlaying && !reduceMotion}
            className="ai-tutor-prompt-chip inline-flex h-11 w-11 items-center justify-center rounded-full border border-border/70 bg-background/70 text-foreground shadow-sm transition-[color,border-color,transform] duration-150 ease-out hover:border-primary/40 hover:text-primary active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            {isPlaying && !reduceMotion ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
        </div>
      </div>

      <div
        className={cn("benefits-carousel-viewport relative overflow-hidden", compact ? "h-[300px] sm:h-[320px]" : "h-[330px] sm:h-[355px] lg:h-[370px]")}
        onPointerEnter={(event) => {
          if (event.pointerType !== "touch") setIsHoverPaused(true);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "touch") setIsHoverPaused(false);
        }}
        onFocusCapture={() => setIsFocusPaused(true)}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsFocusPaused(false);
        }}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
      >
        <div className="benefits-carousel-glow benefits-carousel-glow--left" aria-hidden="true" />
        <div className="benefits-carousel-glow benefits-carousel-glow--right" aria-hidden="true" />

        {benefits.map((benefit, index) => {
          const relative = (index - activeIndex + count) % count;
          const position = relative === 0 ? 0 : relative === 1 ? 1 : relative === count - 1 ? -1 : relative < count / 2 ? 2 : -2;
          const isActive = position === 0;
          const visible = Math.abs(position) <= 1;
          const styles = accentStyles[benefit.accent];

          return (
            <motion.div
              key={benefit.id}
              className={cn(
                "benefit-carousel-card absolute inset-y-0 left-0 right-0 mx-auto w-[88%] max-w-[650px]",
                !visible && "benefit-card-quiet",
              )}
              aria-hidden={!isActive}
              initial={false}
              animate={{
                x: `${position * 68}%`,
                rotateY: position === 0 ? 0 : position * -17,
                rotateZ: position === 0 ? 0 : position * 1.8,
                scale: isActive ? 1 : position === 2 || position === -2 ? 0.78 : 0.84,
                opacity: isActive ? 1 : visible ? 0.56 : 0,
                zIndex: isActive ? 30 : 20 - Math.abs(position),
              }}
              transition={reduceMotion ? { duration: 0.01 } : { type: "spring", duration: 0.5, bounce: 0.15 }}
              style={{ pointerEvents: visible ? "auto" : "none" }}
            >
              <article
                className="benefit-glass-card relative flex h-full flex-col justify-center overflow-hidden rounded-[1.7rem] p-5 sm:rounded-[2rem] sm:p-7 lg:p-8"
                onPointerMove={updateGlassTilt}
                onPointerLeave={resetGlassTilt}
              >
                <div className={cn("benefit-glass-wash absolute inset-0 bg-gradient-to-br", styles.wash)} aria-hidden="true" />

                <div className="relative z-10 flex min-h-0 flex-1 items-center gap-2 sm:gap-5">
                  <div className="min-w-0 flex-1 py-3">
                    <p className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-primary">
                      <span className={cn("h-1.5 w-1.5 rounded-full", styles.dot)} />
                      {benefit.eyebrow}
                    </p>
                    <h5 className="mt-2 max-w-[18rem] text-balance text-xl font-bold leading-tight tracking-tight sm:text-2xl lg:text-[1.9rem]">
                      {benefit.title}
                    </h5>
                    <p className="mt-2 max-w-sm text-pretty text-xs leading-relaxed text-muted-foreground sm:text-sm">
                      {benefit.detail}
                    </p>
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <span className="inline-flex items-center gap-2 text-[10px] font-semibold text-foreground/75">
                        <span className="h-px w-6 bg-primary/70" />
                        {benefit.artworkCaption}
                      </span>
                      {isActive && (
                        <button
                          type="button"
                          onClick={() => navigate(benefit.route[programId])}
                          className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1.5 text-[11px] font-semibold text-primary transition-colors hover:bg-primary/15 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                        >
                          {benefit.actionLabel}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="hidden shrink-0 sm:block">
                    <ToolkitArtwork benefit={benefit} />
                  </div>
                </div>

                <div className="pointer-events-none absolute bottom-12 right-3 z-0 sm:hidden">
                  <ToolkitArtwork benefit={benefit} />
                </div>
              </article>
            </motion.div>
          );
        })}
      </div>

      <div className="mt-4 flex items-center justify-between gap-3">
        <div className="-my-2 flex items-center" role="group" aria-label="Choose a study tool slide">
          {benefits.map((benefit, index) => (
            <button
              key={benefit.id}
              type="button"
              onClick={() => setActiveIndex(index)}
              aria-label={`Go to slide ${index + 1}: ${benefit.title}`}
              aria-pressed={activeIndex === index}
              className="group flex h-11 items-center rounded-full px-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <span
                className={cn(
                  "block h-2 rounded-full transition-[width,background-color,box-shadow] duration-300 ease-out",
                  activeIndex === index
                    ? "w-7 bg-primary shadow-[0_0_12px_hsl(var(--primary)/0.4)]"
                    : "w-2 bg-border group-hover:bg-primary/50",
                )}
              />
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={goToPrevious}
            aria-label="Previous study tool"
            className="ai-tutor-prompt-chip inline-flex h-11 w-11 items-center justify-center rounded-full border border-border/70 bg-background/65 text-foreground shadow-sm transition-[color,border-color,transform] duration-150 ease-out hover:-translate-y-0.5 hover:border-primary/50 hover:text-primary active:translate-y-0 active:scale-[0.96] motion-reduce:active:translate-y-0 motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={goToNext}
            aria-label="Next study tool"
            className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-primary to-accent text-primary-foreground shadow-lg shadow-primary/25 transition-[box-shadow,transform] duration-150 ease-out hover:-translate-y-0.5 hover:shadow-xl active:translate-y-0 active:scale-[0.96] motion-reduce:active:translate-y-0 motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        Showing {benefits[activeIndex].title}, slide {activeIndex + 1} of {count}.
      </p>
    </section>
  );
}
