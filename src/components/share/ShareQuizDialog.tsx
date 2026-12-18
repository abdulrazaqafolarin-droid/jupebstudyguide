import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Clock3,
  Copy,
  FileQuestion,
  Loader2,
  Lock,
  MessageCircle,
  Send,
  Share2,
  Trophy,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { useFriends } from "@/hooks/useFriends";
import { UserAvatar } from "@/components/UserAvatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ShareTargetsRow } from "@/components/share/ShareTargetsRow";
import { cn } from "@/lib/utils";
import {
  buildSharedQuizUrl,
  configureSharedQuizSnapshot,
  createSharedQuiz,
  formatSharedQuizTimeLimit,
  type SharedQuizMeta,
  type SharedQuizSnapshot,
} from "@/lib/shared-quiz";

interface ShareQuizDialogProps {
  open: boolean;
  /** Snapshot to create and share. Optional when `existingQuiz` is supplied. */
  snapshot?: SharedQuizSnapshot | null;
  /** A quiz already created on the server (custom CBT setup): share without re-creating it. */
  existingQuiz?: SharedQuizMeta | null;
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

export function ShareQuizDialog({
  open,
  snapshot = null,
  existingQuiz = null,
  onClose,
  programPath,
}: ShareQuizDialogProps) {
  const { user } = useAuth();
  const { friends, loading: friendsLoading } = useFriends();
  const [stage, setStage] = useState<"choose" | "forward">("choose");
  const [groups, setGroups] = useState<GroupTarget[]>([]);
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [quiz, setQuiz] = useState<SharedQuizMeta | null>(null);
  const [busyAction, setBusyAction] = useState<"external" | "forward" | null>(null);
  const [createdLink, setCreatedLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [durationDraft, setDurationDraft] = useState("");
  const [selectedSequences, setSelectedSequences] = useState<number[]>([]);
  const [questionsExpanded, setQuestionsExpanded] = useState(false);
  // Reopening the dialog must reuse the snapshot's created quiz instead of
  // minting a second one — otherwise scores split across two dashboards.
  const createdRef = useRef<{ key: string; quiz: SharedQuizMeta } | null>(null);
  const creatingRef = useRef<{ key: string; promise: Promise<SharedQuizMeta> } | null>(null);

  const snapshotKey = useMemo(() => {
    if (existingQuiz) return `existing:${existingQuiz.id}`;
    if (!snapshot) return "";
    return [
      snapshot.title,
      snapshot.durationMinutes ?? "",
      snapshot.owner.id,
      snapshot.subject,
      ...snapshot.questions.map((q) => `${q.sequence}:${q.id}`),
    ].join("|");
  }, [existingQuiz, snapshot]);

  const parsedDuration = useMemo(() => {
    const raw = durationDraft.trim();
    if (!raw) return { value: null as number | null, error: null as string | null };
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > 240) {
      return { value: null as number | null, error: "Use 1–240 minutes, or leave empty for no time limit." };
    }
    return { value, error: null as string | null };
  }, [durationDraft]);
  const titleValue = titleDraft.trim();
  const titleError = snapshot && !titleValue ? "Add an exam title." : null;
  const includedSet = useMemo(() => new Set(selectedSequences), [selectedSequences]);
  const selectedCount = useMemo(
    () => (snapshot ? snapshot.questions.filter((q) => includedSet.has(q.sequence)).length : 0),
    [includedSet, snapshot],
  );
  const selectionError = snapshot && selectedCount === 0 ? "Keep at least one question." : null;
  const settingsValid = !titleError && !parsedDuration.error && !selectionError;

  const configuredSnapshot = useMemo<SharedQuizSnapshot | null>(() => {
    if (!snapshot) return null;
    return configureSharedQuizSnapshot(snapshot, {
      title: titleValue || snapshot.title,
      durationMinutes: parsedDuration.value,
      selectedSequences: selectedSequences.length ? selectedSequences : [],
    });
  }, [parsedDuration.value, selectedSequences, snapshot, titleValue]);

  const configKey = `${snapshotKey}|${titleValue}|${durationDraft.trim()}|${[...selectedSequences].sort((a, b) => a - b).join(",")}`;
  const configKeyRef = useRef(configKey);
  configKeyRef.current = configKey;
  const lastSnapshotKeyRef = useRef<string | null>(null);

  const settingsLocked = Boolean(quiz || createdLink);
  const fieldsDisabled = settingsLocked || busyAction !== null;

  useEffect(() => {
    if (!snapshot) return;
    if (lastSnapshotKeyRef.current === snapshotKey) return;
    lastSnapshotKeyRef.current = snapshotKey;
    setTitleDraft(snapshot.title);
    setDurationDraft(snapshot.durationMinutes ? String(snapshot.durationMinutes) : "");
    setSelectedSequences(snapshot.questions.map((question) => question.sequence));
    setQuestionsExpanded(false);
    setQuiz(null);
    setCreatedLink(null);
  }, [snapshot, snapshotKey]);

  useEffect(() => {
    if (!open) {
      setStage("choose");
      setSelectedKeys([]);
      setQuiz(existingQuiz ?? null);
      setCreatedLink(null);
      setError(null);
      setBusyAction(null);
      return;
    }
    setStage("choose");
    setSelectedKeys([]);
    setError(null);
    setCreatedLink(null);
    setQuiz(existingQuiz ?? (createdRef.current?.key === configKeyRef.current ? createdRef.current.quiz : null));
  }, [existingQuiz, open]);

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
        console.warn("[ShareQuizDialog] Could not load groups:", err);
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

  const ensureQuiz = useCallback(async (): Promise<SharedQuizMeta> => {
    if (existingQuiz) return existingQuiz;
    if (quiz) return quiz;
    if (createdRef.current?.key === configKey) {
      setQuiz(createdRef.current.quiz);
      return createdRef.current.quiz;
    }
    if (!snapshot || !configuredSnapshot) throw new Error("Nothing to share yet.");
    if (!user) throw new Error("Sign in to share this CBT practice.");
    if (!settingsValid) {
      throw new Error(titleError || parsedDuration.error || selectionError || "Check the exam setup before sharing.");
    }
    if (configuredSnapshot.questions.length === 0) {
      throw new Error("This quiz has no gradable questions to share.");
    }
    // One in-flight create per configured exam: concurrent share taps must
    // not mint two rows (and two dashboards) for the same practice.
    if (creatingRef.current?.key === configKey) return creatingRef.current.promise;
    const creating = createSharedQuiz(configuredSnapshot)
      .then((created) => {
        createdRef.current = { key: configKey, quiz: created };
        setQuiz(created);
        return created;
      })
      .finally(() => {
        if (creatingRef.current?.promise === creating) creatingRef.current = null;
      });
    creatingRef.current = { key: configKey, promise: creating };
    return creating;
  }, [
    configKey,
    configuredSnapshot,
    existingQuiz,
    parsedDuration.error,
    quiz,
    selectionError,
    settingsValid,
    snapshot,
    titleError,
    user,
  ]);

  const externalShareContext = useMemo(() => {
    if (existingQuiz) {
      return {
        ownerName: existingQuiz.owner.displayName?.trim() || "A Rutex learner",
        title: existingQuiz.title,
        questionCount: existingQuiz.question_count,
        durationMinutes: existingQuiz.duration_minutes,
      };
    }
    if (!configuredSnapshot) return null;
    return {
      ownerName: configuredSnapshot.owner.displayName?.trim() || "A Rutex learner",
      title: configuredSnapshot.title,
      questionCount: configuredSnapshot.questions.length,
      durationMinutes: configuredSnapshot.durationMinutes,
    };
  }, [configuredSnapshot, existingQuiz]);

  const shareTargetsUrl = createdLink ?? (existingQuiz ? buildSharedQuizUrl(existingQuiz.share_token) : null);
  const shareTargetsText = externalShareContext
    ? `${externalShareContext.ownerName} challenged you to "${externalShareContext.title}" on Rutex — ${externalShareContext.questionCount} questions, ${
        externalShareContext.durationMinutes
          ? `${externalShareContext.durationMinutes} minute timer`
          : "no time limit"
      }.`
    : null;

  const handleExternalShare = useCallback(async () => {
    if (!externalShareContext || !settingsValid) return;
    setError(null);
    setBusyAction("external");
    try {
      const record = await ensureQuiz();
      const url = buildSharedQuizUrl(record.share_token);
      setCreatedLink(url);
      const timerText = externalShareContext.durationMinutes
        ? `${externalShareContext.durationMinutes} minute timer`
        : "no time limit";
      const text = `${externalShareContext.ownerName} challenged you to "${externalShareContext.title}" on Rutex — ${externalShareContext.questionCount} questions, ${timerText}. Take the CBT and see your score:`;
      if (typeof navigator.share === "function") {
        try {
          await navigator.share({ title: externalShareContext.title, text, url });
          toast.success("CBT practice ready to share");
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
  }, [ensureQuiz, externalShareContext, settingsValid]);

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
    if ((!existingQuiz && (!snapshot || !configuredSnapshot)) || !settingsValid || !user || selectedKeys.length === 0) return;
    setError(null);
    setBusyAction("forward");
    try {
      const record = await ensureQuiz();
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
            content: record.title,
            message_type: "shared_quiz",
            shared_quiz_id: record.id,
            client_msg_id: makeClientMessageId(),
          });
          if (sendError) throw sendError;
          sent += 1;
        } catch (targetError) {
          console.warn("[ShareQuizDialog] Forward failed for", target.key, targetError);
          failedKeys.push(target.key);
          failedNames.push(target.name);
        }
      }
      if (sent > 0) {
        toast.success(
          sent === 1
            ? "CBT practice forwarded — track scores from the chat bubble"
            : `CBT practice forwarded to ${sent} chats`,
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
      const message = err instanceof Error ? err.message : "Could not forward this quiz.";
      setError(message);
      toast.error(message);
    } finally {
      setBusyAction(null);
    }
  }, [allTargets, configuredSnapshot, ensureQuiz, existingQuiz, onClose, selectedKeys, selectedSet, settingsValid, snapshot, user]);

