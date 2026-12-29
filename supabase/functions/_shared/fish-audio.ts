/**
 * Fish Audio text-to-speech.
 *
 * Keys live in the encrypted admin vault; this module never logs them and is
 * only ever called from a trusted Edge Function. The default voice is a Fish
 * voice-library model, and FISH_REFERENCE_ID can swap it without a rebuild.
 */

export const FISH_API_BASE = "https://api.fish.audio";
export const FISH_TTS_URL = `${FISH_API_BASE}/v1/tts`;
export const FISH_SELF_URL = `${FISH_API_BASE}/apikey/self`;
export const FISH_DEFAULT_MODEL = "s3-pro-free";
export const FISH_DEFAULT_REFERENCE_ID = "933563129e564b19a115bedd57b7406a";

/** Models documented for POST /v1/tts. Unknown names fall back to paid s3-pro. */
export const FISH_SUPPORTED_MODELS = [
  "s1",
  "s2-pro",
  "s2.1-pro",
  "s2.1-pro-free",
  "drama-3",
  "s3-pro",
  "s3-pro-free",
] as const;

export type FishLatencyMode = "low" | "balanced" | "normal";

export interface FishSpeechOptions {
  model?: string;
  /** Pass null to let Fish use its default voice. */
  referenceId?: string | null;
  /** Lower latency favors time-to-first-audio for live voice calls. */
  latency?: FishLatencyMode;
  signal?: AbortSignal;
}

export interface FishSpeechResult {
  audio: ArrayBuffer;
  contentType: string;
  model: string;
  referenceId: string | null;
}

export interface FishKeyInfo {
  id: string | null;
  name: string | null;
  maskedKey: string;
  keyType: string;
  scopes: string[];
  effectiveScopes: string[];
  expiresAt: string | null;
  spendLimitUsd: string | null;
  spendRemainingUsd: string | null;
  spendLimitExceeded: boolean;
}

export interface FishValidation {
  ok: boolean;
  provider: string;
  model: string;
  latencyMs: number;
  error?: string;
  keyType?: string;
  scopes?: string[];
  keyReset?: boolean;
}

/** A Fish request failure that is safe to show an administrator. */
export class FishAudioError extends Error {
  readonly status: number;
  readonly detail: string;
  readonly code: string | null;
  readonly requiredScope: string | null;
  readonly traceId: string | null;

  constructor(
    status: number,
    detail: string,
    meta: {
      code?: string | null;
      requiredScope?: string | null;
      traceId?: string | null;
    } = {},
  ) {
    const clean = detail.replace(/\s+/g, " ").trim().slice(0, 300);
    super(clean || `Fish Audio request failed (${status})`);
    this.name = "FishAudioError";
    this.status = status;
    this.detail = clean;
    this.code = meta.code ?? null;
    this.requiredScope = meta.requiredScope ?? null;
    this.traceId = meta.traceId ?? null;
  }
}

/**
 * Normalize a pasted Fish key. Covers whitespace/newlines, surrounding quotes,
 * and values copied from curl examples with an `Authorization: Bearer` prefix.
 */
export function normalizeFishApiKey(raw: string): string {
  let value = typeof raw === "string" ? raw.trim() : "";
  for (let pass = 0; pass < 2; pass += 1) {
    value = value
      .replace(/^(?:authorization\s*:\s*)?bearer\s+/i, "")
      .replace(/^fish_api_key\s*=\s*/i, "")
      .trim();
    const quoted = value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")));
    if (quoted) value = value.slice(1, -1).trim();
  }
  // Fish keys never contain whitespace; remove line wraps from copied keys.
  return value.replace(/\s+/g, "");
}

/** Return a documented Fish model id, or null when the value is unknown. */
export function normalizeFishModel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().toLowerCase();
  return (FISH_SUPPORTED_MODELS as readonly string[]).includes(cleaned)
    ? cleaned
    : null;
}

/**
 * Resolve the Fish model safely. Fish silently bills unrecognized `model`
 * header values as paid `s3-pro`, so an accidental typo or stray whitespace in
 * FISH_MODEL must never be forwarded verbatim.
 */
export function resolveFishModel(explicit?: string): string {
  return normalizeFishModel(explicit) ??
    normalizeFishModel(Deno.env.get("FISH_MODEL")) ??
    FISH_DEFAULT_MODEL;
}

function resolveReferenceId(explicit?: string | null): string | null {
  if (explicit === null) return null;
  return explicit || Deno.env.get("FISH_REFERENCE_ID") ||
    FISH_DEFAULT_REFERENCE_ID;
}

