import { recordSuccess, recordError, shouldTryProvider } from "./provider-health.ts";
import { runInBackground } from "./background.ts";
import { TtlCache, hashCacheKey } from "./ttl-cache.ts";
import { resolveFishModel } from "./fish-audio.ts";
import {
  DEFAULT_GEMINI_CHAT_MODEL,
  DEFAULT_GROQ_MODEL,
  DEFAULT_NVIDIA_MODEL,
  isCuratedNvidiaModel,
  normalizeAiTask,
  resolveTaskRoute,
} from "./ai-task-routing.ts";
import {
  getVaultKeysForProviders,
  markKeyUsed,
  recordKeySuccess,
  recordKeyQuotaFailure,
  recordKeyTransientFailure,
  recordKeyFatalFailure,
  logKeyUsage,
  type VaultKey,
  type VaultProvider,
  type GeminiUsageMeta,
  type KeyUsageLogParams,
} from "./keyVault.ts";

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";
const NVIDIA_BASE = "https://integrate.api.nvidia.com/v1";
const GROQ_BASE = "https://api.groq.com/openai/v1";

/** Clamp a millisecond env override into a sane range; falls back to `fallback`. */
function readTimeoutEnv(name: string, fallback: number, min = 1_000, max = 180_000): number {
  try {
    const raw = Deno.env.get(name);
    if (!raw) return fallback;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
    return parsed;
  } catch {
    // Permissions may not include env access (e.g. bare `deno test`).
    return fallback;
  }
}

/** Max wait for stream response headers before trying the next key/provider. */
const STREAM_HEADERS_TIMEOUT_MS = readTimeoutEnv("AI_STREAM_HEADERS_TIMEOUT_MS", 12_000);
/** Max silence between stream chunks before the SSE pipe gives up. */
const STREAM_IDLE_TIMEOUT_MS = readTimeoutEnv("AI_STREAM_IDLE_TIMEOUT_MS", 45_000);
/**
 * Hard cap on total provider+key election time. Once the deadline passes no
 * further keys or providers are attempted, so worst-case latency stays
 * bounded (~deadline + one in-flight attempt) no matter how many keys are
 * in the vault. Trimmed from 45s → 30s: with hedged lanes, a provider that
 * has not produced headers within 30s is not going to help a waiting student.
 */
const ELECTION_DEADLINE_MS = readTimeoutEnv("AI_ELECTION_DEADLINE_MS", 30_000);
/**
 * In-isolate cache for identical non-streaming requests (same system prompt,
 * messages, sampling params). Classrooms ask the same questions; a cache hit
 * skips the provider entirely — zero tokens spent, instant answer. Set
 * AI_RESPONSE_CACHE_TTL_MS=0 to disable.
 */
const RESPONSE_CACHE_TTL_MS = readTimeoutEnv("AI_RESPONSE_CACHE_TTL_MS", 10 * 60_000, 0, 24 * 3600_000);

export interface RouterAttachment {
  base64: string;
  mimeType: string;
  name: string;
}

export interface RouterMessage {
  role: string;
  content: string;
  attachment?: RouterAttachment;
  attachments?: RouterAttachment[];
}

function messageAttachments(message: RouterMessage): RouterAttachment[] {
  return [
    ...(message.attachment ? [message.attachment] : []),
    ...(Array.isArray(message.attachments) ? message.attachments : []),
  ].filter((attachment) => Boolean(attachment?.base64));
}

export interface RouterOpts {
  model?: string;
  /**
   * Explicit NVIDIA model override (e.g. from the admin key tester or a
   * feature-specific route). `model` is intentionally not used for NVIDIA
   * because callers pass Groq model ids in it.
   */
  nvidiaModel?: string;
  temperature?: number;
  maxTokens?: number;
  /** Optional reasoning effort; only sent to NVIDIA models that support it (Inkling). */
  reasoningEffort?: "minimal" | "low" | "medium" | "high";
  json?: boolean;
  /**
   * Deliberate same-request retry — used by the chat-proxy non-streaming
   * fallback. Skips BOTH safety rails that would otherwise block it: the
   * in-memory provider circuit breaker (streaming just failed, so gemini is
   * necessarily in backoff) and transient per-key vault cooldowns (the stream
   * phase just exercised those keys on a *different* endpoint —
   * streamGenerateContent — whose 503s say nothing about generateContent).
   * is_active/token_exhausted filters always apply; bounded by the election
   * deadline like every other attempt.
   */
  bypassBackoff?: boolean;
  /**
   * Set to false to bypass the short in-isolate response cache (used by
   * callers that must always see fresh provider output). Defaults to true.
   */
  cache?: boolean;
  /**
   * Optional feature label stored in ai_usage_log for attribution (defaults
   * to the task route's feature label, e.g. "chat-proxy" or "whiteboard").
   */
  feature?: string;
  /**
   * Task hint used for task-aware routing (provider order, model choice,
   * token budget, timeout policy). Unknown values safely fall back to chat.
   */
  task?: string;
  /**
   * Per-call election deadline override in ms. Clamped to 1s..120s. Used by
   * interactive fallbacks that must stay snappy and by long JSON parses that
   * legitimately need more than the 30s default.
   */
  electionDeadlineMs?: number;
  /**
   * Per-call idle timeout for provider stream body reads in ms. Clamped to
   * 5s..180s. Reasoning models can spend tens of seconds thinking before the
   * first content delta, so long-form features may override the 45s default.
   */
  idleTimeoutMs?: number;
  /**
   * Per-call provider response-header timeout for streaming attempts in ms.
   * Clamped to 1s..180s. Some reasoning models do not send response headers
   * until reasoning finishes, so long-form features may override the 12s cap.
   */
  headersTimeoutMs?: number;
  /**
   * Per-call non-streaming provider timeout in ms. Clamped to 1s..180s.
   * Defaults to the router's 55s cap; still bounded by the election deadline.
   */
  textTimeoutMs?: number;
  /** Delay before launching another streaming lane. Defaults to 500ms. */
  hedgeStaggerMs?: number;
  /** Select the first streaming lane that produces meaningful content, not just headers. */
  contentFirstHedge?: boolean;
}

function electionDeadlineFor(opts: RouterOpts): number {
  const raw = opts.electionDeadlineMs;
  if (raw !== undefined && Number.isFinite(raw)) {
    return Math.max(1_000, Math.min(120_000, Math.round(raw)));
  }
  return ELECTION_DEADLINE_MS;
}

function streamIdleTimeoutFor(opts: RouterOpts): number | undefined {
  const raw = opts.idleTimeoutMs;
  if (raw === undefined || !Number.isFinite(raw)) return undefined;
  return Math.max(5_000, Math.min(180_000, Math.round(raw)));
}

function headersTimeoutFor(opts: RouterOpts): number {
  const raw = opts.headersTimeoutMs;
  if (raw === undefined || !Number.isFinite(raw)) return STREAM_HEADERS_TIMEOUT_MS;
  return Math.max(1_000, Math.min(180_000, Math.round(raw)));
}

function textTimeoutFor(opts: RouterOpts): number {
  const raw = opts.textTimeoutMs;
  if (raw === undefined || !Number.isFinite(raw)) return 55_000;
  return Math.max(1_000, Math.min(180_000, Math.round(raw)));
}

function hedgeStaggerFor(opts: RouterOpts): number {
  const raw = opts.hedgeStaggerMs;
  if (raw === undefined || !Number.isFinite(raw)) return 500;
  return Math.max(50, Math.min(2_000, Math.round(raw)));
}

/**
 * Fill routing defaults from the task policy while preserving every explicit
 * per-call option. Explicit RouterOpts always win, so admin key tests and
 * special callers keep their exact overrides.
 */
export function withTaskDefaults(opts: RouterOpts): RouterOpts {
  const route = resolveTaskRoute(opts.task);
  return {
    ...opts,
    task: route.task,
    feature: opts.feature ?? route.feature,
    maxTokens: opts.maxTokens ?? route.maxTokens,
    reasoningEffort: opts.reasoningEffort ?? route.reasoningEffort,
    electionDeadlineMs: opts.electionDeadlineMs ?? route.electionDeadlineMs,
    headersTimeoutMs: opts.headersTimeoutMs ?? route.headersTimeoutMs,
    idleTimeoutMs: opts.idleTimeoutMs ?? route.idleTimeoutMs,
    textTimeoutMs: opts.textTimeoutMs ?? route.textTimeoutMs,
    hedgeStaggerMs: opts.hedgeStaggerMs ?? route.hedgeStaggerMs,
    contentFirstHedge: opts.contentFirstHedge ?? route.contentFirstHedge,
    json: opts.json ?? route.json,
  };
}

