import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { computeKeyWarnings } from "@/lib/ai-key-warnings";
import { toast } from "sonner";
import { format } from "date-fns";
import { motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  AudioLines,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Mic2,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  Waves,
  XCircle,
} from "lucide-react";

const FISH_MODEL = "s3-pro-free";
const FISH_VOICE_ID = "933563129e564b19a115bedd57b7406a";
const FISH_VOICE_URL = `https://fish.audio/m/${FISH_VOICE_ID}/`;
const FISH_API_KEYS_URL = "https://fish.audio/app/api-keys";
const FISH_BILLING_URL = "https://fish.audio/app/developers/billing";
const DIRECTION_TAGS = ["[excited]", "[laughing]", "[whispering]", "[break]"];

interface FishKey {
  id: string;
  label: string;
  key_preview: string;
  provider: string;
  priority: number;
  is_active: boolean;
  token_exhausted: boolean;
  last_error: string | null;
  consecutive_failures: number;
  cooldown_until: string | null;
  total_requests: number;
  total_tokens_used: number;
  last_used_at: string | null;
  exhausted_at: string | null;
  created_at: string;
}

interface KeyHealth {
  keyId: string;
  requests: number;
  successes: number;
  quotaErrors: number;
  errors: number;
  successRate: number;
}

interface TestResult {
  ok: boolean;
  provider?: string;
  model?: string;
  latencyMs?: number;
  error?: string;
  keyType?: string;
  scopes?: string[];
  keyReset?: boolean;
}

async function callAdminManager<T>(
  action: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error("No active admin session");

  const response = await fetch(
    `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-key-manager`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ action, ...payload }),
    },
  );
  return (await response.json()) as T;
}

function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (
    /provider must be one of: gemini, groq, nvidia(?!, fish)/i.test(message) ||
    /ai_api_keys_provider_check/i.test(message)
  ) {
    return "The admin function or database is still on the old provider list. Deploy admin-key-manager and apply the Fish provider migration, then retry.";
  }
  return message;
}

function openExternal(url: string) {
  window.open(url, "_blank", "noopener,noreferrer");
}

function StudioMetric({
  label,
  value,
  hint,
  icon: Icon,
}: {
  label: string;
  value: string;
  hint: string;
  icon: ComponentType<{ className?: string }>;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3 backdrop-blur-sm">
      <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-cyan-100/60">
        <Icon className="h-3.5 w-3.5 text-cyan-300/80" />
        {label}
      </div>
      <p className="mt-2 truncate text-lg font-semibold tracking-tight text-white">{value}</p>
      <p className="mt-0.5 truncate text-[10px] text-cyan-100/45">{hint}</p>
    </div>
  );
}

