import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Loader2, Plus, Key, Trash2, RefreshCw, RotateCcw, AlertTriangle,
  CheckCircle, XCircle, Activity, BarChart3, GripVertical,
  Shield, Eye, EyeOff, ArrowUpDown, Copy,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { computeKeyWarnings } from "@/lib/ai-key-warnings";
import { toast } from "sonner";
import { format } from "date-fns";
import { motion, type Variants } from "framer-motion";
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, BarChart, Bar, Cell, PieChart, Pie,
} from "recharts";

// ---- Types ----

interface ApiKey {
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
  exhausted_cause?: string | null;
  revive_source?: string | null;
  revive_count?: number | null;
  last_revival_at?: string | null;
  last_success_at?: string | null;
  last_failure_at?: string | null;
  created_at: string;
}

const PROVIDERS = [
  { value: "gemini", label: "Gemini" },
  { value: "groq", label: "Groq" },
  { value: "nvidia", label: "Kimi (NVIDIA)" },
] as const;

const PROVIDER_COLORS: Record<string, string> = {
  gemini: "text-sky-500 bg-sky-500/10",
  groq: "text-orange-500 bg-orange-500/10",
  nvidia: "text-emerald-500 bg-emerald-500/10",
};

interface UsageSummary {
  totalRequests: number;
  totalTokens: number;
  activeKeysCount: number;
  totalKeysCount: number;
  currentActiveKey: { label: string; priority: number } | null;
  byFeature: { feature: string; totalTokens: number; totalRequests: number }[];
  byKey: { keyId: string; label: string; totalTokens: number; totalRequests: number; percentageOfLoad: number }[];
  dailyUsage: { date: string; totalTokens: number; totalRequests: number }[];
}

interface KeyHealthEntry {
  keyId: string;
  requests: number;
  successes: number;
  quotaErrors: number;
  errors: number;
  successRate: number;
}

interface UsageLog {
  id: string;
  key_id: string;
  feature: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  model: string;
  status: string;
  error_message: string | null;
  created_at: string;
  ai_api_keys: { label: string } | null;
}

const FEATURE_COLORS: Record<string, string> = {
  "ai-router": "#8b5cf6",
  "ai-router-stream": "#a78bfa",
  "chat-proxy": "#f59e0b",
  "ai-tutor": "#10b981",
};

const STATUS_COLORS: Record<string, string> = {
  success: "text-emerald-500 bg-emerald-500/10",
  quota_error: "text-red-500 bg-red-500/10",
  error: "text-amber-500 bg-amber-500/10",
};

// ---- Helpers ----

async function callAdminManager(
  action: string,
  payload: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("No session");

  let res: Response;
  try {
    res = await fetch(
      `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-key-manager`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ action, ...payload }),
        signal: AbortSignal.timeout(20_000),
      }
    );
  } catch (error) {
    if (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new Error("The admin service took too long to respond. Please try again.");
    }
    throw error;
  }
  let data: Record<string, unknown>;
  try {
    data = await res.json() as Record<string, unknown>;
  } catch {
    throw new Error(`Admin request failed (${res.status})`);
  }
  if (!res.ok) {
    throw new Error(typeof data.error === "string" && data.error ? data.error : `Admin request failed (${res.status})`);
  }
  if (typeof data.error === "string" && data.error && data.ok !== false) {
    throw new Error(data.error);
  }
  return data;
}

// ---- Component ----

const container: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.08 } },
};

const item: Variants = {
  hidden: { opacity: 0, y: 20 },
  show: { opacity: 1, y: 0, transition: { duration: 0.25, ease: [0.23, 1, 0.32, 1] } },
};