/** Normalise the task hint once for logs/cache keys and route lookups. */
export function routerTaskFor(opts: RouterOpts): string {
  return normalizeAiTask(opts.task);
}

export interface RouterContext {
  supabaseUrl: string | undefined;
  supabaseKey: string | undefined;
  encryptionSecret: string | undefined;
}

export function loadRouterContext(): RouterContext {
  return {
    supabaseUrl: Deno.env.get("SUPABASE_URL"),
    supabaseKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    encryptionSecret: Deno.env.get("KEY_ENCRYPTION_SECRET"),
  };
}

function getKey(name: string): string | null {
  const k = Deno.env.get(name);
  return k && k.length > 0 ? k : null;
}

const NVIDIA_DEFAULT_MODEL = DEFAULT_NVIDIA_MODEL;

function nvidiaModelFor(opts: RouterOpts): string {
  if (opts.nvidiaModel) return opts.nvidiaModel;
  const route = resolveTaskRoute(opts.task);
  if (route.nvidiaModelEnv) {
    const taskOverride = Deno.env.get(route.nvidiaModelEnv);
    if (taskOverride) return taskOverride;
  }
  // Dedicated task models (whiteboard -> Inkling) are deliberately isolated
  // from the global NVIDIA_MODEL switch; use NVIDIA_WHITEBOARD_MODEL to
  // override them explicitly.
  if (route.dedicatedNvidiaModel && isCuratedNvidiaModel(route.nvidiaModel)) {
    return route.nvidiaModel;
  }
  const globalOverride = Deno.env.get("NVIDIA_MODEL");
  if (globalOverride) return globalOverride;
  if (opts.json) {
    const jsonModel = Deno.env.get("NVIDIA_JSON_MODEL");
    if (jsonModel) return jsonModel;
  }
  const chatModel = Deno.env.get("NVIDIA_CHAT_MODEL");
  if (chatModel) return chatModel;
  return isCuratedNvidiaModel(route.nvidiaModel) ? route.nvidiaModel : NVIDIA_DEFAULT_MODEL;
}

export function modelFor(provider: VaultProvider, opts: RouterOpts): string {
  // NOTE: opts.model carries OpenAI-style ids (e.g. llama-3.3-70b-versatile)
  // used by Groq/NVIDIA. Gemini always uses its own model setting — passing a
  // Groq id to Gemini 404s, so it is deliberately ignored here.
  if (provider === "gemini") return Deno.env.get("GEMINI_MODEL") || DEFAULT_GEMINI_CHAT_MODEL;
  if (provider === "fish") return resolveFishModel();
  // Groq callers may pass a Groq model id (e.g. llama-3.3-70b-versatile).
  if (provider === "groq") return opts.model || Deno.env.get("GROQ_MODEL") || DEFAULT_GROQ_MODEL;
  // NVIDIA must never receive a Groq model id. Task-aware routing selects a
  // curated allowlisted model, then explicit JSON/global env overrides apply.
  // Kimi K2.6 reached end of life on 2026-11-15. Its replacement K3.1 Pro is
  // available in the catalog but did not return headers within 55s on the free
  // endpoint in live tests, so Qwen4 35B A3B is the safe default: fast, 1M
  // context, structured output and tool support.
  return nvidiaModelFor(opts);
}

function envKeyName(provider: VaultProvider): string {
  if (provider === "gemini") return "GEMINI_API_KEY";
  if (provider === "groq") return "GROQ_API_KEY";
  if (provider === "fish") return "FISH_AUDIO_API_KEY";
  return "NVIDIA_API_KEY";
}

function providerLabel(provider: VaultProvider): string {
  if (provider === "gemini") return "Gemini";
  if (provider === "groq") return "Groq";
  if (provider === "fish") return "Fish Audio";
  return "NVIDIA";
}

// ============================================================
// Failure classification — determines per-key consequences.
// quota     -> escalating cooldown, eventual exhaustion (auto-recovers first)
// fatal     -> auth/config problem, parked briefly, surfaced to admin
// transient -> network/5xx, short cooldown, auto-recovers
// ============================================================

export type FailureKind = "quota" | "fatal" | "transient";

export function classifyError(status: number, bodyText: string): FailureKind {
  const t = (bodyText || "").toLowerCase();
  if (
    status === 429 ||
    status === 402 ||
    t.includes("quota") ||
    t.includes("rate limit") ||
    t.includes("rate_limit") ||
    t.includes("too many requests")
  ) {
    return "quota";
  }
  if (status === 401 || status === 403 || status === 400 || status === 404) {
    return "fatal";
  }
  return "transient";
}

/**
 * Delays for automatic same-key retries after TRANSIENT failures (503/5xx,
 * network, header timeouts). Google's own 503 message says spikes "are usually
 * temporary. Please try again later" — one quick retry rides out short
 * capacity spikes instead of failing the whole election. Quota and fatal
 * failures are excluded: retrying those only burns deadline.
 * Returns the delay in ms, or null to give up.
 */
export const TRANSIENT_RETRY_DELAYS_MS = [2_000];

export function transientRetryDelayMs(
  failure: KeyAttemptFailure,
  retryCount: number,
  deadline: number
): number | null {
  if (failure.kind !== "transient") return null;
  if (retryCount >= TRANSIENT_RETRY_DELAYS_MS.length) return null;
  const delay = TRANSIENT_RETRY_DELAYS_MS[retryCount];
  return Date.now() + delay < deadline ? delay : null;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    if (signal) {
      if (signal.aborted) {
        finish();
        return;
      }
      signal.addEventListener("abort", finish, { once: true });
    }
  });
}

// ============================================================
// Key resolution: vault keys (decrypted, cooldown-aware) first,
// static env secret last as a lowest-priority fallback.
// ============================================================

export interface ResolvedKey {
  keyId: string | null;
  label: string;
  apiKey: string;
  fromEnv: boolean;
}

export async function resolveKeys(
  ctx: RouterContext,
  provider: VaultProvider,
  bypassCooldowns = false
): Promise<{ keys: ResolvedKey[]; vaultConfigured: boolean }> {
  const { keysByProvider, vaultConfigured } = await resolveKeysForProviders(
    ctx,
    [provider],
    bypassCooldowns
  );
  return { keys: keysByProvider[provider] ?? [], vaultConfigured };
}

/**
 * Resolve every provider a request may use in one vault query. Streaming
 * hedges across all of them, so doing this per provider would add two extra
 * database round-trips to time-to-first-token.
 */
export async function resolveKeysForProviders(
  ctx: RouterContext,
  providers: VaultProvider[],
  bypassCooldowns = false
): Promise<{
  keysByProvider: Partial<Record<VaultProvider, ResolvedKey[]>>;
  vaultConfigured: boolean;
}> {
  const vaultConfigured = Boolean(ctx.supabaseUrl && ctx.supabaseKey && ctx.encryptionSecret);
  const keysByProvider: Partial<Record<VaultProvider, ResolvedKey[]>> = {};
  if (vaultConfigured) {
    const grouped = await getVaultKeysForProviders(
      ctx.supabaseUrl as string,
      ctx.supabaseKey as string,
      ctx.encryptionSecret as string,
      providers,
      bypassCooldowns
    );
    for (const provider of providers) {
      keysByProvider[provider] = grouped[provider].map((k: VaultKey) => ({
        keyId: k.keyId,
        label: k.label,
        apiKey: k.apiKey,
        fromEnv: false,
      }));
    }
  }
  for (const provider of providers) {
    const envKeys: ResolvedKey[] = [];
    const seen = new Set<string>();
    const pushEnvKey = (raw: string, label: string) => {
      const value = raw.trim();
      if (!value || seen.has(value)) return;
      seen.add(value);
      envKeys.push({ keyId: null, label, apiKey: value, fromEnv: true });
    };
    const single = getKey(envKeyName(provider));
    if (single) pushEnvKey(single, "env");
    // Optional comma-separated pool, e.g. GEMINI_API_KEYS=key1,key2.
    const pool = getKey(`${envKeyName(provider)}S`);
    if (pool) {
      pool.split(",").forEach((value, index) => pushEnvKey(value, `env-${index + 1}`));
    }
    if (envKeys.length > 0) {
      keysByProvider[provider] = [...(keysByProvider[provider] ?? []), ...envKeys];
    }
  }
  return { keysByProvider, vaultConfigured };
}