export default function FishAudioStudio() {
  const { user } = useAuth();
  const [keys, setKeys] = useState<FishKey[]>([]);
  const [health, setHealth] = useState<Record<string, KeyHealth>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showAdd, setShowAdd] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [newKey, setNewKey] = useState("");
  const [newPriority, setNewPriority] = useState("");
  const [adding, setAdding] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [lastTest, setLastTest] = useState<{ id: string; result: TestResult } | null>(null);

  const intervalRef = useRef<ReturnType<typeof setInterval>>();

  const load = useCallback(async (showLoader = true) => {
    if (showLoader) setLoading(true);
    setError(null);
    try {
      const keysResult = await callAdminManager<{ keys?: FishKey[]; error?: string }>("list-keys");
      if (keysResult.error) throw new Error(keysResult.error);

      const fishKeys = (keysResult.keys ?? [])
        .filter((key) => key.provider === "fish")
        .sort((a, b) => a.priority - b.priority);
      setKeys(fishKeys);

      try {
        const healthResult = await callAdminManager<{ health?: KeyHealth[] }>("get-key-health", {
          days: 30,
        });
        const fishIds = new Set(fishKeys.map((key) => key.id));
        setHealth(
          Object.fromEntries(
            (healthResult.health ?? [])
              .filter((entry) => fishIds.has(entry.keyId))
              .map((entry) => [entry.keyId, entry]),
          ),
        );
      } catch {
        // Health is supplementary; the key pool remains usable without it.
      }
    } catch (loadError) {
      setError(describeError(loadError));
    } finally {
      if (showLoader) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    intervalRef.current = setInterval(() => void load(false), 60_000);
    return () => clearInterval(intervalRef.current);
  }, [load]);

  const totalRequests = useMemo(
    () => keys.reduce((total, key) => total + (key.total_requests || 0), 0),
    [keys],
  );
  const healthyKeys = useMemo(
    () => keys.filter((key) => key.is_active && !key.token_exhausted).length,
    [keys],
  );
  const keyWarnings = useMemo(
    () => (keys.length > 0 ? computeKeyWarnings(keys, health) : []),
    [keys, health],
  );
  const criticalWarningCount = keyWarnings.filter((warning) => warning.severity === "critical").length;

  const refreshAll = async () => {
    setRefreshing(true);
    await load(false);
    setRefreshing(false);
    toast.success("Fish Audio key pool refreshed");
  };

  const handleTest = async (id: string, label: string) => {
    setTestingId(id);
    try {
      const result = await callAdminManager<TestResult>("test-key", { id });
      setLastTest({ id, result });
      if (result.ok) {
        toast.success(
          `"${label}" works — ${result.provider ?? "Fish Audio"} ${result.model ?? FISH_MODEL} (${result.latencyMs ?? "?"}ms)${result.keyReset ? " · key re-enabled" : ""}`,
        );
      } else {
        toast.error(`"${label}" failed: ${result.error || "unknown error"}`, { duration: 9000 });
      }
      void load(false);
    } catch (testError) {
      toast.error(describeError(testError), { duration: 9000 });
    } finally {
      setTestingId(null);
    }
  };

  const handleAdd = async () => {
    if (!newLabel.trim() || !newKey.trim()) {
      toast.error("Label and Fish Audio API key are required");
      return;
    }
    setAdding(true);
    try {
      const result = await callAdminManager<{ key?: FishKey; error?: string }>("add-key", {
        label: newLabel.trim(),
        apiKey: newKey.trim(),
        provider: "fish",
        priority: newPriority ? Number.parseInt(newPriority, 10) : undefined,
      });
      if (!result.key) throw new Error(result.error || "Failed to add Fish Audio key");

      setKeys((current) =>
        [...current, result.key as FishKey].sort((a, b) => a.priority - b.priority),
      );
      setNewLabel("");
      setNewKey("");
      setNewPriority("");
      setShowAdd(false);
      toast.success(`"${result.key.label}" added; running a live voice test…`);
      void handleTest(result.key.id, result.key.label);
    } catch (addError) {
      toast.error(describeError(addError), { duration: 9000 });
    } finally {
      setAdding(false);
    }
  };

  const handleToggle = async (id: string, current: boolean) => {
    try {
      const result = await callAdminManager<{ key?: FishKey; error?: string }>("update-key", {
        id,
        is_active: !current,
      });
      if (!result.key) throw new Error(result.error || "Failed to update key");
      setKeys((currentKeys) =>
        currentKeys.map((key) => (key.id === id ? { ...key, is_active: !current } : key)),
      );
      toast.success(`Key ${current ? "paused" : "enabled"}`);
    } catch (toggleError) {
      toast.error(describeError(toggleError));
    }
  };

  const handleReset = async (id: string) => {
    try {
      const result = await callAdminManager<{ key?: FishKey; error?: string }>("reset-exhausted", {
        id,
      });
      if (!result.key) throw new Error(result.error || "Failed to reset key");
      setKeys((current) =>
        current.map((key) => (key.id === id ? (result.key as FishKey) : key)),
      );
      toast.success("Key reset and ready for the next lesson");
    } catch (resetError) {
      toast.error(describeError(resetError));
    }
  };

  const handleDelete = async (key: FishKey) => {
    if (
      !window.confirm(
        `Delete "${key.label}"? Lesson narration will use the next healthy Fish Audio key.`,
      )
    ) {
      return;
    }
    try {
      const result = await callAdminManager<{ success?: boolean; error?: string }>("delete-key", {
        id: key.id,
      });
      if (result.error || !result.success) throw new Error(result.error || "Failed to delete key");
      setKeys((current) => current.filter((entry) => entry.id !== key.id));
      if (lastTest?.id === key.id) setLastTest(null);
      toast.success("Fish Audio key deleted");
    } catch (deleteError) {
      toast.error(describeError(deleteError));
    }
  };

  const handleReorder = async (id: string, direction: "up" | "down") => {
    const index = keys.findIndex((key) => key.id === id);
    const swapIndex = direction === "up" ? index - 1 : index + 1;
    if (index < 0 || swapIndex < 0 || swapIndex >= keys.length) return;

    const reordered = [...keys];
    [reordered[index], reordered[swapIndex]] = [reordered[swapIndex], reordered[index]];
    setKeys(reordered.map((key, position) => ({ ...key, priority: position + 1 })));

    try {
      const result = await callAdminManager<{ success?: boolean; error?: string }>("reorder-keys", {
        orderedIds: reordered.map((key) => key.id),
      });
      if (result.error || !result.success) throw new Error(result.error || "Failed to reorder keys");
      toast.success("Key priority updated");
    } catch (reorderError) {
      toast.error(describeError(reorderError));
      void load(false);
    }
  };

  const copyVoiceId = async () => {
    try {
      await navigator.clipboard.writeText(FISH_VOICE_ID);
      toast.success("Teaching voice ID copied");
    } catch {
      toast.error("Could not copy the voice ID");
    }
  };

  if (!user) return null;

  return (
    <div className="space-y-6">
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1] }}
        className="relative isolate overflow-hidden rounded-3xl border border-cyan-400/20 bg-[radial-gradient(circle_at_top_right,rgba(34,211,238,0.18),transparent_42%),linear-gradient(135deg,rgba(8,47,73,0.96),rgba(2,6,23,0.98))] p-5 text-white shadow-xl shadow-cyan-950/20 sm:p-7"
      >
        <div className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-cyan-400/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/3 h-52 w-52 rounded-full bg-emerald-400/10 blur-3xl" />

        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-2xl">
            <div className="flex items-center gap-3">
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-cyan-400/15 ring-1 ring-cyan-300/30">
                <AudioLines className="h-6 w-6 text-cyan-300" />
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-cyan-200/60">
                  Lesson voice
                </p>
                <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">Fish Audio Studio</h2>
              </div>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-cyan-50/70">
              Keep a pool of Fish Audio keys for the whiteboard tutor. The tutor will speak while
              it writes, with voice direction tags for excitement, pauses and emphasis. Keys stay
              encrypted on the server and are never shipped in the app.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Badge className="border-white/10 bg-white/10 text-cyan-50 hover:bg-white/15">
                <ShieldCheck className="mr-1 h-3 w-3" /> Server-side keys
              </Badge>
              <Badge className="border-white/10 bg-white/10 text-cyan-50 hover:bg-white/15">
                <Server className="mr-1 h-3 w-3" /> {FISH_MODEL}
              </Badge>
              <Badge className="border-white/10 bg-white/10 text-cyan-50 hover:bg-white/15">
                <Mic2 className="mr-1 h-3 w-3" /> Teaching voice
              </Badge>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void refreshAll()}
              disabled={refreshing}
              className="border-white/15 bg-white/5 text-white hover:bg-white/10 hover:text-white"
            >
              <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", refreshing && "animate-spin")} />
              Refresh
            </Button>
            <Button
              size="sm"
              onClick={() => setShowAdd(true)}
              className="bg-cyan-400 text-cyan-950 hover:bg-cyan-300"
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Add Fish key
            </Button>
          </div>
        </div>

        <div className="relative mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StudioMetric
            label="Healthy keys"
            value={`${healthyKeys}/${keys.length}`}
            hint={keys.length === 0 ? "Add your first key" : "Ready for lessons"}
            icon={KeyRound}
          />
          <StudioMetric
            label="Narration calls"
            value={totalRequests.toLocaleString()}
            hint="Across all Fish keys"
            icon={Activity}
          />
          <StudioMetric label="Model" value={FISH_MODEL} hint="Fish Audio TTS" icon={Server} />
          <StudioMetric
            label="Voice"
            value={FISH_VOICE_ID.slice(0, 10)}
            hint="Tap copy in Voice profile"
            icon={Waves}
          />
        </div>
      </motion.section>

      {keyWarnings.length > 0 && (
        <div
          role="alert"
          aria-live="polite"
          className={cn(
            "rounded-2xl border px-4 py-3 text-sm",
            criticalWarningCount > 0
              ? "border-red-500/30 bg-red-500/5"
              : "border-amber-500/30 bg-amber-500/5",
          )}
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className={cn("mt-0.5 h-4 w-4 shrink-0", criticalWarningCount > 0 ? "text-red-500" : "text-amber-500")} />
            <div className="min-w-0 flex-1">
              <p className="font-medium">Advance key warnings</p>
              <ul className="mt-2 space-y-1.5">
                {keyWarnings.map((warning) => (
                  <li key={warning.id}>
                    <span className={cn("font-medium", warning.severity === "critical" ? "text-red-500" : "text-amber-500")}>
                      {warning.title}:
                    </span>{" "}
                    <span className="text-muted-foreground">{warning.message}</span>
                  </li>
                ))}
              </ul>
              <Button size="sm" variant="outline" onClick={() => setShowAdd(true)} className="mt-3">
                <Plus className="mr-1.5 h-3.5 w-3.5" /> Add replacement key
              </Button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="flex flex-col gap-3 rounded-2xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button variant="outline" size="sm" onClick={() => void load()} className="shrink-0">
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Retry
          </Button>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[0.85fr_1.15fr]">
        <Card className="overflow-hidden border-cyan-500/15">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Waves className="h-4 w-4 text-cyan-500" />
              Voice profile
            </CardTitle>
            <CardDescription>The voice the tutor uses while writing on the board.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-2xl border border-cyan-500/15 bg-gradient-to-br from-cyan-500/[0.08] to-emerald-500/[0.04] p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                    Model
                  </p>
                  <p className="mt-1 font-mono text-sm font-semibold">{FISH_MODEL}</p>
                </div>
                <Badge className="bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/15">
                  Free tier
                </Badge>
              </div>

              <div className="mt-4">
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                  Teaching voice ID
                </p>
                <p className="mt-1 break-all font-mono text-[11px] leading-relaxed text-foreground/80">
                  {FISH_VOICE_ID}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => void copyVoiceId()}>
                    <Copy className="mr-1.5 h-3.5 w-3.5" /> Copy
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      window.open(FISH_VOICE_URL, "_blank", "noopener,noreferrer")
                    }
                  >
                    <ExternalLink className="mr-1.5 h-3.5 w-3.5" /> Listen on Fish
                  </Button>
                </div>
              </div>
            </div>

            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                Direction tags
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {DIRECTION_TAGS.map((tag) => (
                  <Badge
                    key={tag}
                    variant="outline"
                    className="border-cyan-500/20 bg-cyan-500/5 font-mono text-[10px] text-cyan-600 dark:text-cyan-300"
                  >
                    {tag}
                  </Badge>
                ))}
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                Narration text can use these tags to make the tutor sound excited, thoughtful or
                dramatic at the right moment in a lesson.
              </p>
            </div>

            <div className="flex items-start gap-2 rounded-xl border border-cyan-500/15 bg-cyan-500/[0.04] p-3 text-[11px] leading-relaxed text-muted-foreground">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-cyan-500" />
              <p>
                The app never receives a Fish Audio key. The server decrypts one healthy key,
                synthesizes the narration and returns only the audio.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="border-cyan-500/15">
          <CardHeader className="flex flex-row items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <KeyRound className="h-4 w-4 text-cyan-500" />
                Fish key pool
              </CardTitle>
              <CardDescription>
                Add multiple keys. The healthiest active key carries narration; the rest are
                automatic backups.
              </CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={() => setShowAdd((open) => !open)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" /> Add
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {showAdd && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-3 rounded-2xl border border-cyan-500/20 bg-cyan-500/[0.04] p-4"
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1.5 text-xs text-muted-foreground">
                    Label
                    <Input
                      value={newLabel}
                      onChange={(event) => setNewLabel(event.target.value)}
                      placeholder="e.g. Primary, Backup, Team"
                      className="bg-background/60"
                    />
                  </label>
                  <label className="space-y-1.5 text-xs text-muted-foreground">
                    Fish Audio API key
                    <Input
                      type="password"
                      value={newKey}
                      onChange={(event) => setNewKey(event.target.value)}
                      placeholder="sk-fish-…"
                      className="bg-background/60 font-mono text-xs"
                      autoComplete="off"
                    />
                  </label>
                </div>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                  <label className="w-full space-y-1.5 text-xs text-muted-foreground sm:max-w-[160px]">
                    Priority (optional)
                    <Input
                      type="number"
                      min={1}
                      value={newPriority}
                      onChange={(event) => setNewPriority(event.target.value)}
                      placeholder="Auto"
                      className="bg-background/60"
                    />
                  </label>
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setShowAdd(false);
                        setNewKey("");
                        setNewLabel("");
                        setNewPriority("");
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void handleAdd()}
                      disabled={adding}
                    >
                      {adding ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Plus className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Save &amp; test
                    </Button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => openExternal(FISH_API_KEYS_URL)}
                  >
                    <ExternalLink className="mr-1.5 h-3.5 w-3.5" /> Open fish.audio API keys
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => openExternal(FISH_BILLING_URL)}
                  >
                    API billing
                  </Button>
                </div>
                <p className="text-[10px] leading-relaxed text-muted-foreground">
                  Create the key on <strong>fish.audio</strong> with the{" "}
                  <strong>Text to Speech (`tts:write`)</strong> scope. Keys created in the fish.ai
                  Voice Agents console do not include speech access. Keys are encrypted with
                  AES-256-GCM at rest; the live test uses Fish&apos;s default voice so it is
                  validated independently of the teaching voice.
                </p>
              </motion.div>
            )}

            {loading ? (
              <div className="flex justify-center py-10">
                <Loader2 className="h-5 w-5 animate-spin text-cyan-500" />
              </div>
            ) : keys.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-cyan-500/25 bg-cyan-500/[0.03] px-5 py-9 text-center">
                <AudioLines className="mx-auto h-10 w-10 text-cyan-500/60" />
                <h3 className="mt-3 text-sm font-semibold">No Fish Audio keys yet</h3>
                <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
                  Add at least one key from fish.audio with the Text to Speech scope to let the
                  whiteboard tutor speak while it writes.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <Button size="sm" onClick={() => setShowAdd(true)}>
                    <Plus className="mr-1.5 h-3.5 w-3.5" /> Add your first key
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openExternal(FISH_API_KEYS_URL)}
                  >
                    <ExternalLink className="mr-1.5 h-3.5 w-3.5" /> Get a Fish key
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {keys.map((key, index) => {
                  const keyHealth = health[key.id];
                  const test = lastTest?.id === key.id ? lastTest.result : null;
                  return (
                    <motion.div
                      key={key.id}
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: index * 0.04 }}
                      className={cn(
                        "rounded-2xl border p-3 transition-colors",
                        key.is_active && !key.token_exhausted
                          ? "border-emerald-500/20 bg-emerald-500/[0.04]"
                          : key.token_exhausted
                            ? "border-red-500/20 bg-red-500/[0.04]"
                            : "border-border/60 bg-secondary/10",
                      )}
                    >
                      <div className="flex items-start gap-2">
                        <div className="flex shrink-0 flex-col gap-0.5 pt-0.5">
                          <button
                            type="button"
                            onClick={() => void handleReorder(key.id, "up")}
                            disabled={index === 0}
                            className="rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-20"
                            aria-label={`Move ${key.label} up`}
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleReorder(key.id, "down")}
                            disabled={index === keys.length - 1}
                            className="rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-20"
                            aria-label={`Move ${key.label} down`}
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold">{key.label}</span>
                            <Badge
                              variant="outline"
                              className="border-cyan-500/20 bg-cyan-500/5 text-[10px] text-cyan-600 dark:text-cyan-300"
                            >
                              Fish Audio
                            </Badge>
                            <Badge variant="outline" className="text-[10px]">
                              #{key.priority}
                            </Badge>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {key.key_preview}
                            </span>
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-muted-foreground">
                            {!key.is_active ? (
                              <Badge variant="secondary" className="h-4 text-[10px]">
                                Paused
                              </Badge>
                            ) : key.token_exhausted ? (
                              <Badge variant="destructive" className="h-4 gap-1 text-[10px]">
                                <AlertTriangle className="h-2.5 w-2.5" /> Needs attention
                              </Badge>
                            ) : (
                              <Badge className="h-4 gap-1 bg-emerald-500/15 text-[10px] text-emerald-500 hover:bg-emerald-500/20">
                                <CheckCircle2 className="h-2.5 w-2.5" /> Healthy
                              </Badge>
                            )}
                            <span>{key.total_requests || 0} calls</span>
                            {keyHealth && keyHealth.requests > 0 && (
                              <span
                                className={cn(
                                  keyHealth.successRate >= 0.9
                                    ? "text-emerald-500"
                                    : keyHealth.successRate >= 0.7
                                      ? "text-amber-500"
                                      : "text-red-400",
                                )}
                              >
                                · {Math.round(keyHealth.successRate * 100)}% ok (
                                {keyHealth.requests}/30d)
                              </span>
                            )}
                            {key.last_used_at && (
                              <span>· Last used {format(new Date(key.last_used_at), "MMM d, HH:mm")}</span>
                            )}
                            {key.exhausted_at && (
                              <span className="text-red-400">
                                · Exhausted {format(new Date(key.exhausted_at), "MMM d, HH:mm")}
                              </span>
                            )}
                            {key.cooldown_until &&
                              new Date(key.cooldown_until).getTime() > Date.now() && (
                                <span className="text-amber-400">
                                  · Cooling until {format(new Date(key.cooldown_until), "HH:mm")}
                                </span>
                              )}
                          </div>

                          {key.last_error && (
                            <p className="mt-1 break-all text-[10px] text-red-400/90">
                              Last error: {key.last_error}
                            </p>
                          )}

                          {test && (
                            <div
                              className={cn(
                                "mt-2 flex items-start gap-1.5 rounded-lg border px-2 py-1.5 text-[10px]",
                                test.ok
                                  ? "border-emerald-500/20 bg-emerald-500/5 text-emerald-600 dark:text-emerald-400"
                                  : "border-red-500/20 bg-red-500/5 text-red-500",
                              )}
                            >
                              {test.ok ? (
                                <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />
                              ) : (
                                <XCircle className="mt-0.5 h-3 w-3 shrink-0" />
                              )}
                              <span>
                                {test.ok
                                  ? `Live test passed with ${test.model ?? FISH_MODEL} in ${test.latencyMs ?? "?"}ms.`
                                  : test.error || "Live test failed."}
                              </span>
                            </div>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-0.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 w-7 p-0"
                            onClick={() => void handleTest(key.id, key.label)}
                            disabled={testingId === key.id}
                            title="Run a live Fish Audio test"
                            aria-label={`Test ${key.label}`}
                          >
                            {testingId === key.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Activity className="h-3.5 w-3.5" />
                            )}
                          </Button>
                          {key.token_exhausted && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0"
                              onClick={() => void handleReset(key.id)}
                              title="Reset exhausted key"
                              aria-label={`Reset ${key.label}`}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            className={cn(
                              "h-7 w-7 p-0",
                              key.is_active ? "text-muted-foreground" : "text-emerald-500",
                            )}
                            onClick={() => void handleToggle(key.id, key.is_active)}
                            title={key.is_active ? "Pause key" : "Enable key"}
                            aria-label={`${key.is_active ? "Pause" : "Enable"} ${key.label}`}
                          >
                            {key.is_active ? (
                              <XCircle className="h-3.5 w-3.5" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 w-7 p-0 text-destructive hover:text-destructive"
                            onClick={() => void handleDelete(key)}
                            title="Delete key"
                            aria-label={`Delete ${key.label}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="border-cyan-500/10 bg-gradient-to-br from-cyan-500/[0.03] to-transparent">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Sparkles className="h-4 w-4 text-cyan-500" />
            How narration will flow
          </CardTitle>
          <CardDescription>
            The whiteboard lesson stays in control of the pace; Fish Audio supplies the voice.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-3">
          {[
            {
              step: "01",
              title: "Pick a healthy key",
              body: "The server chooses the least-recently-used active Fish key from this pool.",
            },
            {
              step: "02",
              title: "Synthesize narration",
              body: "Lesson text is sent server-side with direction tags and the teaching voice.",
            },
            {
              step: "03",
              title: "Speak while writing",
              body: "The returned audio is paced against the board steps, with mute and stop controls.",
            },
          ].map((item) => (
            <div key={item.step} className="rounded-2xl border border-border/60 bg-background/60 p-4">
              <span className="font-mono text-[10px] font-semibold text-cyan-500">{item.step}</span>
              <h3 className="mt-2 text-sm font-semibold">{item.title}</h3>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{item.body}</p>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
