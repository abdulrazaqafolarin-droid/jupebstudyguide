import { createClient } from "npm:@supabase/supabase-js@2";
import { encryptApiKey, decryptApiKey, isVaultProvider, VAULT_PROVIDERS } from "../_shared/keyVault.ts";
import { validateKey } from "../_shared/ai-router.ts";
import { validateFishKey } from "../_shared/fish-audio.ts";

/// DEPLOYMENT — FIRST-TIME SETUP
/// ==============================
/// After deploying this edge function, set KEY_ENCRYPTION_SECRET in Supabase secrets:
///   supabase secrets set KEY_ENCRYPTION_SECRET=$(openssl rand -hex 32)
/// This secret is used for AES-256-GCM encryption of API keys at rest.
/// If not set, ALL key management operations will fail with 500.
/// Also verify ADMIN_EMAIL is set in Supabase secrets:
///   supabase secrets set ADMIN_EMAIL=admin@yourdomain.com
/// ==============================

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const ADMIN_EMAIL = Deno.env.get("ADMIN_EMAIL") || "";

type Action =
  | "check-setup"
  | "complete-setup"
  | "list-keys"
  | "add-key"
  | "update-key"
  | "delete-key"
  | "reset-exhausted"
  | "reset-all-exhausted"
  | "reorder-keys"
  | "test-key"
  | "get-usage-summary"
  | "get-key-health"
  | "get-recent-logs";

interface Payload {
  action: Action;
  label?: string;
  apiKey?: string;
  provider?: string;
  id?: string;
  priority?: number;
  is_active?: boolean;
  hard?: boolean;
  orderedIds?: string[];
  limit?: number;
  feature?: string;
  status?: string;
  days?: number;
  adminEmail?: string;
}