/**
 * Bookkeeping must not sit on the critical path. The isolate stays alive
 * via waitUntil, so the write still lands, but the student gets the answer
 * the moment the provider responds instead of after two extra PostgREST
 * round trips.
 */
interface AttemptTelemetry {
  requestId?: string;
  latencyMs?: number;
  ttftMs?: number;
  streamed?: boolean;
  httpStatus?: number;
  attemptIndex?: number;
  usageSource?: string;
  errorKind?: string;
}

function totalTokensFrom(usageMeta?: GeminiUsageMeta): number {
  if (!usageMeta) return 0;
  const prompt = usageMeta.promptTokenCount ?? 0;
  const completion = usageMeta.candidatesTokenCount ?? 0;
  return Math.max(0, Math.round(usageMeta.totalTokenCount ?? prompt + completion));
}

function keySourceFor(key: ResolvedKey): "vault" | "env" {
  return key.keyId ? "vault" : "env";
}

function usageLogParams(
  key: ResolvedKey,
  providerName: string,
  status: "success" | "quota_error" | "error",
  detail: string,
  feature: string,
  model: string,
  usageMeta: GeminiUsageMeta | undefined,
  telemetry: AttemptTelemetry
): KeyUsageLogParams {
  return {
    keyId: key.keyId,
    feature,
    usageMeta,
    model,
    status,
    errorMessage: status === "success" ? undefined : detail.slice(0, 300),
    requestId: telemetry.requestId,
    attemptIndex: telemetry.attemptIndex,
    provider: providerName,
    keySource: keySourceFor(key),
    errorKind: status === "success" ? undefined : telemetry.errorKind,
    httpStatus: telemetry.httpStatus,
    latencyMs: telemetry.latencyMs,
    ttftMs: telemetry.ttftMs,
    streamed: telemetry.streamed,
    usageSource: telemetry.usageSource ?? (usageMeta ? "provider" : undefined),
  };
}

/**
 * Bookkeeping must not sit on the critical path. The isolate stays alive
 * via waitUntil, so the write still lands, but the student gets the answer
 * the moment the provider responds instead of after extra PostgREST round
 * trips. Provider-level health is handled once per provider by the runners,
 * never here (a single key failure must not double-count its provider).
 *
 * Env-fallback keys are logged too (key_id NULL, key_source 'env') so admin
 * telemetry no longer silently drops traffic that never touched the vault.
 */
function recordAttempt(
  ctx: RouterContext,
  providerName: string,
  key: ResolvedKey,
  kind: "success" | FailureKind,
  detail: string,
  feature: string,
  model: string,
  usageMeta?: GeminiUsageMeta,
  telemetry: AttemptTelemetry = {}
): void {
  const url = ctx.supabaseUrl;
  const sk = ctx.supabaseKey;
  if (!url || !sk) return;
  const status: "success" | "quota_error" | "error" =
    kind === "success" ? "success" : kind === "quota" ? "quota_error" : "error";
  const params = usageLogParams(
    key,
    providerName,
    status,
    detail,
    feature,
    model,
    usageMeta,
    { ...telemetry, errorKind: kind === "success" ? undefined : telemetry.errorKind ?? kind }
  );
  const keyId = key.keyId;
  if (kind === "success") {
    const tokens = totalTokensFrom(usageMeta);
    runInBackground(async () => {
      if (keyId) await recordKeySuccess(url, sk, keyId, tokens);
      await logKeyUsage(url, sk, params);
    });
    return;
  }
  runInBackground(async () => {
    if (keyId) {
      if (kind === "quota") await recordKeyQuotaFailure(url, sk, keyId, detail);
      else if (kind === "fatal") await recordKeyFatalFailure(url, sk, keyId, detail);
      else await recordKeyTransientFailure(url, sk, keyId, detail);
    }
    await logKeyUsage(url, sk, params);
  });
}

/** Log a terminal stream outcome without penalizing the key (e.g. client disconnected). */
function logAttemptOnly(
  ctx: RouterContext,
  providerName: string,
  key: ResolvedKey,
  status: "success" | "quota_error" | "error",
  detail: string,
  feature: string,
  model: string,
  usageMeta: GeminiUsageMeta | undefined,
  telemetry: AttemptTelemetry = {}
): void {
  const url = ctx.supabaseUrl;
  const sk = ctx.supabaseKey;
  if (!url || !sk) return;
  const params = usageLogParams(key, providerName, status, detail, feature, model, usageMeta, telemetry);
  runInBackground(() => logKeyUsage(url, sk, params));
}

// ============================================================
// Request builders
// ============================================================

const GEMINI_INLINE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  "application/pdf",
  "text/plain",
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/m4a",
  "audio/x-m4a",
  "audio/aac",
  "audio/flac",
];

function normalizedMimeType(mimeType: string): string {
  return (mimeType || "").split(";")[0].trim().toLowerCase();
}

function isGeminiInlineType(mimeType: string): boolean {
  const base = normalizedMimeType(mimeType);
  return GEMINI_INLINE_TYPES.some((t) => base.startsWith(t));
}

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
}

interface GeminiContent {
  role: string;
  parts: GeminiPart[];
}

interface GeminiBody {
  systemInstruction?: { parts: Array<{ text: string }> };
  contents: GeminiContent[];
  generationConfig: { temperature: number; maxOutputTokens: number; responseMimeType?: string };
}

function buildGeminiBody(systemPrompt: string, messages: RouterMessage[], opts: RouterOpts): GeminiBody {
  const contents: GeminiContent[] = messages
    .filter((m) => m.role !== "system")
    .map((m) => {
      const parts: GeminiPart[] = [];
      for (const attachment of messageAttachments(m)) {
        if (isGeminiInlineType(attachment.mimeType)) {
          parts.push({
            inlineData: { mimeType: normalizedMimeType(attachment.mimeType), data: attachment.base64 },
          });
        }
      }
      parts.push({ text: m.content || "" });
      return { role: m.role === "assistant" ? "model" : "user", parts };
    });
  const body: GeminiBody = {
    contents,
    generationConfig: {
      temperature: opts.temperature ?? 0.7,
      maxOutputTokens: opts.maxTokens ?? 2048,
    },
  };
  if (systemPrompt) body.systemInstruction = { parts: [{ text: systemPrompt }] };
  if (opts.json) body.generationConfig.responseMimeType = "application/json";
  return body;
}

interface OpenAIChatMessage {
  role: string;
  content: string;
}

function buildOpenAIMessages(systemPrompt: string, messages: RouterMessage[]): OpenAIChatMessage[] {
  const msgs: OpenAIChatMessage[] = [];
  if (systemPrompt) msgs.push({ role: "system", content: systemPrompt });
  for (const m of messages) {
    let content = m.content || "";
    const attachments = messageAttachments(m);
    if (attachments.length) {
      const prefixes = attachments.map((attachment) =>
        attachment.mimeType?.startsWith("image/")
          ? `[Image attached: ${attachment.name}]`
          : `[File attached: ${attachment.name}]`
      );
      const prefix = prefixes.join("\n");
      content = content ? `${prefix}\n${content}` : prefix;
    }
    msgs.push({ role: m.role, content });
  }
  return msgs;
}

interface OpenAIBody {
  model: string;
  messages: OpenAIChatMessage[];
  temperature: number;
  max_tokens: number;
  stream: boolean;
  /** Groq emits a final usage chunk when asked; keeps stream token counts accurate. */
  stream_options?: { include_usage: boolean };
  response_format?: { type: string };
  /** NVIDIA reasoning models accept this; ordinary chat models may reject it. */
  reasoning_effort?: string;
}

function buildOpenAIBody(provider: VaultProvider, systemPrompt: string, messages: RouterMessage[], opts: RouterOpts, stream: boolean): OpenAIBody {
  const body: OpenAIBody = {
    model: modelFor(provider, opts),
    messages: buildOpenAIMessages(systemPrompt, messages),
    temperature: opts.temperature ?? 0.7,
    max_tokens: opts.maxTokens ?? 2048,
    stream,
  };
  if (stream && provider === "groq") body.stream_options = { include_usage: true };
  // NVIDIA endpoints reject unknown request fields (additionalProperties: false).
  if (opts.json && provider !== "nvidia") body.response_format = { type: "json_object" };
  // Inkling always reasons and counts reasoning tokens against max_tokens;
  // lower effort keeps the whiteboard from starving its visible answer.
  if (provider === "nvidia" && opts.reasoningEffort && /inkling/i.test(body.model)) {
    body.reasoning_effort = opts.reasoningEffort;
  }
  return body;
}