async function errorFromResponse(
  response: Response,
  fallback: string,
): Promise<FishAudioError> {
  const raw = await response.text().catch(() => "");
  let detail = raw;
  let code = response.headers.get("x-fish-error-code");
  let requiredScope = response.headers.get("x-fish-required-scope");

  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (typeof parsed.message === "string" && parsed.message.trim()) {
        detail = parsed.message.trim();
      }
      if (!code && typeof parsed.code === "string" && parsed.code.trim()) {
        code = parsed.code.trim();
      } else if (
        !code && typeof parsed.reason === "string" && parsed.reason.trim()
      ) {
        code = parsed.reason.trim();
      }
      if (
        !requiredScope && typeof parsed.required_scope === "string" &&
        parsed.required_scope.trim()
      ) {
        requiredScope = parsed.required_scope.trim();
      }
    } catch {
      // Gateway/network errors can be plain text rather than JSON.
    }
  }

  return new FishAudioError(
    response.status,
    detail || fallback || `Fish Audio request failed (${response.status})`,
    {
      code,
      requiredScope,
      traceId: response.headers.get("x-fish-trace-id"),
    },
  );
}

/**
 * Inspect a long-lived Fish key with GET /apikey/self. This requires no extra
 * scope and reports the key's scopes and spend-limit state, which lets the
 * admin UI tell an invalid key apart from a valid key lacking tts:write (for
 * example a key created in the fish.ai Voice Agents console).
 */
