import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Copy,
  ExternalLink,
  FileQuestion,
  Loader2,
  Lock,
  LockOpen,
  MessageCircle,
  MousePointerClick,
  Play,
  RefreshCw,
  Share2,
  ShieldCheck,
  Timer,
  Trophy,
  UserPlus,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { UserAvatar } from "@/components/UserAvatar";
import { Button } from "@/components/ui/button";
import { SharedQuizRunner } from "@/components/share/SharedQuizRunner";
import { SharedQuizResultsPanel } from "@/components/share/SharedQuizResultsPanel";
import {
  buildSharedQuizAppUrl,
  buildSharedQuizUrl,
  loadSharedQuiz,
  normalizeSharedQuizToken,
  updateSharedQuiz,
  type SharedQuizLoadResult,
} from "@/lib/shared-quiz";
import { normalizeGroupInviteToken } from "@/lib/group-invite";
import { NATIVE_APP_SCHEME } from "@/lib/native-app-config";
import { friendlyErrorMessage } from "@/lib/user-facing-error";
import { cn } from "@/lib/utils";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type MembershipState = "loading" | "member" | "not_member" | "unknown";
type OwnerRelationship = "loading" | "friends" | "stranger" | "pending_sent" | "pending_received";

function chatPathFor(programme: "jupeb" | "jamb", conversationId?: string | null): string {
  const base = programme === "jamb" ? "/jamb/chat" : "/chat";
  return conversationId ? `${base}?conversation=${encodeURIComponent(conversationId)}` : base;
}

