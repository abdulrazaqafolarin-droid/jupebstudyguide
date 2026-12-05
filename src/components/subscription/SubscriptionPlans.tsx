import { useState } from "react";
import { BookOpen, Brain, Check, MessageCircle, TrendingUp, Users, Zap } from "lucide-react";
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
    days: 7,
    duration: "7-day access",
    price: 500,
    featured: false,
  },
  {
    id: "monthly",
    name: "1 Month",
    days: 30,
    duration: "30-day access",
    price: 1000,
    featured: false,
  },
  {
    id: "quarterly",
    name: "3 Months",
    days: 90,
    duration: "90-day access",
    price: 2500,
    featured: true,
  },
] as const;

type PlanId = (typeof PLANS)[number]["id"];

const BENEFITS = [
  {
    id: "questions",
    icon: BookOpen,
    title: "Full past-question access",
    description: "The published question bank for your programme.",
  },
  {
    id: "ai-tutor",
    icon: Brain,
    title: "Personal AI tutor",
    description: "Step-by-step explanations and follow-up questions.",
  },
  {
    id: "progress",
    icon: TrendingUp,
    title: "Study progress tracking",
    description: "See your learning and areas that need attention.",
  },
  {
    id: "cbt",
    icon: Zap,
    title: "Quizzes and CBT practice",
    description: "Practise speed, accuracy and exam-style questions.",
  },
  {
    id: "revision",
    icon: Check,
    title: "Revision cards",
    description: "Revisit important questions and strengthen recall.",
  },
  {
    id: "community",
    icon: Users,
    title: "Friends and classmates",
    description: "Connect and study alongside other students.",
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
 * Shared JUPEB/JAMB pricing. Payment is arranged with the team; access is
 * granted only after the programme-specific activation code is redeemed.
 */
export function SubscriptionPlans({ programId, compact = false }: SubscriptionPlansProps) {
  const programme = programId === "jamb" ? "JAMB / UTME" : "JUPEB";
  const [selectedId, setSelectedId] = useState<PlanId>("monthly");
  const plan = PLANS.find((option) => option.id === selectedId) ?? PLANS[1];

  return (
    <section aria-label={`${programme} subscription plans`} className="text-left">
      <div className="min-w-0">
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-primary">Subscription plans</p>
        <h2
          className={cn(
            "mt-1.5 font-bold tracking-tight",
            compact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl",
          )}
        >
          Get more from your {programme} preparation
        </h2>
        <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-muted-foreground">
          Affordable access. Better preparation. More confidence. Pick the period that fits your pace — every plan
          includes all six study tools.
        </p>
      </div>

      <div
        role="group"
        aria-label="Choose an access period"
        className="mt-4 grid grid-cols-3 gap-1 rounded-2xl border border-border/70 bg-secondary/40 p-1"
      >
        {PLANS.map((option) => {
          const selected = option.id === selectedId;
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => setSelectedId(option.id)}
              aria-pressed={selected}
              className={cn(
                "relative rounded-xl px-1.5 py-2 text-center transition-[background-color,color,box-shadow,transform] duration-150 ease-out active:scale-[0.98] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                selected
                  ? "bg-background text-foreground shadow-sm ring-1 ring-border/80 dark:bg-secondary/80"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {option.featured && (
                <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
              )}
              <span className="block text-xs font-semibold sm:text-sm">{option.name}</span>
              <span className="mt-0.5 flex items-baseline justify-center gap-0.5 text-[11px] font-medium">
                <span className="text-[9px] opacity-70">₦</span>
                <span className="tabular-nums">{option.price.toLocaleString("en-NG")}</span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="sr-only" aria-live="polite">
        {plan.name} selected, {plan.duration}, ₦{plan.price.toLocaleString("en-NG")}.
      </p>

      <div className="mt-3 overflow-hidden rounded-2xl border border-border/70 bg-card">
        <div className="flex items-center justify-between gap-3 border-b border-border/60 bg-secondary/30 px-3.5 py-2.5 sm:px-4">
          <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-muted-foreground">
            What's included
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-bold text-accent">
            <Check className="h-3 w-3" />
            {plan.name}
          </span>
        </div>

        <ul className="grid gap-x-5 gap-y-3 p-3.5 sm:grid-cols-2 sm:p-4">
          {BENEFITS.map(({ id, icon: Icon, title, description }) => (
            <li key={id} className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Icon className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium leading-tight">{title}</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">{description}</span>
              </span>
            </li>
          ))}
        </ul>

        <div className="border-t border-border/60 px-3.5 py-3 sm:px-4">
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">Access period</span>
            <span className="font-medium">{plan.duration}</span>
          </div>
          <div className="mt-1 flex items-center justify-between">
            <span className="text-sm text-muted-foreground">Total</span>
            <span className="text-xl font-bold tracking-tight tabular-nums">
              ₦{plan.price.toLocaleString("en-NG")}
            </span>
          </div>
          {plan.featured && (
            <p className="mt-1 text-right text-[11px] font-semibold text-accent">
              Save ₦500 compared with three 1-month plans
            </p>
          )}

          <a
            href={getWhatsAppLink(programId, plan)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Get ${plan.name} ${programme} access for ₦${plan.price.toLocaleString("en-NG")}`}
            className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-sm transition-[transform,filter,box-shadow] duration-150 ease-out hover:brightness-105 hover:shadow-md active:scale-[0.985] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-card"
          >
            <MessageCircle className="h-4 w-4" />
            Continue on WhatsApp
          </a>
          <p className="mt-2 text-center text-[11px] text-muted-foreground">
            We'll share payment details and your activation code.
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <Check className="h-3 w-3 text-accent" />
          6 study tools included
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Check className="h-3 w-3 text-accent" />
          No add-on fees for these tools
        </span>
      </div>

      <div className="mt-3 border-t border-border/60 pt-3">
        <ol className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground">
          {["Choose a plan", "Message us on WhatsApp", "Enter your activation code"].map((step, index) => (
            <li key={step} className="inline-flex items-center gap-1.5">
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-secondary text-[9px] font-bold text-foreground">
                {index + 1}
              </span>
              {step}
            </li>
          ))}
        </ol>
        <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
          JAMB and JUPEB access are separate, so choose the right programme. Your code unlocks {programme} access.
        </p>
      </div>
    </section>
  );
}
