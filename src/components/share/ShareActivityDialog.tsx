import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  Copy,
  Link2,
  Loader2,
  MessageCircle,
  Send,
  Share2,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { useFriends } from "@/hooks/useFriends";
import { UserAvatar } from "@/components/UserAvatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  buildSharedActivityUrl,
  createSharedActivity,
  type SharedActivityRecord,
  type SharedActivitySnapshot,
} from "@/lib/shared-activity";

interface ShareActivityDialogProps {
  open: boolean;
  snapshot: SharedActivitySnapshot | null;
  onClose: () => void;
  programPath: string;
}

interface GroupTarget {
  id: string;
  name: string;
  avatarUrl: string | null;
}

type Target =
  | { key: string; kind: "friend"; id: string; name: string; avatarUrl: string | null }
  | { key: string; kind: "group"; id: string; name: string; avatarUrl: string | null };

const MAX_FORWARD_TARGETS = 5;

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

function makeClientMessageId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

function targetsFromGroups(groups: GroupTarget[]): Target[] {
  return groups.map((group) => ({
    key: `group:${group.id}`,
    kind: "group",
    id: group.id,
    name: group.name,
    avatarUrl: group.avatarUrl,
  }));
}

export function ShareActivityDialog({
  open,
  snapshot,
  onClose,
  programPath,
}: ShareActivityDialogProps) {
  const { user } = useAuth();
  const { friends, loading: friendsLoading } = useFriends();
  const [stage, setStage] = useState<"choose" | "forward">("choose");
  const [groups, setGroups] = useState<GroupTarget[]>([]);
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [activity, setActivity] = useState<SharedActivityRecord | null>(null);
  const [busyAction, setBusyAction] = useState<"external" | "forward" | null>(null);
  const [createdLink, setCreatedLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Reopening the dialog must reuse the snapshot's created activity instead of
  // minting a second one — otherwise links and chats point at different rows.
  const createdRef = useRef<{ key: string; activity: SharedActivityRecord } | null>(null);
  const creatingRef = useRef<Promise<SharedActivityRecord> | null>(null);

  const snapshotKey = useMemo(
    () =>
      snapshot
        ? `${snapshot.title}|${snapshot.questions.map((q) => q.id).join(",")}`
        : "",
    [snapshot],
  );

  useEffect(() => {
    if (!open) {
      setStage("choose");
      setSelectedKeys([]);
      setActivity(null);
      setCreatedLink(null);
      setError(null);
      setBusyAction(null);
      return;
    }
    setStage("choose");
    setSelectedKeys([]);
    setError(null);
    setCreatedLink(null);
    setActivity(createdRef.current?.key === snapshotKey ? createdRef.current.activity : null);
  }, [open, snapshotKey]);

  useEffect(() => {
    if (!open || stage !== "forward" || !user) return;
    let cancelled = false;
    setGroupsLoading(true);
    (async () => {
      try {
        const { data: memberships, error: membershipError } = await supabase
          .from("conversation_participants")
          .select("conversation_id, is_admin")
          .eq("user_id", user.id);
        if (membershipError) throw membershipError;
        const ids = (memberships ?? []).map((row) => row.conversation_id);
        const adminConversationIds = new Set(
          (memberships ?? [])
            .filter((row) => row.is_admin === true)
            .map((row) => row.conversation_id),
        );
        if (ids.length === 0) {
          if (!cancelled) setGroups([]);
          return;
        }
        const { data: conversations, error: conversationError } = await supabase
          .from("conversations")
          .select("id, group_name, group_avatar, updated_at, messages_policy")
          .in("id", ids)
          .not("group_name", "is", null)
          .order("updated_at", { ascending: false });
        if (conversationError) throw conversationError;
        if (!cancelled) {
          setGroups(
            (conversations ?? [])
              .filter((row) => Boolean(row.group_name?.trim()))
              // Admin-only groups reject messages from non-admins; don't offer
              // them as forward targets only to fail on send.
              .filter((row) => row.messages_policy !== "admins" || adminConversationIds.has(row.id))
              .map((row) => ({
                id: row.id,
                name: row.group_name!.trim(),
                avatarUrl: row.group_avatar ?? null,
              })),
          );
        }
      } catch (err) {
        console.warn("[ShareActivityDialog] Could not load groups:", err);
        if (!cancelled) setGroups([]);
      } finally {
        if (!cancelled) setGroupsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, stage, user]);

  const friendTargets = useMemo<Target[]>(
    () =>
      friends.map((friend) => ({
        key: `friend:${friend.user_id}`,
        kind: "friend" as const,
        id: friend.user_id,
        name: friend.display_name?.trim() || "Rutex learner",
        avatarUrl: friend.avatar_url,
      })),
    [friends],
  );
  const groupTargets = useMemo(() => targetsFromGroups(groups), [groups]);
  const allTargets = useMemo(
    () => [...friendTargets, ...groupTargets],
    [friendTargets, groupTargets],
  );
  const selectedSet = useMemo(() => new Set(selectedKeys), [selectedKeys]);

  const ensureActivity = useCallback(async (): Promise<SharedActivityRecord> => {
    if (activity) return activity;
    if (createdRef.current?.key === snapshotKey) {
      setActivity(createdRef.current.activity);
      return createdRef.current.activity;
    }
    if (!snapshot) throw new Error("Nothing to share yet.");
    if (!user) throw new Error("Sign in to share your year activity.");
    // One in-flight create at a time: concurrent share taps must not mint
    // two rows for the same snapshot.
    if (creatingRef.current) return creatingRef.current;
    const creating = createSharedActivity(snapshot, user.id)
      .then((created) => {
        createdRef.current = { key: snapshotKey, activity: created };
        setActivity(created);
        return created;
      })
      .finally(() => {
        creatingRef.current = null;
      });
    creatingRef.current = creating;
    return creating;
  }, [activity, snapshot, snapshotKey, user]);

  const handleExternalShare = useCallback(async () => {
    if (!snapshot) return;
    setError(null);
    setBusyAction("external");
    try {
      const record = await ensureActivity();
      const url = buildSharedActivityUrl(record.share_token);
      setCreatedLink(url);
      const ownerName = snapshot.owner.displayName || "A Rutex learner";
      const text = `${ownerName} shared "${snapshot.title}" on Rutex. Open every solved question, correction and AI explanation:`;
      if (typeof navigator.share === "function") {
        try {
          await navigator.share({ title: snapshot.title, text, url });
          toast.success("Year activity ready to share");
        } catch (shareError) {
          if (!(shareError instanceof DOMException && shareError.name === "AbortError")) {
            await writeClipboard(url);
            toast.success("Share link copied to clipboard");
          }
        }
      } else {
        await writeClipboard(url);
        toast.success("Share link copied to clipboard");
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not create the share link.";
      setError(message);
      toast.error(message);
    } finally {
      setBusyAction(null);
    }
  }, [ensureActivity, snapshot]);

  const toggleTarget = useCallback((key: string) => {
    setSelectedKeys((previous) => {
      if (previous.includes(key)) return previous.filter((item) => item !== key);
      if (previous.length >= MAX_FORWARD_TARGETS) {
        toast.error(`Choose up to ${MAX_FORWARD_TARGETS} friends or groups at a time.`);
        return previous;
      }
      return [...previous, key];
    });
  }, []);

  const handleForward = useCallback(async () => {
    if (!snapshot || !user || selectedKeys.length === 0) return;
    setError(null);
    setBusyAction("forward");
    try {
      const record = await ensureActivity();
      const selectedTargets = allTargets.filter((target) => selectedSet.has(target.key));
      let sent = 0;
      const failedKeys: string[] = [];
      const failedNames: string[] = [];
      for (const target of selectedTargets) {
        try {
          let conversationId = target.id;
          if (target.kind === "friend") {
            const { data, error: dmError } = await supabase.rpc("find_or_create_dm", {
              other_user_id: target.id,
            });
            if (dmError) throw dmError;
            const result = data as { conversation_id?: string; error?: string };
            if (result?.error) throw new Error(result.error);
            if (!result?.conversation_id) throw new Error("Could not open a chat with this friend.");
            conversationId = result.conversation_id;
          }
          const { error: sendError } = await supabase.from("messages").insert({
            conversation_id: conversationId,
            sender_id: user.id,
            content: snapshot.title,
            message_type: "shared_activity",
            shared_activity_id: record.id,
            client_msg_id: makeClientMessageId(),
          });
          if (sendError) throw sendError;
          sent += 1;
        } catch (targetError) {
          console.warn("[ShareActivityDialog] Forward failed for", target.key, targetError);
          failedKeys.push(target.key);
          failedNames.push(target.name);
        }
      }
      if (sent > 0) {
        toast.success(
          sent === 1
            ? "Year activity forwarded"
            : `Year activity forwarded to ${sent} chats`,
        );
      }
      if (failedKeys.length > 0) {
        const message = `Could not forward to ${failedNames.join(", ")}. Check the chat permission and try again.`;
        setError(message);
        toast.error(message);
        setSelectedKeys(failedKeys);
        return;
      }
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not forward this activity.";
      setError(message);
      toast.error(message);
    } finally {
      setBusyAction(null);
    }
  }, [allTargets, ensureActivity, onClose, selectedKeys, selectedSet, snapshot, user]);

  const stats = snapshot?.stats;
  const aiQuestionCount = snapshot
    ? Object.values(snapshot.aiChats).filter((messages) => messages.length > 0).length
    : 0;

  if (!snapshot) return null;

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent
        data-program={programPath}
        className="max-h-[92vh] w-[calc(100vw-1.5rem)] max-w-md gap-0 overflow-y-auto rounded-2xl border-border/70 p-0"
      >
        <div className="border-b border-border/60 px-5 pb-4 pr-12 pt-5">
          <DialogTitle className="text-base font-bold tracking-tight">
            {stage === "choose" ? "Share year activity" : "Forward in Rutex"}
          </DialogTitle>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {stage === "choose"
              ? "Send your solved questions, selected options, corrections and AI tutor chats exactly as you worked them."
              : "Pick up to five friends or groups. They will receive an interactive bubble in chat."}
          </p>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div className="rounded-2xl border border-primary/15 bg-gradient-to-br from-primary/10 via-card to-accent/5 p-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                <Link2 className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{snapshot.title}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {snapshot.owner.displayName || "Rutex learner"} · {snapshot.subjectLabel}
                  {snapshot.year ? ` · ${snapshot.year}` : " · All years"}
                </p>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-background/70 px-2 py-2">
                <p className="text-base font-bold tabular-nums">{stats?.answered ?? 0}</p>
                <p className="text-[10px] text-muted-foreground">Answered</p>
              </div>
              <div className="rounded-xl bg-background/70 px-2 py-2">
                <p className="text-base font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{stats?.correct ?? 0}</p>
                <p className="text-[10px] text-muted-foreground">Correct</p>
              </div>
              <div className="rounded-xl bg-background/70 px-2 py-2">
                <p className="text-base font-bold tabular-nums">{aiQuestionCount}</p>
                <p className="text-[10px] text-muted-foreground">AI chats</p>
              </div>
            </div>
          </div>

          {error && (
            <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}

          {stage === "choose" ? (
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={handleExternalShare}
                disabled={busyAction !== null}
                className="group flex w-full items-center gap-3 rounded-2xl border border-border bg-card p-3.5 text-left transition-all hover:border-primary/40 hover:bg-primary/5 active:scale-[0.99] disabled:opacity-60"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary transition-transform group-hover:scale-105">
                  {busyAction === "external" ? <Loader2 className="h-5 w-5 animate-spin" /> : <Share2 className="h-5 w-5" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">Share outside Rutex</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    Send a link to WhatsApp, messages or anywhere else.
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => { setError(null); setStage("forward"); }}
                disabled={busyAction !== null}
                className="group flex w-full items-center gap-3 rounded-2xl border border-border bg-card p-3.5 text-left transition-all hover:border-primary/40 hover:bg-primary/5 active:scale-[0.99] disabled:opacity-60"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent-foreground transition-transform group-hover:scale-105">
                  <Send className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">Forward in Rutex</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    Send directly to a friend or group chat.
                  </span>
                </span>
              </button>

              {createdLink && (
                <div className="flex items-center gap-2 rounded-xl border border-border/70 bg-secondary/40 p-2 pl-3">
                  <p className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">{createdLink}</p>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await writeClipboard(createdLink);
                        toast.success("Share link copied");
                      } catch {
                        toast.error("Could not copy the link");
                      }
                    }}
                    className="flex shrink-0 items-center gap-1 rounded-lg bg-background px-2.5 py-1.5 text-[11px] font-semibold text-foreground shadow-sm transition-colors hover:bg-accent"
                  >
                    <Copy className="h-3 w-3" />
                    Copy
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-muted-foreground">Choose recipients</span>
                <span className={cn("tabular-nums font-semibold", selectedKeys.length === MAX_FORWARD_TARGETS ? "text-primary" : "text-muted-foreground")}>
                  {selectedKeys.length}/{MAX_FORWARD_TARGETS}
                </span>
              </div>

              <div className="max-h-[38vh] space-y-4 overflow-y-auto pr-0.5">
                <section>
                  <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <MessageCircle className="h-3.5 w-3.5" />
                    Friends
                  </p>
                  {friendsLoading ? (
                    <div className="flex items-center justify-center py-5 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /></div>
                  ) : friendTargets.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
                      No friends yet. Add friends from Discover or share a link instead.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {friendTargets.map((target) => {
                        const selected = selectedSet.has(target.key);
                        return (
                          <button
                            key={target.key}
                            type="button"
                            onClick={() => toggleTarget(target.key)}
                            disabled={busyAction !== null}
                            className={cn(
                              "flex w-full items-center gap-2.5 rounded-xl border p-2 text-left transition-all active:scale-[0.99]",
                              selected ? "border-primary/50 bg-primary/10" : "border-transparent hover:bg-accent/60",
                            )}
                          >
                            <UserAvatar url={target.avatarUrl} name={target.name} className="h-8 w-8 shrink-0" />
                            <span className="min-w-0 flex-1 truncate text-sm font-medium">{target.name}</span>
                            <span className={cn(
                              "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors",
                              selected ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
                            )}>
                              {selected && <Check className="h-3 w-3" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>

                <section>
                  <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <Users className="h-3.5 w-3.5" />
                    Groups
                  </p>
                  {groupsLoading ? (
                    <div className="flex items-center justify-center py-5 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /></div>
                  ) : groupTargets.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
                      You are not in any group chats yet.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {groupTargets.map((target) => {
                        const selected = selectedSet.has(target.key);
                        return (
                          <button
                            key={target.key}
                            type="button"
                            onClick={() => toggleTarget(target.key)}
                            disabled={busyAction !== null}
                            className={cn(
                              "flex w-full items-center gap-2.5 rounded-xl border p-2 text-left transition-all active:scale-[0.99]",
                              selected ? "border-primary/50 bg-primary/10" : "border-transparent hover:bg-accent/60",
                            )}
                          >
                            <UserAvatar url={target.avatarUrl} name={target.name} fallback={<Users className="h-4 w-4" />} className="h-8 w-8 shrink-0" />
                            <span className="min-w-0 flex-1 truncate text-sm font-medium">{target.name}</span>
                            <span className={cn(
                              "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors",
                              selected ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
                            )}>
                              {selected && <Check className="h-3 w-3" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>

              <div className="flex gap-2 border-t border-border/60 pt-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => { setError(null); setStage("choose"); }}
                  disabled={busyAction !== null}
                  className="rounded-xl"
                >
                  <ArrowLeft className="mr-1.5 h-4 w-4" />
                  Back
                </Button>
                <Button
                  type="button"
                  onClick={() => void handleForward()}
                  disabled={selectedKeys.length === 0 || busyAction !== null}
                  className="flex-1 rounded-xl"
                >
                  {busyAction === "forward" ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="mr-2 h-4 w-4" />
                  )}
                  Send{selectedKeys.length > 0 ? ` to ${selectedKeys.length}` : ""}
                </Button>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
