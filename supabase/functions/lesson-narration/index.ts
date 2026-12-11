import { createClient } from "npm:@supabase/supabase-js@2";
import { CORS_HEADERS, guardAiAccess } from "../_shared/ai.ts";
import { classifyError, loadRouterContext, resolveKeys } from "../_shared/ai-router.ts";
import {
  FishAudioError,
  synthesizeFishSpeech,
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

interface NarrationBody {
  text?: unknown;
  examProgramId?: unknown;
  voiceId?: unknown;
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

  const programme = body.examProgramId === "jamb" ? "jamb" : "jupeb";
  const blocked = await guardAiAccess(supabase, user, programme, token);
  if (blocked) return blocked;

  const voiceId = typeof body.voiceId === "string" && body.voiceId.trim().length
    ? body.voiceId.trim().slice(0, MAX_VOICE_ID_CHARS)
    : undefined;

  const ctx = loadRouterContext();
  const { keys, vaultConfigured } = await resolveKeys(ctx, "fish");
  if (keys.length === 0) {
    console.error("[lesson-narration] No Fish Audio keys available", {
      vaultConfigured,
    });
    return serviceUnavailable(
      "Lesson narration is not configured yet. Ask your admin to add a Fish Audio key.",
    );
  }

  const model = Deno.env.get("FISH_MODEL") || "s3-pro-free";
  let lastDetail = "Narration failed.";
  for (const key of keys) {
    if (key.keyId) markKeyUsed(supabaseUrl, supabaseKey, key.keyId);
    try {
      const speech = await synthesizeFishSpeech(key.apiKey, text, {
        model,
        referenceId: voiceId,
        signal: AbortSignal.timeout(22_000),
      });
      if (key.keyId) {
        await recordKeySuccess(supabaseUrl, supabaseKey, key.keyId);
        await logKeyUsage(supabaseUrl, supabaseKey, {
          keyId: key.keyId,
          feature: "lesson-narration",
          model: speech.model,
          status: "success",
        }).catch((error) => {
          console.error("[lesson-narration] Failed to log usage:", error);
        });
      }
      return new Response(speech.audio, {
        headers: {
          ...CORS_HEADERS,
          "Content-Type": speech.contentType || "audio/mpeg",
          "Cache-Control": "no-store",
        },
      });
    } catch (error) {
      const detail = error instanceof FishAudioError
        ? `[${error.status || "network"}] ${error.detail || error.message}`
        : error instanceof Error
          ? error.message
          : String(error);
      lastDetail = detail;
      console.warn(`[lesson-narration] Key "${key.label}" failed: ${detail}`);
      if (key.keyId) {
        const kind = classifyError(
          error instanceof FishAudioError ? error.status : 0,
          detail,
        );
        if (kind === "quota") {
          await recordKeyQuotaFailure(supabaseUrl, supabaseKey, key.keyId, detail);
        } else if (kind === "fatal") {
          await recordKeyFatalFailure(supabaseUrl, supabaseKey, key.keyId, detail);
        } else {
          await recordKeyTransientFailure(supabaseUrl, supabaseKey, key.keyId, detail);
        }
        await logKeyUsage(supabaseUrl, supabaseKey, {
          keyId: key.keyId,
          feature: "lesson-narration",
          model,
          status: kind === "quota" ? "quota_error" : "error",
          errorMessage: detail.slice(0, 300),
        }).catch((logError) => {
          console.error("[lesson-narration] Failed to log error:", logError);
        });
      }
    }
  }

  return serviceUnavailable(
    "The tutor could not speak this step right now. The lesson continues on screen; try again in a moment.",
  );
});