export default function AIKeyVault() {
  const { user } = useAuth();
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [keysLoading, setKeysLoading] = useState(true);
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [keyHealth, setKeyHealth] = useState<Record<string, KeyHealthEntry>>({});
  const [logs, setLogs] = useState<UsageLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Add key form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [newKey, setNewKey] = useState("");
  const [newProvider, setNewProvider] = useState<string>("gemini");
  const [newPriority, setNewPriority] = useState("");
  const [adding, setAdding] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  // Auto-refresh
  const intervalRef = useRef<ReturnType<typeof setInterval>>();
  const loadSeqRef = useRef(0);
  const logsSeqRef = useRef(0);
  const visibleKeyIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    visibleKeyIdsRef.current = new Set(keys.map((key) => key.id));
  }, [keys]);

  const loadData = useCallback(async (showLoader = true, silent = false): Promise<boolean> => {
    const seq = ++loadSeqRef.current;
    if (showLoader) setKeysLoading(true);
    let ok = true;
    try {
      // Load keys and summary independently: a failure in one must never wipe
      // the other or discard the last known state.
      const [keysOutcome, summaryOutcome] = await Promise.allSettled([
        callAdminManager("list-keys") as Promise<{ keys: ApiKey[] }>,
        callAdminManager("get-usage-summary") as Promise<UsageSummary>,
      ]);
      if (seq !== loadSeqRef.current) return false;

      if (
        keysOutcome.status === "fulfilled" &&
        keysOutcome.value &&
        Array.isArray(keysOutcome.value.keys)
      ) {
        const visibleKeys = keysOutcome.value.keys.filter((key) => key.provider !== "fish");
        visibleKeyIdsRef.current = new Set(visibleKeys.map((key) => key.id));
        setKeys(visibleKeys);
      } else {
        ok = false;
        console.warn(
          "Failed to load key vault list:",
          keysOutcome.status === "rejected" ? keysOutcome.reason : "invalid response",
        );
      }

      if (
        summaryOutcome.status === "fulfilled" &&
        summaryOutcome.value &&
        typeof summaryOutcome.value === "object"
      ) {
        const value = summaryOutcome.value;
        const visibleKeyIds = visibleKeyIdsRef.current;
        setSummary({
          ...value,
          byKey: (Array.isArray(value.byKey) ? value.byKey : []).filter((entry) =>
            visibleKeyIds.has(entry.keyId)
          ),
        });
      } else {
        ok = false;
        console.warn(
          "Failed to load usage summary:",
          summaryOutcome.status === "rejected" ? summaryOutcome.reason : "invalid response",
        );
      }

      try {
        const healthResult = await callAdminManager("get-key-health", { days: 7 }) as unknown as {
          health?: KeyHealthEntry[];
        };
        if (seq === loadSeqRef.current && Array.isArray(healthResult.health)) {
          setKeyHealth(Object.fromEntries(healthResult.health.map((entry) => [entry.keyId, entry])));
        } else if (seq === loadSeqRef.current) {
          ok = false;
        }
      } catch (healthError) {
        ok = false;
        console.warn("Key health unavailable:", healthError);
      }
    } finally {
      if (seq === loadSeqRef.current) setKeysLoading(false);
    }
    return ok && seq === loadSeqRef.current;
  }, []);

  const loadLogs = useCallback(async (silent = false): Promise<boolean> => {
    const seq = ++logsSeqRef.current;
    if (!silent) setLogsLoading(true);
    try {
      const result = await callAdminManager("get-recent-logs", { limit: 50 }) as unknown as {
        logs?: UsageLog[];
      };
      if (seq !== logsSeqRef.current) return false;
      if (!Array.isArray(result.logs)) return false;
      setLogs(result.logs);
      return true;
    } catch (err) {
      console.warn("Failed to load logs:", err);
      return false;
    } finally {
      if (seq === logsSeqRef.current && !silent) setLogsLoading(false);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    const [dataOk, logsOk] = await Promise.all([loadData(false), loadLogs()]);
    setRefreshing(false);
    if (dataOk && logsOk) {
      toast.success("Key vault refreshed");
    } else {
      toast.error("Some key vault data couldn't be refreshed. Showing the last known values.");
    }
  }, [loadData, loadLogs]);

  useEffect(() => {
    void loadData();
    void loadLogs();
    intervalRef.current = setInterval(() => { void loadData(false, true); }, 60000);
    return () => clearInterval(intervalRef.current);
  }, [loadData, loadLogs]);

  const errorMessage = (err: unknown, fallback: string) =>
    err instanceof Error && err.message ? err.message : fallback;

  const handleAddKey = async () => {
    if (!newLabel.trim() || !newKey.trim()) {
      toast.error("Label and API key are required");
      return;
    }
    setAdding(true);
    try {
      const result = await callAdminManager("add-key", {
        label: newLabel.trim(),
        apiKey: newKey,
        provider: newProvider,
        priority: newPriority ? parseInt(newPriority) : undefined,
      });
      const key = result.key as ApiKey | undefined;
      if (key) {
        toast.success(`Key "${key.label}" added`);
        setKeys(prev => [...prev.filter((entry) => entry.id !== key.id), key].sort((a, b) => a.priority - b.priority));
        visibleKeyIdsRef.current = new Set([...visibleKeyIdsRef.current, key.id]);
        setNewLabel("");
        setNewKey("");
        setNewProvider("gemini");
        setNewPriority("");
        setShowAddForm(false);
        void loadData(false, true);
      } else {
        toast.error("Failed to add key: the server returned an unexpected response.");
      }
    } catch (err) {
      toast.error(errorMessage(err, "Failed to add key"));
    } finally {
      setAdding(false);
    }
  };

  const handleTestKey = async (id: string, label: string) => {
    setTestingId(id);
    try {
      const result = await callAdminManager("test-key", { id }) as unknown as {
        ok: boolean; provider?: string; model?: string; latencyMs?: number; error?: string;
      };
      if (result.ok) {
        toast.success(`"${label}" works (${result.provider} ${result.model}, ${result.latencyMs}ms)`);
      } else {
        toast.error(`"${label}" failed: ${result.error || "unknown error"}`, { duration: 8000 });
      }
      void loadData(false, true);
    } catch (err) {
      toast.error(`"${label}" test failed: ${errorMessage(err, "unknown error")}`);
    } finally {
      setTestingId(null);
    }
  };

  const handleToggleActive = async (id: string, current: boolean) => {
    try {
      const result = await callAdminManager("update-key", { id, is_active: !current });
      const key = result.key as ApiKey | undefined;
      if (key) {
        setKeys(prev => prev.map(k => k.id === id ? key : k));
        toast.success(`Key ${current ? "disabled" : "enabled"}`);
      } else {
        toast.error("Failed to update key: the server returned an unexpected response.");
      }
    } catch (err) {
      toast.error(errorMessage(err, "Failed to update key"));
    }
  };

  const handleResetExhausted = async (id: string) => {
    try {
      const result = await callAdminManager("reset-exhausted", { id });
      const key = result.key as Partial<ApiKey> | undefined;
      if (key) {
        setKeys(prev => prev.map(k => k.id === id ? { ...k, ...key } : k));
        toast.success("Key reset");
      } else {
        toast.error("Failed to reset key: the server returned an unexpected response.");
      }
    } catch (err) {
      toast.error(errorMessage(err, "Failed to reset key"));
    }
  };

  const handleResetAllExhausted = async () => {
    try {
      const result = await callAdminManager("reset-all-exhausted");
      if (typeof result.resetCount === "number") {
        const resetCount = result.resetCount;
        setKeys(prev => prev.map(k => ({
          ...k,
          token_exhausted: false,
          exhausted_at: null,
          exhausted_cause: null,
          consecutive_failures: 0,
          cooldown_until: null,
          last_error: null,
        })));
        toast.success(`Reset ${resetCount} exhausted keys`);
        void loadData(false, true);
      } else {
        toast.error("Failed to reset keys: the server returned an unexpected response.");
      }
    } catch (err) {
      toast.error(errorMessage(err, "Failed to reset keys"));
    }
  };

  const handleDelete = async (id: string) => {
    const label = keys.find((key) => key.id === id)?.label || "this key";
    if (!window.confirm(`Delete "${label}"? This cannot be undone.`)) return;
    try {
      const result = await callAdminManager("delete-key", { id });
      if (result.success === true) {
        setKeys(prev => prev.filter(k => k.id !== id));
        logsSeqRef.current += 1;
        setLogs(prev => prev.filter(entry => entry.key_id !== id));
        toast.success("Key deleted");
        void loadData(false, true);
      } else {
        toast.error("Failed to delete key: the server returned an unexpected response.");
      }
    } catch (err) {
      toast.error(errorMessage(err, "Failed to delete key"));
    }
  };

  const handleReorder = async (id: string, direction: "up" | "down") => {
    const target = keys.find((k) => k.id === id);
    if (!target) return;
    // Priorities are unique per provider and the API renders keys grouped by
    // provider. Reorder within that provider's pool only; swapping across a
    // provider boundary would make the clicked key jump unexpectedly after
    // the backend re-sorts by (provider, priority).
    const providerKeys = keys
      .filter((k) => k.provider === target.provider)
      .sort((a, b) => a.priority - b.priority);
    const idx = providerKeys.findIndex((k) => k.id === id);
    if (idx < 0) return;
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= providerKeys.length) return;
    const reordered = [...providerKeys];
    [reordered[idx], reordered[swapIdx]] = [reordered[swapIdx], reordered[idx]];
    const orderedIds = reordered.map((k) => k.id);
    try {
      const result = await callAdminManager("reorder-keys", { orderedIds });
      if (result.success === true) {
        setKeys((prev) => prev
          .map((k) => {
            const position = orderedIds.indexOf(k.id);
            return position >= 0 ? { ...k, priority: position + 1 } : k;
          })
          .sort((a, b) => a.provider.localeCompare(b.provider) || a.priority - b.priority));
        toast.success("Keys reordered");
      } else {
        toast.error("Failed to reorder keys: the server returned an unexpected response.");
      }
    } catch (err) {
      toast.error(errorMessage(err, "Failed to reorder keys"));
    }
  };

  const keyWarnings = useMemo(() => computeKeyWarnings(
    keys,
    Object.fromEntries(
      Object.entries(keyHealth).map(([keyId, entry]) => [keyId, {
        requests: entry.requests,
        successRate: entry.successRate,
        quotaErrors: entry.quotaErrors,
      }]),
    ),
    logs,
  ), [keys, keyHealth, logs]);

  if (!user) return null;

  const activeKeys = keys.filter(k => k.is_active && !k.token_exhausted);
  const hasAnyExhausted = keys.some(k => k.token_exhausted);
  const hasQuotaError = logs.some(l => l.status === "quota_error");

  const safeDailyUsage = summary?.dailyUsage || [];
  const safeByFeature = summary?.byFeature || [];

  const criticalWarningCount = keyWarnings.filter((warning) => warning.severity === "critical").length;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
            <Key className="w-5 h-5 text-primary" />
          </div>
          <div>
              <h2 className="text-lg font-semibold">AI Key Vault</h2>
              <p className="text-sm text-muted-foreground">
                Stack Gemini, Groq and Kimi keys with automatic failover
              </p>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={refreshAll} disabled={refreshing} className="gap-1.5">
          <RefreshCw className={cn("w-3.5 h-3.5", refreshing && "animate-spin")} />
          Refresh
        </Button>
      </div>

      {/* Advance-warning notifications: surface risk before the last key fails */}
      {keyWarnings.length > 0 && (
        <Card
          role="alert"
          aria-live="polite"
          className={cn(
            "border-l-4",
            criticalWarningCount > 0 ? "border-l-red-500 border-red-500/30 bg-red-500/5" : "border-l-amber-500 border-amber-500/30 bg-amber-500/5",
          )}
        >
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className={cn("w-4 h-4", criticalWarningCount > 0 ? "text-red-500" : "text-amber-500")} />
              Advance key warnings
              <Badge variant={criticalWarningCount > 0 ? "destructive" : "secondary"} className="text-[10px] h-4">
                {criticalWarningCount > 0 ? `${criticalWarningCount} critical` : `${keyWarnings.length} warning${keyWarnings.length === 1 ? "" : "s"}`}
              </Badge>
            </CardTitle>
            <CardDescription>
              Add a replacement key now, before students see AI requests fail.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <ul className="space-y-2">
              {keyWarnings.map((warning) => (
                <li key={warning.id} className="flex items-start gap-2 text-sm">
                  {warning.severity === "critical" ? (
                    <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-red-500" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-500" />
                  )}
                  <div>
                    <p className={cn("font-medium", warning.severity === "critical" ? "text-red-500" : "text-amber-500")}>
                      {warning.title}
                    </p>
                    <p className="text-xs text-muted-foreground">{warning.message}</p>
                  </div>
                </li>
              ))}
            </ul>
            <Button size="sm" variant="outline" onClick={() => setShowAddForm(true)} className="gap-1.5">
              <Plus className="w-3.5 h-3.5" /> Add replacement key
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Stats Summary Strip */}
      <motion.div
        variants={container}
        initial="hidden"
        animate="show"
        className="grid grid-cols-2 sm:grid-cols-4 gap-3"
      >
        <motion.div variants={item}>
          <Card className="border-l-4 border-l-primary">
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Total API Calls</p>
              <p className="text-2xl font-bold">{summary?.totalRequests?.toLocaleString() || 0}</p>
            </CardContent>
          </Card>
        </motion.div>
        <motion.div variants={item}>
          <Card className="border-l-4 border-l-violet-500">
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Total Tokens</p>
              <p className="text-2xl font-bold">{(summary?.totalTokens || 0).toLocaleString()}</p>
            </CardContent>
          </Card>
        </motion.div>
        <motion.div variants={item}>
          <Card className="border-l-4 border-l-emerald-500">
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Active Keys</p>
              <p className="text-2xl font-bold">{activeKeys.length} / {keys.length}</p>
            </CardContent>
          </Card>
        </motion.div>
        <motion.div variants={item}>
          <Card className="border-l-4 border-l-amber-500">
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Current Key</p>
              <p className="text-2xl font-bold truncate" title={summary?.currentActiveKey?.label}>
                {summary?.currentActiveKey?.label || "None"}
              </p>
            </CardContent>
          </Card>
        </motion.div>
      </motion.div>

      {/* SECTION A — Key Pool Manager */}
      <Card className="border-primary/20">
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Key className="w-4 h-4 text-primary" />
              Key Pool
            </CardTitle>
            <CardDescription>Manage your Gemini, Groq and Kimi API keys. Keys are encrypted at rest using AES-256-GCM. Requests rotate across the least-recently-used healthy key; priority sets first-use order. Fish Audio keys live in the Voice Studio.</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            {hasAnyExhausted && (
              <Button variant="ghost" size="sm" onClick={handleResetAllExhausted} className="text-xs gap-1">
                <RotateCcw className="w-3 h-3" /> Reset All
              </Button>
            )}
            <Button variant="default" size="sm" onClick={() => setShowAddForm(true)} className="gap-1.5">
              <Plus className="w-3.5 h-3.5" /> Add Key
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {/* Add Key Form */}
          {showAddForm && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              className="bg-secondary/30 rounded-lg p-4 border border-border/50 space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs text-muted-foreground">Provider</label>
                  <select
                    value={newProvider}
                    onChange={e => setNewProvider(e.target.value)}
                    className="w-full h-9 rounded-md border border-input bg-background/50 px-3 text-sm"
                  >
                    {PROVIDERS.map(p => (
                      <option key={p.value} value={p.value}>{p.label}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs text-muted-foreground">Label</label>
                  <Input
                    value={newLabel}
                    onChange={e => setNewLabel(e.target.value)}
                    placeholder="e.g. Key 1, Personal, Backup"
                    className="bg-background/50"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs text-muted-foreground">API Key</label>
                  <Input
                    type="password"
                    value={newKey}
                    onChange={e => setNewKey(e.target.value)}
                    placeholder="Paste your API key"
                    className="bg-background/50 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs text-muted-foreground">Priority (optional)</label>
                  <Input
                    type="number"
                    value={newPriority}
                    onChange={e => setNewPriority(e.target.value)}
                    placeholder="Auto"
                    min={1}
                    className="bg-background/50"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2 justify-end">
                <Button variant="ghost" size="sm" onClick={() => { setShowAddForm(false); setNewKey(""); setNewLabel(""); setNewProvider("gemini"); setNewPriority(""); }}>
                  Cancel
                </Button>
                <Button size="sm" onClick={handleAddKey} disabled={adding} className="gap-1.5">
                  {adding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  Save Key
                </Button>
              </div>
              <p className="text-[10px] text-muted-foreground/60 italic">
                Security: Keys are encrypted at rest using AES-256-GCM. The raw key value is never stored or transmitted in plain text after saving.
              </p>
            </motion.div>
          )}

          {/* Key List */}
          {keysLoading ? (
            <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>
          ) : keys.length === 0 ? (
            <div className="text-center py-8 text-sm text-muted-foreground">
              No API keys configured. Add your first key above — test it right after saving.
            </div>
          ) : (
            <div className="space-y-2">
              {keys.map((key, idx) => (
                <motion.div
                  key={key.id}
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: idx * 0.05 }}
                  className={cn(
                    "flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-lg border transition-all",
                    key.is_active && !key.token_exhausted
                      ? "border-emerald-500/20 bg-emerald-500/5"
                      : key.token_exhausted
                      ? "border-red-500/20 bg-red-500/5"
                      : "border-border/50 bg-secondary/10"
                  )}
                >
                  {/* Reorder buttons */}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => handleReorder(key.id, "up")}
                      disabled={!keys.some((other) => other.provider === key.provider && other.priority < key.priority)}
                      title="Move up in this provider's pool"
                      className="text-muted-foreground hover:text-foreground disabled:opacity-20 p-0.5"
                    >
                      <ArrowUpDown className="w-3 h-3 rotate-90" />
                    </button>
                  </div>

                  {/* Label + Preview */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-sm">{key.label}</span>
                      <Badge variant="outline" className={cn("text-[10px] h-4 px-1.5", PROVIDER_COLORS[key.provider] || "")}>
                        {PROVIDERS.find(p => p.value === key.provider)?.label || key.provider}
                      </Badge>
                      <Badge variant="outline" className="text-[10px] h-4 px-1.5">
                        #{key.priority}
                      </Badge>
                      <span className="font-mono text-xs text-muted-foreground">{key.key_preview}</span>
                    </div>
                    <div className="flex items-center gap-2 mt-1">
                      {!key.is_active ? (
                        <Badge variant="secondary" className="text-[10px] h-4">Disabled</Badge>
                      ) : key.token_exhausted ? (
                        <Badge variant="destructive" className="text-[10px] h-4 gap-1">
                          <AlertTriangle className="w-2.5 h-2.5" /> Exhausted
                          {key.exhausted_cause ? ` (${key.exhausted_cause})` : ""}
                        </Badge>
                      ) : (
                        <Badge className="text-[10px] h-4 bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/20 gap-1">
                          <CheckCircle className="w-2.5 h-2.5" /> Active
                        </Badge>
                      )}
                      <span className="text-[10px] text-muted-foreground">
                        {key.total_requests} req &middot; {(key.total_tokens_used || 0).toLocaleString()} tokens
                      </span>
                      {keyHealth[key.id] && (
                        <span
                          className={cn(
                            "text-[10px]",
                            keyHealth[key.id].successRate >= 0.9
                              ? "text-emerald-500"
                              : keyHealth[key.id].successRate >= 0.7
                                ? "text-amber-500"
                                : "text-red-400",
                          )}
                          title={`${keyHealth[key.id].successes} success, ${keyHealth[key.id].quotaErrors} quota, ${keyHealth[key.id].errors} other (last 7 days)`}
                        >
                          &middot; {Math.round(keyHealth[key.id].successRate * 100)}% ok
                          ({keyHealth[key.id].requests} calls/7d)
                        </span>
                      )}
                      {key.last_used_at && (
                        <span className="text-[10px] text-muted-foreground">
                          &middot; Last: {format(new Date(key.last_used_at), "MMM d, HH:mm")}
                        </span>
                      )}
                      {key.exhausted_at && (
                        <span className="text-[10px] text-red-400">
                          &middot; Exhausted: {format(new Date(key.exhausted_at), "MMM d, HH:mm")}
                          {typeof key.revive_count === "number" && key.revive_count > 0
                            ? ` · auto-revived ${key.revive_count}/3`
                            : ""}
                        </span>
                      )}
                      {key.cooldown_until && new Date(key.cooldown_until).getTime() > Date.now() && (
                        <span className="text-[10px] text-amber-400">
                          &middot; Cooling down until {format(new Date(key.cooldown_until), "HH:mm")}
                        </span>
                      )}
                    </div>
                    {key.last_error && (
                      <p className="text-[10px] text-red-400/90 mt-1 break-all">
                        Last error: {key.last_error}
                      </p>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1 shrink-0">
                    <Button variant="ghost" size="sm" onClick={() => handleTestKey(key.id, key.label)}
                      className="h-7 w-7 p-0" title="Test this key live" disabled={testingId === key.id}>
                      {testingId === key.id
                        ? <Loader2 className="w-3 h-3 animate-spin" />
                        : <Activity className="w-3 h-3" />}
                    </Button>
                    {key.token_exhausted && (
                      <Button variant="ghost" size="sm" onClick={() => handleResetExhausted(key.id)}
                        className="h-7 w-7 p-0" title="Reset exhausted">
                        <RotateCcw className="w-3 h-3" />
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => handleToggleActive(key.id, key.is_active)}
                      className={cn("h-7 w-7 p-0", key.is_active ? "text-muted-foreground" : "text-emerald-500")}
                      title={key.is_active ? "Disable" : "Enable"}>
                      {key.is_active ? <XCircle className="w-3 h-3" /> : <CheckCircle className="w-3 h-3" />}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => handleDelete(key.id)}
                      className="h-7 w-7 p-0 text-destructive hover:text-destructive" title="Delete">
                      <Trash2 className="w-3 h-3" />
                    </Button>
                  </div>
                </motion.div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* SECTION B — AI Usage Dashboard */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Activity className="w-4 h-4 text-primary" />
            AI Usage Overview
          </CardTitle>
          <CardDescription>Token consumption and request volume across all AI features</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Usage by Feature */}
          {safeByFeature.length > 0 && (
            <div>
              <h4 className="text-sm font-medium mb-3 text-muted-foreground">Usage by Feature (30 days)</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart data={safeByFeature}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="feature" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip
                      contentStyle={{
                        background: "hsl(var(--card))",
                        border: "1px solid hsl(var(--border))",
                        borderRadius: "8px",
                        fontSize: "12px",
                      }}
                    />
                    <Bar dataKey="totalTokens" radius={[4, 4, 0, 0]}>
                      {safeByFeature.map((entry, idx) => (
                        <Cell key={idx} fill={FEATURE_COLORS[entry.feature] || "#8b5cf6"} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>

                {/* Feature legend */}
                <div className="space-y-2">
                  {safeByFeature.map((f) => (
                    <div key={f.feature} className="flex items-center justify-between text-sm">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-3 h-3 rounded-full"
                          style={{ backgroundColor: FEATURE_COLORS[f.feature] || "#8b5cf6" }}
                        />
                        <span>{f.feature}</span>
                      </div>
                      <div className="text-right">
                        <span className="font-medium">{(f.totalTokens || 0).toLocaleString()}</span>
                        <span className="text-muted-foreground ml-2">tokens</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Daily Token Usage Chart */}
          {safeDailyUsage.length > 0 && (
            <div>
              <h4 className="text-sm font-medium mb-3 text-muted-foreground">Daily Token Usage (30 days)</h4>
              <ResponsiveContainer width="100%" height={220}>
                <AreaChart data={safeDailyUsage}>
                  <defs>
                    <linearGradient id="tokenGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#8b5cf6" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} interval="preserveStartEnd" />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip
                    contentStyle={{
                      background: "hsl(var(--card))",
                      border: "1px solid hsl(var(--border))",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                  />
                  <Area
                    type="monotone" dataKey="totalTokens" stroke="#8b5cf6" strokeWidth={2}
                    fill="url(#tokenGradient)" dot={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}

          {safeDailyUsage.length === 0 && safeByFeature.length === 0 && (
            <div className="text-center py-6 text-sm text-muted-foreground">
              No usage data yet. Start using AI features to see statistics.
            </div>
          )}
        </CardContent>
      </Card>

      {/* Key Health Table */}
      {summary?.byKey && summary.byKey.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="w-4 h-4 text-primary" />
              Key Health
            </CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left py-2 px-2 text-muted-foreground font-medium">Key</th>
                  <th className="text-left py-2 px-2 text-muted-foreground font-medium">Requests</th>
                  <th className="text-left py-2 px-2 text-muted-foreground font-medium">Tokens</th>
                  <th className="text-left py-2 px-2 text-muted-foreground font-medium">% Load</th>
                </tr>
              </thead>
              <tbody>
                {summary.byKey.map((entry) => (
                  <tr key={entry.keyId} className="border-b border-border/50 hover:bg-secondary/10">
                    <td className="py-2 px-2 font-medium">{entry.label}</td>
                    <td className="py-2 px-2">{entry.totalRequests?.toLocaleString() || 0}</td>
                    <td className="py-2 px-2">{(entry.totalTokens || 0).toLocaleString()}</td>
                    <td className="py-2 px-2">
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-24 bg-secondary rounded-full overflow-hidden">
                          <div
                            className="h-full bg-primary rounded-full transition-all"
                            style={{ width: `${Math.min(entry.percentageOfLoad || 0, 100)}%` }}
                          />
                        </div>
                        <span className="text-xs text-muted-foreground">{entry.percentageOfLoad || 0}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* Recent Logs */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Activity className="w-4 h-4 text-primary" />
              Recent Activity
            </CardTitle>
            <CardDescription>Last 50 AI requests</CardDescription>
          </div>
          {hasQuotaError && (
            <Badge variant="destructive" className="gap-1">
              <AlertTriangle className="w-3 h-3" /> Quota errors detected
            </Badge>
          )}
        </CardHeader>
        <CardContent>
          {logsLoading ? (
            <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>
          ) : logs.length === 0 ? (
            <div className="text-center py-6 text-sm text-muted-foreground">No activity yet</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left py-2 px-2 text-muted-foreground font-medium">Time</th>
                    <th className="text-left py-2 px-2 text-muted-foreground font-medium">Feature</th>
                    <th className="text-left py-2 px-2 text-muted-foreground font-medium">Status</th>
                    <th className="text-left py-2 px-2 text-muted-foreground font-medium">Tokens</th>
                    <th className="text-left py-2 px-2 text-muted-foreground font-medium">Key</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((log) => (
                    <tr key={log.id} className="border-b border-border/30 hover:bg-secondary/10 text-xs">
                      <td className="py-2 px-2 text-muted-foreground whitespace-nowrap">
                        {format(new Date(log.created_at), "MMM d, HH:mm")}
                      </td>
                      <td className="py-2 px-2">{log.feature}</td>
                      <td className="py-2 px-2">
                        <span className={cn(
                          "inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium",
                          STATUS_COLORS[log.status] || "text-muted-foreground bg-secondary/50"
                        )}>
                          {log.status === "success" && <CheckCircle className="w-2.5 h-2.5" />}
                          {log.status === "quota_error" && <AlertTriangle className="w-2.5 h-2.5" />}
                          {log.status === "error" && <XCircle className="w-2.5 h-2.5" />}
                          {log.status}
                        </span>
                      </td>
                      <td className="py-2 px-2 font-mono">{log.total_tokens}</td>
                      <td className="py-2 px-2 text-muted-foreground">
                        {log.ai_api_keys?.label || "Deleted"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Security Note */}
      <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-500/5 border border-amber-500/20 text-xs text-muted-foreground">
        <Shield className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
        <p>
          All API keys are encrypted at rest using AES-256-GCM with a server-side
          KEY_ENCRYPTION_SECRET. The raw key value is never stored or transmitted in plain text
          after initial saving. The admin-key-manager edge function validates JWT authentication
          on every request. Only the admin email can manage keys.
        </p>
      </div>
    </div>
  );
}
