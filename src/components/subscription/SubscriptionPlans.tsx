import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  BadgeCheck,
  BookOpen,
  Brain,
  Check,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  Pause,
  Play,
  Sparkles,
  TrendingUp,
  Users,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import type { ExamProgramId } from "@/lib/exam-program";
import { cn } from "@/lib/utils";

interface SubscriptionPlansProps {
  programId: ExamProgramId;
  compact?: boolean;
}

const PLANS = [
  {
    id: "weekly",
    name: "7 Days",
    duration: "7-day access",
    days: 7,
    price: 500,
    description: "A focused week to build momentum.",
    featured: false,
  },
  {
    id: "monthly",
    name: "1 Month",
    duration: "30-day access",
    days: 30,
    price: 1000,
    description: "A steady plan for consistent preparation.",
    featured: false,
  },
  {
    id: "quarterly",
    name: "3 Months",
    duration: "90-day access",
    days: 90,
    price: 2500,
    description: "More time to practise, improve and stay ready.",
    featured: true,
  },
] as const;

const BENEFITS = [
  {
    id: "questions",
    icon: BookOpen,
    title: "Past-question library",
    description: "Practise with the full published question bank for your selected programme.",
    detail: "Find questions, practise by subject and build familiarity with the exam.",
    accent: "primary",
    eyebrow: "A library built for practice",
    artworkCaption: "Explore by subject",
  },
  {
    id: "ai-tutor",
    icon: Brain,
    title: "Your personal AI tutor",
    description: "Ask questions, request clearer explanations and learn concepts step by step.",
    detail: "Get step-by-step explanations and ask follow-up questions whenever a topic feels difficult.",
    accent: "primary",
    eyebrow: "Your personal study partner",
    artworkCaption: "Ask. Understand. Improve.",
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
  },
] as const;

type Benefit = (typeof BENEFITS)[number];

const CAROUSEL_BENEFITS = BENEFITS.filter((benefit) => benefit.id !== "ai-tutor");

const AI_TUTOR_EXAMPLES = [
  {
    id: "explain",
    label: "Explain a topic",
    prompt: "I don't understand this topic yet. Can you simplify it?",
    response: "Absolutely. Let's break the idea into small steps, connect each one to an example, and build your understanding as we go.",
  },
  {
    id: "solve",
    label: "Solve a question",
    prompt: "Can you walk me through this exam question?",
    response: "Let's work through it together. First, identify what the question is asking; then we'll look at the key idea and solve it one step at a time.",
  },
  {
    id: "revise",
    label: "Help me revise",
    prompt: "Help me revise a concept before my next practice test.",
    response: "Let's bring the key points together, clear up anything confusing, and finish with a quick recall check to strengthen your revision.",
  },
] as const;

function getWhatsAppLink(programId: ExamProgramId, plan: (typeof PLANS)[number]) {
  const programme = programId === "jamb" ? "JAMB / UTME" : "JUPEB";
  const message = [
    "Hello! I want to purchase a subscription for my Rutex study app.",
    `Programme: ${programme}`,
    `Plan: ${plan.name} (${plan.days} days)`,
    `Price: ₦${plan.price.toLocaleString("en-NG")}`,
    "Please share the payment instructions and help me get my activation code.",
  ].join("\n");
  return `https://wa.me/2348124504552?text=${encodeURIComponent(message)}`;
}

const accentStyles = {
  primary: {
    icon: "bg-primary/10 text-primary",
    wash: "from-primary/10 via-primary/[0.04] to-transparent",
    dot: "bg-primary",
  },
  accent: {
    icon: "bg-accent/10 text-accent",
    wash: "from-accent/10 via-accent/[0.04] to-transparent",
    dot: "bg-accent",
  },
  violet: {
    icon: "bg-violet-500/10 text-violet-500",
    wash: "from-violet-500/10 via-violet-500/[0.04] to-transparent",
    dot: "bg-violet-500",
  },
  sky: {
    icon: "bg-sky-500/10 text-sky-500",
    wash: "from-sky-500/10 via-sky-500/[0.04] to-transparent",
    dot: "bg-sky-500",
  },
  amber: {
    icon: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
    wash: "from-amber-500/10 via-amber-500/[0.04] to-transparent",
    dot: "bg-amber-500",
  },
} as const;

