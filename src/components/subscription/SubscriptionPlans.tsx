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
  },
  {
    icon: Brain,
    title: "Your personal AI tutor",
    description: "Ask questions, request clearer explanations and learn concepts step by step.",
  },
  {
    icon: TrendingUp,
    title: "Study progress tracking",
    description: "Keep track of your learning, revision and areas that need more attention.",
  },
  {
    icon: Zap,
    title: "Quizzes and CBT practice",
    description: "Build speed and confidence with practice sessions and exam-style tests.",
  },
  {
    icon: Check,
    title: "Revision cards",
    description: "Revisit important questions and strengthen long-term recall.",
  },
  {
    icon: Users,
    title: "Friends and classmates",
    description: "Chat, connect and stay in touch with people preparing alongside you.",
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

/**
 * Shared JUPEB/JAMB pricing and benefits. Payment is arranged with the team;
 * access is still granted only after the programme-specific activation code
 * is redeemed by the existing activation flow.
 */
export function SubscriptionPlans({ programId, compact = false }: SubscriptionPlansProps) {
  const programme = programId === "jamb" ? "JAMB / UTME" : "JUPEB";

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

      <div className="mt-6 border-t border-border/70 pt-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold">Everything you need to study smarter</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">Included with every {programme} plan.</p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-2.5 py-1 text-[10px] font-semibold text-accent">
            <Check className="h-3 w-3" /> All plans include these tools
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {BENEFITS.map((benefit) => {
            const Icon = benefit.icon;
            return (
              <div key={benefit.title} className="flex items-start gap-2.5 rounded-xl bg-secondary/25 p-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-semibold">{benefit.title}</span>
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">{benefit.description}</span>
                </span>
              </div>
            );
          })}
        </div>
      </div>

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