export async function inspectFishKey(
  apiKey: string,
  opts: { signal?: AbortSignal } = {},
): Promise<FishKeyInfo> {
  const cleanKey = normalizeFishApiKey(apiKey);
  if (!cleanKey) throw new FishAudioError(401, "A Fish Audio key is required.");
  if (cleanKey.startsWith("ek-fish-")) {
    throw new FishAudioError(
      401,
      "One-time ek-fish tokens cannot be saved as a long-lived Fish key.",
      { code: "invalid_ephemeral_token" },
    );
  }

  let response: Response;
  try {
    response = await fetch(FISH_SELF_URL, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${cleanKey}`,
        Accept: "application/json",
      },
      signal: opts.signal ?? AbortSignal.timeout(10_000),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new FishAudioError(0, `Could not reach Fish Audio: ${detail}`);
  }

  if (!response.ok) {
    throw await errorFromResponse(response, "Fish Audio rejected the key.");
  }

  let data: Record<string, unknown>;
  try {
    const parsed: unknown = await response.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not an object");
    }
    data = parsed as Record<string, unknown>;
  } catch {
    throw new FishAudioError(
      502,
      "Fish Audio returned an unreadable key-check response.",
    );
  }

  const asString = (value: unknown): string | null =>
    typeof value === "string" && value.trim() ? value.trim() : null;
  const asStringArray = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];

  return {
    id: asString(data._id),
    name: asString(data.name),
    maskedKey: asString(data.masked_key) ?? "",
    keyType: asString(data.key_type) ?? "unknown",
    scopes: asStringArray(data.scopes),
    effectiveScopes: asStringArray(data.effective_scopes),
    expiresAt: asString(data.expires_at),
    spendLimitUsd: asString(data.spend_limit_usd),
    spendRemainingUsd: asString(data.spend_remaining_usd),
    spendLimitExceeded: data.spend_limit_exceeded === true,
  };
}

/**
 * Turn a Fish error into a concise admin-actionable message. Fish uses HTTP
 * status plus `x-fish-error-code` headers, so status alone is misleading:
 * 403 can mean a missing tts:write scope, and 429 can mean concurrency rather
 * than quota exhaustion.
 */
export function describeFishAudioError(
  error: FishAudioError,
  model: string = resolveFishModel(),
): string {
  const status = error.status;
  const code = error.code?.toLowerCase() ?? "";
  const prefix = status > 0 ? `[${status}]` : "[network]";
  let guidance: string;

  if (status === 401) {
    guidance =
      "Fish Audio rejected this key. Copy it again from https://fish.audio/app/api-keys or create a new sk-fish- key there (fish.ai keys do not include speech access).";
  } else if (
    code === "insufficient_scope" || error.requiredScope === "tts:write" ||
    (status === 403 && error.detail.toLowerCase().includes("scope"))
  ) {
    guidance =
      "This Fish key is missing the tts:write (Text to Speech) scope. Create or edit the key at https://fish.audio/app/api-keys and enable Text to Speech; keys created at fish.ai cannot speak. Scope changes can take up to 60 seconds to apply.";
  } else if (code === "origin_not_allowed") {
    guidance =
      "This Fish key is restricted to specific origins and cannot be used from the server. Create a server key without an origin restriction at https://fish.audio/app/api-keys.";
  } else if (code === "api_key_spend_limit_exceeded") {
    guidance =
      "This Fish key reached its USD spend limit. Raise or reset the limit at https://fish.audio/app/api-keys, or add another Fish key.";
  } else if (status === 402) {
    guidance = model === FISH_DEFAULT_MODEL
      ? `Fish Audio requires API credit for ${model}. Check the key's spend limit at https://fish.audio/app/api-keys and create a fresh key if needed.`
      : `This key has no Fish Audio API credit for ${model}. Use s3-pro-free (the free model), or add API credit at https://fish.audio/app/developers/billing.`;
  } else if (status === 429 && code === "concurrency_exceeded") {
    guidance =
      "Fish Audio's concurrency limit is busy for this account. Retry shortly; narration cools down automatically instead of exhausting the key.";
  } else if (status === 429) {
    guidance = "Fish Audio rate-limited this key. Retry shortly.";
  } else if (status === 400) {
    const detail = error.detail ? `: ${error.detail}` : "";
    guidance = `Fish Audio rejected the request${detail}. Check FISH_MODEL and FISH_REFERENCE_ID.`;
  } else if (status >= 500) {
    guidance = "Fish Audio is temporarily unavailable. Retry shortly.";
  } else if (status === 0) {
    guidance =
      "Could not reach Fish Audio from the server. Check the Edge Function network and retry.";
  } else {
    guidance = error.detail || "Fish Audio request failed.";
  }

  const codeSuffix = code ? ` (${code})` : "";
  const traceSuffix = error.traceId ? ` [trace: ${error.traceId}]` : "";
  return `${prefix} ${guidance}${codeSuffix}${traceSuffix}`.slice(0, 400);
}

/**
 * Synthesize one block of speech. Fish returns an audio stream; callers should
 * cap the text length before calling so a malformed lesson cannot create a
 * multi-minute, multi-megabyte response.
 */
export async function synthesizeFishSpeech(
  apiKey: string,
  text: string,
  opts: FishSpeechOptions = {},
): Promise<FishSpeechResult> {
  const cleanText = text.replace(/\s+/g, " ").trim();
  if (!cleanText) throw new FishAudioError(400, "Text is empty.");
  const cleanKey = normalizeFishApiKey(apiKey);
  if (!cleanKey) throw new FishAudioError(401, "A Fish Audio key is required.");

  const model = resolveFishModel(opts.model);
  const referenceId = resolveReferenceId(opts.referenceId);
  const body: Record<string, unknown> = {
    text: cleanText,
    format: "mp3",
    latency: opts.latency ?? "balanced",
  };
  if (referenceId) body.reference_id = referenceId;

  let response: Response;
  try {
    response = await fetch(FISH_TTS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cleanKey}`,
        "Content-Type": "application/json",
        model,
      },
      body: JSON.stringify(body),
      signal: opts.signal ?? AbortSignal.timeout(30_000),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new FishAudioError(0, `Could not reach Fish Audio: ${detail}`);
  }

  if (!response.ok) {
    throw await errorFromResponse(
      response,
      `Fish Audio request failed (${response.status})`,
    );
  }

  const contentType = response.headers.get("content-type") || "audio/mpeg";
  if (contentType.includes("application/json")) {
    const detail = await response.text().catch(() => "");
    throw new FishAudioError(
      502,
      detail || "Fish Audio returned JSON instead of audio.",
    );
  }

  const audio = await response.arrayBuffer();
  if (!audio.byteLength) {
    throw new FishAudioError(502, "Fish Audio returned an empty audio file.");
  }

  return { audio, contentType, model, referenceId };
}

/**
 * Admin "Test" action. First introspects the key via GET /apikey/self (so an
 * invalid key, a fish.ai key without tts:write, or an exhausted spend limit
 * produces a precise fix), then synthesizes a very short sample with Fish's
 * default voice so the result proves the key and model can actually speak.
 */
export async function validateFishKey(
  apiKey: string,
  opts: FishSpeechOptions = {},
): Promise<FishValidation> {
  const started = performance.now();
  const model = resolveFishModel(opts.model);
  const fail = (error: FishAudioError): FishValidation => ({
    ok: false,
    provider: "Fish Audio",
    model,
    latencyMs: Math.round(performance.now() - started),
    error: describeFishAudioError(error, model),
  });

  let keyInfo: FishKeyInfo | null = null;
  try {
    keyInfo = await inspectFishKey(apiKey, {
      signal: opts.signal ?? AbortSignal.timeout(10_000),
    });
  } catch (error) {
    if (error instanceof FishAudioError && error.status === 401) {
      return fail(error);
    }
    if (error instanceof FishAudioError && error.status === 403) {
      return fail(error);
    }
    // Introspection outage: fall through to the real synthesis smoke test.
  }

  if (keyInfo) {
    if (
      keyInfo.effectiveScopes.length > 0 &&
      !keyInfo.effectiveScopes.includes("tts:write")
    ) {
      return fail(
        new FishAudioError(
          403,
          "This Fish key does not have the tts:write scope.",
          { code: "insufficient_scope", requiredScope: "tts:write" },
        ),
      );
    }
    if (keyInfo.spendLimitExceeded) {
      return fail(
        new FishAudioError(
          402,
          "Fish key spend limit exceeded.",
          { code: "api_key_spend_limit_exceeded" },
        ),
      );
    }
  }

  try {
    await synthesizeFishSpeech(apiKey, "Hi, I am ready to teach.", {
      ...opts,
      model,
      referenceId: null,
      signal: opts.signal ?? AbortSignal.timeout(20_000),
    });
    return {
      ok: true,
      provider: "Fish Audio",
      model,
      latencyMs: Math.round(performance.now() - started),
      ...(keyInfo ? { keyType: keyInfo.keyType, scopes: keyInfo.effectiveScopes } : {}),
    };
  } catch (error) {
    if (error instanceof FishAudioError) return fail(error);
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      provider: "Fish Audio",
      model,
      latencyMs: Math.round(performance.now() - started),
      error: message.slice(0, 400),
    };
  }
}