// ============================================================
// Response parsing (typed, no `any`)
// ============================================================

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
  error?: { message?: string };
}

function parseGeminiText(data: GeminiResponse): string | null {
  const parts = data.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p.text || "").join("");
  return text || null;
}

function parseGeminiUsage(data: GeminiResponse): GeminiUsageMeta | undefined {
  const u = data.usageMetadata;
  if (!u) return undefined;
  return {
    promptTokenCount: u.promptTokenCount,
    candidatesTokenCount: u.candidatesTokenCount,
    totalTokenCount: u.totalTokenCount,
  };
}

interface OpenAIResponse {
  choices?: Array<{ message?: { content?: string }; delta?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  error?: { message?: string };
}

function parseOpenAIText(data: OpenAIResponse): string | null {
  return data.choices?.[0]?.message?.content || null;
}

function parseOpenAIUsage(data: OpenAIResponse): GeminiUsageMeta | undefined {
  const u = data.usage;
  if (!u) return undefined;
  if (
    u.prompt_tokens === undefined &&
    u.completion_tokens === undefined &&
    u.total_tokens === undefined
  ) {
    return undefined;
  }
  return {
    promptTokenCount: u.prompt_tokens,
    candidatesTokenCount: u.completion_tokens,
    totalTokenCount: u.total_tokens,
  };
}

interface ParsedSSELine {
  delta?: string;
  usage?: GeminiUsageMeta;
}

function parseSSELine(line: string): ParsedSSELine {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return {};
  const data = trimmed.slice(5).trim();
  if (!data || data === "[DONE]") return {};
  try {
    const parsed = JSON.parse(data) as OpenAIResponse & GeminiResponse;
    const delta = parsed.choices?.[0]?.delta?.content || parseGeminiText(parsed) || undefined;
    const usage = parseOpenAIUsage(parsed) ?? parseGeminiUsage(parsed);
    return { delta, usage };
  } catch {
    return {};
  }
}

// ============================================================
// Single-key attempts (text + stream)
// ============================================================

export interface KeyAttemptFailure {
  label: string;
  kind: FailureKind;
  status: number;
  detail: string;
  latencyMs?: number;
}

interface TextAttemptOk {
  ok: true;
  text: string;
  usageMeta?: GeminiUsageMeta;
  latencyMs: number;
}

interface TextAttemptFail {
  ok: false;
  failure: KeyAttemptFailure;
}

function withTimeoutSignal(
  timeoutMs: number,
  external?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    try {
      controller.abort(new DOMException("Request timed out", "TimeoutError"));
    } catch {
      controller.abort();
    }
  }, Math.max(1, timeoutMs));
  const onAbort = () => controller.abort(external?.reason);
  if (external) {
    if (external.aborted) controller.abort(external.reason);
    else external.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      external?.removeEventListener("abort", onAbort);
    },
  };
}

async function attemptText(
  provider: VaultProvider,
  key: ResolvedKey,
  systemPrompt: string,
  messages: RouterMessage[],
  opts: RouterOpts,
  deadline?: number,
  signal?: AbortSignal
): Promise<TextAttemptOk | TextAttemptFail> {
  const t0 = performance.now();
  const elapsed = () => Math.round(performance.now() - t0);
  const fail = (status: number, detail: string): TextAttemptFail => ({
    ok: false,
    failure: {
      label: key.label,
      kind: classifyError(status, detail),
      status,
      detail: signal?.aborted ? "aborted" : detail,
      latencyMs: elapsed(),
    },
  });
  // Clamp the per-attempt timeout to the remaining election deadline when one
  // is provided, so a late attempt can't overshoot the global cap by a full
  // 55s window. Without a deadline (e.g. validateKey), keep the old behaviour.
  const timeoutMs = deadline !== undefined
    ? Math.max(1, Math.min(textTimeoutFor(opts), deadline - Date.now()))
    : textTimeoutFor(opts);
  const { signal: combinedSignal, cleanup } = withTimeoutSignal(timeoutMs, signal);
  try {
    if (provider === "gemini") {
      const model = modelFor(provider, opts);
      const res = await fetch(
        `${GEMINI_BASE}/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key.apiKey },
          body: JSON.stringify(buildGeminiBody(systemPrompt, messages, opts)),
          signal: combinedSignal,
        }
      );
      if (!res.ok) {
        const err = await res.text().catch(() => "unknown");
        return fail(res.status, `${res.status}: ${err.slice(0, 200)}`);
      }
      const data = (await res.json()) as GeminiResponse;
      const text = parseGeminiText(data);
      if (!text) return fail(200, "empty candidates in Gemini response");
      return { ok: true, text, usageMeta: parseGeminiUsage(data), latencyMs: elapsed() };
    }
    const base = provider === "groq" ? GROQ_BASE : NVIDIA_BASE;
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key.apiKey}` },
      body: JSON.stringify(buildOpenAIBody(provider, systemPrompt, messages, opts, false)),
      signal: combinedSignal,
    });
    if (!res.ok) {
      const err = await res.text().catch(() => "unknown");
      return fail(res.status, `${res.status}: ${err.slice(0, 200)}`);
    }
    const data = (await res.json()) as OpenAIResponse;
    const text = parseOpenAIText(data);
    if (!text) return fail(200, "empty choices in provider response");
    return { ok: true, text, usageMeta: parseOpenAIUsage(data), latencyMs: elapsed() };
  } catch (err) {
    const detail = signal?.aborted ? "aborted" : `network: ${String(err).slice(0, 200)}`;
    return {
      ok: false,
      failure: {
        label: key.label,
        kind: "transient" as FailureKind,
        status: 0,
        detail,
        latencyMs: elapsed(),
      },
    };
  } finally {
    cleanup();
  }
}

interface StreamAttemptOk {
  ok: true;
  stream: ReadableStream<Uint8Array>;
}

function replayProviderStream(
  initialChunks: Uint8Array[],
  reader: ReadableStreamDefaultReader<Uint8Array>
): ReadableStream<Uint8Array> {
  let initialIndex = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (initialIndex < initialChunks.length) {
        controller.enqueue(initialChunks[initialIndex]);
        initialIndex += 1;
        return;
      }
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        if (value) controller.enqueue(value);
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel(reason) {
      try {
        await reader.cancel(reason);
      } catch {
        // Already closed.
      }
    },
  });
}

async function readFirstProviderContent(
  body: ReadableStream<Uint8Array>
): Promise<
  | { ok: true; chunks: Uint8Array[]; reader: ReadableStreamDefaultReader<Uint8Array> }
  | { ok: false; status: number; detail: string }
> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const chunks: Uint8Array[] = [];
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        if (value?.byteLength) chunks.push(value);
        return { ok: false, status: 502, detail: "stream ended before meaningful content" };
      }
      if (value?.byteLength) chunks.push(value);
      if (value) {
        buffer += decoder.decode(value, { stream: true });
        let newline = buffer.indexOf("\n");
        while (newline >= 0) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          const { delta } = parseSSELine(line);
          if (delta && delta.trim()) {
            return { ok: true, chunks, reader };
          }
          newline = buffer.indexOf("\n");
        }
      }
    }
  } catch (error) {
    try {
      await reader.cancel(error);
    } catch {
      // Already closed/errored.
    }
    throw error;
  }
}

