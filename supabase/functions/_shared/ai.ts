import { routerText, routerJSON, routerStream } from "./ai-router.ts";
import type { RouterMessage, RouterOpts } from "./ai-router.ts";
import { isProgrammeEntitlementActive } from "./trial-access.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGIN = Deno.env.get("CORS_ORIGIN") || "*";
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface EntitlementRow {
  trial_expires_at: string | null;
  subscription_expires_at: string | null;
}
interface ProfileRow { is_admin: boolean | null }
type Query = {
  eq(column: string, value: string): Query;
  maybeSingle(): PromiseLike<{ data: ProfileRow | EntitlementRow | null; error?: unknown }>;
};
interface AiAccessClient {
  from(table: "profiles" | "exam_program_entitlements"): {
    select(columns: string): Query;
  };
  rpc(
    fn: "check_ai_rate_limit",
    args: { p_user_id: string; p_limit: number },
  ): PromiseLike<{ data: boolean | null; error?: unknown }>;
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
): Promise<Response | null> {
  const supabase = supabaseClient as AiAccessClient;
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey || !accessToken) {
    return new Response(
      JSON.stringify({ error: "Your sign-in session could not be verified. Please retry." }),
      { status: 503, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
    );
  }

  const userScoped = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: "Bearer " + accessToken } },
  });
  // Session check and the profile/entitlement lookup are independent — run
  // them concurrently so the entitlement gate costs one round trip, not two.
  const [sessionRes, [profileResult, entitlementResult]] = await Promise.all([
    userScoped.rpc("current_auth_session_is_active"),
    Promise.all([
      supabase.from("profiles").select("is_admin").eq("user_id", user.id).maybeSingle(),
      supabase.from("exam_program_entitlements").select("trial_expires_at,subscription_expires_at")
        .eq("user_id", user.id).eq("exam_program_id", examProgramId).maybeSingle(),
    ]),
  ]);
  const { data: sessionActive, error: sessionError } = sessionRes;
  if (sessionError || sessionActive !== true) {
    return new Response(
      JSON.stringify({ error: sessionActive === false
        ? "This device session is no longer active. Please sign in again."
        : "Your sign-in session could not be verified. Please retry." }),
      { status: sessionActive === false ? 401 : 503, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
    );
  }
  if (profileResult.error || entitlementResult.error || !profileResult.data) {
    return new Response(
      JSON.stringify({ error: "Your programme access could not be verified. Please retry." }),
      { status: 503, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
    );
  }

  const profile = profileResult.data as ProfileRow;
  const entitlement = entitlementResult.data as EntitlementRow | null;
  const isAdmin = profile.is_admin === true;
  if (!isProgrammeEntitlementActive({
    is_admin: isAdmin,
    trial_expires_at: entitlement?.trial_expires_at,
    subscription_expires_at: entitlement?.subscription_expires_at,
  })) {
    return new Response(
      JSON.stringify({ error: `Your ${examProgramId.toUpperCase()} trial or subscription has ended. Activate this programme to continue using AI features.` }),
      { status: 403, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
    );
  }

  if (!isAdmin) {
    const { data: allowed, error } = await supabase.rpc("check_ai_rate_limit", { p_user_id: user.id, p_limit: 100 });
    if (error) {
      return new Response(
        JSON.stringify({ error: "Your AI usage limit could not be checked. Please retry." }),
        { status: 503, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
      );
    }
    if (!allowed) {
      return new Response(
        JSON.stringify({ error: "Daily AI limit reached (100 requests). Try again tomorrow." }),
        { status: 429, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
      );
    }

    // Short-window bursts are bounded independently of the daily quota so a
    // single account cannot fan out dozens of concurrent model calls.
    const rateClient = supabase as unknown as {
      rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error?: unknown }>;
    };
    const burstLimits: Array<{ bucket: string; max: number; window: number }> = [
      { bucket: "ai_user_minute", max: 20, window: 60 },
      { bucket: "ai_user_hour", max: 300, window: 3600 },
    ];
    for (const limit of burstLimits) {
      const { data: row, error: rateError } = await rateClient.rpc("consume_rate_limit", {
        p_bucket: limit.bucket,
        p_subject: user.id,
        p_max: limit.max,
        p_window_seconds: limit.window,
      });
      if (rateError) {
        return new Response(
          JSON.stringify({ error: "Your AI usage limit could not be checked. Please retry." }),
          { status: 503, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
        );
      }
      const entry = (Array.isArray(row) ? row[0] : row) as
        | { allowed?: boolean; retry_after?: number }
        | null;
      if (entry && entry.allowed === false) {
        const retryAfter = Math.max(1, Number(entry.retry_after) || 60);
        return new Response(
          JSON.stringify({
            error: "Too many AI requests. Please wait a moment and try again.",
            retryAfter,
          }),
          {
            status: 429,
            headers: {
              ...CORS_HEADERS,
              "Content-Type": "application/json",
              "Retry-After": String(retryAfter),
            },
          },
        );
      }
    }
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
