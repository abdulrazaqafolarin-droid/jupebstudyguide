import { createClient } from "npm:@supabase/supabase-js@2";
import { runInBackground } from "./background.ts";

const PBKDF2_SALT = "ai-key-vault-salt-v1";

// ============================================================
// AES-256-GCM Encryption (Web Crypto API — works in Deno)
// The live ai_api_keys.api_key column holds the encrypted blob.
// ============================================================

async function deriveKeyUncached(secret: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: enc.encode(PBKDF2_SALT),
      iterations: 100000,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

/**
 * The PBKDF2 derivation is intentionally 100k iterations, but it only needs to
 * happen once per isolate. Without this cache, decrypting a pool of N keys
 * would cost N full derivations on every request — the main reason a large
 * key vault felt slower than a single key.
 */
const derivedKeyCache = new Map<string, Promise<CryptoKey>>();

async function deriveKey(secret: string): Promise<CryptoKey> {
  const cached = derivedKeyCache.get(secret);
  if (cached) return cached;
  const derived = deriveKeyUncached(secret);
  derivedKeyCache.set(secret, derived);
  derived.catch(() => derivedKeyCache.delete(secret));
  return derived;
}

export async function encryptApiKey(plaintext: string, secret: string): Promise<string> {
  const key = await deriveKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  const combined = new Uint8Array(iv.length + ciphertext.byteLength);
  combined.set(iv);
  combined.set(new Uint8Array(ciphertext), iv.length);
  return btoa(String.fromCharCode(...combined));
}

export async function decryptApiKey(encrypted: string, secret: string): Promise<string> {
  const key = await deriveKey(secret);
  const combined = Uint8Array.from(atob(encrypted), (c) => c.charCodeAt(0));
  const iv = combined.slice(0, 12);
  const ciphertext = combined.slice(12);
  const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  return new TextDecoder().decode(decrypted);
}

// ============================================================
// Multi-provider key pool with cooldown auto-recovery.
// A key is usable when: is_active AND NOT token_exhausted AND
// (cooldown_until IS NULL OR cooldown_until <= now).
// Transient failures set a short cooldown (auto-recover).
// Repeated quota failures escalate to token_exhausted (manual reset).
// ============================================================

export type VaultProvider = "gemini" | "groq" | "nvidia" | "fish";

export const VAULT_PROVIDERS: VaultProvider[] = ["gemini", "groq", "nvidia", "fish"];

export function isVaultProvider(value: unknown): value is VaultProvider {
  return value === "gemini" || value === "groq" || value === "nvidia" || value === "fish";
}

export interface VaultKey {
  keyId: string;
  apiKey: string;
  label: string;
  provider: VaultProvider;
  priority: number;
  totalRequests: number;
  consecutiveFailures: number;
  lastUsedAt: string | null;
}

interface VaultRow {
  id: string;
  label: string;
  api_key: string;
  provider: string;
  priority: number;
  cooldown_until: string | null;
  token_exhausted: boolean;
  exhausted_at: string | null;
  exhausted_cause?: ExhaustionCause | null;
  revive_count?: number | null;
  total_requests: number;
  consecutive_failures: number;
  last_used_at: string | null;
}

export type ExhaustionCause = "quota" | "auth" | "manual";

/** Free-tier quotas reset daily; a key parked for a full day deserves a retry. */
const EXHAUSTION_RECOVERY_MS = 24 * 3600 * 1000;

function toVaultKey(row: VaultRow, apiKey: string): VaultKey {
  return {
    keyId: row.id,
    apiKey,
    label: row.label,
    provider: isVaultProvider(row.provider) ? row.provider : "gemini",
    priority: row.priority,
    totalRequests: row.total_requests ?? 0,
    consecutiveFailures: row.consecutive_failures ?? 0,
    lastUsedAt: row.last_used_at,
  };
}

/** Keys last used within this window are effectively interchangeable. */
const LRU_JITTER_WINDOW_MS = 5_000;

/**
 * OpenRouter-style load balancing: prefer the least-recently-used usable key
 * so every key in the pool shares the quota instead of the first key
 * absorbing every request until it fails. Admin priority is the tie-break
 * (and controls first-use order for keys that have never run).
 *
 * Keys used within LRU_JITTER_WINDOW_MS of the stalest key are shuffled
 * randomly before sorting continues. Without the jitter, every isolate that
 * reads the pool in the same instant picks the identical "oldest" key
 * (read-your-writes is not guaranteed across isolates), so a burst of
 * concurrent requests piles onto one key instead of spreading across the
 * pool.
 */
export function sortVaultKeys(keys: VaultKey[]): VaultKey[] {
  const lastUsed = (key: VaultKey) => (key.lastUsedAt ? Date.parse(key.lastUsedAt) : 0) || 0;
  const sorted = [...keys].sort((left, right) => {
    const leftUsed = lastUsed(left);
    const rightUsed = lastUsed(right);
    if (leftUsed !== rightUsed) return leftUsed - rightUsed;
    if (left.consecutiveFailures !== right.consecutiveFailures) {
      return left.consecutiveFailures - right.consecutiveFailures;
    }
    if (left.priority !== right.priority) return left.priority - right.priority;
    return left.label.localeCompare(right.label);
  });
  if (sorted.length < 2) return sorted;
  const floor = lastUsed(sorted[0]);
  let split = 0;
  while (split < sorted.length && lastUsed(sorted[split]) <= floor + LRU_JITTER_WINDOW_MS) {
    split += 1;
  }
  if (split <= 1) return sorted;
  const head = sorted.slice(0, split);
  for (let index = head.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    [head[index], head[target]] = [head[target], head[index]];
  }
  return [...head, ...sorted.slice(split)];
}

/**
 * One query + one decrypt pass for every provider a request may need. The
 * streaming router hedges across providers, so resolving them separately
 * would add two extra database round-trips to time-to-first-token.
 */
export async function getVaultKeysForProviders(
  supabaseUrl: string,
  supabaseKey: string,
  encryptionSecret: string,
  providers: VaultProvider[],
  bypassCooldowns = false
): Promise<Record<VaultProvider, VaultKey[]>> {
  const grouped = Object.fromEntries(
    VAULT_PROVIDERS.map((provider) => [provider, [] as VaultKey[]])
  ) as Record<VaultProvider, VaultKey[]>;
  if (providers.length === 0) return grouped;

  const supabase = createClient(supabaseUrl, supabaseKey);
  const { data, error } = await supabase
    .from("ai_api_keys")
    .select("id, label, api_key, provider, priority, cooldown_until, token_exhausted, exhausted_at, exhausted_cause, revive_count, total_requests, consecutive_failures, last_used_at")
    .in("provider", providers)
    .eq("is_active", true)
    .order("priority", { ascending: true });

  if (error || !data) {
    console.error(`[KeyVault] No keys available for ${providers.join(", ")}:`, error?.message || "no keys");
    return grouped;
  }

  const rows = data as VaultRow[];
  const nowMs = Date.now();

  // Daily quota recovery: only keys parked for quota (never auth/manual ones),
  // once 24h have passed, at most 3 auto-revivals without a success between.
  // The SQL RPC is conditional and atomic, so concurrent isolates cannot
  // double-revive a key or clear an auth/manual park.
  const reviveCandidates = rows.filter((row) => {
    if (!row.token_exhausted) return false;
    if ((row.exhausted_cause ?? "quota") !== "quota") return false;
    if ((row.revive_count ?? 0) >= 3) return false;
    const exhaustedAt = row.exhausted_at ? Date.parse(row.exhausted_at) : 0;
    return !Number.isFinite(exhaustedAt) || exhaustedAt === 0 || nowMs - exhaustedAt >= EXHAUSTION_RECOVERY_MS;
  });
  const revived = new Set<string>();
  if (reviveCandidates.length > 0) {
    await Promise.all(
      reviveCandidates.map(async (row) => {
        try {
          const { data: didRevive, error: reviveError } = await supabase.rpc("revive_quota_key", {
            p_key_id: row.id,
          });
          if (reviveError) {
            console.warn(`[KeyVault] Could not auto-recover key "${row.label}":`, reviveError.message);
            return;
          }
          if (didRevive === true) {
            revived.add(row.id);
            row.token_exhausted = false;
            row.exhausted_at = null;
            row.cooldown_until = null;
          }
        } catch (err) {
          console.warn(`[KeyVault] Auto-recovery error for "${row.label}":`, String(err).slice(0, 120));
        }
      })
    );
  }

  const usableRows = rows.filter((row) => {
    if (row.token_exhausted && !revived.has(row.id)) return false;

    // Transient cooldowns protect across requests; a deliberate same-request
    // retry (chat-proxy non-stream fallback) passes bypassCooldowns so keys
    // just exercised on the *streaming* endpoint can be tried on the
    // *non-streaming* one.
    if (!bypassCooldowns && row.cooldown_until) {
      const cooldownMs = Date.parse(row.cooldown_until);
      if (Number.isFinite(cooldownMs) && cooldownMs > nowMs) return false;
    }
    return true;
  });

  // Decrypt in parallel: the PBKDF2 derivation is shared/cached and WebCrypto
  // decrypts concurrently, so pooling 16+ keys does not serialize per-key
  // decrypt cost onto the request's TTFT.
  await Promise.all(
    usableRows.map(async (row) => {
      try {
        const apiKey = await decryptApiKey(row.api_key, encryptionSecret);
        if (!apiKey) throw new Error("decrypted to empty string");
        const provider = isVaultProvider(row.provider) ? row.provider : "gemini";
        if (!providers.includes(provider)) return;
        grouped[provider].push(toVaultKey(row, apiKey));
      } catch (err) {
        // A single corrupt row (e.g. plaintext stored by an old version)
        // must never take down the whole provider — record and skip off the
        // hot path so the write never delays the answer.
        console.error(`[KeyVault] Skipping ${row.provider} key "${row.label}" (undecryptable):`, String(err).slice(0, 120));
        runInBackground(async () => {
          const { error: markError } = await supabase
            .from("ai_api_keys")
            .update({ last_error: "Stored value is not a valid encrypted key — delete and re-add this key." })
            .eq("id", row.id);
          if (markError) console.warn("[KeyVault] Could not record corrupt-key warning:", markError.message);
        });
      }
    })
  );

  for (const provider of providers) grouped[provider] = sortVaultKeys(grouped[provider]);
  return grouped;
}

export async function getVaultKeys(
  supabaseUrl: string,
  supabaseKey: string,
  encryptionSecret: string,
  provider: VaultProvider,
  bypassCooldowns = false
): Promise<VaultKey[]> {
  const grouped = await getVaultKeysForProviders(
    supabaseUrl,
    supabaseKey,
    encryptionSecret,
    [provider],
    bypassCooldowns
  );
  return grouped[provider];
}

/**
 * Claim a key for the current request before the network call, so concurrent
 * requests spread across the pool instead of all reading the same stale
 * `last_used_at`. Fire-and-forget: the answer must not wait on bookkeeping.
 */
export function markKeyUsed(supabaseUrl: string, supabaseKey: string, keyId: string): void {
  runInBackground(async () => {
    const supabase = createClient(supabaseUrl, supabaseKey);
    const { error } = await supabase
      .from("ai_api_keys")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", keyId);
    if (error) console.warn("[KeyVault] Could not stamp last_used_at:", error.message);
  });
}

async function callKeyRpc(
  supabaseUrl: string,
  supabaseKey: string,
  fn: string,
  args: Record<string, unknown>
): Promise<void> {
  try {
    const supabase = createClient(supabaseUrl, supabaseKey);
    const { error } = await supabase.rpc(fn, args);
    if (error) console.warn(`[KeyVault] ${fn} failed:`, error.message);
  } catch (err) {
    console.warn(`[KeyVault] ${fn} threw:`, String(err).slice(0, 160));
  }
}

export async function recordKeySuccess(
  supabaseUrl: string,
  supabaseKey: string,
  keyId: string,
  tokens = 0
): Promise<void> {
  await callKeyRpc(supabaseUrl, supabaseKey, "record_key_success", {
    p_key_id: keyId,
    p_tokens: Math.max(0, Math.round(Number.isFinite(tokens) ? tokens : 0)),
  });
}

export async function recordKeyQuotaFailure(
  supabaseUrl: string,
  supabaseKey: string,
  keyId: string,
  errorMessage: string
): Promise<void> {
  await callKeyRpc(supabaseUrl, supabaseKey, "record_key_quota_failure", {
    p_key_id: keyId,
    p_error: errorMessage.slice(0, 300),
  });
}

export async function recordKeyTransientFailure(
  supabaseUrl: string,
  supabaseKey: string,
  keyId: string,
  errorMessage: string
): Promise<void> {
  await callKeyRpc(supabaseUrl, supabaseKey, "record_key_transient_failure", {
    p_key_id: keyId,
    p_error: errorMessage.slice(0, 300),
  });
}

export async function recordKeyFatalFailure(
  supabaseUrl: string,
  supabaseKey: string,
  keyId: string,
  errorMessage: string
): Promise<void> {
  // Auth/config errors (401/403/400/404): the key will keep failing until a
  // human intervenes, so park it and surface the reason in the UI.
  await callKeyRpc(supabaseUrl, supabaseKey, "record_key_fatal_failure", {
    p_key_id: keyId,
    p_error: errorMessage.slice(0, 300),
  });
}

// ============================================================
// Usage Logging
// ============================================================

export interface GeminiUsageMeta {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
}

export interface KeyUsageLogParams {
  /** Null for env-fallback keys (no vault row exists to attribute to). */
  keyId: string | null;
  feature: string;
  usageMeta?: GeminiUsageMeta | null;
  model?: string;
  status: "success" | "quota_error" | "error";
  errorMessage?: string;
  requestId?: string;
  attemptIndex?: number;
  provider?: string;
  keySource?: "vault" | "env";
  errorKind?: string;
  httpStatus?: number;
  latencyMs?: number;
  ttftMs?: number;
  streamed?: boolean;
  usageSource?: string;
}

function clampInt(value: number | undefined): number | null {
  if (value === undefined || !Number.isFinite(value)) return null;
  return Math.max(0, Math.round(value));
}

export async function logKeyUsage(
  supabaseUrl: string,
  supabaseKey: string,
  params: KeyUsageLogParams
): Promise<void> {
  const usage = params.usageMeta || {};
  const promptTokens = clampInt(usage.promptTokenCount) ?? 0;
  const completionTokens = clampInt(usage.candidatesTokenCount) ?? 0;
  const totalTokens = clampInt(usage.totalTokenCount) ?? (promptTokens + completionTokens);

  try {
    const supabase = createClient(supabaseUrl, supabaseKey);
    const { error } = await supabase.from("ai_usage_log").insert({
      key_id: params.keyId,
      feature: (params.feature || "unknown").slice(0, 80),
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: totalTokens,
      model: (params.model || "gemini").slice(0, 100),
      status: params.status,
      error_message: params.errorMessage ? params.errorMessage.slice(0, 300) : null,
      request_id: params.requestId ? params.requestId.slice(0, 64) : null,
      attempt_index: params.attemptIndex ?? null,
      provider: params.provider ? params.provider.slice(0, 40) : null,
      key_source: params.keySource ?? (params.keyId ? "vault" : "env"),
      error_kind: params.errorKind ? params.errorKind.slice(0, 20) : null,
      http_status: params.httpStatus && params.httpStatus > 0 ? params.httpStatus : null,
      latency_ms: clampInt(params.latencyMs),
      ttft_ms: clampInt(params.ttftMs),
      streamed: typeof params.streamed === "boolean" ? params.streamed : null,
      usage_source: params.usageSource ? params.usageSource.slice(0, 24) : null,
    });
    if (error) console.warn("[KeyVault] Could not log AI usage:", error.message);
  } catch (err) {
    console.warn("[KeyVault] Could not log AI usage:", String(err).slice(0, 160));
  }
  // NOTE: key counters (total_requests / total_tokens_used) are updated
  // atomically by record_key_success() so success bookkeeping and the log row
  // never diverge.
}

// ============================================================
// Manual exhaustion controls (kept for the admin UI)
// ============================================================

export async function markKeyExhausted(
  supabaseUrl: string,
  supabaseKey: string,
  keyId: string
): Promise<void> {
  const supabase = createClient(supabaseUrl, supabaseKey);
  await supabase
    .from("ai_api_keys")
    .update({
      token_exhausted: true,
      exhausted_at: new Date().toISOString(),
      exhausted_cause: "manual",
    })
    .eq("id", keyId);
}