const KEY_COLUMNS = "id, label, key_preview, provider, priority, is_active, token_exhausted, last_error, consecutive_failures, cooldown_until, total_requests, total_tokens_used, last_used_at, exhausted_at, created_at";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }

  // Verify authentication via Supabase JWT
  const authHeader = req.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return new Response(
      JSON.stringify({ error: "Authentication required" }),
      { status: 401, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, supabaseKey);
  const token = authHeader.replace("Bearer ", "");

  const { data: { user }, error: userError } = await supabase.auth.getUser(token);
  if (userError || !user) {
    return new Response(
      JSON.stringify({ error: "Invalid authentication" }),
      { status: 401, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  // Reject displaced/revoked device sessions before touching key material.
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (anonKey) {
    try {
      const sessionResponse = await fetch(
        `${supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/current_auth_session_is_active`,
        {
          method: "POST",
          headers: {
            apikey: anonKey,
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: "{}",
        },
      );
      if (!sessionResponse.ok) {
        return new Response(
          JSON.stringify({ error: "Session verification is temporarily unavailable" }),
          { status: 503, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
        );
      }
      const sessionActive: unknown = await sessionResponse.json();
      if (sessionActive !== true) {
        return new Response(
          JSON.stringify({ error: "This device session is no longer active. Please sign in again." }),
          { status: 401, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
        );
      }
    } catch {
      return new Response(
        JSON.stringify({ error: "Session verification is temporarily unavailable" }),
        { status: 503, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }
  }

  // Require both the trusted admin email and the protected profiles.is_admin flag.
  const { data: adminProfile, error: adminProfileError } = await supabase
    .from("profiles")
    .select("is_admin")
    .eq("user_id", user.id)
    .maybeSingle();
  if (adminProfileError) {
    return new Response(
      JSON.stringify({ error: "Could not verify admin permissions" }),
      { status: 503, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }
  if (
    !user.email ||
    !ADMIN_EMAIL ||
    user.email.trim().toLowerCase() !== ADMIN_EMAIL.trim().toLowerCase() ||
    adminProfile?.is_admin !== true
  ) {
    return new Response(
      JSON.stringify({ error: "Admin access required" }),
      { status: 403, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  const encryptionSecret = Deno.env.get("KEY_ENCRYPTION_SECRET");
  if (!encryptionSecret) {
    return new Response(
      JSON.stringify({ error: "KEY_ENCRYPTION_SECRET not configured" }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  try {
    const payload: Payload = await req.json();
    const { action } = payload;

    switch (action) {
      case "check-setup":
        return handleCheckSetup(supabase);
      case "complete-setup":
        return handleCompleteSetup(supabase, payload.adminEmail || ADMIN_EMAIL);
      case "list-keys":
        return handleListKeys(supabase);
      case "add-key":
        return handleAddKey(supabase, encryptionSecret, payload);
      case "update-key":
        return handleUpdateKey(supabase, payload);
      case "delete-key":
        return handleDeleteKey(supabase, payload);
      case "reset-exhausted":
        return handleResetExhausted(supabase, payload);
      case "reset-all-exhausted":
        return handleResetAllExhausted(supabase);
      case "reorder-keys":
        return handleReorderKeys(supabase, payload);
      case "test-key":
        return handleTestKey(supabase, encryptionSecret, payload);
      case "get-usage-summary":
        return handleGetUsageSummary(supabase);
      case "get-key-health":
        return handleGetKeyHealth(supabase, payload);
      case "get-recent-logs":
        return handleGetRecentLogs(supabase, payload);
      default:
        return new Response(
          JSON.stringify({ error: `Unknown action: ${action}` }),
          { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
        );
    }
  } catch (err) {
    console.error("[admin-key-manager] Error:", err instanceof Error ? err.name : "unknown");
    return new Response(
      JSON.stringify({ error: "internal_error" }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }
});

// ---- Handlers ----

async function handleCheckSetup(supabase: ReturnType<typeof createClient>) {
  const { count, error } = await supabase
    .from("ai_api_keys")
    .select("*", { count: "exact", head: true });

  return new Response(
    JSON.stringify({
      setupComplete: !error && (count ?? 0) > 0,
      adminEmail: ADMIN_EMAIL || null,
    }),
    { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
  );
}

async function handleCompleteSetup(
  supabase: ReturnType<typeof createClient>,
  adminEmail: string
) {
  return new Response(
    JSON.stringify({ success: true }),
    { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
  );
}

async function handleTestKey(
  supabase: ReturnType<typeof createClient>,
  encryptionSecret: string,
  payload: Payload
) {
  if (!payload.id) {
    return new Response(
      JSON.stringify({ error: "id is required" }),
      { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  const { data: row, error: fetchError } = await supabase
    .from("ai_api_keys")
    .select("id, label, api_key, provider")
    .eq("id", payload.id)
    .maybeSingle();

  if (fetchError || !row) {
    return new Response(
      JSON.stringify({ ok: false, error: fetchError?.message || "key not found" }),
      { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  const typed = row as { id: string; label: string; api_key: string; provider: string };
  if (!isVaultProvider(typed.provider)) {
    return new Response(
      JSON.stringify({ ok: false, error: `unknown provider "${typed.provider}"` }),
      { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  let apiKey: string;
  try {
    apiKey = await decryptApiKey(typed.api_key, encryptionSecret);
  } catch {
    return new Response(
      JSON.stringify({ ok: false, error: "stored value is not a valid encrypted key — delete and re-add this key" }),
      { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  const validation = typed.provider === "fish"
    ? await validateFishKey(apiKey)
    : await validateKey(typed.provider, apiKey);
  return new Response(
    JSON.stringify(validation),
    { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
  );
}

async function handleListKeys(supabase: ReturnType<typeof createClient>) {
  const { data, error } = await supabase
    .from("ai_api_keys")
    .select(KEY_COLUMNS)
    .order("provider", { ascending: true })
    .order("priority", { ascending: true });

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  return new Response(
    JSON.stringify({ keys: data }),
    { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
  );
}

async function handleAddKey(
  supabase: ReturnType<typeof createClient>,
  encryptionSecret: string,
  payload: Payload
) {
  if (!payload.label || !payload.apiKey) {
    return new Response(
      JSON.stringify({ error: "label and apiKey are required" }),
      { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  const provider = payload.provider || "gemini";
  if (!isVaultProvider(provider)) {
    return new Response(
      JSON.stringify({ error: `provider must be one of: ${VAULT_PROVIDERS.join(", ")} (got "${payload.provider}")` }),
      { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  const encrypted = await encryptApiKey(payload.apiKey, encryptionSecret);
  const preview = payload.apiKey.slice(-4);

  // Auto-assign priority if not given (per provider — priorities are unique within a provider)
  let priority = payload.priority;
  if (!priority) {
    const { data: maxKey } = await supabase
      .from("ai_api_keys")
      .select("priority")
      .eq("provider", provider)
      .order("priority", { ascending: false })
      .limit(1)
      .maybeSingle();
    priority = ((maxKey as { priority?: number } | null)?.priority ?? 0) + 1;
  }

  const { data, error } = await supabase
    .from("ai_api_keys")
    .insert({
      label: payload.label,
      api_key: encrypted,
      provider,
      key_preview: `••••••••••••${preview}`,
      priority,
    })
    .select(KEY_COLUMNS)
    .single();

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  return new Response(
    JSON.stringify({ key: data }),
    { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
  );
}

async function handleUpdateKey(
  supabase: ReturnType<typeof createClient>,
  payload: Payload
) {
  if (!payload.id) {
    return new Response(
      JSON.stringify({ error: "id is required" }),
      { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  const updates: Record<string, unknown> = {};
  if (payload.label !== undefined) updates.label = payload.label;
  if (payload.priority !== undefined) updates.priority = payload.priority;
  if (payload.is_active !== undefined) updates.is_active = payload.is_active;

  const { data, error } = await supabase
    .from("ai_api_keys")
    .update(updates)
    .eq("id", payload.id)
    .select(KEY_COLUMNS)
    .single();

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  return new Response(
    JSON.stringify({ key: data }),
    { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
  );
}

async function handleDeleteKey(
  supabase: ReturnType<typeof createClient>,
  payload: Payload
) {
  if (!payload.id) {
    return new Response(
      JSON.stringify({ error: "id is required" }),
      { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  const { error } = await supabase
    .from("ai_api_keys")
    .delete()
    .eq("id", payload.id);

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  return new Response(
    JSON.stringify({ success: true }),
    { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
  );
}

async function handleResetExhausted(
  supabase: ReturnType<typeof createClient>,
  payload: Payload
) {
  if (!payload.id) {
    return new Response(
      JSON.stringify({ error: "id is required" }),
      { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  const { data, error } = await supabase
    .from("ai_api_keys")
    .update({ token_exhausted: false, exhausted_at: null, consecutive_failures: 0, cooldown_until: null, last_error: null })
    .eq("id", payload.id)
    .select(KEY_COLUMNS)
    .single();

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  return new Response(
    JSON.stringify({ key: data }),
    { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
  );
}

async function handleResetAllExhausted(supabase: ReturnType<typeof createClient>) {
  const { data, error } = await supabase
    .from("ai_api_keys")
    .update({ token_exhausted: false, exhausted_at: null, consecutive_failures: 0, cooldown_until: null, last_error: null })
    .eq("token_exhausted", true)
    .select("id");

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  return new Response(
    JSON.stringify({ resetCount: data?.length ?? 0 }),
    { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
  );
}

async function handleReorderKeys(
  supabase: ReturnType<typeof createClient>,
  payload: Payload
) {
  if (!payload.orderedIds || !Array.isArray(payload.orderedIds)) {
    return new Response(
      JSON.stringify({ error: "orderedIds array is required" }),
      { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  // Priorities are unique per provider, so assign sequences within each
  // provider group (preserving the UI's relative order).
  const { data: rows } = await supabase
    .from("ai_api_keys")
    .select("id, provider")
    .in("id", payload.orderedIds);
  const byId = new Map((rows as Array<{ id: string; provider: string }> | null || []).map((r) => [r.id, r.provider]));
  const counters: Record<string, number> = {};
  for (const id of payload.orderedIds) {
    const provider = byId.get(id) || "gemini";
    counters[provider] = (counters[provider] || 0) + 1;
    const { error } = await supabase
      .from("ai_api_keys")
      .update({ priority: counters[provider] })
      .eq("id", id);

    if (error) {
      return new Response(
        JSON.stringify({ error: `Failed to reorder key ${id}: ${error.message}` }),
        { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }
  }

  return new Response(
    JSON.stringify({ success: true }),
    { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
  );
}

async function handleGetUsageSummary(supabase: ReturnType<typeof createClient>) {
  const { data, error } = await supabase.rpc("get_ai_usage_summary", {
    p_admin_email: ADMIN_EMAIL,
  });

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  return new Response(
    JSON.stringify(data),
    { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
  );
}

async function handleGetKeyHealth(
  supabase: ReturnType<typeof createClient>,
  payload: Payload
) {
  const days = Math.min(Math.max(payload.days ?? 7, 1), 30);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from("ai_usage_log")
    .select("key_id, status")
    .gte("created_at", since)
    .not("key_id", "is", null)
    .limit(20_000);

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  // Per-key reliability for the window. Success rate is what actually tells an
  // admin which key is carrying the pool and which one keeps failing.
  const byKey = new Map<string, { keyId: string; requests: number; successes: number; quotaErrors: number; errors: number }>();
  for (const row of (data as Array<{ key_id: string; status: string }> | null) ?? []) {
    const entry = byKey.get(row.key_id) ?? { keyId: row.key_id, requests: 0, successes: 0, quotaErrors: 0, errors: 0 };
    entry.requests += 1;
    if (row.status === "success") entry.successes += 1;
    else if (row.status === "quota_error") entry.quotaErrors += 1;
    else entry.errors += 1;
    byKey.set(row.key_id, entry);
  }

  const health = [...byKey.values()].map((entry) => ({
    ...entry,
    successRate: entry.requests > 0 ? entry.successes / entry.requests : 0,
  }));

  return new Response(
    JSON.stringify({ days, health }),
    { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
  );
}

async function handleGetRecentLogs(
  supabase: ReturnType<typeof createClient>,
  payload: Payload
) {
  let query = supabase
    .from("ai_usage_log")
    .select(`
      id, key_id, feature, prompt_tokens, completion_tokens, total_tokens, model, status, error_message, created_at,
      ai_api_keys!inner(label)
    `)
    .order("created_at", { ascending: false })
    .limit(payload.limit ?? 50);

  if (payload.feature) {
    query = query.eq("feature", payload.feature);
  }
  if (payload.status) {
    query = query.eq("status", payload.status);
  }

  const { data, error } = await query;

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  return new Response(
    JSON.stringify({ logs: data }),
    { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
  );
}
