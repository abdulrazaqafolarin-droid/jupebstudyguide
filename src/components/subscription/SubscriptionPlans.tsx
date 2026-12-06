import { useState } from "react";
import {
  BadgeCheck,
  Brain,
  Check,
  MessageCircle,
  Sparkles,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { StudyToolkitCarousel } from "@/components/study-toolkit/StudyToolkitCarousel";
import { useOnScreen } from "@/hooks/useOnScreen";
import { useScrollCache } from "@/hooks/useScrollCache";
import type { ExamProgramId } from "@/lib/exam-program";
import { resetGlassTilt, updateGlassTilt } from "@/lib/glassTilt";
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
          <div className="inline-flex items-center gap-2 rounded-full border border-primary/35 bg-background/55 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-primary shadow-sm">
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
                  <div className="max-w-[96%] rounded-2xl rounded-bl-md border border-white/20 bg-background/75 px-3.5 py-3 text-xs leading-relaxed text-foreground/90 shadow-md sm:text-[13px]">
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
  useScrollCache(sectionRef);

  return (
    <section
      ref={sectionRef}
      aria-label={`${programme} subscription plans`}
      className={cn(
        "relative isolate overflow-hidden rounded-3xl border border-border/70 bg-card shadow-sm",
        compact ? "p-4 sm:p-5" : "p-5 sm:p-7",
        !isVisible && "subscription-idle",
      )}
    >
      <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-24 -z-10 h-64 w-64 rounded-full" style={{ background: 'radial-gradient(circle, hsl(var(--primary) / 0.12), transparent 80%)' }} />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 -left-20 -z-10 h-64 w-64 rounded-full" style={{ background: 'radial-gradient(circle, hsl(var(--accent) / 0.12), transparent 80%)' }} />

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
        <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-28 h-64 w-64 rounded-full" style={{ background: 'radial-gradient(circle, hsl(var(--primary) / 0.12), transparent 80%)' }} />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 -left-24 h-56 w-56 rounded-full" style={{ background: 'radial-gradient(circle, hsl(var(--accent) / 0.12), transparent 80%)' }} />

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
        <StudyToolkitCarousel
          compact={compact}
          active={isVisible}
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
