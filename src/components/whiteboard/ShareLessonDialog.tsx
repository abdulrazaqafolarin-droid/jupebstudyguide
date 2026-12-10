import { useEffect, useMemo, useState } from "react";
import { Check, Copy, Link2, Loader2, Share2 } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { buildLessonShareText, buildShareUrl } from "@/lib/lesson-share";
import { cn } from "@/lib/utils";
import type { WhiteboardSession } from "@/lib/whiteboard-tutor";

interface ShareLessonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  session: WhiteboardSession | null;
}

type CopyKind = "link" | "summary";

async function writeClipboard(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const node = document.createElement("textarea");
  node.value = value;
  node.setAttribute("readonly", "");
  node.style.position = "fixed";
  node.style.opacity = "0";
  document.body.appendChild(node);
  node.select();
  document.execCommand("copy");
  document.body.removeChild(node);
}

/**
 * Sharing is a real link, not a screenshot. The URL carries the plan, board,
 * checkpoints and spoken explanation; ink and uploaded source text stay on the
 * device that made them. Native share is used where it exists, otherwise the
 * same link is copied.
 */
export function ShareLessonDialog({ open, onOpenChange, session }: ShareLessonDialogProps) {
  const [copied, setCopied] = useState<CopyKind | null>(null);
  const [sharing, setSharing] = useState(false);

  const link = useMemo(() => {
    if (!open || !session) return "";
    const base = typeof window !== "undefined" ? window.location.href : "";
    return buildShareUrl(session, base);
  }, [open, session]);

  const summary = useMemo(() => (session ? buildLessonShareText(session) : ""), [session]);

  useEffect(() => {
    if (!open) setCopied(null);
  }, [open]);

  const copy = async (kind: CopyKind) => {
    const value = kind === "link" ? link : summary;
    if (!value) return;
    try {
      await writeClipboard(value);
      setCopied(kind);
      toast.success(kind === "link" ? "Lesson link copied" : "Lesson summary copied");
      window.setTimeout(() => setCopied((current) => (current === kind ? null : current)), 2200);
    } catch {
      toast.error("Could not copy. Select the text below and copy it manually.");
    }
  };

  const nativeShare = async () => {
    if (!session) return;
    if (typeof navigator.share !== "function") {
      await copy("link");
      return;
    }
    setSharing(true);
    try {
      await navigator.share({
        title: session.title,
        text: `A Whiteboard Tutor lesson: ${session.title}`,
        url: link,
      });
    } catch (error) {
      // The user dismissing the share sheet is not an error.
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        toast.error("Sharing was not available. Copy the link instead.");
      }
    } finally {
      setSharing(false);
    }
  };

  if (!session) return null;

  const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const linkIsLong = link.length > 12_000;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[min(92vw,28rem)] gap-0 overflow-hidden rounded-[1.4rem] border-border/60 bg-card/95 p-0 backdrop-blur-xl">
        <DialogHeader className="border-b border-border/60 px-5 pb-4 pt-5 text-left">
          <span className="grid h-10 w-10 place-items-center rounded-2xl bg-primary/12 text-primary">
            <Share2 className="h-5 w-5" aria-hidden="true" />
          </span>
          <DialogTitle className="mt-3 text-[18px] leading-tight">Share this lesson</DialogTitle>
          <DialogDescription className="mt-1 text-[12px] leading-relaxed">
            Anyone with the link can read the plan, board and checkpoints. Your ink and uploaded
            documents are never included.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 px-5 py-4">
          <div>
            <label
              htmlFor="lesson-share-link"
              className="flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-muted-foreground"
            >
              <Link2 className="h-3 w-3" aria-hidden="true" />
              Read-only link
            </label>
            <textarea
              id="lesson-share-link"
              readOnly
              value={link}
              rows={3}
              onFocus={(event) => event.currentTarget.select()}
              className="mt-1.5 w-full resize-none rounded-xl border border-border/60 bg-background/70 px-3 py-2 font-mono text-[10px] leading-relaxed text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            {linkIsLong && (
              <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
                Long lessons make long links. The full lesson is still inside this URL.
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {canNativeShare && (
              <button
                type="button"
                onClick={() => void nativeShare()}
                disabled={sharing}
                className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-full bg-primary px-3 text-[12px] font-semibold text-primary-foreground transition-transform active:scale-[0.99] disabled:opacity-45"
              >
                {sharing ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                )}
                Share lesson
              </button>
            )}
            <button
              type="button"
              onClick={() => void copy("link")}
              className={cn(
                "inline-flex min-h-10 items-center justify-center gap-2 rounded-full px-3 text-[12px] font-semibold transition-colors",
                canNativeShare
                  ? "border border-border/70 bg-card hover:bg-secondary"
                  : "flex-1 bg-primary text-primary-foreground hover:bg-primary/90",
              )}
            >
              {copied === "link" ? (
                <Check className="h-4 w-4 text-accent" aria-hidden="true" />
              ) : (
                <Copy className="h-4 w-4" aria-hidden="true" />
              )}
              Copy link
            </button>
            <button
              type="button"
              onClick={() => void copy("summary")}
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-full border border-border/70 bg-card px-3 text-[12px] font-semibold transition-colors hover:bg-secondary"
            >
              {copied === "summary" ? (
                <Check className="h-4 w-4 text-accent" aria-hidden="true" />
              ) : (
                <Copy className="h-4 w-4" aria-hidden="true" />
              )}
              Copy summary
            </button>
          </div>

          <details className="rounded-xl border border-border/60 bg-background/55 px-3 py-2">
            <summary className="cursor-pointer text-[11px] font-semibold text-foreground/80">
              Preview the shared summary
            </summary>
            <pre className="mt-2 max-h-44 overflow-y-auto whitespace-pre-wrap font-sans text-[10.5px] leading-relaxed text-muted-foreground">
              {summary}
            </pre>
          </details>
        </div>
      </DialogContent>
    </Dialog>
  );
}
