import { routerText, routerJSON, routerStream } from "./ai-router.ts";
import type { RouterMessage, RouterOpts } from "./ai-router.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGIN = Deno.env.get("CORS_ORIGIN") || "*";
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface AiAccessClient {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error?: unknown }>;
}

interface GuardAiAccessResult {
  allowed?: boolean;
  reason?: "ok" | "admin" | "profile_missing" | "entitlement" | "daily_limit" | "burst" | "invalid_request";
  retry_after?: number;
  is_admin?: boolean;
}

function jsonError(
  body: Record<string, unknown>,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json", ...(extraHeaders || {}) },
  });
}

export async function aiChatText(_env: unknown, systemPrompt: string, messages: RouterMessage[], opts?: RouterOpts): Promise<string> {
  const { text } = await routerText(systemPrompt, messages, opts);
  return text;
}
export async function aiChatJSON(_env: unknown, systemPrompt: string, messages: RouterMessage[], opts?: RouterOpts): Promise<unknown> {
  return routerJSON(systemPrompt, messages, opts);
}
export async function aiChatStream(
  _env: unknown, systemPrompt: string, messages: RouterMessage[], opts?: RouterOpts, strict = false,
): Promise<ReadableStream<Uint8Array>> {
  return routerStream(systemPrompt, messages, opts, undefined, strict);
}

/** AI use is charged to the same programme subscription as its study workspace. */
export async function guardAiAccess(
  supabaseClient: unknown,
  user: { id: string },
  examProgramId: "jupeb" | "jamb",
  accessToken: string,
  purpose: "chat" | "embed" = "chat",
): Promise<Response | null> {
  const supabase = supabaseClient as AiAccessClient;
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey || !accessToken) {
    return jsonError({ error: "Your sign-in session could not be verified. Please retry." }, 503);
  }

  const userScoped = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: "Bearer " + accessToken } },
  });

  // Session check and the programme/rate-limit guard are independent, so run
  // them concurrently. guard_ai_access performs profile, entitlement, daily
  // quota and minute/hour burst checks atomically in a single SQL round trip.
  let sessionRes: Awaited<ReturnType<AiAccessClient["rpc"]>>;
  let guardRes: Awaited<ReturnType<AiAccessClient["rpc"]>>;
  try {
    [sessionRes, guardRes] = await Promise.all([
      userScoped.rpc("current_auth_session_is_active"),
      purpose === "embed"
        ? supabase.rpc("guard_embed_access", {
          p_user_id: user.id,
          p_exam_program_id: examProgramId,
        })
        : supabase.rpc("guard_ai_access", {
          p_user_id: user.id,
          p_exam_program_id: examProgramId,
          p_daily_limit: 100,
          p_minute_limit: 20,
          p_hour_limit: 300,
        }),
    ]);
  } catch (error) {
    console.error("[guardAiAccess] verification request failed:", error);
    return jsonError({ error: "Your sign-in session could not be verified. Please retry." }, 503);
  }

  const { data: sessionActive, error: sessionError } = sessionRes;
  if (sessionError || sessionActive !== true) {
    return jsonError(
      {
        error: sessionActive === false
          ? "This device session is no longer active. Please sign in again."
          : "Your sign-in session could not be verified. Please retry.",
      },
      sessionActive === false ? 401 : 503,
    );
  }

  const { data: guardData, error: guardError } = guardRes;
  if (guardError || !guardData || typeof guardData !== "object") {
    console.error("[guardAiAccess] guard_ai_access failed:", guardError);
    return jsonError({ error: "Your programme access could not be verified. Please retry." }, 503);
  }
  const guard = guardData as GuardAiAccessResult;
  if (guard.reason === "profile_missing") {
    return jsonError({ error: "Your programme access could not be verified. Please retry." }, 503);
  }
  if (guard.reason === "entitlement") {
    return jsonError(
      {
        error: `Your ${examProgramId.toUpperCase()} trial or subscription has ended. Activate this programme to continue using AI features.`,
      },
      403,
    );
  }
  if (guard.allowed !== true) {
    if (guard.reason === "daily_limit") {
      return jsonError(
        {
          error: purpose === "embed"
            ? "Daily embedding limit reached. Try again tomorrow."
            : "Daily AI limit reached (100 requests). Try again tomorrow.",
        },
        429,
      );
    }
    if (guard.reason === "burst") {
      const retryAfter = Math.max(1, Number(guard.retry_after) || 60);
      return jsonError(
        {
          error: purpose === "embed"
            ? "Too many embedding requests. Please wait a moment and try again."
            : "Too many AI requests. Please wait a moment and try again.",
          retryAfter,
        },
        429,
        { "Retry-After": String(retryAfter) },
      );
    }
    return jsonError({
      error: purpose === "embed"
        ? "Your embedding limit could not be checked. Please retry."
        : "Your AI usage limit could not be checked. Please retry.",
    }, 503);
  }
  return null;
}

export { CORS_HEADERS };

/** SSE responses must not be buffered by any proxy hop. */
export const SSE_HEADERS = {
  ...CORS_HEADERS,
  "Content-Type": "text/event-stream",
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
};
