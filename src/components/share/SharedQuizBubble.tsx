import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Archive,
  Clock3,
  ExternalLink,
  FileQuestion,
  Loader2,
  Lock,
  Maximize2,
  Play,
  RefreshCw,
  Share2,
  ShieldCheck,
  Trophy,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { resetGlassTilt, updateGlassTilt } from "@/lib/glassTilt";
import { UserAvatar } from "@/components/UserAvatar";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { SharedQuizResultsPanel } from "@/components/share/SharedQuizResultsPanel";
import {
  buildSharedQuizPath,
  buildSharedQuizUrl,
  loadSharedQuiz,
  type SharedQuizLoadResult,
} from "@/lib/shared-quiz";

interface SharedQuizBubbleProps {
  quizId: string;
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

export function SharedQuizBubble({
  quizId,
  conversationId,
}: SharedQuizBubbleProps) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<SharedQuizLoadResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [sharingLink, setSharingLink] = useState(false);
  const [opening, setOpening] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await loadSharedQuiz({ quizId });
      setData(result);
    } catch (loadError) {
      console.warn("[SharedQuizBubble] Could not load shared quiz:", loadError);
      setError(loadError instanceof Error ? loadError.message : "Could not load this CBT practice.");
    } finally {
      setLoading(false);
    }
  }, [quizId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!loading) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const inviteCacheRef = useRef<Record<string, string>>({});

  const handleShareLink = useCallback(async () => {
    if (!data) return;
    setSharingLink(true);
    try {
      // Re-read the quiz so a rotated link is never re-shared stale and an
      // archived practice cannot be spread further.
      const fresh = await loadSharedQuiz({ quizId });
      setData(fresh);
      if (fresh.quiz.archived_at) {
        toast.error("Restore this CBT practice before sharing its link.");
        return;
      }
      let groupInviteToken: string | undefined;
      if (conversationId) {
        const cached = inviteCacheRef.current[conversationId];
        if (cached) {
          groupInviteToken = cached;
        } else {
          const { data: invite, error: inviteError } = await supabase.rpc("create_group_invite", {
            p_conversation_id: conversationId,
          });
          if (!inviteError && typeof invite === "string" && /^[a-f0-9]{64}$/i.test(invite)) {
            groupInviteToken = invite;
            inviteCacheRef.current[conversationId] = invite;
          }
        }
      }
      const url = buildSharedQuizUrl(fresh.quiz.share_token, {
        conversationId: conversationId ?? undefined,
        groupInviteToken,
      });
      const title = fresh.quiz.title;
      const ownerName = fresh.quiz.owner.displayName || "A Rutex learner";
      const text = `${ownerName} challenged you to "${title}" on Rutex. Take the CBT and see your score:`;
      if (typeof navigator.share === "function") {
        try {
          await navigator.share({ title, text, url });
          return;
        } catch (shareError) {
          if (shareError instanceof DOMException && shareError.name === "AbortError") return;
        }
      }
      await copyText(url);
      toast.success("Share link copied to clipboard");
    } catch (shareError) {
      console.warn("[SharedQuizBubble] Share failed:", shareError);
      toast.error(
        shareError instanceof Error
          ? shareError.message
          : "Could not share this CBT practice. Try again.",
      );
    } finally {
      setSharingLink(false);
    }
  }, [conversationId, data, quizId]);

  if (loading && !data) {
    return (
      <div className="flex min-w-[250px] items-center justify-center gap-2 rounded-2xl border border-border/60 bg-card/70 px-6 py-8 text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
        Loading shared CBT practice…
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-w-[250px] max-w-sm rounded-2xl border border-destructive/25 bg-destructive/5 p-3 text-xs text-destructive">
        <p className="font-medium">{error || "This shared CBT practice is unavailable."}</p>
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

  const { quiz, viewer_attempt: viewerAttempt } = data;
  const isOwner = Boolean(user && user.id === quiz.owner_id);
  const isClosed = Boolean(quiz.is_closed);
  const isArchived = Boolean(quiz.archived_at);
  const durationLabel = quiz.duration_minutes ? `${quiz.duration_minutes} min` : "No time limit";
  const attendeeBlocked = isClosed && !viewerAttempt;

  const openQuiz = async (start = true) => {
    if (opening) return;
    setOpening(true);
    try {
      // Refresh by id before navigating so the current token is used after a
      // link rotation, and closed/archived states are accurate.
      const fresh = await loadSharedQuiz({ quizId });
      setData(fresh);
      if (fresh.quiz.archived_at && !isOwner) {
        toast.error("This shared CBT practice is no longer available.");
        return;
      }
      if (start && !isOwner && fresh.quiz.is_closed && !fresh.viewer_attempt) {
        toast.info("Submissions for this CBT practice are closed.");
        return;
      }
      // Keep the chat context so the shared page can offer "Open conversation"
      // after the CBT, matching the deep-link entry path.
      const params = new URLSearchParams();
      if (start && !isOwner) params.set("start", "1");
      if (conversationId) params.set("conversation", conversationId);
      const query = params.toString();
      navigate(`${buildSharedQuizPath(fresh.quiz.share_token)}${query ? `?${query}` : ""}`);
    } catch (openError) {
      console.warn("[SharedQuizBubble] Could not open quiz:", openError);
      toast.error(
        openError instanceof Error
          ? openError.message
          : "Could not open this CBT practice. Please try again.",
      );
    } finally {
      setOpening(false);
    }
  };

  return (
    <>
      <div
        className="glass-tilt w-[min(78vw,360px)] max-w-full overflow-hidden rounded-2xl border border-white/50 bg-card/80 shadow-[0_18px_44px_-22px_rgba(0,0,0,0.35)] dark:border-white/10"
        onPointerMove={updateGlassTilt}
        onPointerLeave={resetGlassTilt}
      >
        {isOwner ? (
          <div className="max-h-[430px] overflow-y-auto overscroll-contain p-3">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                <Trophy className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">
                    You shared this CBT
                  </span>
                  {isArchived ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      <Archive className="h-2.5 w-2.5" /> Archived
                    </span>
                  ) : isClosed ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                      <Lock className="h-2.5 w-2.5" /> Closed
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 truncate text-sm font-bold">{quiz.title}</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {quiz.subject_label} · {quiz.question_count} questions · {durationLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  setExpanded(true);
                }}
                aria-label="View all scores"
                className="shrink-0 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-3 border-t border-border/60 pt-3">
              <SharedQuizResultsPanel quizId={quiz.id} compact />
            </div>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                void openQuiz(false);
              }}
              disabled={opening}
              className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-accent disabled:opacity-60"
            >
              {opening ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="h-3.5 w-3.5" />}
              Open dashboard
            </button>
          </div>
        ) : (
          <div className="p-3">
            <div className="rounded-xl border border-primary/15 bg-gradient-to-br from-primary/10 via-background to-accent/5 p-3">
              <div className="flex items-start gap-3">
                <UserAvatar
                  url={quiz.owner.avatarUrl}
                  name={quiz.owner.displayName}
                  className="h-10 w-10 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-primary">
                    CBT practice challenge
                  </p>
                  <p className="mt-0.5 text-sm font-bold leading-snug">{quiz.title}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {quiz.owner.displayName || "Rutex learner"} · {quiz.subject_label}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    setExpanded(true);
                  }}
                  aria-label="View CBT details"
                  className="shrink-0 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
                <div className="flex items-center gap-1.5 rounded-lg bg-background/80 px-2.5 py-1.5 font-medium">
                  <FileQuestion className="h-3.5 w-3.5 text-primary" />
                  {quiz.question_count} questions
                </div>
                <div className="flex items-center gap-1.5 rounded-lg bg-background/80 px-2.5 py-1.5 font-medium">
                  <Clock3 className="h-3.5 w-3.5 text-primary" />
                  {durationLabel}
                </div>
              </div>

              {attendeeBlocked && (
                <div role="status" className="mt-3 flex items-start gap-1.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-800 dark:text-amber-200">
                  <Lock className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>Submissions are closed for new learners.</span>
                </div>
              )}

              {viewerAttempt && viewerAttempt.status !== "in_progress" && (
                <div className="mt-3 flex items-center justify-between rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-2 text-[11px]">
                  <span className="font-medium text-emerald-700 dark:text-emerald-300">
                    {viewerAttempt.status === "expired" ? "Time up — saved result" : "Your score"}
                  </span>
                  <span className="font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                    {viewerAttempt.result?.score !== null && viewerAttempt.result?.score !== undefined
                      ? `${viewerAttempt.result.score}%`
                      : "Submitted"}
                  </span>
                </div>
              )}

              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  void openQuiz(true);
                }}
                disabled={opening || attendeeBlocked}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-primary to-accent px-3 py-2.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-55"
              >
                {opening ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : attendeeBlocked ? (
                  <Lock className="h-4 w-4" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                {!user
                  ? attendeeBlocked ? "Submissions closed" : "Sign in to take CBT"
                  : attendeeBlocked
                    ? "Submissions closed"
                    : viewerAttempt?.status === "in_progress"
                      ? "Resume CBT"
                      : viewerAttempt
                        ? "View result"
                        : "Start CBT"}
              </button>
            </div>
            <p className="mt-2 flex items-start gap-1.5 px-1 text-[10px] leading-relaxed text-muted-foreground">
              <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
              {quiz.owner.displayName || "The sharer"} will see your score when you finish.
            </p>
          </div>
        )}
        <div className="flex items-center justify-between border-t border-border/60 bg-secondary/25 px-3 py-1.5">
          <span className="text-[10px] text-muted-foreground">
            {quiz.question_count} questions · {durationLabel}
          </span>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              void handleShareLink();
            }}
            disabled={sharingLink || isArchived}
            title={isArchived ? "Restore this CBT practice before sharing it" : undefined}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold text-primary transition-colors hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {sharingLink ? <Loader2 className="h-3 w-3 animate-spin" /> : <Share2 className="h-3 w-3" />}
            Share
          </button>
        </div>
      </div>

      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="max-h-[94vh] w-[calc(100vw-1rem)] max-w-2xl gap-0 overflow-y-auto rounded-2xl border-border/70 p-3 sm:p-4">
          <DialogTitle className="pr-8 text-base font-bold tracking-tight">
            {quiz.title}
          </DialogTitle>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            <span>{quiz.owner.displayName || "Rutex learner"}</span>
            <span>·</span>
            <span>{quiz.subject_label}</span>
            <span>·</span>
            <span>{quiz.question_count} questions</span>
            <span>·</span>
            <span>{durationLabel}</span>
          </div>

          {isOwner ? (
            <div className="mt-4 space-y-3">
              <SharedQuizResultsPanel quizId={quiz.id} />
              <button
                type="button"
                onClick={() => void openQuiz(false)}
                disabled={opening}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-background px-3 py-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-accent disabled:opacity-60"
              >
                {opening ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="h-3.5 w-3.5" />}
                Open dashboard &amp; controls
              </button>
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              <div className="rounded-xl border border-primary/15 bg-gradient-to-br from-primary/10 via-card to-accent/5 p-4">
                <p className="text-sm font-semibold">
                  {attendeeBlocked ? "Submissions are closed" : "Ready to take this CBT?"}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {attendeeBlocked
                    ? "The sharer closed this CBT practice to new attempts. If you already started, you can still resume it."
                    : `Answer ${quiz.question_count} questions${quiz.duration_minutes ? ` within ${quiz.duration_minutes} minutes` : " at your own pace"}. Your score will be shared with ${quiz.owner.displayName || "the sharer"} when you submit.`}
                </p>
                <button
                  type="button"
                  onClick={() => void openQuiz(true)}
                  disabled={opening || attendeeBlocked}
                  className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-primary to-accent px-3 py-2.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-55"
                >
                  {opening ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : attendeeBlocked ? (
                    <Lock className="h-4 w-4" />
                  ) : (
                    <Play className="h-4 w-4" />
                  )}
                  {attendeeBlocked
                    ? "Submissions closed"
                    : viewerAttempt?.status === "in_progress"
                      ? "Resume CBT"
                      : viewerAttempt
                        ? "View result"
                        : user
                          ? "Start CBT"
                          : "Sign in to take CBT"}
                </button>
              </div>
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => void handleShareLink()}
                  disabled={sharingLink || isArchived}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {sharingLink ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Share2 className="h-3.5 w-3.5" />}
                  Share this CBT
                </button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