function updateGlassTilt(event: ReactPointerEvent<HTMLElement>) {
  if (event.pointerType !== "mouse") return;
  const bounds = event.currentTarget.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;

  const x = (event.clientX - bounds.left) / bounds.width;
  const y = (event.clientY - bounds.top) / bounds.height;

  event.currentTarget.style.setProperty("--glass-tilt-x", `${(x - 0.5) * 8}deg`);
  event.currentTarget.style.setProperty("--glass-tilt-y", `${(0.5 - y) * 7}deg`);
  event.currentTarget.style.setProperty("--glass-shine-x", `${x * 100}%`);
  event.currentTarget.style.setProperty("--glass-shine-y", `${y * 100}%`);
}

function resetGlassTilt(event: ReactPointerEvent<HTMLElement>) {
  event.currentTarget.style.setProperty("--glass-tilt-x", "0deg");
  event.currentTarget.style.setProperty("--glass-tilt-y", "0deg");
  event.currentTarget.style.setProperty("--glass-shine-x", "50%");
  event.currentTarget.style.setProperty("--glass-shine-y", "50%");
}

/**
 * Keeps the showcase idle when it is off screen. Ambient motion and the
 * autoplay timer otherwise keep the main thread busy while the student is
 * scrolling the rest of the profile page.
 */
function useOnScreen<T extends Element>(rootMargin = "150px") {
  const ref = useRef<T | null>(null);
  const [isVisible, setIsVisible] = useState(true);

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => setIsVisible(entry.isIntersecting),
      { rootMargin },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [rootMargin]);

  return [ref, isVisible] as const;
}

/**
 * Tracks whether the page is actively scrolling. The glass surfaces drop
 * their backdrop blur only while the page moves, which is the one moment
 * the re-filter cost is noticeable; at rest the exact original glass stays.
 */
function useIsScrolling(idleDelay = 180) {
  const [isScrolling, setIsScrolling] = useState(false);
  const scrollingRef = useRef(false);

  useEffect(() => {
    let timer: number | undefined;
    const markScrolling = () => {
      if (!scrollingRef.current) {
        scrollingRef.current = true;
        setIsScrolling(true);
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        scrollingRef.current = false;
        setIsScrolling(false);
      }, idleDelay);
    };
    // Capture phase so this also sees scrolling inside the app shell, not
    // just the window (Capacitor WebView uses both patterns). Wheel and touch
    // land before the first scroll frame, so no blurred frame slips through.
    document.addEventListener("scroll", markScrolling, { passive: true, capture: true });
    window.addEventListener("wheel", markScrolling, { passive: true });
    window.addEventListener("touchmove", markScrolling, { passive: true });
    return () => {
      document.removeEventListener("scroll", markScrolling, true);
      window.removeEventListener("wheel", markScrolling);
      window.removeEventListener("touchmove", markScrolling);
      window.clearTimeout(timer);
    };
  }, [idleDelay]);

  return isScrolling;
}

function BenefitSlideArtwork({ benefit }: { benefit: Benefit }) {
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
      <span className="benefit-artwork-caption">{benefit.artworkCaption}</span>
      {benefit.id === "progress" ? (
        <div className="benefit-artwork-metric">
          <span className="benefit-artwork-metric-line" />
          <span className="benefit-artwork-metric-line" />
          <span className="benefit-artwork-metric-line" />
        </div>
      ) : null}
      {benefit.id === "cbt" ? (
        <div className="benefit-artwork-check">
          <Check className="h-3.5 w-3.5" />
          Practice mode
        </div>
      ) : null}
    </div>
  );
}

