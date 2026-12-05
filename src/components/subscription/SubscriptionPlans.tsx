import {
  BadgeCheck,
  BookOpen,
  Brain,
  TrendingUp,
  Check,
  Clock3,
  MessageCircle,
  Sparkles,
  Users,
  Zap,
} from "lucide-react";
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
    icon: BookOpen,
    title: "Past-question library",
    description: "Practise with the full published question bank for your selected programme.",
    detail: "Find questions, practise by subject and build familiarity with the exam.",
    accent: "primary",
  },
  {
    icon: Brain,
    title: "Your personal AI tutor",
    description: "Ask questions, request clearer explanations and learn concepts step by step.",
    detail: "Get step-by-step explanations and ask follow-up questions whenever a topic feels difficult.",
    accent: "primary",
  },
  {
    icon: TrendingUp,
    title: "Study progress tracking",
    description: "Keep track of your learning, revision and areas that need more attention.",
    detail: "See how your preparation is moving and know which topics deserve another look.",
    accent: "accent",
  },
  {
    icon: Zap,
    title: "Quizzes and CBT practice",
    description: "Build speed and confidence with practice sessions and exam-style tests.",
    detail: "Test what you know and get comfortable answering under exam-style conditions.",
    accent: "violet",
  },
  {
    icon: Check,
    title: "Revision cards",
    description: "Revisit important questions and strengthen long-term recall.",
    detail: "Keep key ideas close and make revision easier to return to.",
    accent: "sky",
  },
  {
    icon: Users,
    title: "Friends and classmates",
    description: "Chat, connect and stay in touch with people preparing alongside you.",
    detail: "Share the journey, exchange ideas and keep each other motivated.",
    accent: "amber",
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

/**
 * Shared JUPEB/JAMB pricing and benefits. Payment is arranged with the team;
 * access is still granted only after the programme-specific activation code
 * is redeemed by the existing activation flow.
 */
export function SubscriptionPlans({ programId, compact = false }: SubscriptionPlansProps) {
  const programme = programId === "jamb" ? "JAMB / UTME" : "JUPEB";
  const aiTutor = BENEFITS[1];
  const AiTutorIcon = aiTutor.icon;
  const otherBenefits = BENEFITS.filter((benefit) => benefit.title !== aiTutor.title);

  return (
    <section
      aria-label={`${programme} subscription plans`}
      className={cn(
        "relative isolate overflow-hidden rounded-3xl border border-border/70 bg-card shadow-sm",
        compact ? "p-4 sm:p-5" : "p-5 sm:p-7",
      )}
    >
      <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-24 -z-10 h-64 w-64 rounded-full bg-primary/10 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 -left-20 -z-10 h-64 w-64 rounded-full bg-accent/10 blur-3xl" />

      <div className="mx-auto max-w-3xl text-center">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/5 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">
          <Sparkles className="h-3.5 w-3.5" />
          Your study journey, upgraded
        </span>
        <h2 className={cn("mt-3 font-bold tracking-tight", compact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl")}>
          Get more from your {programme} preparation
        </h2>
        <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
          One simple subscription brings your study tools together. Choose the access period that fits your preparation pace.
        </p>
      </div>

      <div className="mt-5 grid gap-3 md:grid-cols-3">
        {PLANS.map((plan) => (
          <article
            key={plan.id}
            className={cn(
              "relative flex min-w-0 flex-col rounded-2xl border bg-background/80 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg",
              plan.featured
                ? "border-primary/60 shadow-md shadow-primary/10 ring-1 ring-primary/20"
                : "border-border/80 hover:border-primary/30",
            )}
          >
            {plan.featured && (
              <span className="absolute -top-2.5 right-3 inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-primary to-accent px-2.5 py-1 text-[10px] font-bold text-primary-foreground shadow-sm">
                <BadgeCheck className="h-3 w-3" /> BEST VALUE
              </span>
            )}
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{plan.name}</h3>
              {plan.id === "weekly" ? <Clock3 className="h-4 w-4 text-muted-foreground" /> : null}
              {plan.id === "monthly" ? <TrendingUp className="h-4 w-4 text-muted-foreground" /> : null}
              {plan.id === "quarterly" ? <Sparkles className="h-4 w-4 text-primary" /> : null}
            </div>
            <div className="mt-3 flex items-end gap-1">
              <span className="text-xs font-semibold text-muted-foreground">₦</span>
              <span className="text-3xl font-bold tracking-tight tabular-nums">{plan.price.toLocaleString("en-NG")}</span>
            </div>
            <p className="mt-0.5 text-xs font-medium text-primary">{plan.duration}</p>
            <p className="mt-2 min-h-9 text-xs leading-relaxed text-muted-foreground">{plan.description}</p>
            {plan.featured && (
              <p className="mt-2 rounded-lg bg-primary/10 px-2.5 py-1.5 text-[11px] font-semibold text-primary">
                Save ₦500 compared with three 1-month plans
              </p>
            )}
            <a
              href={getWhatsAppLink(programId, plan)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Get ${plan.name} ${programme} access for ₦${plan.price.toLocaleString("en-NG")}`}
              className={cn(
                "mt-4 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2",
                plan.featured
                  ? "bg-gradient-to-r from-primary to-accent text-primary-foreground shadow-md shadow-primary/20 hover:brightness-105 active:scale-[0.98]"
                  : "border border-border bg-secondary/50 text-foreground hover:border-primary/40 hover:bg-primary/5 active:scale-[0.98]",
              )}
            >
              <MessageCircle className="h-4 w-4" />
              Get this plan
            </a>
          </article>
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

        <div className="relative mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <article className="group relative flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/10 via-background to-accent/10 p-4 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md sm:col-span-2 sm:p-5 lg:col-span-2">
            <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-16 h-40 w-40 rounded-full bg-primary/10 blur-2xl transition-transform duration-500 group-hover:scale-125" />
            <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary shadow-sm">
                    <AiTutorIcon className="h-5 w-5" />
                  </span>
                  <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-primary">
                    Your personal study partner
                  </span>
                </div>
                <h4 className="mt-3 text-base font-bold tracking-tight sm:text-lg">{aiTutor.title}</h4>
                <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-muted-foreground sm:text-sm">
                  {aiTutor.detail}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background/70 px-2.5 py-1 text-[10px] font-medium text-foreground/80">
                    <Check className="h-3 w-3 text-primary" /> Step-by-step explanations
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background/70 px-2.5 py-1 text-[10px] font-medium text-foreground/80">
                    <MessageCircle className="h-3 w-3 text-accent" /> Ask follow-up questions
                  </span>
                </div>
              </div>

              <div aria-hidden="true" className="relative w-full shrink-0 rounded-xl border border-border/70 bg-card/85 p-3 shadow-sm sm:max-w-[12.5rem]">
                <div className="flex items-center gap-2 border-b border-border/70 pb-2.5">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Brain className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[11px] font-bold">AI study tutor</span>
                    <span className="block text-[9px] text-muted-foreground">Learn at your pace</span>
                  </span>
                  <span className="ml-auto h-2 w-2 rounded-full bg-accent" />
                </div>
                <div className="mt-3 space-y-2">
                  <div className="ml-auto max-w-[90%] rounded-xl rounded-br-sm bg-primary/10 px-2.5 py-2 text-[9px] leading-relaxed text-foreground/80">
                    Help me understand this topic
                  </div>
                  <div className="max-w-[95%] rounded-xl rounded-bl-sm bg-secondary/70 px-2.5 py-2 text-[9px] leading-relaxed text-foreground/80">
                    Let’s break it down, one step at a time.
                  </div>
                </div>
                <div className="mt-3 flex items-center gap-1.5 rounded-lg border border-border/70 bg-background/80 px-2 py-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-primary/70" />
                  <span className="text-[9px] text-muted-foreground">Ask. Understand. Improve.</span>
                </div>
              </div>
            </div>
          </article>

          {otherBenefits.map((benefit, index) => {
            const Icon = benefit.icon;
            const styles = accentStyles[benefit.accent];
            return (
              <article
                key={benefit.title}
                className="group relative flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border/70 bg-background/75 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/25 hover:shadow-md"
              >
                <div aria-hidden="true" className={cn("pointer-events-none absolute inset-0 bg-gradient-to-br opacity-70", styles.wash)} />
                <div className="relative flex items-center justify-between gap-3">
                  <span className={cn("flex h-10 w-10 items-center justify-center rounded-xl transition-transform duration-200 group-hover:scale-105", styles.icon)}>
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="text-[10px] font-semibold tracking-[0.12em] text-muted-foreground/70">
                    0{index + 2}
                  </span>
                </div>
                <h4 className="relative mt-3 text-sm font-bold tracking-tight">{benefit.title}</h4>
                <p className="relative mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  {benefit.detail}
                </p>
                <span className={cn("relative mt-4 h-1 w-9 rounded-full opacity-70 transition-all duration-200 group-hover:w-14", styles.dot)} />
              </article>
            );
          })}
        </div>

        <div className="relative mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
          <p className="text-[11px] text-muted-foreground">
            Included with every {programme} subscription.
          </p>
          <p className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-accent">
            <Check className="h-3 w-3" /> No add-on fees for these tools
          </p>
        </div>
      </section>

      <div className="mt-5 rounded-2xl border border-primary/15 bg-primary/5 p-3.5">
        <p className="text-xs font-semibold">How to activate your plan</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          Choose a plan and message our team on WhatsApp. We’ll guide you through payment and issue an activation code for {programme}. JAMB and JUPEB access are separate, so make sure you choose the right programme. Enter your code in the app to unlock your subscription.
        </p>
      </div>
    </section>
  );
}

export { PLANS as SUBSCRIPTION_PLANS };