async function attemptStream(
  provider: VaultProvider,
  key: ResolvedKey,
  systemPrompt: string,
  messages: RouterMessage[],
  opts: RouterOpts,
  signal: AbortSignal,
  deadline: number
): Promise<StreamAttemptOk | TextAttemptFail> {
  const fail = (status: number, detail: string): TextAttemptFail => ({
    ok: false,
    failure: { label: key.label, kind: classifyError(status, detail), status, detail },
  });
  // Bound how long we wait for response HEADERS. routerStream is awaited
  // before a single byte reaches the client, so a provider that accepts the
  // connection and then goes silent would otherwise hang the chat forever.
  // The timer is disarmed the moment headers arrive so that long-running
  // streams are never cut off mid-answer.
  const attemptAc = new AbortController();
  const relayAbort = () => attemptAc.abort();
  if (signal.aborted) attemptAc.abort();
  else signal.addEventListener("abort", relayAbort, { once: true });
  let headerTimer: ReturnType<typeof setTimeout> | undefined;
  const disarm = () => {
    if (headerTimer !== undefined) clearTimeout(headerTimer);
    headerTimer = undefined;
    signal.removeEventListener("abort", relayAbort);
  };
  // Clamp the per-key window to the remaining election deadline so a late
  // attempt can't overshoot the global cap by a full timeout.
  headerTimer = setTimeout(
    () => attemptAc.abort(),
    Math.max(1, Math.min(headersTimeoutFor(opts), deadline - Date.now()))
  );
  try {
    let res: Response;
    if (provider === "gemini") {
      const model = modelFor(provider, opts);
      res = await fetch(
        `${GEMINI_BASE}/models/${model}:streamGenerateContent?alt=sse`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key.apiKey },
          body: JSON.stringify(buildGeminiBody(systemPrompt, messages, opts)),
          signal: attemptAc.signal,
        }
      );
    } else {
      const base = provider === "groq" ? GROQ_BASE : NVIDIA_BASE;
      res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key.apiKey}` },
        body: JSON.stringify(buildOpenAIBody(provider, systemPrompt, messages, opts, true)),
        signal: attemptAc.signal,
      });
    }
    if (!res.ok || !res.body) {
      disarm();
      const err = await res.text().catch(() => "unknown");
      return fail(res.status, `${res.status}: ${err.slice(0, 200)}`);
    }
    if (opts.contentFirstHedge !== true) {
      disarm();
      return { ok: true, stream: res.body };
    }
    // Keep the header/content watchdog armed until at least one meaningful
    // delta arrives. A provider that returns 200 headers quickly but stalls
    // before content must never win the race over a healthy lane.
    const first = await readFirstProviderContent(res.body);
    disarm();
    if (!first.ok) return fail(first.status, first.detail);
    return { ok: true, stream: replayProviderStream(first.chunks, first.reader) };
  } catch (err) {
    disarm();
    const detail = signal.aborted ? "aborted" : String(err).slice(0, 200);
    return { ok: false, failure: { label: key.label, kind: "transient", status: 0, detail } };
  }
}

// ============================================================
// Provider runners — iterate ALL keys of a provider.
// Throws ProviderFailure carrying every key's reason.
// ============================================================

export class ProviderFailure extends Error {
  provider: string;
  keyFailures: KeyAttemptFailure[];
  constructor(provider: string, keyFailures: KeyAttemptFailure[]) {
    super(`${provider}: ${keyFailures.map((k) => `[${k.label}] ${k.detail}`).join("; ") || "no keys"}`);
    this.provider = provider;
    this.keyFailures = keyFailures;
  }
}

const PROVIDER_ORDER: VaultProvider[] = ["gemini", "groq", "nvidia"];

export interface ProviderSuccess {
  text: string;
  provider: string;
  keyLabel: string;
  latency: number;
}

async function runProviderText(
  ctx: RouterContext,
  provider: VaultProvider,
  systemPrompt: string,
  messages: RouterMessage[],
  opts: RouterOpts,
  feature: string,
  deadline: number,
  signal?: AbortSignal,
  requestId?: string
): Promise<ProviderSuccess> {
  const t0 = performance.now();
  const label = providerLabel(provider);
  const abortedFailure = () =>
    new ProviderFailure(label, [{ label: "-", kind: "transient", status: 0, detail: "aborted" }]);
  if (signal?.aborted) throw abortedFailure();
  if (!opts.bypassBackoff && !shouldTryProvider(label)) {
    throw new ProviderFailure(label, [{ label: "-", kind: "transient", status: 0, detail: "provider in backoff" }]);
  }
  if (Date.now() >= deadline) {
    throw new ProviderFailure(label, [{
      label: "-",
      kind: "transient",
      status: 0,
      detail: `election deadline (${electionDeadlineFor(opts)}ms) reached`,
    }]);
  }
  const { keys, vaultConfigured } = await resolveKeys(ctx, provider, opts.bypassBackoff === true);
  if (signal?.aborted) throw abortedFailure();
  if (keys.length === 0) {
    throw new ProviderFailure(label, [{
      label: "-",
      kind: "fatal",
      status: 0,
      detail: vaultConfigured
        ? "no usable keys in vault (all exhausted, disabled, or cooling down)"
        : `key vault not configured and ${envKeyName(provider)} not set`,
    }]);
  }
  const model = modelFor(provider, opts);
  const keyFailures: KeyAttemptFailure[] = [];
  let attemptIndex = 0;
  for (const key of keys) {
    if (signal?.aborted) break;
    if (Date.now() >= deadline) {
      keyFailures.push({
        label: key.label,
        kind: "transient",
        status: 0,
        detail: `election deadline (${electionDeadlineFor(opts)}ms) reached`,
      });
      break;
    }
    let retryCount = 0;
    if (key.keyId && ctx.supabaseUrl && ctx.supabaseKey) {
      markKeyUsed(ctx.supabaseUrl, ctx.supabaseKey, key.keyId);
    }
    attemptIndex += 1;
    let attempt = await attemptText(provider, key, systemPrompt, messages, opts, deadline, signal);
    while (!attempt.ok && !signal?.aborted) {
      const delay = transientRetryDelayMs(attempt.failure, retryCount, deadline);
      if (delay === null) break;
      retryCount += 1;
      if (delay > 0) await sleep(delay, signal);
      if (signal?.aborted || Date.now() >= deadline) break;
      attemptIndex += 1;
      attempt = await attemptText(provider, key, systemPrompt, messages, opts, deadline, signal);
    }
    if (attempt.ok) {
      if (signal?.aborted) throw abortedFailure();
      const ms = Math.round(performance.now() - t0);
      recordSuccess(label, ms);
      recordAttempt(ctx, label, key, "success", "", feature, model, attempt.usageMeta, {
        requestId,
        latencyMs: attempt.latencyMs,
        httpStatus: 200,
        attemptIndex,
        usageSource: attempt.usageMeta ? "provider" : "unknown",
      });
      return { text: attempt.text, provider: label, keyLabel: key.label, latency: ms };
    }
    if (signal?.aborted) break;
    keyFailures.push(attempt.failure);
    recordAttempt(ctx, label, key, attempt.failure.kind, attempt.failure.detail, feature, model, undefined, {
      requestId,
      latencyMs: attempt.failure.latencyMs,
      httpStatus: attempt.failure.status,
      attemptIndex,
      usageSource: "unknown",
    });
  }
  if (signal?.aborted) throw abortedFailure();
  const ms = Math.round(performance.now() - t0);
  recordError(label, keyFailures.map((k) => k.detail).join("; ").slice(0, 200), ms);
  throw new ProviderFailure(label, keyFailures);
}

export interface StreamSuccess {
  stream: ReadableStream<Uint8Array>;
  provider: string;
  keyLabel: string;
  key: ResolvedKey;
  ctx: RouterContext;
  feature: string;
  model: string;
  requestId: string;
  startedAt: number;
  attemptIndex: number;
  idleTimeoutMs?: number;
}

// ============================================================
// Public non-streaming API — race providers, first text wins.
// ============================================================

const responseCache = new TtlCache<ProviderSuccess>({
  ttlMs: Math.max(1, RESPONSE_CACHE_TTL_MS),
  maxEntries: 150,
});

async function responseCacheKey(
  systemPrompt: string,
  messages: RouterMessage[],
  opts: RouterOpts,
): Promise<string> {
  return hashCacheKey({
    v: 3,
    task: routerTaskFor(opts),
    model: opts.model ?? null,
    geminiModel: modelFor("gemini", opts),
    groqModel: modelFor("groq", opts),
    nvidiaModel: modelFor("nvidia", opts),
    temperature: opts.temperature ?? 0.7,
    maxTokens: opts.maxTokens ?? 2048,
    reasoningEffort: opts.reasoningEffort ?? null,
    json: Boolean(opts.json),
    systemPrompt,
    messages: messages.map((m) => ({
      role: m.role,
      content: m.content ?? "",
      attachments: messageAttachments(m).map((a) => ({ mimeType: a.mimeType, name: a.name })),
    })),
  });
}

export async function routerText(
  systemPrompt: string,
  messages: RouterMessage[],
  opts: RouterOpts = {},
  ctx: RouterContext = loadRouterContext()
): Promise<ProviderSuccess> {
  opts = withTaskDefaults(opts);
  // Identical text prompts within the TTL skip the provider entirely — this is
  // the single biggest quota saver for classroom-style repeated questions.
  const cacheable =
    RESPONSE_CACHE_TTL_MS > 0 &&
    opts.cache !== false &&
    !hasAttachment(messages) &&
    !hasImageAttachment(messages);
  const cacheKey = cacheable ? await responseCacheKey(systemPrompt, messages, opts) : null;
  if (cacheKey) {
    const hit = responseCache.get(cacheKey);
    if (hit) {
      console.log(`[Router] cache hit for ${hit.provider} (${hit.keyLabel})`);
      return { ...hit, latency: 0 };
    }
  }
  const result = await routerTextUncached(systemPrompt, messages, opts, ctx);
  if (cacheKey) responseCache.set(cacheKey, result);
  return result;
}

/**
 * True first-success race across providers: every provider starts immediately
 * and the first one to produce text wins; the others are aborted so their
 * in-flight fetches/retries stop and cannot record false key failures.
 */
async function raceProviderText(
  ctx: RouterContext,
  providers: VaultProvider[],
  systemPrompt: string,
  messages: RouterMessage[],
  opts: RouterOpts,
  feature: string,
  deadline: number,
  requestId: string
): Promise<ProviderSuccess> {
  if (providers.length === 0) throw new Error("All AI providers failed (no providers configured)");
  return new Promise<ProviderSuccess>((resolve, reject) => {
    const controllers = new Map<VaultProvider, AbortController>();
    const failures: string[] = [];
    let remaining = providers.length;
    let settled = false;
    for (const provider of providers) {
      const ac = new AbortController();
      controllers.set(provider, ac);
      runProviderText(ctx, provider, systemPrompt, messages, opts, feature, deadline, ac.signal, requestId)
        .then((result) => {
          if (settled) return;
          settled = true;
          for (const [otherProvider, other] of controllers) {
            if (otherProvider !== provider) other.abort();
          }
          console.log(`[Router] ${result.provider} responded in ${result.latency}ms`);
          resolve(result);
        })
        .catch((err) => {
          remaining -= 1;
          if (settled) return;
          failures.push(err instanceof ProviderFailure ? err.message : String(err));
          if (remaining <= 0) {
            settled = true;
            reject(new Error(`All AI providers failed (${failures.join(" | ")})`));
          }
        });
    }
  });
}

async function routerTextUncached(
  systemPrompt: string,
  messages: RouterMessage[],
  opts: RouterOpts = {},
  ctx: RouterContext = loadRouterContext()
): Promise<ProviderSuccess> {
  const deadline = Date.now() + electionDeadlineFor(opts);
  const feature = opts.feature || "ai-router";
  const requestId = crypto.randomUUID();
  // Images and audio require Gemini inline support. Never strip them and
  // silently obtain a text-only answer. Preserve the PDF/file fallback.
  if (hasGeminiOnlyAttachment(messages)) {
    try {
      return await runProviderText(ctx, "gemini", systemPrompt, messages, opts, feature, deadline, undefined, requestId);
    } catch (err) {
      const detail = err instanceof ProviderFailure ? err.message : String(err);
      const audio = hasAudioAttachment(messages);
      throw new Error(
        audio
          ? `Audio transcription unavailable: Gemini could not process the attached audio clip. No text-only fallback was used. (${detail})`
          : `Image analysis unavailable: Gemini Vision could not process the attached image. No text-only fallback was used. (${detail})`,
      );
    }
  }
  if (hasAttachment(messages)) {
    return geminiFirstScope(ctx, systemPrompt, messages, opts, deadline, feature, requestId);
  }
  const route = resolveTaskRoute(opts.task);
  const providers = [...route.providerOrder];
  if (route.strategy === "priority") {
    const failures: string[] = [];
    for (let index = 0; index < providers.length; index += 1) {
      const provider = providers[index];
      const now = Date.now();
      if (now >= deadline) {
        failures.push(`${providerLabel(provider)}: election deadline reached`);
        break;
      }
      // Give each provider a fair slice of the remaining election budget so a
      // hanging primary can never consume the whole window before failover.
      const remaining = deadline - now;
      const providersLeft = providers.length - index;
      const sliceMs = providersLeft <= 1
        ? remaining
        : Math.max(1_000, Math.floor(remaining / providersLeft));
      const providerDeadline = Math.min(deadline, now + sliceMs);
      try {
        return await runProviderText(
          ctx,
          provider,
          systemPrompt,
          messages,
          opts,
          feature,
          providerDeadline,
          undefined,
          requestId
        );
      } catch (err) {
        failures.push(err instanceof ProviderFailure ? err.message : String(err));
      }
    }
    throw new Error(`All AI providers failed (${failures.join(" | ") || "no providers configured"})`);
  }
  return raceProviderText(ctx, providers, systemPrompt, messages, opts, feature, deadline, requestId);
}


async function geminiFirstScope(
  ctx: RouterContext,
  systemPrompt: string,
  messages: RouterMessage[],
  opts: RouterOpts,
  deadline: number,
  feature: string,
  requestId: string
): Promise<ProviderSuccess> {
  try {
    return await runProviderText(ctx, "gemini", systemPrompt, messages, opts, feature, deadline, undefined, requestId);
  } catch (err) {
    if (!canUseTextFallback(messages)) {
      const detail = err instanceof ProviderFailure ? err.message : String(err);
      const kind = hasAudioAttachment(messages) ? "Audio transcription" : "Image analysis";
      const noun = hasAudioAttachment(messages) ? "audio clip" : "image";
      throw new Error(
        `${kind} unavailable: Gemini could not process the attached ${noun}. No text-only fallback was used. (${detail})`,
      );
    }
    console.warn("[Router] Gemini failed for non-image attachment request, falling back to text-only providers");
    const textOnly = stripAttachments(messages);
    try {
      return await raceProviderText(
        ctx,
        ["groq", "nvidia"],
        systemPrompt,
        textOnly,
        opts,
        feature,
        deadline,
        requestId
      );
    } catch (fallbackErr) {
      throw new Error(
        `All AI providers failed for attachment request (Gemini: ${
          err instanceof ProviderFailure ? err.message : String(err)
        } | ${fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)})`
      );
    }
  }
}

export async function routerJSON(
  systemPrompt: string,
  messages: RouterMessage[],
  opts: RouterOpts = {},
  ctx: RouterContext = loadRouterContext()
): Promise<unknown> {
  const { text } = await routerText(systemPrompt, messages, { ...opts, json: true }, ctx);
  return JSON.parse(text) as unknown;
}

// ============================================================
// Streaming transport helpers
// ============================================================

function hasAttachment(messages: RouterMessage[]): boolean {
  return messages.some((m) => messageAttachments(m).length > 0);
}

function hasImageAttachment(messages: RouterMessage[]): boolean {
  return messages.some((m) =>
    messageAttachments(m).some((attachment) => attachment.mimeType.toLowerCase().startsWith("image/"))
  );
}

function hasAudioAttachment(messages: RouterMessage[]): boolean {
  return messages.some((m) =>
    messageAttachments(m).some((attachment) => attachment.mimeType.toLowerCase().startsWith("audio/"))
  );
}

function hasGeminiOnlyAttachment(messages: RouterMessage[]): boolean {
  return hasImageAttachment(messages) || hasAudioAttachment(messages);
}

/** Images and audio must never be stripped and sent to a text-only provider. */
export function canUseTextFallback(messages: RouterMessage[]): boolean {
  return !hasGeminiOnlyAttachment(messages);
}

function stripAttachments(messages: RouterMessage[]): RouterMessage[] {
  return messages.map((m) => {
    const { attachment: _attachment, attachments: _attachments, ...rest } = m;
    return rest;
  });
}

/** Exported for regression tests: an attachment is initially routed to Gemini. */
export function providerOrderForMessages(messages: RouterMessage[]): VaultProvider[] {
  return hasAttachment(messages) ? ["gemini"] : PROVIDER_ORDER;
}

function sseError(message: string): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify({ error: message })}\n\n`);
}

