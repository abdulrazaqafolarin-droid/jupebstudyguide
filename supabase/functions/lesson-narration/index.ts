import { createClient } from "npm:@supabase/supabase-js@2";
import { CORS_HEADERS, guardAiAccess } from "../_shared/ai.ts";
import { classifyError, loadRouterContext, resolveKeys } from "../_shared/ai-router.ts";
import { runInBackground } from "../_shared/background.ts";
import {
  describeFishAudioError,
  FishAudioError,
  resolveFishModel,
  synthesizeFishSpeech,
  type FishLatencyMode,
} from "../_shared/fish-audio.ts";
import {
  logKeyUsage,
  markKeyUsed,
  recordKeyFatalFailure,
  recordKeyQuotaFailure,
  recordKeySuccess,
  recordKeyTransientFailure,
} from "../_shared/keyVault.ts";

const MAX_TEXT_CHARS = 1_200;
const MAX_VOICE_ID_CHARS = 120;
/** Overall wall-clock cap across every key attempt for one narration request. */
const NARRATION_TOTAL_BUDGET_MS = 30_000;
const NARRATION_PER_KEY_TIMEOUT_MS = 22_000;

interface NarrationBody {
  text?: unknown;
  examProgramId?: unknown;
  voiceId?: unknown;
  latency?: unknown;
}