async function writeClipboard(value: string): Promise<void> {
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

export default function SharedQuizPage() {
  const { token: rawToken } = useParams<{ token: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();

  const token = normalizeSharedQuizToken(rawToken);
  const rawConversation = searchParams.get("conversation");
  const conversationId = rawConversation && UUID_PATTERN.test(rawConversation)
    ? rawConversation.toLowerCase()
    : null;
  const groupInviteToken = normalizeGroupInviteToken(searchParams.get("group_invite"));
  const wantsStart = searchParams.get("start") === "1";

  const [result, setResult] = useState<SharedQuizLoadResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [membership, setMembership] = useState<MembershipState | null>(null);
  const [relationship, setRelationship] = useState<OwnerRelationship>("loading");
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [manageBusy, setManageBusy] = useState<"close" | "reopen" | "rotate" | "archive" | "restore" | null>(null);
  const [showRunner, setShowRunner] = useState(false);
  // Once the learner explicitly goes back from the runner we must not reopen
  // it from a refetched viewer_attempt, or "Back to quiz page" loops forever.
  const dismissedAttemptRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (!token) {
      setResult(null);
      setLoadError("This shared CBT link is invalid.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const found = await loadSharedQuiz({ token });
      setResult(found);
    } catch (error) {
      console.warn("[SharedQuizPage] Could not load shared quiz:", error);
      setResult(null);
      setLoadError(friendlyErrorMessage(error, "Could not open this CBT practice. Check your connection and try again."));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load, user?.id]);

  const quiz = result?.quiz ?? null;
  const isOwner = Boolean(user && quiz && user.id === quiz.owner_id);

  useEffect(() => {
    if (!quiz) return;
    document.title = `${quiz.title} · Rutex`;
    return () => {
      document.title = "Rutex Study Guide";
    };
  }, [quiz]);

  // Open the CBT runner immediately from chat cards or when resuming a saved
  // attempt. The owner never sees the runner — they see the score dashboard.
  useEffect(() => {
    if (!result || !user || isOwner) {
      setShowRunner(false);
      return;
    }
    const attemptId = result.viewer_attempt?.id ?? null;
    if (attemptId && dismissedAttemptRef.current === attemptId) return;
    if (wantsStart || attemptId) {
      setShowRunner(true);
    }
  }, [result, user, isOwner, wantsStart]);

  // Check whether this viewer already belongs to the linked conversation.
  useEffect(() => {
    if (!result || !conversationId || !user) {
      setMembership(null);
      return;
    }
    let cancelled = false;
    setMembership("loading");
    void (async () => {
      try {
        const { data, error } = await supabase
          .from("conversation_participants")
          .select("conversation_id")
          .eq("conversation_id", conversationId)
          .eq("user_id", user.id)
          .maybeSingle();
        if (cancelled) return;
        if (error) {
          setMembership("unknown");
          return;
        }
        setMembership(data ? "member" : "not_member");
      } catch {
        if (!cancelled) setMembership("unknown");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [result, conversationId, user]);

  // Only the viewer's own friendship relationship is loaded.
  useEffect(() => {
    if (!result || !user || !result.quiz.owner_id || user.id === result.quiz.owner_id) {
      setRelationship("loading");
      return;
    }
    let cancelled = false;
    setRelationship("loading");
    (async () => {
      try {
        const { data: friends, error: friendsError } = await supabase.rpc("get_friends", {
          user_id: user.id,
        });
        if (friendsError) throw friendsError;
        if (cancelled) return;
        const isFriend = ((friends ?? []) as Array<{ friend_id: string }>).some(
          (friend) => friend.friend_id === result.quiz.owner_id,
        );
        if (isFriend) {
          setRelationship("friends");
          return;
        }
        const { data: requests, error: requestError } = await supabase
          .from("friend_requests")
          .select("status, sender_id, receiver_id")
          .or(
            `and(sender_id.eq.${user.id},receiver_id.eq.${result.quiz.owner_id}),and(sender_id.eq.${result.quiz.owner_id},receiver_id.eq.${user.id})`,
          )
          .limit(1);
        if (requestError) throw requestError;
        if (cancelled) return;
        const request = requests?.[0];
        if (request?.status === "accepted") {
          setRelationship("friends");
        } else if (request?.status === "pending") {
          setRelationship(request.sender_id === user.id ? "pending_sent" : "pending_received");
        } else {
          setRelationship("stranger");
        }
      } catch (error) {
        console.warn("[SharedQuizPage] Could not read friendship status:", error);
        if (!cancelled) setRelationship("stranger");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [result, user]);

  const requireSignIn = useCallback(() => {
    navigate("/auth", {
      state: {
        from: {
          pathname: location.pathname,
          search: location.search,
          hash: location.hash,
        },
      },
    });
  }, [location, navigate]);

  const handleCopyLink = useCallback(async () => {
    if (!quiz || quiz.archived_at) return;
    const url = buildSharedQuizUrl(quiz.share_token, {
      conversationId: conversationId ?? undefined,
      groupInviteToken: groupInviteToken ?? undefined,
    });
    try {
      await writeClipboard(url);
      toast.success("Share link copied");
    } catch {
      toast.error("Could not copy the link");
    }
  }, [conversationId, groupInviteToken, quiz]);

  const handleManageUpdate = useCallback(async (
    action: "close" | "reopen" | "rotate" | "archive" | "restore",
  ) => {
    if (!quiz) return;
    if (action === "rotate" && !window.confirm(
      "Rotate the share link?\n\nThe current link and any links already forwarded will stop working. Learners who already started can still finish.",
    )) return;
    if (action === "archive" && !window.confirm(
      "Archive this CBT practice?\n\nNew learners will no longer be able to open it. All scores are kept and you can restore it anytime.",
    )) return;
    setManageBusy(action);
    try {
      const response = action === "rotate"
        ? await updateSharedQuiz({ quizId: quiz.id, rotateToken: true })
        : await updateSharedQuiz({
            quizId: quiz.id,
            closed: action === "close" ? true : action === "reopen" ? false : undefined,
            archived: action === "archive" ? true : action === "restore" ? false : undefined,
          });
      setResult((previous) => previous ? { ...previous, quiz: response.quiz } : previous);
      toast.success(
        action === "close"
          ? "Submissions closed for new learners"
          : action === "reopen"
            ? "Submissions reopened"
            : action === "rotate"
              ? "New share link ready — copy it below"
              : action === "archive"
                ? "CBT practice archived"
                : "CBT practice restored",
      );
    } catch (error) {
      toast.error(friendlyErrorMessage(error, "Could not update this CBT practice. Please try again."));
    } finally {
      setManageBusy(null);
    }
  }, [quiz]);

  const handleStart = useCallback(() => {
    if (!user) {
      requireSignIn();
      return;
    }
    const closedForNew = Boolean(quiz?.is_closed);
    const existingAttempt = result?.viewer_attempt ?? null;
    if (closedForNew && !existingAttempt) return;
    setShowRunner(true);
  }, [quiz?.is_closed, requireSignIn, result?.viewer_attempt, user]);

  const handleBackFromRunner = useCallback(() => {
    dismissedAttemptRef.current = result?.viewer_attempt?.id ?? null;
    setShowRunner(false);
    if (wantsStart) {
      const next = new URLSearchParams(searchParams);
      next.delete("start");
      navigate(
        { pathname: location.pathname, search: next.toString() },
        { replace: true },
      );
    }
    void load();
  }, [result?.viewer_attempt?.id, wantsStart, searchParams, navigate, location.pathname, load]);

  const handleJoinGroup = useCallback(async () => {
    if (!quiz) return;
    if (!user) {
      requireSignIn();
      return;
    }
    if (!groupInviteToken) return;
    setActionBusy("join");
    try {
      const { data, error } = await supabase.rpc("join_group_by_invite", {
        p_token: groupInviteToken,
      });
      if (error) throw error;
      const joinedConversationId = typeof data === "string" && UUID_PATTERN.test(data)
        ? data
        : conversationId;
      toast.success("You joined the group");
      navigate(chatPathFor(quiz.exam_program_id, joinedConversationId), { replace: true });
    } catch (error) {
      toast.error(friendlyErrorMessage(error, "Could not join this group. The invite may have expired."));
    } finally {
      setActionBusy(null);
    }
  }, [quiz, user, requireSignIn, groupInviteToken, conversationId, navigate]);

  const handleOpenConversation = useCallback(() => {
    if (!quiz || !conversationId) return;
    navigate(chatPathFor(quiz.exam_program_id, conversationId));
  }, [quiz, conversationId, navigate]);

  const handleMessageOwner = useCallback(async () => {
    if (!quiz) return;
    if (!user) {
      requireSignIn();
      return;
    }
    setActionBusy("message");
    try {
      const { data, error } = await supabase.rpc("find_or_create_dm", {
        other_user_id: quiz.owner_id,
      });
      if (error) throw error;
      const dm = data as { conversation_id?: string; error?: string };
      if (dm?.error) throw new Error(dm.error);
      if (!dm?.conversation_id) throw new Error("Could not open a chat with this learner.");
      navigate(chatPathFor(quiz.exam_program_id, dm.conversation_id));
    } catch (error) {
      toast.error(friendlyErrorMessage(error, "Could not open a chat right now. Please try again."));
    } finally {
      setActionBusy(null);
    }
  }, [quiz, user, requireSignIn, navigate]);

  const handleAddFriend = useCallback(async () => {
    if (!quiz) return;
    if (!user) {
      requireSignIn();
      return;
    }
    setActionBusy("friend");
    try {
      const { data, error } = await supabase.rpc("send_friend_request", {
        receiver_id: quiz.owner_id,
      });
      if (error) throw error;
      const response = data as { success?: boolean; error?: string } | null;
      if (response?.error) throw new Error(response.error);
      setRelationship("pending_sent");
      toast.success("Friend request sent");
    } catch (error) {
      toast.error(friendlyErrorMessage(error, "Could not send the friend request. Please try again."));
    } finally {
      setActionBusy(null);
    }
  }, [quiz, user, requireSignIn]);

  const programme = quiz?.exam_program_id ?? "jupeb";
  const programmeHome = programme === "jamb" ? "/jamb" : "/";
  const membershipPending = Boolean(
    user && conversationId && (membership === null || membership === "loading"),
  );
  const appDeepLink = token
    ? buildSharedQuizAppUrl(token, NATIVE_APP_SCHEME, {
        conversationId: conversationId ?? undefined,
        groupInviteToken: groupInviteToken ?? undefined,
      })
    : "";
  const durationLabel = quiz?.duration_minutes
    ? `${quiz.duration_minutes} minute timer`
    : "No time limit";
  const viewerAttempt = result?.viewer_attempt ?? null;
  const ownerName = quiz?.owner.displayName || "the sharer";
  const isClosed = Boolean(quiz?.is_closed);
  const isArchived = Boolean(quiz?.archived_at);
  const sharedCbtsPath = programme === "jamb" ? "/jamb/shared-cbts" : "/shared-cbts";
  const actionLabel = !user
    ? isClosed
      ? "Sign in to continue"
      : "Sign in to take this CBT"
    : viewerAttempt?.status === "in_progress"
      ? "Resume CBT"
      : viewerAttempt
        ? "View result"
        : isClosed
          ? "Submissions closed"
          : "Start CBT";
  const actionDisabled = Boolean(user && !viewerAttempt && isClosed);

  return (
    <div className="cbt-page min-h-screen">
      <header className="sticky top-0 z-20 border-b border-border/60 bg-background/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          <Link to="/" className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/15 text-primary">
              <Share2 className="h-4 w-4" />
            </span>
            <span className="text-sm font-bold tracking-tight">Rutex</span>
          </Link>
          <span className="ml-auto rounded-full bg-secondary/70 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            {programme === "jamb" ? "JAMB" : "JUPEB"} CBT practice
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-5">
        {loading && !result ? (
          <div className="cbt-glass flex flex-col items-center justify-center gap-3 rounded-3xl px-6 py-16 text-sm text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
            Opening shared CBT practice…
          </div>
        ) : loadError || !result || !quiz ? (
          <div className="cbt-glass rounded-3xl p-6 text-center">
            <p className="text-base font-semibold">CBT practice unavailable</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {loadError || "This link is invalid or the shared quiz was removed."}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button type="button" variant="outline" onClick={() => void load()} className="rounded-xl">
                <RefreshCw className="mr-2 h-4 w-4" />
                Try again
              </Button>
              <Button type="button" onClick={() => navigate("/")} className="rounded-xl">
                Go to Rutex
              </Button>
            </div>
          </div>
        ) : showRunner && user && !isOwner ? (
          <SharedQuizRunner quiz={quiz} onBack={handleBackFromRunner} />
        ) : (
          <div className="space-y-4">
            {isOwner ? (
              <section className="cbt-glass animate-in-up rounded-3xl p-4 sm:p-6">
                <div className="flex flex-wrap items-start gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                    <CheckCircle2 className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex rounded-full bg-primary/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-primary">
                        Shared by you
                      </span>
                      <span className={cn(
                        "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide",
                        isArchived
                          ? "bg-secondary text-muted-foreground"
                          : isClosed
                            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                      )}>
                        {isArchived ? <Archive className="h-3 w-3" /> : isClosed ? <Lock className="h-3 w-3" /> : <LockOpen className="h-3 w-3" />}
                        {isArchived ? "Archived" : isClosed ? "Closed" : "Open"}
                      </span>
                    </div>
                    <h1 className="mt-2 text-xl font-bold leading-snug">{quiz.title}</h1>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {quiz.subject_label} · {quiz.question_count} questions · {durationLabel}
                    </p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {isArchived ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void handleManageUpdate("restore")}
                      disabled={manageBusy !== null}
                      className="rounded-xl"
                    >
                      {manageBusy === "restore" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ArchiveRestore className="mr-2 h-4 w-4" />}
                      Restore CBT
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => void handleCopyLink()}
                        disabled={manageBusy !== null}
                        className="rounded-xl"
                      >
                        <Copy className="mr-2 h-4 w-4" />
                        Copy share link
                      </Button>
                      {isClosed ? (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => void handleManageUpdate("reopen")}
                          disabled={manageBusy !== null}
                          className="rounded-xl"
                        >
                          {manageBusy === "reopen" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <LockOpen className="mr-2 h-4 w-4" />}
                          Reopen submissions
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => void handleManageUpdate("close")}
                          disabled={manageBusy !== null}
                          className="rounded-xl"
                        >
                          {manageBusy === "close" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Lock className="mr-2 h-4 w-4" />}
                          Close submissions
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => void handleManageUpdate("rotate")}
                        disabled={manageBusy !== null}
                        className="rounded-xl"
                        title="Replace the share link so old links stop working"
                      >
                        {manageBusy === "rotate" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                        New link
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => void handleManageUpdate("archive")}
                        disabled={manageBusy !== null}
                        className="rounded-xl text-muted-foreground hover:text-destructive"
                      >
                        {manageBusy === "archive" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Archive className="mr-2 h-4 w-4" />}
                        Archive
                      </Button>
                    </>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  <Button asChild variant="ghost" size="sm" className="rounded-xl text-muted-foreground">
                    <Link to={sharedCbtsPath}>My shared CBTs</Link>
                  </Button>
                  <Button asChild variant="ghost" size="sm" className="rounded-xl text-muted-foreground">
                    <Link to={programmeHome}>Back to Rutex</Link>
                  </Button>
                </div>
                <p className={cn(
                  "mt-3 rounded-xl border px-3 py-2 text-xs leading-relaxed",
                  isArchived
                    ? "border-border bg-secondary/40 text-muted-foreground"
                    : isClosed
                      ? "border-amber-500/25 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                      : "border-primary/15 bg-primary/5 text-muted-foreground",
                )}>
                  {isArchived
                    ? "Archived — attendees can no longer open this CBT practice. Your scores are preserved and you can restore it anytime."
                    : isClosed
                      ? "Submissions are closed for new learners. Anyone who already started can still finish; reopen submissions whenever you're ready."
                      : "Anyone with this link can take this exact quiz as a CBT. Only you can see the attendee scores below; they update when learners start, submit, or run out of time."}
                </p>
                <div className="mt-4 border-t border-border/60 pt-4">
                  <SharedQuizResultsPanel quizId={quiz.id} />
                </div>
              </section>
            ) : (
              <section className="cbt-glass animate-in-up overflow-hidden rounded-3xl">
                <div className="relative p-5 sm:p-7">
                  <div className="pointer-events-none absolute -right-16 -top-16 h-52 w-52 rounded-full bg-primary/15 blur-3xl" />
                  <div className="pointer-events-none absolute -bottom-20 -left-16 h-52 w-52 rounded-full bg-accent/15 blur-3xl" />
                  <div className="relative">
                    <div className="flex items-center gap-3.5">
                      <UserAvatar
                        url={quiz.owner.avatarUrl}
                        name={quiz.owner.displayName}
                        className="h-14 w-14 shrink-0 ring-2 ring-primary/40 ring-offset-2 ring-offset-background"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
                          Challenge received
                        </p>
                        <p className="mt-0.5 truncate text-base font-bold">
                          {quiz.owner.displayName || "A Rutex learner"}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          sent you a {programme === "jamb" ? "JAMB" : "JUPEB"} CBT practice
                        </p>
                      </div>
                      <span className="hidden shrink-0 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.18em] text-primary sm:inline-flex">
                        {programme === "jamb" ? "JAMB" : "JUPEB"}
                      </span>
                    </div>

                    <h1 className="mt-5 text-balance text-2xl font-extrabold leading-[1.12] tracking-tight sm:text-4xl">{quiz.title}</h1>
                    <p className="mt-1.5 text-xs text-muted-foreground sm:text-sm">
                      {quiz.subject_label} · take this exact paper under timed, server-graded conditions.
                    </p>

                    <div className="mt-5 grid grid-cols-3 gap-2 text-center sm:gap-3">
                      <div className="rounded-2xl border border-white/50 bg-background/60 p-3 shadow-sm dark:border-white/10">
                        <div className="cbt-icon-tile mx-auto h-9 w-9 rounded-xl">
                          <FileQuestion className="h-4 w-4" />
                        </div>
                        <p className="mt-2 text-xl font-extrabold leading-none tabular-nums">{quiz.question_count}</p>
                        <p className="mt-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Questions</p>
                      </div>
                      <div className="rounded-2xl border border-white/50 bg-background/60 p-3 shadow-sm dark:border-white/10">
                        <div className="cbt-icon-tile mx-auto h-9 w-9 rounded-xl">
                          <Clock3 className="h-4 w-4" />
                        </div>
                        <p className="mt-2 text-xl font-extrabold leading-none">
                          {quiz.duration_minutes ? `${quiz.duration_minutes}` : "∞"}
                        </p>
                        <p className="mt-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                          {quiz.duration_minutes ? "Minutes" : "No limit"}
                        </p>
                      </div>
                      <div className="rounded-2xl border border-white/50 bg-background/60 p-3 shadow-sm dark:border-white/10">
                        <div className="cbt-icon-tile mx-auto h-9 w-9 rounded-xl">
                          <ShieldCheck className="h-4 w-4" />
                        </div>
                        <p className="mt-2 text-base font-extrabold leading-none sm:text-xl">100%</p>
                        <p className="mt-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Server graded</p>
                      </div>
                    </div>

                    {isClosed && (
                      <div role="status" className="mt-4 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          {viewerAttempt
                            ? viewerAttempt.status === "in_progress"
                              ? "Submissions are closed to new learners, but you can finish your attempt."
                              : isArchived
                                ? "This CBT practice is archived, so it can no longer be opened."
                                : "Submissions are closed. You can still view your result below."
                            : "Submissions are closed — this CBT is no longer accepting new attempts."}
                        </span>
                      </div>
                    )}

                    {viewerAttempt && viewerAttempt.status !== "in_progress" && (
                      <div className="mt-4 flex items-center justify-between rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-sm">
                        <span className="font-medium text-emerald-700 dark:text-emerald-300">
                          {viewerAttempt.status === "expired" ? "Time up — result saved" : "Your completed score"}
                        </span>
                        <span className="font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                          {viewerAttempt.result?.score !== null && viewerAttempt.result?.score !== undefined
                            ? `${viewerAttempt.result.score}%`
                            : viewerAttempt.status === "expired" ? "Time up" : "Submitted"}
                        </span>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={handleStart}
                      disabled={actionDisabled}
                      className="cbt-cta btn-shine mt-5 h-14 w-full text-base sm:text-lg"
                    >
                      {actionDisabled ? <Lock className="h-5 w-5" /> : <Play className="h-5 w-5 fill-current" />}
                      {actionLabel}
                      {!user && <ArrowRight className="h-5 w-5" />}
                    </button>
                    <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
                      <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                      {user
                        ? `When you submit, your name, score and time will be visible to ${ownerName}. Your answers stay private except in your own review.`
                        : `Sign in to take this CBT. Your score will be visible to ${ownerName}.`}
                    </p>

                    <div className="mt-4 grid grid-cols-3 gap-2 border-t border-border/50 pt-4">
                      {[
                        { icon: MousePointerClick, label: "Open the challenge" },
                        { icon: Timer, label: "Beat the clock" },
                        { icon: Trophy, label: "Score sent instantly" },
                      ].map(({ icon: Icon, label }) => (
                        <div key={label} className="flex flex-col items-center gap-1.5 text-center">
                          <span className="glass-chip flex h-9 w-9 items-center justify-center rounded-xl text-primary">
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <span className="text-[10px] font-medium leading-tight text-muted-foreground">{label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {conversationId && (
              <section className="rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/8 via-card to-accent/5 p-4">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                    <Users className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">
                      {membership === "member" ? "This CBT lives in your chat" : "Open this in the group chat"}
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      {membership === "member"
                        ? "Jump straight to the conversation to reply or forward this CBT card."
                        : groupInviteToken
                          ? "Join the group first so the shared CBT card appears in the conversation."
                          : "Ask the sender to add you to this conversation if you cannot open it."}
                    </p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {membership === "member" && (
                    <Button type="button" onClick={handleOpenConversation} className="rounded-xl">
                      <MessageCircle className="mr-2 h-4 w-4" />
                      Open conversation
                    </Button>
                  )}
                  {membership !== "member" && !membershipPending && groupInviteToken && (
                    <Button
                      type="button"
                      onClick={() => void handleJoinGroup()}
                      disabled={actionBusy === "join"}
                      className="rounded-xl"
                    >
                      {actionBusy === "join" ? (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      ) : (
                        <Users className="mr-2 h-4 w-4" />
                      )}
                      {user ? "Join group" : "Sign in to join group"}
                    </Button>
                  )}
                  {membershipPending && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Checking your chats…
                    </span>
                  )}
                </div>
              </section>
            )}

            {!isOwner && (
              <section className="glass-card rounded-2xl p-4">
                <div className="flex items-center gap-3">
                  <UserAvatar
                    url={quiz.owner.avatarUrl}
                    name={quiz.owner.displayName}
                    className="h-11 w-11 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">
                      {quiz.owner.displayName || "Rutex learner"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Shared {quiz.subject_label} CBT practice on Rutex
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {!user ? (
                    <Button type="button" onClick={requireSignIn} className="rounded-xl">
                      Sign in to connect
                      <ArrowRight className="ml-2 h-4 w-4" />
                    </Button>
                  ) : relationship === "loading" ? (
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Checking friendship…
                    </span>
                  ) : relationship === "friends" ? (
                    <Button
                      type="button"
                      onClick={() => void handleMessageOwner()}
                      disabled={actionBusy === "message"}
                      className="rounded-xl"
                    >
                      {actionBusy === "message" ? (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      ) : (
                        <MessageCircle className="mr-2 h-4 w-4" />
                      )}
                      Message {quiz.owner.displayName || "sharer"}
                    </Button>
                  ) : relationship === "pending_sent" ? (
                    <span className="rounded-xl border border-border bg-secondary/40 px-3 py-2 text-xs font-medium text-muted-foreground">
                      Friend request sent
                    </span>
                  ) : relationship === "pending_received" ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => navigate(programme === "jamb" ? "/jamb/friends" : "/friends")}
                      className="rounded-xl"
                    >
                      Respond to friend request
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        onClick={() => void handleAddFriend()}
                        disabled={actionBusy === "friend"}
                        className="rounded-xl"
                      >
                        {actionBusy === "friend" ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                          <UserPlus className="mr-2 h-4 w-4" />
                        )}
                        Add friend
                      </Button>
                      <span className="text-[11px] leading-relaxed text-muted-foreground">
                        Add the sharer to keep challenges like this in your chats.
                      </span>
                    </>
                  )}
                </div>
              </section>
            )}

            {!Capacitor.isNativePlatform() && appDeepLink && (
              <section className="glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                    <ExternalLink className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">Have the Rutex app?</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      {conversationId
                        ? "Open this CBT practice in the app and continue in the conversation."
                        : "Open this CBT practice in the app to take it there."}
                    </p>
                  </div>
                </div>
                <Button asChild variant="outline" className="rounded-xl">
                  <a href={appDeepLink}>
                    <ExternalLink className="mr-2 h-4 w-4" />
                    Open in Rutex app
                  </a>
                </Button>
              </section>
            )}

            <p className="flex items-start justify-center gap-1.5 px-3 pb-6 text-center text-[11px] leading-relaxed text-muted-foreground">
              <Lock className="mt-0.5 h-3 w-3 shrink-0" />
              Answers are graded on the server. Only the sharer sees attendee scores; each attendee has one attempt (the sharer can reset it) and can review corrections after submitting.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