function sseDone(): Uint8Array {
  return encoder.encode("data: [DONE]\n\n");
}

function sseChoices(content: string): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
}

async function readWithIdleTimeout<T>(
  reader: ReadableStreamDefaultReader<T>,
  ms: number
): Promise<ReadableStreamReadResult<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const readPromise = reader.read();
  // Guard against a late rejection of the abandoned read after we time out
  // (an unhandled rejection can kill the edge-function isolate).
  readPromise.catch(() => {});
  try {
    return await Promise.race([
      readPromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`stream stalled (no data for ${ms}ms)`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function pipeProviderStream(
  entry: StreamSuccess,
  controller: ReadableStreamDefaultController<Uint8Array>,
  reader: ReadableStreamDefaultReader<Uint8Array>,
  isCancelled: () => boolean
): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";
  let ttftMs: number | null = null;
  let usageMeta: GeminiUsageMeta | undefined;
  let usageSource: string | undefined;
  const startedAt = entry.startedAt || performance.now();
  const elapsed = () => Math.round(performance.now() - startedAt);
  const telemetry = (): AttemptTelemetry => ({
    requestId: entry.requestId,
    latencyMs: elapsed(),
    ttftMs: ttftMs ?? undefined,
    streamed: true,
    httpStatus: 200,
    attemptIndex: entry.attemptIndex,
    usageSource: usageSource ?? (usageMeta ? "provider_stream" : "unknown"),
  });
  const logCancelled = () => {
    logAttemptOnly(
      entry.ctx,
      entry.provider,
      entry.key,
      "error",
      "client disconnected before stream completed",
      entry.feature,
      entry.model,
      usageMeta,
      { ...telemetry(), errorKind: "aborted" }
    );
  };
  const consumeLine = (line: string): string | undefined => {
    const { delta, usage } = parseSSELine(line);
    if (usage) {
      usageMeta = usage;
      usageSource = "provider_stream";
    }
    return delta;
  };
  try {
    while (true) {
      const { done, value } = await readWithIdleTimeout(reader, entry.idleTimeoutMs ?? STREAM_IDLE_TIMEOUT_MS);
      if (isCancelled()) {
        logCancelled();
        return;
      }
      if (done) break;
      if (ttftMs === null) ttftMs = elapsed();
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        const delta = consumeLine(line);
        if (delta) controller.enqueue(sseChoices(delta));
      }
    }
    if (isCancelled()) {
      logCancelled();
      return;
    }
    if (buffer.trim()) {
      for (const line of buffer.split("\n")) {
        const delta = consumeLine(line);
        if (delta) controller.enqueue(sseChoices(delta));
      }
    }
    controller.enqueue(sseDone());
    controller.close();
    // Usage/outcome is recorded only after the stream finishes, with real
    // token counts, latency, TTFT and streaming flag.
    recordAttempt(
      entry.ctx,
      entry.provider,
      entry.key,
      "success",
      "",
      entry.feature,
      entry.model,
      usageMeta,
      telemetry()
    );
  } catch (err) {
    try {
      await reader.cancel();
    } catch {
      // already closed — nothing to do
    }
    if (isCancelled()) {
      logCancelled();
      return;
    }
    const detail = `stream failed: ${String(err).slice(0, 200)}`;
    recordAttempt(
      entry.ctx,
      entry.provider,
      entry.key,
      "transient",
      detail,
      entry.feature,
      entry.model,
      usageMeta,
      { ...telemetry(), errorKind: "stream_error" }
    );
    recordError(entry.provider, detail, elapsed());
    try {
      controller.enqueue(sseError(`Stream failed (${entry.provider}): ${err}`));
      controller.enqueue(sseDone());
      controller.close();
    } catch {
      // Client already went away.
    }
  }
}

// ============================================================
// Public streaming API — hedged lanes across providers AND keys.
//
// The old loop tried Gemini keys serially, then Groq, then NVIDIA. A slow
// free-tier Gemini key could burn 20s before the user saw a single token.
// OpenRouter-style hedging launches the next best lane every
// (500ms by default, or a task route override) and keeps at most three in
// flight; the first lane
// to return response headers wins and the rest are aborted. Failures advance
// the queue immediately, so a dead key never blocks a healthy one.
// ============================================================

const encoder = new TextEncoder();
/** Cap concurrent provider calls so a large pool cannot fan out unbounded. */
const MAX_CONCURRENT_STREAM_ATTEMPTS = 3;

export interface StreamLane {
  provider: VaultProvider;
  providerLabel: string;
  key: ResolvedKey;
}

/**
 * Round-robin keys across providers: gemini#1, groq#1, nvidia#1, gemini#2…
 * This gives every provider an early shot while still exhausting each pool.
 */
export function interleaveStreamLanes(
  keysByProvider: Partial<Record<VaultProvider, ResolvedKey[]>>,
  order: VaultProvider[]
): StreamLane[] {
  const lanes: StreamLane[] = [];
  const longest = order.reduce(
    (max, provider) => Math.max(max, keysByProvider[provider]?.length ?? 0),
    0
  );
  for (let index = 0; index < longest; index += 1) {
    for (const provider of order) {
      const key = keysByProvider[provider]?.[index];
      if (key) lanes.push({ provider, providerLabel: providerLabel(provider), key });
    }
  }
  return lanes;
}

async function hedgeStream(
  ctx: RouterContext,
  lanes: StreamLane[],
  systemPrompt: string,
  messages: RouterMessage[],
  opts: RouterOpts,
  feature: string,
  deadline: number,
  requestId: string
): Promise<StreamSuccess> {
  const keyFailures: KeyAttemptFailure[] = [];
  if (lanes.length === 0) throw new ProviderFailure("stream", keyFailures);

  return new Promise<StreamSuccess>((resolve, reject) => {
    let nextIndex = 0;
    let active = 0;
    let ramp = 1;
    let settled = false;
    const controllers = new Set<AbortController>();
    let staggerTimer: ReturnType<typeof setInterval> | undefined;

    const cleanup = () => {
      if (staggerTimer !== undefined) clearInterval(staggerTimer);
      staggerTimer = undefined;
    };

    const failIfDone = () => {
      if (settled || active > 0 || nextIndex < lanes.length) return;
      settled = true;
      cleanup();
      reject(new ProviderFailure("stream", keyFailures));
    };

    const launch = (limit: number) => {
      if (settled) return;

      while (
        active < limit &&
        active < MAX_CONCURRENT_STREAM_ATTEMPTS &&
        nextIndex < lanes.length &&
        Date.now() < deadline
      ) {
        const lane = lanes[nextIndex];
        nextIndex += 1;

        if (!opts.bypassBackoff && !shouldTryProvider(lane.providerLabel)) {
          keyFailures.push({
            label: `[${lane.providerLabel}] ${lane.key.label}`,
            kind: "transient",
            status: 0,
            detail: "provider in backoff",
          });
          continue;
        }

        active += 1;
        const ac = new AbortController();
        controllers.add(ac);
        const startedAt = performance.now();
        if (lane.key.keyId && ctx.supabaseUrl && ctx.supabaseKey) {
          markKeyUsed(ctx.supabaseUrl, ctx.supabaseKey, lane.key.keyId);
        }

        let attemptIndex = 1;
        void (async () => {
          let attempt = await attemptStream(
            lane.provider,
            lane.key,
            systemPrompt,
            messages,
            opts,
            ac.signal,
            deadline
          );
          // Keep the documented "one quick retry" for transient 5xx/network
          // blips. Hedging other lanes continues in parallel, so a solo-key
          // pool is not left with a single attempt.
          if (!attempt.ok) {
            const delay = transientRetryDelayMs(attempt.failure, 0, deadline);
            if (delay !== null) {
              if (delay > 0) await sleep(delay, ac.signal);
              if (!ac.signal.aborted) {
                attemptIndex += 1;
                attempt = await attemptStream(
                  lane.provider,
                  lane.key,
                  systemPrompt,
                  messages,
                  opts,
                  ac.signal,
                  deadline
                );
              }
            }
          }
          return { attempt, attemptIndex };
        })()
          .then(({ attempt, attemptIndex }) => {
            active -= 1;
            controllers.delete(ac);
            if (settled) {
              // Another lane won while this one already had response headers.
              // Cancel its body so the losing provider stops generating (and
              // the connection is released) instead of being silently dropped.
              if (attempt.ok) {
                try {
                  void attempt.stream.cancel().catch(() => undefined);
                } catch {
                  // Stream already locked/closed.
                }
              }
              return;
            }
            const laneMs = Math.round(performance.now() - startedAt);
            const laneModel = modelFor(lane.provider, opts);

            if (attempt.ok) {
              settled = true;
              cleanup();
              for (const other of controllers) other.abort();
              controllers.clear();
              console.log(`[Router] stream lane ${lane.providerLabel} responded in ${laneMs}ms (${lane.key.label})`);
              recordSuccess(lane.providerLabel, laneMs);
              // Key/usage bookkeeping is deferred until the SSE pipe finishes
              // so the log row has real tokens, latency, TTFT and outcome.
              resolve({
                stream: attempt.stream,
                provider: lane.providerLabel,
                keyLabel: lane.key.label,
                key: lane.key,
                ctx,
                feature,
                model: laneModel,
                requestId,
                startedAt,
                attemptIndex,
                idleTimeoutMs: streamIdleTimeoutFor(opts),
              });
              return;
            }

            // A lane aborted because another lane won is not a key failure.
            if (!ac.signal.aborted) {
              keyFailures.push(attempt.failure);
              recordError(lane.providerLabel, attempt.failure.detail, laneMs);
              recordAttempt(
                ctx,
                lane.providerLabel,
                lane.key,
                attempt.failure.kind,
                attempt.failure.detail,
                feature,
                laneModel,
                undefined,
                {
                  requestId,
                  latencyMs: laneMs,
                  httpStatus: attempt.failure.status,
                  attemptIndex,
                  usageSource: "unknown",
                }
              );
            }
            launch(ramp);
            failIfDone();
          })
          .catch((err) => {
            active -= 1;
            controllers.delete(ac);
            if (settled) return;
            const detail = String(err).slice(0, 200);
            keyFailures.push({
              label: `[${lane.providerLabel}] ${lane.key.label}`,
              kind: "transient",
              status: 0,
              detail,
            });
            if (!ac.signal.aborted) {
              recordAttempt(
                ctx,
                lane.providerLabel,
                lane.key,
                "transient",
                detail,
                feature,
                modelFor(lane.provider, opts),
                undefined,
                {
                  requestId,
                  latencyMs: Math.round(performance.now() - startedAt),
                  httpStatus: 0,
                  attemptIndex,
                  usageSource: "unknown",
                }
              );
            }
            launch(ramp);
            failIfDone();
          });
      }

      if (nextIndex < lanes.length && Date.now() >= deadline) {
        while (nextIndex < lanes.length) {
          const lane = lanes[nextIndex];
          nextIndex += 1;
          keyFailures.push({
            label: `[${lane.providerLabel}] ${lane.key.label}`,
            kind: "transient",
            status: 0,
            detail: `election deadline (${electionDeadlineFor(opts)}ms) reached`,
          });
        }
      }
      failIfDone();
    };

    staggerTimer = setInterval(() => {
      ramp = Math.min(MAX_CONCURRENT_STREAM_ATTEMPTS, ramp + 1);
      launch(ramp);
    }, hedgeStaggerFor(opts));
    launch(ramp);
  });
}

export async function routerStream(
  systemPrompt: string,
  messages: RouterMessage[],
  opts: RouterOpts = {},
  ctx: RouterContext = loadRouterContext(),
  strict = false
): Promise<ReadableStream<Uint8Array>> {
  opts = withTaskDefaults(opts);
  const route = resolveTaskRoute(opts.task);
  const providers = hasAttachment(messages)
    ? providerOrderForMessages(messages)
    : [...route.providerOrder];
  const deadline = Date.now() + electionDeadlineFor(opts);
  const feature = opts.feature || "ai-router-stream";
  const requestId = crypto.randomUUID();
  const failures: string[] = [];

  // Resolve every provider once, including the text-only fallbacks for
  // attachment requests, so a Gemini failure doesn't trigger a second vault
  // round-trip before streaming can start.
  const resolveProviders: VaultProvider[] =
    hasAttachment(messages) && canUseTextFallback(messages)
      ? ["gemini", "groq", "nvidia"]
      : providers;
  const { keysByProvider, vaultConfigured } = await resolveKeysForProviders(
    ctx,
    resolveProviders,
    opts.bypassBackoff === true
  );
  for (const provider of providers) {
    if ((keysByProvider[provider]?.length ?? 0) > 0) continue;
    failures.push(`${providerLabel(provider)}: ${
      vaultConfigured
        ? "no usable keys in vault (all exhausted, disabled, or cooling down)"
        : `key vault not configured and ${envKeyName(provider)} not set`
    }`);
  }

  const makeStream = (entry: StreamSuccess): ReadableStream<Uint8Array> => {
    const reader = entry.stream.getReader();
    let cancelled = false;
    return new ReadableStream<Uint8Array>({
      async start(controller) {
        await pipeProviderStream(entry, controller, reader, () => cancelled);
      },
      async cancel(reason) {
        cancelled = true;
        try {
          await reader.cancel(reason);
        } catch {
          // Already closed.
        }
      },
    });
  };

  const lanes = interleaveStreamLanes(keysByProvider, providers);
  if (lanes.length > 0) {
    try {
      const entry = await hedgeStream(
        ctx,
        lanes,
        systemPrompt,
        messages,
        opts,
        feature,
        deadline,
        requestId
      );
      return makeStream(entry);
    } catch (err) {
      failures.push(err instanceof ProviderFailure ? err.message : String(err));
    }
  }

  if (hasAttachment(messages) && canUseTextFallback(messages)) {
    // Preserve the existing fallback for non-image documents only.
    const textOnly = stripAttachments(messages);
    const fallbackProviders: VaultProvider[] = ["groq", "nvidia"];
    const fallbackLanes = interleaveStreamLanes(keysByProvider, fallbackProviders);
    if (fallbackLanes.length > 0) {
      try {
        const entry = await hedgeStream(
          ctx,
          fallbackLanes,
          systemPrompt,
          textOnly,
          opts,
          feature,
          deadline,
          requestId
        );
        return makeStream(entry);
      } catch (err) {
        failures.push(err instanceof ProviderFailure ? err.message : String(err));
      }
    } else {
      failures.push("Groq/NVIDIA: no usable text-only keys for the attachment fallback");
    }
  }

  const detail = hasAudioAttachment(messages)
    ? `Audio transcription unavailable: Gemini could not process the attached audio clip. No text-only fallback was used. (${failures.join(" | ") || "Gemini was unavailable"})`
    : hasImageAttachment(messages)
      ? `Image analysis unavailable: Gemini Vision could not process the attached image. No text-only fallback was used. (${failures.join(" | ") || "Gemini was unavailable"})`
      : `All AI providers unavailable for streaming (${failures.join(" | ") || "no providers attempted"})`;
  console.error(`[Router] ${detail}`);
  // strict callers (e.g. chat-proxy's non-streaming fallback) want the failure
  // as an exception so they can try an alternative before formatting SSE.
  if (strict) throw new Error(detail);
  // Every non-strict stream goes straight to a student. Keep provider names,
  // quota details and retry reasons in the log above; send only calm copy.
  const userMessage = hasAudioAttachment(messages)
    ? "I couldn't listen to that recording. Try recording again or type your message."
    : hasImageAttachment(messages)
      ? "I couldn't read that image. Try a clearer photo or type the question."
      : "The tutor is taking a short breather. Please try again in a moment.";
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(sseError(userMessage));
      controller.enqueue(sseDone());
      controller.close();
    },
  });
}