function AITutorSpotlight({ compact, reduceMotion }: { compact: boolean; reduceMotion: boolean }) {
  const [exampleIndex, setExampleIndex] = useState(0);
  const activeExample = AI_TUTOR_EXAMPLES[exampleIndex];

  return (
    <section
      aria-labelledby="subscription-ai-tutor-heading"
      className={cn("ai-tutor-glass relative mt-5 overflow-hidden rounded-[1.8rem] border border-primary/30 p-4 shadow-xl shadow-primary/10 sm:rounded-[2rem] sm:p-6 lg:p-7", compact ? "lg:p-5" : "lg:p-8")}
    >
      <div className="ai-tutor-glass-orb ai-tutor-glass-orb--one" aria-hidden="true" />
      <div className="ai-tutor-glass-orb ai-tutor-glass-orb--two" aria-hidden="true" />

      <div className="relative z-10 grid items-center gap-6 lg:grid-cols-[0.95fr_1.05fr] lg:gap-8">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary/35 bg-background/55 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-primary shadow-sm backdrop-blur-xl">
            <span className="ai-tutor-live-dot" />
            Featured study companion
          </div>

          <h4 id="subscription-ai-tutor-heading" className="mt-4 max-w-xl text-balance text-2xl font-black leading-[1.08] tracking-tight sm:text-3xl lg:text-[2.6rem]">
            Meet your
            <span className="block text-gradient-gold">personal AI tutor.</span>
          </h4>
          <p className="mt-3 max-w-lg text-pretty text-sm leading-relaxed text-muted-foreground sm:text-base">
            A study partner for the moments you get stuck. Ask for a simpler explanation, work through a question, or make a difficult idea easier to understand.
          </p>

          <div className="mt-5">
            <p className="mb-2.5 text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground">
              Try an interactive example
            </p>
            <div className="flex flex-wrap gap-2">
              {AI_TUTOR_EXAMPLES.map((example, index) => (
                <button
                  key={example.id}
                  type="button"
                  aria-pressed={exampleIndex === index}
                  onClick={() => setExampleIndex(index)}
                  className={cn(
                    "ai-tutor-prompt-chip rounded-full border px-3 py-2 text-xs font-semibold transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                    exampleIndex === index
                      ? "border-primary/60 bg-primary text-primary-foreground shadow-lg shadow-primary/20"
                      : "border-border/70 bg-background/55 text-foreground/80 hover:border-primary/45 hover:bg-background/80",
                  )}
                >
                  {example.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-accent/25 bg-accent/10 px-3 py-1.5 text-xs font-bold text-accent">
            <Check className="h-3.5 w-3.5" />
            Included with every subscription
          </div>
        </div>

        <div className="ai-tutor-stage relative mx-auto w-full max-w-[36rem]">
          <div className="ai-tutor-orb" aria-hidden="true">
            <span className="ai-tutor-orb-ring" />
            <span className="ai-tutor-orb-core">
              <Brain className="h-9 w-9 sm:h-11 sm:w-11" strokeWidth={1.6} />
            </span>
            <span className="ai-tutor-orb-spark ai-tutor-orb-spark--one" />
            <span className="ai-tutor-orb-spark ai-tutor-orb-spark--two" />
          </div>

          <div
            className="ai-tutor-chat-window relative z-10"
            onPointerMove={updateGlassTilt}
            onPointerLeave={resetGlassTilt}
          >
            <div className="flex items-center justify-between gap-2 border-b border-border/50 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                  <Sparkles className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-bold">AI study tutor</span>
                  <span className="block text-[10px] text-muted-foreground">A preview of how it can help</span>
                </span>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-accent/25 bg-accent/10 px-2 py-1 text-[9px] font-bold uppercase tracking-wider text-accent">
                <span className="ai-tutor-live-dot" />
                Preview
              </span>
            </div>

            <div className="min-h-[160px] space-y-3 p-4 sm:min-h-[174px] sm:p-5" aria-live="polite" aria-atomic="true">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={activeExample.id}
                  initial={reduceMotion ? false : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
                  transition={{ duration: reduceMotion ? 0 : 0.24, ease: "easeOut" }}
                  className="space-y-3"
                >
                  <div className="ml-auto max-w-[92%] rounded-2xl rounded-br-md border border-primary/20 bg-gradient-to-br from-primary/15 to-primary/5 px-3.5 py-2.5 text-xs leading-relaxed text-foreground shadow-sm sm:text-[13px]">
                    {activeExample.prompt}
                  </div>
                  <div className="max-w-[96%] rounded-2xl rounded-bl-md border border-white/20 bg-background/75 px-3.5 py-3 text-xs leading-relaxed text-foreground/90 shadow-md backdrop-blur-xl sm:text-[13px]">
                    <div className="mb-2 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-primary">
                      <Sparkles className="h-3 w-3" />
                      A clearer way forward
                    </div>
                    {activeExample.response}
                  </div>
                </motion.div>
              </AnimatePresence>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-border/50 px-4 py-3">
              <span className="text-[10px] font-medium text-muted-foreground">Example preview · Not a live chat</span>
              <span className="inline-flex items-center gap-1.5 text-[10px] font-bold text-accent">
                <span className="ai-tutor-sound-wave" aria-hidden="true"><i /><i /><i /></span>
                Ready to explain
              </span>
            </div>
          </div>

          <div className="ai-tutor-floating-note ai-tutor-floating-note--top" aria-hidden="true">
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            Learn step by step
          </div>
          <div className="ai-tutor-floating-note ai-tutor-floating-note--bottom" aria-hidden="true">
            <MessageCircle className="h-3.5 w-3.5 text-accent" />
            Ask follow-up questions
          </div>
        </div>
      </div>
    </section>
  );
}

function StudyBenefitsCarousel({
  compact,
  reduceMotion,
  active,
  scrolling,
}: {
  compact: boolean;
  reduceMotion: boolean;
  active: boolean;
  scrolling: boolean;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isHoverPaused, setIsHoverPaused] = useState(false);
  const [isFocusPaused, setIsFocusPaused] = useState(false);
  const [isSliding, setIsSliding] = useState(false);
  const previousIndex = useRef(activeIndex);
  const slideTimer = useRef<number | undefined>(undefined);
  const swipeStartX = useRef<number | null>(null);
  const benefits = CAROUSEL_BENEFITS;
  const count = benefits.length;

  const goToNext = useCallback(() => {
    setActiveIndex((current) => (current + 1) % count);
  }, [count]);

  const goToPrevious = useCallback(() => {
    setActiveIndex((current) => (current - 1 + count) % count);
  }, [count]);

  const autoPlayActive = isPlaying && !isHoverPaused && !isFocusPaused && !reduceMotion && active && !scrolling;

  useEffect(() => {
    if (!autoPlayActive) return;
    const timer = window.setInterval(goToNext, 5600);
    return () => window.clearInterval(timer);
  }, [autoPlayActive, goToNext]);

  // Glass only needs its live blur once a slide settles. Dropping it for the
  // ~700ms transition keeps the 3D spring at full frame rate on phones.
  useEffect(() => {
    if (previousIndex.current === activeIndex) return;
    previousIndex.current = activeIndex;
    setIsSliding(true);
    window.clearTimeout(slideTimer.current);
    slideTimer.current = window.setTimeout(() => setIsSliding(false), 720);
    return () => window.clearTimeout(slideTimer.current);
  }, [activeIndex]);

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
    <section aria-label="Explore the rest of your study tools" className={cn("relative mt-7", isSliding && "subscription-sliding")}>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.17em] text-primary">
            <span className="h-1.5 w-1.5 rounded-full bg-primary shadow-[0_0_10px_hsl(var(--primary)/0.8)]" />
            The rest of your toolkit
          </span>
          <h4 className="mt-1 text-balance text-lg font-bold tracking-tight sm:text-xl">Explore what else is included</h4>
          <p className="mt-1 text-xs text-muted-foreground">Swipe or use the arrows to explore.</p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <span className="rounded-full border border-border/70 bg-background/65 px-3 py-1.5 text-[10px] font-bold tabular-nums text-muted-foreground backdrop-blur-xl">
            {String(activeIndex + 1).padStart(2, "0")} <span className="mx-1 opacity-50">/</span> {String(count).padStart(2, "0")}
          </span>
          <button
            type="button"
            onClick={() => setIsPlaying((playing) => !playing)}
            disabled={reduceMotion}
            aria-label={reduceMotion ? "Automatic slideshow motion disabled by reduced motion preference" : isPlaying ? "Pause slideshow" : "Play slideshow"}
            aria-pressed={isPlaying && !reduceMotion}
            className="ai-tutor-prompt-chip inline-flex h-11 w-11 items-center justify-center rounded-full border border-border/70 bg-background/70 text-foreground shadow-sm transition-[color,border-color,transform] duration-150 ease-out hover:border-primary/40 hover:text-primary active:scale-[0.94] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            {isPlaying && !reduceMotion ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
        </div>
      </div>

      <div
        className={cn("benefits-carousel-viewport relative overflow-hidden", compact ? "h-[300px] sm:h-[320px]" : "h-[330px] sm:h-[355px] lg:h-[370px]")}
        onPointerEnter={() => setIsHoverPaused(true)}
        onPointerLeave={() => setIsHoverPaused(false)}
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
          const Icon = benefit.icon;

          return (
            <motion.div
              key={benefit.id}
              className="benefit-carousel-card absolute inset-y-0 left-0 right-0 mx-auto w-[88%] max-w-[650px]"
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
              transition={reduceMotion ? { duration: 0.01 } : { type: "spring", stiffness: 115, damping: 20, mass: 0.9 }}
              style={{ pointerEvents: visible ? "auto" : "none" }}
            >
              <article
                className="benefit-glass-card relative flex h-full flex-col justify-between overflow-hidden rounded-[1.7rem] p-5 sm:rounded-[2rem] sm:p-7 lg:p-8"
                onPointerMove={updateGlassTilt}
                onPointerLeave={resetGlassTilt}
              >
                <div className={cn("benefit-glass-wash absolute inset-0 bg-gradient-to-br", styles.wash)} aria-hidden="true" />
                <div className="relative z-10 flex items-center">
                  <span className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-background/55 px-3 py-1.5 text-[9px] font-extrabold uppercase tracking-[0.14em] text-primary shadow-sm backdrop-blur-xl">
                    <span className={cn("h-1.5 w-1.5 rounded-full", styles.dot)} />
                    Study tool {String(index + 1).padStart(2, "0")}
                  </span>
                </div>

                <div className="relative z-10 flex min-h-0 flex-1 items-center gap-2 sm:gap-5">
                  <div className="min-w-0 flex-1 py-3">
                    <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-primary">{benefit.eyebrow}</p>
                    <h5 className="mt-2 max-w-[18rem] text-balance text-xl font-black leading-tight tracking-tight sm:text-2xl lg:text-[2rem]">
                      {benefit.title}
                    </h5>
                    <p className="mt-2 max-w-sm text-pretty text-xs leading-relaxed text-muted-foreground sm:text-sm">
                      {benefit.detail}
                    </p>
                    <div className="mt-4 inline-flex items-center gap-2 text-[10px] font-bold text-foreground/75">
                      <span className="h-px w-6 bg-primary/70" />
                      {benefit.artworkCaption}
                    </div>
                  </div>
                  <div className="hidden shrink-0 sm:block">
                    <BenefitSlideArtwork benefit={benefit} />
                  </div>
                </div>

                <div className="relative z-10 flex items-center gap-2 border-t border-white/20 pt-3 text-[10px] font-semibold text-muted-foreground">
                  <span className={cn("flex h-7 w-7 items-center justify-center rounded-lg", styles.icon)}>
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  Part of your study toolkit
                </div>
                <div className="sm:hidden absolute bottom-12 right-3 z-0">
                  <BenefitSlideArtwork benefit={benefit} reduceMotion={reduceMotion} active={active} />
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
            className="ai-tutor-prompt-chip inline-flex h-11 w-11 items-center justify-center rounded-full border border-border/70 bg-background/65 text-foreground shadow-sm backdrop-blur-xl transition-[color,border-color,transform] duration-150 ease-out hover:-translate-y-0.5 hover:border-primary/50 hover:text-primary active:translate-y-0 active:scale-[0.94] motion-reduce:active:translate-y-0 motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={goToNext}
            aria-label="Next study tool"
            className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-primary to-accent text-primary-foreground shadow-lg shadow-primary/25 transition-[box-shadow,transform] duration-150 ease-out hover:-translate-y-0.5 hover:shadow-xl active:translate-y-0 active:scale-[0.94] motion-reduce:active:translate-y-0 motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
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

/**
 * Shared JUPEB/JAMB pricing and benefits. Payment is arranged with the team;
 * access is still granted only after the programme-specific activation code
 * is redeemed by the existing activation flow.
 */
export function SubscriptionPlans({ programId, compact = false }: SubscriptionPlansProps) {
  const programme = programId === "jamb" ? "JAMB / UTME" : "JUPEB";
  const reduceMotionPreference = useReducedMotion();
  const reduceMotion = Boolean(reduceMotionPreference);
  const [sectionRef, isVisible] = useOnScreen<HTMLElement>();
  const isScrolling = useIsScrolling();

  return (
    <section
      ref={sectionRef}
      aria-label={`${programme} subscription plans`}
      className={cn(
        "relative isolate overflow-hidden rounded-3xl border border-border/70 bg-card shadow-sm",
        compact ? "p-4 sm:p-5" : "p-5 sm:p-7",
        !isVisible && "subscription-idle",
        isScrolling && "subscription-scrolling",
      )}
    >
      <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-24 -z-10 h-64 w-64 rounded-full bg-primary/10 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 -left-20 -z-10 h-64 w-64 rounded-full bg-accent/10 blur-3xl" />

      <div className="mx-auto max-w-3xl text-center">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/5 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">
          <Sparkles className="h-3.5 w-3.5" />
          Your study journey, upgraded
        </span>
        <h2 className={cn("mt-3 text-balance font-bold tracking-tight", compact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl")}>
          Get more from your {programme} preparation
        </h2>
        <p className="mx-auto mt-2 max-w-xl text-pretty text-sm leading-relaxed text-muted-foreground">
          One simple subscription brings your study tools together. Choose the access period that fits your preparation pace.
        </p>
      </div>

      <div className="mt-5 grid gap-3 md:grid-cols-3">
        {PLANS.map((plan, index) => (
          <motion.article
            key={plan.id}
            initial={reduceMotion ? false : { opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              delay: reduceMotion ? 0 : 0.05 * index,
              duration: 0.26,
              ease: [0.23, 1, 0.32, 1],
            }}
            className={cn(
              "relative flex min-w-0 flex-col rounded-2xl border p-4 transition-[transform,box-shadow,border-color] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-lg motion-reduce:hover:translate-y-0",
              plan.featured
                ? "border-primary/60 bg-gradient-to-b from-primary/[0.07] to-background/80 shadow-md shadow-primary/10 ring-1 ring-primary/20"
                : "border-border/80 bg-background/80 hover:border-primary/30",
            )}
          >
            {plan.featured && (
              <motion.span
                initial={reduceMotion ? false : { opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{
                  delay: reduceMotion ? 0 : 0.18,
                  type: "spring",
                  duration: 0.45,
                  bounce: 0.2,
                }}
                className="absolute -top-2.5 right-3 inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-gradient-to-r from-primary to-accent px-2.5 py-1 text-[10px] font-bold tracking-wide text-primary-foreground shadow-sm"
              >
                <BadgeCheck className="h-3 w-3" /> BEST VALUE
              </motion.span>
            )}
            <h3 className="text-sm font-semibold tracking-tight text-foreground/90">{plan.name}</h3>
            <div className="mt-3 flex items-baseline gap-1">
              <span className="text-xs font-semibold text-muted-foreground">₦</span>
              <span className="text-3xl font-bold leading-none tracking-tight tabular-nums">
                {plan.price.toLocaleString("en-NG")}
              </span>
            </div>
            <p className="mt-0.5 text-xs font-medium text-primary">{plan.duration}</p>
            <p className="mt-2 min-h-9 text-xs leading-relaxed text-muted-foreground">{plan.description}</p>
            {plan.featured && (
              <p className="mt-2 rounded-lg bg-primary/10 px-2.5 py-1.5 text-[11px] font-semibold text-primary">
                Save ₦500 compared with three 1-month plans
              </p>
            )}
            <div className="mt-auto pt-4">
              <a
                href={getWhatsAppLink(programId, plan)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Get ${plan.name} ${programme} access for ₦${plan.price.toLocaleString("en-NG")}`}
                className={cn(
                  "inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold transition-[transform,box-shadow,color,background-color,border-color] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                  plan.featured
                    ? "bg-gradient-to-r from-primary to-accent text-primary-foreground shadow-md shadow-primary/20 hover:brightness-105 active:scale-[0.98] motion-reduce:active:scale-100"
                    : "border border-border bg-secondary/50 text-foreground hover:border-primary/40 hover:bg-primary/5 active:scale-[0.98] motion-reduce:active:scale-100",
                )}
              >
                <MessageCircle className="h-4 w-4" />
                Choose {plan.name}
              </a>
            </div>
          </motion.article>
        ))}
      </div>

      <section
        aria-labelledby="subscription-benefits-heading"
        className="relative mt-7 overflow-hidden rounded-3xl border border-border/70 bg-gradient-to-br from-secondary/35 via-background to-primary/[0.06] p-4 sm:p-5 lg:p-6"
      >
        <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-28 h-64 w-64 rounded-full bg-primary/10 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 -left-24 h-56 w-56 rounded-full bg-accent/10 blur-3xl" />

        <div className="relative flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.13em] text-primary">
              <Sparkles className="h-3 w-3" />
              More than past questions
            </div>
            <h3 id="subscription-benefits-heading" className="text-xl font-bold tracking-tight sm:text-2xl">
              Everything you need to study smarter
            </h3>
            <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
              Past questions are just the start. Get the tools to understand difficult topics, practise with purpose, track your progress and stay connected.
            </p>
          </div>
          <div className="inline-flex w-fit shrink-0 items-center gap-2 rounded-full border border-border/70 bg-background/75 px-3 py-2 text-xs font-semibold shadow-sm">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent/10 text-accent">
              <Check className="h-3.5 w-3.5" />
            </span>
            6 study tools included
          </div>
        </div>

        <AITutorSpotlight compact={compact} reduceMotion={reduceMotion} />
        <StudyBenefitsCarousel
          compact={compact}
          reduceMotion={reduceMotion}
          active={isVisible}
          scrolling={isScrolling}
        />

        <div className="relative mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
          <p className="text-[11px] text-muted-foreground">
            Included with every {programme} subscription.
          </p>
          <p className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-accent">
            <Check className="h-3 w-3" /> No add-on fees for these tools
          </p>
        </div>
      </section>

      <div className="mt-5 overflow-hidden rounded-2xl border border-primary/15 bg-primary/5">
        <div className="flex items-center gap-2.5 border-b border-primary/10 px-4 py-3">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/15 text-primary">
            <MessageCircle className="h-3.5 w-3.5" />
          </span>
          <p className="text-xs font-semibold">How to activate your plan</p>
        </div>
        <ol className="grid gap-3 p-4 text-xs sm:grid-cols-3">
          {[
            { title: "Choose your plan", detail: "Pick the access period that fits your preparation pace." },
            { title: "Message us on WhatsApp", detail: "Tap any plan above to start your request and payment." },
            { title: "Enter your code", detail: "Redeem the activation code in the app to unlock access." },
          ].map((step, index) => (
            <li key={step.title} className="flex items-start gap-2">
              <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-bold text-primary">
                {index + 1}
              </span>
              <span>
                <span className="block font-semibold text-foreground">{step.title}</span>
                <span className="mt-0.5 block leading-relaxed text-muted-foreground">{step.detail}</span>
              </span>
            </li>
          ))}
        </ol>
        <p className="border-t border-primary/10 px-4 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
          JAMB and JUPEB access are separate, so choose the right programme. An activation code for {programme} unlocks your subscription.
        </p>
      </div>
    </section>
  );
}

export { PLANS as SUBSCRIPTION_PLANS };