  if (!snapshot && !existingQuiz) return null;

  const editableSnapshot = existingQuiz ? null : snapshot;

  const preview = existingQuiz
    ? {
        title: existingQuiz.title,
        ownerName: existingQuiz.owner.displayName?.trim() || "Rutex learner",
        subjectLabel: existingQuiz.subject_label,
        questionCount: existingQuiz.question_count,
        durationLabel: formatSharedQuizTimeLimit(existingQuiz.duration_minutes),
      }
    : {
        title: titleValue || snapshot!.title,
        ownerName: configuredSnapshot?.owner.displayName?.trim() || "Rutex learner",
        subjectLabel: configuredSnapshot?.subjectLabel ?? snapshot!.subjectLabel,
        questionCount: selectedCount,
        durationLabel: parsedDuration.error
          ? "Check time limit"
          : formatSharedQuizTimeLimit(parsedDuration.value),
      };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent
        data-program={programPath}
        className="max-h-[92vh] w-[calc(100vw-1.5rem)] max-w-md gap-0 overflow-y-auto rounded-2xl border-border/70 p-0"
      >
        <div className="border-b border-border/60 px-5 pb-4 pr-12 pt-5">
          <DialogTitle className="text-base font-bold tracking-tight">
            {stage === "choose" ? "Share CBT practice" : "Forward in Rutex"}
          </DialogTitle>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {stage === "choose"
              ? "Send this exact quiz as a timed CBT exam. Recipients take it on Rutex, and you see every person's score."
              : "Pick up to five friends or groups. They will receive a CBT card in chat."}
          </p>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div className="cbt-glass rounded-2xl p-4">
            <div className="flex items-start gap-3">
              <div className="cbt-icon-tile h-11 w-11 shrink-0">
                <FileQuestion className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{preview.title}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {preview.ownerName} · {preview.subjectLabel}
                </p>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-background/70 px-2 py-2">
                <p className="flex items-center justify-center gap-1 text-base font-bold tabular-nums">
                  <FileQuestion className="h-3.5 w-3.5 text-primary" />
                  {preview.questionCount}
                </p>
                <p className="text-[10px] text-muted-foreground">Questions</p>
              </div>
              <div className="rounded-xl bg-background/70 px-2 py-2">
                <p className="flex items-center justify-center gap-1 text-sm font-bold tabular-nums">
                  <Clock3 className="h-3.5 w-3.5 text-primary" />
                  {preview.durationLabel}
                </p>
                <p className="text-[10px] text-muted-foreground">Timer</p>
              </div>
              <div className="rounded-xl bg-background/70 px-2 py-2">
                <p className="flex items-center justify-center gap-1 text-base font-bold tabular-nums">
                  <Trophy className="h-3.5 w-3.5 text-primary" />
                  100%
                </p>
                <p className="text-[10px] text-muted-foreground">Server graded</p>
              </div>
            </div>
          </div>