// ============================================================
// Key validation (used by admin "test key") — tiny live call.
// ============================================================

export interface KeyValidation {
  ok: boolean;
  provider: string;
  model: string;
  latencyMs: number;
  error?: string;
}

export async function validateKey(
  provider: VaultProvider,
  apiKey: string,
  model?: string
): Promise<KeyValidation> {
  const t0 = performance.now();
  // Reasoning-capable NVIDIA models can spend dozens of tokens thinking before
  // emitting a tiny answer, so a 16-token smoke test can return an empty choice.
  const opts: RouterOpts = model
    ? { model, nvidiaModel: provider === "nvidia" ? model : undefined, maxTokens: 512 }
    : { maxTokens: 512 };
  const resolved: ResolvedKey = { keyId: null, label: "test", apiKey, fromEnv: true };
  const attempt = await attemptText(
    provider,
    resolved,
    "Reply with: ok",
    [{ role: "user", content: "Reply with: ok" }],
    opts,
    Date.now() + 15_000
  );
  const ms = Math.round(performance.now() - t0);
  if (attempt.ok) {
    return { ok: true, provider: providerLabel(provider), model: modelFor(provider, opts), latencyMs: ms };
  }
  return {
    ok: false,
    provider: providerLabel(provider),
    model: modelFor(provider, opts),
    latencyMs: ms,
    error: `[${attempt.failure.kind}] ${attempt.failure.detail}`,
  };
}
