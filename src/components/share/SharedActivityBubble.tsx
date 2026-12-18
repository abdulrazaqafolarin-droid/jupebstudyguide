import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw, Share2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { SharedActivityViewer } from "@/components/share/SharedActivityViewer";
import {
  buildSharedActivityUrl,
  getSharedActivityById,
  type SharedActivityRecord,
} from "@/lib/shared-activity";

interface SharedActivityBubbleProps {
  activityId: string;
  conversationId?: string | null;
  compact?: boolean;
}

async function copyText(value: string): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return;
    }
  } catch {
    // Some in-app browsers expose but reject the async clipboard API.
  }
  const node = document.createElement("textarea");
  node.value = value;
  node.setAttribute("readonly", "");
  node.style.position = "fixed";
  node.style.opacity = "0";
  document.body.appendChild(node);
  node.select();
  const copied = document.execCommand("copy");
  document.body.removeChild(node);
  if (!copied) throw new Error("Clipboard unavailable");
}

export function SharedActivityBubble({
  activityId,
  conversationId,
  compact = true,
}: SharedActivityBubbleProps) {
  const [activity, setActivity] = useState<SharedActivityRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [sharingLink, setSharingLink] = useState(false);
  const [viewerRevision, setViewerRevision] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const record = await getSharedActivityById(activityId);
      if (!record) throw new Error("This shared activity is no longer available.");
      setActivity(record);
    } catch (loadError) {
      console.warn("[SharedActivityBubble] Could not load shared activity:", loadError);
      setError(loadError instanceof Error ? loadError.message : "Could not load this shared activity.");
    } finally {
      setLoading(false);
    }
  }, [activityId]);

  useEffect(() => {
    void load();
  }, [load]);

  const inviteCacheRef = useRef<Record<string, string>>({});

  const handleShareLink = useCallback(async () => {
    if (!activity) return;
    setSharingLink(true);
    try {
      let groupInviteToken: string | undefined;
      if (conversationId) {
        const cached = inviteCacheRef.current[conversationId];
        if (cached) {
          groupInviteToken = cached;
        } else {
          const { data, error: inviteError } = await supabase.rpc("create_group_invite", {
            p_conversation_id: conversationId,
          });
          if (!inviteError && typeof data === "string" && /^[a-f0-9]{64}$/i.test(data)) {
            groupInviteToken = data;
            inviteCacheRef.current[conversationId] = data;
          }
        }
      }
      const url = buildSharedActivityUrl(activity.share_token, {
        conversationId: conversationId ?? undefined,
        groupInviteToken,
      });
      const title = activity.snapshot.title || activity.title;
      if (typeof navigator.share === "function") {
        try {
          await navigator.share({
            title,
            text: `Open "${title}" on Rutex`,
            url,
          });
          return;
        } catch (shareError) {
          if (shareError instanceof DOMException && shareError.name === "AbortError") return;
        }
      }
      await copyText(url);
      toast.success("Share link copied to clipboard");
    } catch (shareError) {
      console.warn("[SharedActivityBubble] Share failed:", shareError);
      toast.error("Could not share this activity. Try again.");
    } finally {
      setSharingLink(false);
    }
  }, [activity, conversationId]);

  if (loading) {
    return (
      <div className="flex min-w-[250px] items-center justify-center gap-2 rounded-2xl border border-border/60 bg-card/70 px-6 py-8 text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
        Loading shared year activity…
      </div>
    );
  }

  if (error || !activity) {
    return (
      <div className="min-w-[250px] max-w-sm rounded-2xl border border-destructive/25 bg-destructive/5 p-3 text-xs text-destructive">
        <p className="font-medium">{error || "This shared activity is unavailable."}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-background px-2.5 py-1.5 text-[11px] font-semibold text-foreground shadow-sm transition-colors hover:bg-accent"
        >
          <RefreshCw className="h-3 w-3" />
          Try again
        </button>
      </div>
    );
  }

  return (
    <>
      <div className="w-[min(78vw,360px)] max-w-full overflow-hidden rounded-2xl bg-card shadow-sm">
        <div className="max-h-[430px] overflow-y-auto overscroll-contain">
          <SharedActivityViewer
            snapshot={activity.snapshot}
            activityId={activity.id}
            compact={compact}
            revision={viewerRevision}
            onExpand={() => setExpanded(true)}
            className="rounded-none border-0 shadow-none"
          />
        </div>
        <div className="flex items-center justify-between border-t border-border/60 bg-secondary/25 px-3 py-1.5">
          <span className="text-[10px] text-muted-foreground">
            {activity.snapshot.questions.length} questions · interactive
          </span>
          <button
            type="button"
            onClick={() => void handleShareLink()}
            disabled={sharingLink}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold text-primary transition-colors hover:bg-primary/10 disabled:opacity-50"
          >
            {sharingLink ? <Loader2 className="h-3 w-3 animate-spin" /> : <Share2 className="h-3 w-3" />}
            Share
          </button>
        </div>
      </div>

      <Dialog
        open={expanded}
        onOpenChange={(nextOpen) => {
          setExpanded(nextOpen);
          // The expanded view has its own private AI panel; refresh the
          // compact view when it closes so newly sent follow-ups appear there.
          if (!nextOpen) setViewerRevision((value) => value + 1);
        }}
      >
        <DialogContent className="max-h-[94vh] w-[calc(100vw-1rem)] max-w-2xl gap-0 overflow-y-auto rounded-2xl border-border/70 p-2 sm:p-3">
          <DialogTitle className="sr-only">
            {activity.snapshot.title}
          </DialogTitle>
          <SharedActivityViewer
            snapshot={activity.snapshot}
            activityId={activity.id}
            className="border-border/60"
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
