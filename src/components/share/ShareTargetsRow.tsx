import { Mail, MessageCircle, Send, AtSign, Smartphone } from "lucide-react";
import { buildShareTargets, type ShareTargetId } from "@/lib/share-targets";
import { cn } from "@/lib/utils";

const TARGET_ICONS: Record<ShareTargetId, typeof MessageCircle> = {
  whatsapp: MessageCircle,
  telegram: Send,
  x: AtSign,
  email: Mail,
  sms: Smartphone,
};

interface ShareTargetsRowProps {
  url: string;
  text: string;
  title?: string;
  className?: string;
  compact?: boolean;
}

/**
 * One-tap deep links for sending a shared-CBT link to the major chat apps.
 * Anchored directly so it works everywhere navigator.share is missing, and
 * labels each target so it never reads as an unlabeled icon soup.
 */
export function ShareTargetsRow({ url, text, title, className, compact = false }: ShareTargetsRowProps) {
  const targets = buildShareTargets({ title: title ?? text, url, text });
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)} role="group" aria-label="Share to app">
      {!compact && (
        <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Or send via
        </span>
      )}
      {targets.map((target) => {
        const Icon = TARGET_ICONS[target.id];
        const anchor = (
          <a
            key={target.id}
            href={target.href}
            target={target.id === "sms" || target.id === "email" ? undefined : "_blank"}
            rel="noopener noreferrer"
            aria-label={`Share via ${target.label}`}
            title={`Share via ${target.label}`}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-background/70 text-[11px] font-semibold text-foreground",
              "transition-all duration-150 hover:-translate-y-0.5 hover:border-primary/40 hover:text-primary hover:shadow-md",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
              compact ? "h-9 w-9 justify-center p-0" : "h-9 pl-2.5 pr-3",
            )}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {!compact && target.label}
          </a>
        );
        return anchor;
      })}
    </div>
  );
}