function badRequest(message: string): Response {
  return new Response(
    JSON.stringify({ error: message }),
    { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
  );
}

function serviceUnavailable(message: string): Response {
  return new Response(
    JSON.stringify({ error: message }),
    { status: 503, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
  );
}

/**
 * Lesson narration — turns one teaching beat into speech.
 *
 * The student never sees a Fish Audio key: this function authenticates the
 * caller, checks their programme access, picks the healthiest Fish Audio key
 * from the encrypted vault and returns only the synthesized audio.
 */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }

  const authHeader = req.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return new Response(
      JSON.stringify({ error: "Authentication required" }),
      { status: 401, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
    );
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !supabaseKey) {
    return serviceUnavailable("Narration is temporarily unavailable.");
  }
  const supabase = createClient(supabaseUrl, supabaseKey);
  const token = authHeader.replace("Bearer ", "");
  const { data: { user }, error: userError } = await supabase.auth.getUser(token);
  if (userError || !user) {
    return new Response(
      JSON.stringify({ error: "Invalid authentication" }),
      { status: 401, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
    );
  }

  let body: NarrationBody;
  try {
    body = await req.json() as NarrationBody;
  } catch {
    return badRequest("A JSON body is required.");
  }

  const rawText = typeof body.text === "string" ? body.text : "";
  const text = rawText.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT_CHARS);
  if (!text) return badRequest("Narration text is required.");

  if (body.examProgramId !== undefined && body.examProgramId !== "jupeb" && body.examProgramId !== "jamb") {
    return badRequest("Unsupported examination programme.");
  }
  const programme = body.examProgramId === "jamb" ? "jamb" : "jupeb";
  const ctx = loadRouterContext();
  // Access guard and vault key resolution are independent; overlap them so
  // first-word TTS does not pay both round trips in sequence.
  const keysPromise = resolveKeys(ctx, "fish").catch((error) => {
    console.error("[lesson-narration] Key resolution failed:", String(error).slice(0, 200));
    return { keys: [], vaultConfigured: false };
  });
  const [blocked, resolvedKeys] = await Promise.all([
    guardAiAccess(supabase, user, programme, token),
    keysPromise,
  ]);
  if (blocked) return blocked;

  const voiceId = typeof body.voiceId === "string" && body.voiceId.trim().length
    ? body.voiceId.trim().slice(0, MAX_VOICE_ID_CHARS)
    : undefined;
  const latency: FishLatencyMode | undefined =
    body.latency === "low" || body.latency === "normal" || body.latency === "balanced"
      ? body.latency
      : undefined;

  const { keys, vaultConfigured } = resolvedKeys;
  if (keys.length === 0) {
    console.error("[lesson-narration] No Fish Audio keys available", {
      vaultConfigured,
    });
    return serviceUnavailable(
      vaultConfigured
        ? "Lesson narration is cooling down right now. Try again in a moment."
        : "Lesson narration is not configured yet. Ask your admin to add a Fish Audio key.",
    );
  }

  const model = resolveFishModel();
  let lastDetail = "Narration failed.";
  const startedAt = Date.now();
  const bookkeeping = (task: () => Promise<void>) => {
    // Bookkeeping never sits on the audio response path and never turns a
    // successful (or failed) synthesis into an unhandled rejection.
    runInBackground(async () => {
      try {
        await task();
      } catch (bookkeepingError) {
        console.error("[lesson-narration] Bookkeeping failed:", String(bookkeepingError).slice(0, 200));
      }
    });
  };

  for (const key of keys) {
    const remainingMs = NARRATION_TOTAL_BUDGET_MS - (Date.now() - startedAt);
    if (remainingMs <= 100) {
      lastDetail = "Narration overall time budget reached.";
      break;
    }
    const keyStarted = performance.now();
    if (key.keyId) markKeyUsed(supabaseUrl, supabaseKey, key.keyId);
    try {
      const speech = await synthesizeFishSpeech(key.apiKey, text, {
        model,
        referenceId: voiceId,
        ...(latency ? { latency } : {}),
        signal: AbortSignal.timeout(Math.min(NARRATION_PER_KEY_TIMEOUT_MS, remainingMs)),
      });
      const latencyMs = Math.round(performance.now() - keyStarted);
      bookkeeping(async () => {
        if (key.keyId) await recordKeySuccess(supabaseUrl, supabaseKey, key.keyId);
        await logKeyUsage(supabaseUrl, supabaseKey, {
          keyId: key.keyId,
          feature: "lesson-narration",
          model: speech.model,
          status: "success",
          provider: "fish",
          latencyMs,
          httpStatus: 200,
          keySource: key.keyId ? "vault" : "env",
          usageSource: "tts",
        });
      });
      return new Response(speech.audio, {
        headers: {
          ...CORS_HEADERS,
          "Content-Type": speech.contentType || "audio/mpeg",
          "Cache-Control": "no-store",
        },
      });
    } catch (error) {
      const latencyMs = Math.round(performance.now() - keyStarted);
      const detail = error instanceof FishAudioError
        ? describeFishAudioError(error, model)
        : error instanceof Error
          ? error.message
          : String(error);
      lastDetail = detail;
      const status = error instanceof FishAudioError ? error.status : 0;
      // Fish uses HTTP 429 for per-account concurrency as well as rate/quota
      // limits. Concurrency is a short transient condition, not an exhausted
      // key quota, so do not park the key for minutes.
      const kind = error instanceof FishAudioError &&
          error.code?.toLowerCase() === "concurrency_exceeded"
        ? "transient"
        : classifyError(status, detail);
      console.warn(`[lesson-narration] Key "${key.label}" failed: ${detail}`);
      bookkeeping(async () => {
        if (key.keyId) {
          if (kind === "quota") await recordKeyQuotaFailure(supabaseUrl, supabaseKey, key.keyId, detail);
          else if (kind === "fatal") await recordKeyFatalFailure(supabaseUrl, supabaseKey, key.keyId, detail);
          else await recordKeyTransientFailure(supabaseUrl, supabaseKey, key.keyId, detail);
        }
        await logKeyUsage(supabaseUrl, supabaseKey, {
          keyId: key.keyId,
          feature: "lesson-narration",
          model,
          status: kind === "quota" ? "quota_error" : "error",
          errorMessage: detail.slice(0, 300),
          provider: "fish",
          keySource: key.keyId ? "vault" : "env",
          errorKind: kind,
          httpStatus: status,
          latencyMs,
          usageSource: "tts",
        });
      });
    }
  }

  console.warn("[lesson-narration] All Fish Audio attempts failed:", lastDetail.slice(0, 200));
  return serviceUnavailable(
    "The tutor could not speak this step right now. The lesson continues on screen; try again in a moment.",
  );
});
