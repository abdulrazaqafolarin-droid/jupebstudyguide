import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Lock,
  MessageCircle,
  RefreshCw,
  Share2,
  UserPlus,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { UserAvatar } from "@/components/UserAvatar";
import { Button } from "@/components/ui/button";
import { SharedActivityViewer } from "@/components/share/SharedActivityViewer";
import {
  buildSharedActivityAppUrl,
  getSharedActivityByToken,
  normalizeSharedActivityToken,
  type SharedActivityRecord,
} from "@/lib/shared-activity";
import { normalizeGroupInviteToken } from "@/lib/group-invite";
import { NATIVE_APP_SCHEME } from "@/lib/native-app-config";
import { friendlyErrorMessage } from "@/lib/user-facing-error";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type MembershipState = "loading" | "member" | "not_member" | "unknown";
type OwnerRelationship = "loading" | "friends" | "stranger" | "pending_sent" | "pending_received";

function chatPathFor(programme: "jupeb" | "jamb", conversationId?: string | null): string {
  const base = programme === "jamb" ? "/jamb/chat" : "/chat";
  return conversationId ? `${base}?conversation=${encodeURIComponent(conversationId)}` : base;
}

export default function SharedActivityPage() {
  const { token: rawToken } = useParams<{ token: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();

  const token = normalizeSharedActivityToken(rawToken);
  const rawConversation = searchParams.get("conversation");
  const conversationId = rawConversation && UUID_PATTERN.test(rawConversation) ? rawConversation.toLowerCase() : null;
  const groupInviteToken = normalizeGroupInviteToken(searchParams.get("group_invite"));

  const [record, setRecord] = useState<SharedActivityRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [membership, setMembership] = useState<MembershipState | null>(null);
  const [relationship, setRelationship] = useState<OwnerRelationship>("loading");
  const [actionBusy, setActionBusy] = useState<string | null>(null);

  // Ignore stale responses when the token changes quickly (deep-link taps in
  // a row): only the newest request may write state.
  const loadIdRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++loadIdRef.current;
    const stale = () => loadIdRef.current !== requestId;
    if (!token) {
      if (stale()) return;
      setRecord(null);
      setLoadError("This shared activity link is invalid.");
      setLoading(false);
      return;
    }
    if (!stale()) {
      setLoading(true);
      setLoadError(null);
    }
    try {
      const found = await getSharedActivityByToken(token);
      if (stale()) return;
      if (!found) {
        setRecord(null);
        setLoadError("This shared activity is no longer available.");
      } else {
        setRecord(found);
      }
    } catch (error) {
      if (stale()) return;
      console.warn("[SharedActivityPage] Could not load shared activity:", error);
      setRecord(null);
      setLoadError(friendlyErrorMessage(error, "Could not open this shared activity. Check your connection and try again."));
    } finally {
      if (!stale()) setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!record) return;
    document.title = `${record.snapshot.title || record.title} · Rutex`;
    return () => {
      document.title = "Rutex Study Guide";
    };
  }, [record]);

  // Check whether this viewer already belongs to the linked conversation.
  useEffect(() => {
    if (!record || !conversationId || !user) {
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
  }, [record, conversationId, user]);

  // On Android, a link shared from a chat should land the viewer in that
  // exact chat when they are already a member. Browser visitors still see the
  // web viewer first and can opt into opening the chat.
  useEffect(() => {
    if (!record || !Capacitor.isNativePlatform()) return;
    if (!conversationId || membership !== "member") return;
    navigate(chatPathFor(record.snapshot.examProgramId, conversationId), { replace: true });
  }, [record, conversationId, membership, navigate]);

  // Only the viewer's own friendship relationship is loaded. The sharer's
  // friend graph is never exposed to link visitors.
  useEffect(() => {
    if (!record || !user || !record.owner_id || user.id === record.owner_id) {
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
          (friend) => friend.friend_id === record.owner_id,
        );
        if (isFriend) {
          setRelationship("friends");
          return;
        }
        const { data: requests, error: requestError } = await supabase
          .from("friend_requests")
          .select("status, sender_id, receiver_id")
          .or(
            `and(sender_id.eq.${user.id},receiver_id.eq.${record.owner_id}),and(sender_id.eq.${record.owner_id},receiver_id.eq.${user.id})`,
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
        console.warn("[SharedActivityPage] Could not read friendship status:", error);
        if (!cancelled) setRelationship("stranger");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [record, user]);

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

  const handleJoinGroup = useCallback(async () => {
    if (!record) return;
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
      navigate(chatPathFor(record.snapshot.examProgramId, joinedConversationId), { replace: true });
    } catch (error) {
      toast.error(friendlyErrorMessage(error, "Could not join this group. The invite may have expired."));
    } finally {
      setActionBusy(null);
    }
  }, [record, user, requireSignIn, groupInviteToken, conversationId, navigate]);

  const handleOpenConversation = useCallback(() => {
    if (!record || !conversationId) return;
    navigate(chatPathFor(record.snapshot.examProgramId, conversationId));
  }, [record, conversationId, navigate]);

  const handleMessageOwner = useCallback(async () => {
    if (!record) return;
    if (!user) {
      requireSignIn();
      return;
    }
    setActionBusy("message");
    try {
      const { data, error } = await supabase.rpc("find_or_create_dm", {
        other_user_id: record.owner_id,
      });
      if (error) throw error;
      const result = data as { conversation_id?: string; error?: string };
      if (result?.error) throw new Error(result.error);
      if (!result?.conversation_id) throw new Error("Could not open a chat with this learner.");
      navigate(chatPathFor(record.snapshot.examProgramId, result.conversation_id));
    } catch (error) {
      toast.error(friendlyErrorMessage(error, "Could not open a chat right now. Please try again."));
    } finally {
      setActionBusy(null);
    }
  }, [record, user, requireSignIn, navigate]);

  const handleAddFriend = useCallback(async () => {
    if (!record) return;
    if (!user) {
      requireSignIn();
      return;
    }
    setActionBusy("friend");
    try {
      const { data, error } = await supabase.rpc("send_friend_request", {
        receiver_id: record.owner_id,
      });
      if (error) throw error;
      const result = data as { success?: boolean; error?: string } | null;
      if (result?.error) throw new Error(result.error);
      setRelationship("pending_sent");
      toast.success("Friend request sent");
    } catch (error) {
      toast.error(friendlyErrorMessage(error, "Could not send the friend request. Please try again."));
    } finally {
      setActionBusy(null);
    }
  }, [record, user, requireSignIn]);

  const programme = record?.snapshot.examProgramId ?? "jupeb";
  const isOwner = Boolean(user && record && user.id === record.owner_id);
  const programmeHome = programme === "jamb" ? "/jamb/past-questions" : "/past-questions";
  const membershipPending = Boolean(
    user && conversationId && (membership === null || membership === "loading"),
  );
  const appDeepLink = token
    ? buildSharedActivityAppUrl(token, NATIVE_APP_SCHEME, {
        conversationId: conversationId ?? undefined,
        groupInviteToken: groupInviteToken ?? undefined,
      })
    : "";

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-20 border-b border-border/60 bg-background/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          <Link to="/" className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/15 text-primary">
              <Share2 className="h-4 w-4" />
            </span>
            <span className="text-sm font-bold tracking-tight">Rutex</span>
          </Link>
          <span className="ml-auto rounded-full bg-secondary/70 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            {programme === "jamb" ? "JAMB" : "JUPEB"} Shared activity
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-5">
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-border/60 bg-card px-6 py-16 text-sm text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
            Opening shared year activity…
          </div>
        ) : loadError || !record ? (
          <div className="rounded-2xl border border-border/60 bg-card p-6 text-center">
            <p className="text-base font-semibold">Shared activity unavailable</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {loadError || "This link is invalid or the activity was removed."}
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
        ) : (
          <div className="space-y-4">
            <SharedActivityViewer
              snapshot={record.snapshot}
              activityId={record.id}
              className="border-border/60"
            />

            {/* App fallback is available for every shared link, not only links
                that carry a conversation or group invite context. */}
            {!Capacitor.isNativePlatform() && appDeepLink && (
              <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/60 bg-card p-4">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                    <ExternalLink className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">Have the Rutex app?</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      {conversationId
                        ? "Open this shared activity in the app and continue in the conversation."
                        : "Open this shared activity in the app to continue exploring it there."}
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

            {/* Conversation context: direct link to the DM or group where this was shared. */}
            {conversationId && (
              <section className="rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/8 via-card to-accent/5 p-4">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                    <Users className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">
                      {membership === "member" ? "This activity lives in your chat" : "Open this in the group chat"}
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      {membership === "member"
                        ? "Jump straight to the conversation to react, reply or forward the bubble."
                        : groupInviteToken
                          ? "Join the group first so the shared activity appears in the conversation."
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

            {/* Owner connection card. */}
            <section className="rounded-2xl border border-border/60 bg-card p-4">
              {isOwner ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                    <div>
                      <p className="text-sm font-semibold">This is your shared activity</p>
                      <p className="text-xs text-muted-foreground">Your friend or group can continue the AI chat privately.</p>
                    </div>
                  </div>
                  <Button asChild variant="outline" className="rounded-xl">
                    <Link to={programmeHome}>Back to past questions</Link>
                  </Button>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-3">
                    <UserAvatar
                      url={record.snapshot.owner.avatarUrl}
                      name={record.snapshot.owner.displayName}
                      className="h-11 w-11 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">
                        {record.snapshot.owner.displayName || "Rutex learner"}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Shared {record.snapshot.subjectLabel}
                        {record.snapshot.year ? ` · ${record.snapshot.year}` : " · All years"} on Rutex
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
                        Message {record.snapshot.owner.displayName || "sharer"}
                      </Button>
                    ) : relationship === "pending_sent" ? (
                      <span className="rounded-xl border border-border bg-secondary/40 px-3 py-2 text-xs font-medium text-muted-foreground">
                        Friend request sent
                      </span>
                    ) : relationship === "pending_received" ? (
                      <Button type="button" variant="outline" onClick={() => navigate(programme === "jamb" ? "/jamb/friends" : "/friends")} className="rounded-xl">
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
                          Send a request first, then you can chat and keep the activity in your messages.
                        </span>
                      </>
                    )}
                  </div>
                </>
              )}
            </section>

            <p className="flex items-start justify-center gap-1.5 px-3 pb-6 text-center text-[11px] leading-relaxed text-muted-foreground">
              <Lock className="mt-0.5 h-3 w-3 shrink-0" />
              Each viewer continues the AI explanation privately. Your messages never alter the sharer&rsquo;s work or anyone else&rsquo;s chat.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
