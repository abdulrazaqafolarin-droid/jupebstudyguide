import { cn } from "@/lib/utils";

/**
 * Reviewed explanation diagrams. These URLs are only delivered after an answer
 * is revealed, so this component is never rendered on an unanswered card.
 */
export function ExplanationImages({
  urls,
  className,
}: {
  urls?: string[];
  className?: string;
}) {
  if (!urls || urls.length === 0) return null;
  return (
    <div className={cn("mt-3 space-y-2", className)}>
      {urls.map((url, index) => (
        <img
          key={url}
          src={url}
          alt={`Explanation diagram ${index + 1}`}
          loading="lazy"
          className="max-h-72 w-auto rounded-lg border border-border bg-background object-contain"
        />
      ))}
    </div>
  );
}