          {stage === "choose" && existingQuiz && (
            <div className="flex items-start gap-2 rounded-xl border border-border/70 bg-card px-3.5 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
              This CBT was set up before sharing, so its title, timer and questions are locked. Close,
              reopen or archive it any time from My Shared CBTs.
            </div>
          )}

          {stage === "choose" && editableSnapshot && (
            <section className="space-y-3 rounded-2xl border border-border/70 bg-card p-3.5" aria-label="Exam setup">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold">Exam setup</h3>
                {settingsLocked ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
                    <Lock className="h-3 w-3" /> Locked after sharing
                  </span>
                ) : (
                  <span className="text-[10px] text-muted-foreground">Set before sharing</span>
                )}
              </div>

              <div>
                <label htmlFor="share-quiz-title" className="text-[11px] font-medium text-muted-foreground">
                  Exam title
                </label>
                <input
                  id="share-quiz-title"
                  type="text"
                  value={titleDraft}
                  maxLength={160}
                  onChange={(event) => setTitleDraft(event.target.value)}
                  disabled={fieldsDisabled}
                  placeholder="e.g. Physics Midterm CBT"
                  aria-invalid={Boolean(titleError)}
                  aria-describedby={titleError ? "share-quiz-title-error" : undefined}
                  className={cn(
                    "mt-1 h-9 w-full rounded-xl border bg-background px-3 text-sm outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/15 disabled:opacity-70",
                    titleError ? "border-destructive/50" : "border-border",
                  )}
                />
                {titleError && (
                  <p id="share-quiz-title-error" className="mt-1 text-[10px] text-destructive">{titleError}</p>
                )}
              </div>

              <div>
                <label htmlFor="share-quiz-duration" className="text-[11px] font-medium text-muted-foreground">
                  Time limit (minutes)
                </label>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <input
                    id="share-quiz-duration"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={240}
                    step={1}
                    value={durationDraft}
                    onChange={(event) => setDurationDraft(event.target.value.replace(/[^\d]/g, "").slice(0, 3))}
                    disabled={fieldsDisabled}
                    placeholder="No limit"
                    aria-invalid={Boolean(parsedDuration.error)}
                    aria-describedby={parsedDuration.error ? "share-quiz-duration-error" : undefined}
                    className={cn(
                      "h-9 w-24 rounded-xl border bg-background px-3 text-sm tabular-nums outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/15 disabled:opacity-70",
                      parsedDuration.error ? "border-destructive/50" : "border-border",
                    )}
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {[15, 30, 60].map((preset) => {
                      const active = !parsedDuration.error && parsedDuration.value === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setDurationDraft(String(preset))}
                          disabled={fieldsDisabled}
                          aria-pressed={active}
                          className={cn(
                            "h-9 rounded-xl border px-2.5 text-xs font-semibold transition-colors disabled:opacity-60",
                            active
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border bg-background text-muted-foreground hover:bg-accent",
                          )}
                        >
                          {preset}m
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => setDurationDraft("")}
                      disabled={fieldsDisabled}
                      aria-pressed={durationDraft.trim() === ""}
                      className={cn(
                        "h-9 rounded-xl border px-2.5 text-xs font-semibold transition-colors disabled:opacity-60",
                        durationDraft.trim() === ""
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-background text-muted-foreground hover:bg-accent",
                      )}
                    >
                      No limit
                    </button>
                  </div>
                </div>
                {parsedDuration.error && (
                  <p id="share-quiz-duration-error" className="mt-1 text-[10px] text-destructive">
                    {parsedDuration.error}
                  </p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-muted-foreground">Questions</span>
                  <button
                    type="button"
                    onClick={() => setQuestionsExpanded((openList) => !openList)}
                    disabled={fieldsDisabled}
                    aria-expanded={questionsExpanded}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary disabled:opacity-50"
                  >
                    {selectedCount}/{editableSnapshot.questions.length} included
                    {questionsExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                </div>
                {questionsExpanded && (
                  <div className="mt-2 overflow-hidden rounded-xl border border-border/60 bg-background/60">
                    <div className="flex items-center justify-between gap-2 border-b border-border/60 px-2.5 py-1.5">
                      <span className="text-[10px] leading-snug text-muted-foreground">
                        Uncheck questions to leave them out.
                      </span>
                      <div className="flex shrink-0 gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedSequences(editableSnapshot.questions.map((q) => q.sequence))}
                          disabled={fieldsDisabled || selectedCount === editableSnapshot.questions.length}
                          className="text-[10px] font-semibold text-primary disabled:opacity-40"
                        >
                          Select all
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedSequences([])}
                          disabled={fieldsDisabled || selectedCount === 0}
                          className="text-[10px] font-semibold text-primary disabled:opacity-40"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                    <div className="max-h-48 space-y-0.5 overflow-y-auto p-1.5">
                      {editableSnapshot.questions.map((question) => {
                        const checked = includedSet.has(question.sequence);
                        return (
                          <label
                            key={question.sequence}
                            className={cn(
                              "flex items-start gap-2 rounded-lg px-2 py-1.5 text-xs transition-colors",
                              fieldsDisabled ? "cursor-default opacity-80" : "cursor-pointer hover:bg-accent/60",
                              checked && "bg-primary/5",
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={fieldsDisabled}
                              onChange={(event) => {
                                setSelectedSequences((previous) =>
                                  event.target.checked
                                    ? [...previous, question.sequence]
                                    : previous.filter((sequence) => sequence !== question.sequence),
                                );
                              }}
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary"
                            />
                            <span className="min-w-0 flex-1 leading-snug">
                              <span className="font-semibold text-muted-foreground">Q{question.sequence}.</span>{" "}
                              <span className="line-clamp-2 break-words">{question.prompt}</span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
                {selectionError && (
                  <p className="mt-1 text-[10px] text-destructive">{selectionError}</p>
                )}
              </div>

              {!settingsValid && (
                <p className="rounded-lg bg-secondary/60 px-2.5 py-1.5 text-[10px] leading-relaxed text-muted-foreground">
                  Fix the highlighted setup fields before sharing.
                </p>
              )}
            </section>
          )}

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
                disabled={busyAction !== null || !settingsValid}
                className="glass-card group flex w-full items-center gap-3 rounded-2xl p-3.5 text-left transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg active:scale-[0.99] disabled:opacity-60"
              >
                <span className="cbt-icon-tile h-11 w-11 transition-transform group-hover:scale-105">
                  {busyAction === "external" ? <Loader2 className="h-5 w-5 animate-spin" /> : <Share2 className="h-5 w-5" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">Share outside Rutex</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    Send a CBT link to WhatsApp, messages or anywhere else.
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => { setError(null); setStage("forward"); }}
                disabled={busyAction !== null || !settingsValid}
                className="glass-card group flex w-full items-center gap-3 rounded-2xl p-3.5 text-left transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg active:scale-[0.99] disabled:opacity-60"
              >
                <span className="cbt-icon-tile h-11 w-11 transition-transform group-hover:scale-105">
                  <Send className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">Forward in Rutex</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    Send directly to a friend or group chat and track scores there.
                  </span>
                </span>
              </button>

              {shareTargetsUrl && shareTargetsText && (
                <div className="rounded-xl border border-border/60 bg-background/40 p-2.5">
                  <ShareTargetsRow url={shareTargetsUrl} text={shareTargetsText} title={externalShareContext?.title ?? "Rutex CBT practice"} />
                </div>
              )}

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
                  disabled={selectedKeys.length === 0 || busyAction !== null || !settingsValid}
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
