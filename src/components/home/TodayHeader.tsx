import type { ComponentType } from "react";
import { GraduationCap } from "lucide-react";
import { Button } from "@/components/ui/button";
import StreakDisplay from "@/components/StreakDisplay";

export interface TodayHeaderCta {
  label: string;
  onClick: () => void;
  variant?: "primary" | "outline-primary" | "outline-accent";
  icon?: ComponentType<{ className?: string }>;
}

interface TodayHeaderProps {
  badge: string;
  titleLead: string;
  titleHighlight: string;
  subtitle: string;
  streak: {
    current: number;
    longest: number;
    totalDays: number;
    studiedToday: boolean;
  };
  ctas: TodayHeaderCta[];
}

const CTA_CLASS: Record<NonNullable<TodayHeaderCta["variant"]>, string> = {
  primary:
    "bg-gradient-to-r from-primary to-accent text-primary-foreground hover:opacity-90 hover:scale-105 active:scale-95 transition-all duration-200 glow-gold animate-pulse-glow motion-reduce:animate-none shadow-lg shadow-primary/25",
  "outline-primary":
    "border-primary/40 text-primary hover:bg-primary/10 hover:border-primary hover:scale-105 active:scale-95 transition-all duration-200",
  "outline-accent":
    "border-accent/40 text-accent hover:bg-accent/10 hover:border-accent hover:scale-105 active:scale-95 transition-all duration-200",
};

/**
 * The shared home hero for both workspaces. One implementation keeps the
 * JUPEB and JAMB dashboards visually identical; only the copy and calls to
 * action differ.
 *
 * The hero is deliberately shorter than a full viewport (about half on
 * phones) so today's mission and progress are on screen without scrolling.
 */
export function TodayHeader({
  badge,
  titleLead,
  titleHighlight,
  subtitle,
  streak,
  ctas,
}: TodayHeaderProps) {
  return (
    <header className="relative flex items-center overflow-hidden min-h-[46vh] md:min-h-[54vh]">
      {/* Animated mesh gradient background */}
      <div
        className="absolute left-0 -top-1/2 h-[200%] w-[200%] bg-gradient-to-br from-primary/15 via-background to-accent/10 animate-mesh motion-reduce:animate-none"
        style={{ willChange: "transform" }}
      />
      <div className="absolute inset-0 bg-gradient-to-t from-background via-transparent to-background/20" />
      <div className="absolute inset-0 chalk-texture opacity-30" />

      {/* Floating decorative orbs */}
      <div
        className="absolute top-20 left-10 w-72 h-72 rounded-full bg-primary/5 blur-3xl animate-float motion-reduce:animate-none"
        style={{ willChange: "transform" }}
      />
      <div
        className="absolute bottom-10 right-10 w-96 h-96 rounded-full bg-accent/5 blur-3xl animate-float motion-reduce:animate-none"
        style={{ willChange: "transform", animationDelay: "-3s" }}
      />

      {/* Subtle grid */}
      <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:64px_64px]" />

      <div className="relative mx-auto w-full max-w-4xl px-4 py-10 md:py-16">
        <div className="text-center">
          <div className="mb-5 flex justify-center animate-in-up stagger-1">
            <StreakDisplay
              currentStreak={streak.current}
              longestStreak={streak.longest}
              totalDaysStudied={streak.totalDays}
              hasStudiedToday={streak.studiedToday}
              compact
            />
          </div>

          <div className="mb-5 inline-flex animate-in-up items-center gap-2 rounded-full border border-primary/20 bg-primary/10 px-4 py-2 stagger-2">
            <GraduationCap className="h-5 w-5 text-primary" />
            <span className="text-sm font-medium text-primary">{badge}</span>
          </div>

          <h1 className="mb-4 animate-in-up text-4xl font-bold leading-[1.1] stagger-3 md:text-6xl">
            {titleLead}
            <span className="text-gradient-gold mt-2 block">{titleHighlight}</span>
          </h1>

          <p className="mx-auto mb-8 max-w-2xl animate-in-up text-lg text-muted-foreground stagger-4 md:text-xl">
            {subtitle}
          </p>

          <div className="flex animate-in-up flex-wrap justify-center gap-3 stagger-5 md:gap-4">
            {ctas.map((cta) => (
              <Button
                key={cta.label}
                size="lg"
                variant={cta.variant === "primary" ? "default" : "outline"}
                onClick={cta.onClick}
                className={CTA_CLASS[cta.variant ?? "primary"]}
              >
                {cta.icon && <cta.icon className="mr-2 h-5 w-5" />}
                {cta.label}
              </Button>
            ))}
          </div>
        </div>
      </div>
    </header>
  );
}
