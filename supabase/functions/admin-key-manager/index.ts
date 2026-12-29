import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { encryptApiKey, decryptApiKey, isVaultProvider, VAULT_PROVIDERS } from "../_shared/keyVault.ts";
import { validateKey } from "../_shared/ai-router.ts";
import {
  normalizeFishApiKey,
  validateFishKey,
} from "../_shared/fish-audio.ts";

/// DEPLOYMENT — FIRST-TIME SETUP
/// ==============================
/// After deploying this edge function, set KEY_ENCRYPTION_SECRET in Supabase secrets:
///   supabase secrets set KEY_ENCRYPTION_SECRET=$(openssl rand -hex 32)
/// This secret is used for AES-256-GCM encryption of API keys at rest.
/// It is only required by add-key / test-key; read/reorder/reset actions work
/// without it so a missing secret cannot blank the admin dashboard.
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
  model?: string;
}

const KEY_COLUMNS =
  "id, label, key_preview, provider, priority, is_active, token_exhausted, last_error, consecutive_failures, cooldown_until, total_requests, total_tokens_used, last_used_at, exhausted_at, exhausted_cause, revive_source, revive_count, last_revival_at, last_success_at, last_failure_at, created_at";

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json", ...(extraHeaders || {}) },
  });
}

function firstRow(data: unknown): Record<string, unknown> | null {
  if (Array.isArray(data)) return (data[0] as Record<string, unknown>) ?? null;
  if (data && typeof data === "object") return data as Record<string, unknown>;
  return null;
}

/** Never return the encrypted api_key column to the browser. */
function publicKeyRow(row: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!row) return null;
  const { api_key: _encryptedKey, ...safe } = row;
  return safe;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }

  // Verify authentication via Supabase JWT
  const authHeader = req.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "Authentication required" }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, supabaseKey);
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) return jsonResponse({ error: "Authentication required" }, 401);

  const { data: { user }, error: userError } = await supabase.auth.getUser(token);
  if (userError || !user) {
    return jsonResponse({ error: "Invalid authentication" }, 401);
  }

  // Reject displaced/revoked device sessions before touching key material.
  // Fail closed when the anon key is unavailable.
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!anonKey) {
    return jsonResponse({ error: "Session verification is temporarily unavailable" }, 503);
  }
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
        signal: AbortSignal.timeout(5_000),
      },
    );
    if (!sessionResponse.ok) {
      return jsonResponse({ error: "Session verification is temporarily unavailable" }, 503);
    }
    const sessionActive: unknown = await sessionResponse.json();
    if (sessionActive !== true) {
      return jsonResponse({ error: "This device session is no longer active. Please sign in again." }, 401);
    }
  } catch {
    return jsonResponse({ error: "Session verification is temporarily unavailable" }, 503);
  }

  // Require both the trusted admin email and the protected profiles.is_admin flag.
  const { data: adminProfile, error: adminProfileError } = await supabase
    .from("profiles")
    .select("is_admin")
    .eq("user_id", user.id)
    .maybeSingle();
  if (adminProfileError) {
    return jsonResponse({ error: "Could not verify admin permissions" }, 503);
  }
  if (
    !user.email ||
    !ADMIN_EMAIL ||
    user.email.trim().toLowerCase() !== ADMIN_EMAIL.trim().toLowerCase() ||
    adminProfile?.is_admin !== true
  ) {
    return jsonResponse({ error: "Admin access required" }, 403);
  }

  const encryptionSecret = Deno.env.get("KEY_ENCRYPTION_SECRET");

  try {
    const payload: Payload = await req.json();
    const { action } = payload;

    switch (action) {
      case "check-setup":
        return handleCheckSetup(supabase);
      case "complete-setup":
        return handleCompleteSetup(supabase);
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
        return jsonResponse({ error: `Unknown action: ${String(action)}` }, 400);
    }
  } catch (err) {
    console.error("[admin-key-manager] Error:", err instanceof Error ? err.name : "unknown");
    return jsonResponse({ error: "internal_error" }, 500);
  }
});

// ---- Handlers ----

async function handleCheckSetup(supabase: SupabaseClient) {
  const { count, error } = await supabase
    .from("ai_api_keys")
    .select("*", { count: "exact", head: true });

  return jsonResponse({
    setupComplete: !error && (count ?? 0) > 0,
    adminEmail: ADMIN_EMAIL || null,
  });
}

async function handleCompleteSetup(supabase: SupabaseClient) {
  const { count, error } = await supabase
    .from("ai_api_keys")
    .select("id", { count: "exact", head: true });
  if (error) {
    return jsonResponse({ success: false, error: error.message }, 500);
  }
  const setupComplete = (count ?? 0) > 0;
  return jsonResponse({
    success: setupComplete,
    setupComplete,
    keysConfigured: count ?? 0,
    adminEmail: ADMIN_EMAIL || null,
  });
}

async function handleTestKey(
  supabase: SupabaseClient,
  encryptionSecret: string | undefined,
  payload: Payload,
) {
  if (!encryptionSecret) {
    return jsonResponse({ ok: false, error: "KEY_ENCRYPTION_SECRET not configured" }, 500);
  }
  if (!payload.id) {
    return jsonResponse({ error: "id is required" }, 400);
  }

  const { data: row, error: fetchError } = await supabase
    .from("ai_api_keys")
    .select("id, label, api_key, provider, token_exhausted, cooldown_until, consecutive_failures, last_error")
    .eq("id", payload.id)
    .maybeSingle();

  if (fetchError || !row) {
    return jsonResponse({ ok: false, error: fetchError?.message || "key not found" });
  }

  const typed = row as {
    id: string;
    label: string;
    api_key: string;
    provider: string;
    token_exhausted?: boolean | null;
    cooldown_until?: string | null;
    consecutive_failures?: number | null;
    last_error?: string | null;
  };
  if (!isVaultProvider(typed.provider)) {
    return jsonResponse({ ok: false, error: `unknown provider "${typed.provider}"` });
  }

  let apiKey: string;
  try {
    apiKey = await decryptApiKey(typed.api_key, encryptionSecret);
  } catch {
    return jsonResponse({ ok: false, error: "stored value is not a valid encrypted key — delete and re-add this key" });
  }

  const requestedModel = typeof payload.model === "string" ? payload.model.trim() : "";
  const modelOverride = requestedModel.length > 0 && requestedModel.length <= 120 ? requestedModel : undefined;
  const validation = typed.provider === "fish"
    ? await validateFishKey(apiKey, modelOverride ? { model: modelOverride } : {})
    : await validateKey(typed.provider, apiKey, modelOverride);

  // A passing live test proves the key can serve requests. Clear any stale
  // cooldown/exhaustion park so the next lesson can actually pick it up.
  if (validation.ok) {
    const cooldownUntil = typed.cooldown_until ? Date.parse(typed.cooldown_until) : 0;
    const hasCooldown = Number.isFinite(cooldownUntil) && cooldownUntil > Date.now();
    const needsReset = typed.token_exhausted === true || hasCooldown ||
      (typed.consecutive_failures ?? 0) > 0 || Boolean(typed.last_error);
    if (needsReset) {
      const { error: resetError } = await supabase.rpc("reset_ai_key", { p_key_id: typed.id });
      if (!resetError) {
        return jsonResponse({ ...validation, keyReset: true });
      }
      console.warn("[admin-key-manager] Could not reset tested key:", resetError.message);
    }
  }
  return jsonResponse(validation);
}

async function handleListKeys(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from("ai_api_keys")
    .select(KEY_COLUMNS)
    .order("provider", { ascending: true })
    .order("priority", { ascending: true });

  if (error) return jsonResponse({ error: error.message }, 500);
  return jsonResponse({ keys: data });
}

async function handleAddKey(
  supabase: SupabaseClient,
  encryptionSecret: string | undefined,
  payload: Payload,
) {
  if (!encryptionSecret) {
    return jsonResponse({ error: "KEY_ENCRYPTION_SECRET not configured" }, 500);
  }
  const label = typeof payload.label === "string" ? payload.label.trim() : "";
  const rawInput = typeof payload.apiKey === "string" ? payload.apiKey.trim() : "";
  if (!label || !rawInput) {
    return jsonResponse({ error: "label and apiKey are required" }, 400);
  }
  if (label.length > 80) {
    return jsonResponse({ error: "label must be 80 characters or fewer" }, 400);
  }

  const provider = payload.provider || "gemini";
  if (!isVaultProvider(provider)) {
    return jsonResponse(
      { error: `provider must be one of: ${VAULT_PROVIDERS.join(", ")} (got "${payload.provider}")` },
      400,
    );
  }
  const rawKey = provider === "fish" ? normalizeFishApiKey(rawInput) : rawInput;
  if (rawKey.length < 8 || rawKey.length > 500) {
    return jsonResponse({ error: "apiKey length is invalid" }, 400);
  }

  let priority: number | null = null;
  if (payload.priority !== undefined && payload.priority !== null) {
    if (!Number.isInteger(payload.priority) || payload.priority < 1 || payload.priority > 100_000) {
      return jsonResponse({ error: "priority must be an integer between 1 and 100000" }, 400);
    }
    priority = payload.priority;
  }

  const encrypted = await encryptApiKey(rawKey, encryptionSecret);
  const preview = `••••••••••••${rawKey.slice(-4)}`;

  // Atomic insert via RPC: serializes per-provider priority allocation and
  // shifts existing keys when inserting at an explicit priority.
  const { data, error } = await supabase.rpc("insert_ai_key", {
    p_label: label,
    p_encrypted_key: encrypted,
    p_key_preview: preview,
    p_provider: provider,
    p_priority: priority,
  });

  if (error) {
    const status = error.code === "23505" ? 409 : error.code === "P0001" || error.code === "22023" ? 400 : 500;
    return jsonResponse({ error: error.message }, status);
  }
  const key = publicKeyRow(firstRow(data));
  if (!key) return jsonResponse({ error: "Key could not be created" }, 500);
  return jsonResponse({ key });
}

async function handleUpdateKey(supabase: SupabaseClient, payload: Payload) {
  if (!payload.id) return jsonResponse({ error: "id is required" }, 400);

  const updates: Record<string, unknown> = {};
  if (payload.label !== undefined) {
    const label = typeof payload.label === "string" ? payload.label.trim() : "";
    if (!label || label.length > 80) {
      return jsonResponse({ error: "label must be 1-80 characters" }, 400);
    }
    updates.label = label;
  }
  if (payload.priority !== undefined) {
    if (!Number.isInteger(payload.priority) || payload.priority < 1 || payload.priority > 100_000) {
      return jsonResponse({ error: "priority must be an integer between 1 and 100000" }, 400);
    }
    updates.priority = payload.priority;
  }
  if (payload.is_active !== undefined) {
    if (typeof payload.is_active !== "boolean") {
      return jsonResponse({ error: "is_active must be true or false" }, 400);
    }
    updates.is_active = payload.is_active;
  }
  if (Object.keys(updates).length === 0) {
    return jsonResponse({ error: "No fields to update" }, 400);
  }

  const { data, error } = await supabase
    .from("ai_api_keys")
    .update(updates)
    .eq("id", payload.id)
    .select(KEY_COLUMNS)
    .single();

  if (error) {
    if (error.code === "23505") {
      return jsonResponse({ error: "That priority is already used by another key for this provider." }, 409);
    }
    if (error.code === "PGRST116") {
      return jsonResponse({ error: "Key not found" }, 404);
    }
    return jsonResponse({ error: error.message }, 500);
  }

  return jsonResponse({ key: data });
}

async function handleDeleteKey(supabase: SupabaseClient, payload: Payload) {
  if (!payload.id) return jsonResponse({ error: "id is required" }, 400);

  const { error } = await supabase
    .from("ai_api_keys")
    .delete()
    .eq("id", payload.id);

  if (error) return jsonResponse({ error: error.message }, 500);
  return jsonResponse({ success: true });
}

async function handleResetExhausted(supabase: SupabaseClient, payload: Payload) {
  if (!payload.id) return jsonResponse({ error: "id is required" }, 400);

  const { data, error } = await supabase.rpc("reset_ai_key", { p_key_id: payload.id });
  if (error) {
    const status = error.code === "P0001" || error.code === "22P02" ? 400 : 500;
    return jsonResponse({ error: error.message }, status);
  }
  const key = publicKeyRow(firstRow(data));
  if (!key) return jsonResponse({ error: "Key not found" }, 404);
  return jsonResponse({ key });
}

async function handleResetAllExhausted(supabase: SupabaseClient) {
  const { data, error } = await supabase.rpc("reset_all_exhausted_ai_keys");
  if (error) return jsonResponse({ error: error.message }, 500);
  return jsonResponse({ resetCount: typeof data === "number" ? data : 0 });
}

async function handleReorderKeys(supabase: SupabaseClient, payload: Payload) {
  if (!payload.orderedIds || !Array.isArray(payload.orderedIds) || payload.orderedIds.length === 0) {
    return jsonResponse({ error: "orderedIds array is required" }, 400);
  }
  if (payload.orderedIds.length > 500) {
    return jsonResponse({ error: "Too many keys in reorder request" }, 400);
  }
  if (!payload.orderedIds.every((id) => typeof id === "string" && id.length > 0)) {
    return jsonResponse({ error: "orderedIds must be key id strings" }, 400);
  }

  // Atomic, collision-free reorder in SQL (validates full provider coverage).
  const { error } = await supabase.rpc("reorder_ai_keys", {
    p_ordered_ids: payload.orderedIds,
  });
  if (error) {
    const status = error.code === "P0001" || error.code === "22P02" ? 400 : 500;
    return jsonResponse({ error: error.message }, status);
  }
  return jsonResponse({ success: true });
}

async function handleGetUsageSummary(supabase: SupabaseClient) {
  const { data, error } = await supabase.rpc("get_ai_usage_summary", {
    p_admin_email: ADMIN_EMAIL,
  });
  if (error) return jsonResponse({ error: error.message }, 500);
  return jsonResponse(data);
}

async function handleGetKeyHealth(supabase: SupabaseClient, payload: Payload) {
  const days = Math.min(Math.max(Number.isFinite(payload.days) ? Math.round(Number(payload.days)) : 7, 1), 30);
  const { data, error } = await supabase.rpc("get_ai_key_health", { p_days: days });
  if (error) return jsonResponse({ error: error.message }, 500);
  const health = Array.isArray(data) ? data : [];
  return jsonResponse({ days, health });
}

async function handleGetRecentLogs(supabase: SupabaseClient, payload: Payload) {
  const rawLimit = Number.isFinite(payload.limit) ? Math.round(Number(payload.limit)) : 50;
  const limit = Math.min(Math.max(rawLimit, 1), 200);
  const allowedStatuses = new Set(["success", "quota_error", "error"]);
  let status: string | null = null;
  if (payload.status !== undefined && payload.status !== null && payload.status !== "") {
    if (typeof payload.status !== "string" || !allowedStatuses.has(payload.status)) {
      return jsonResponse({ error: "status must be success, quota_error, or error" }, 400);
    }
    status = payload.status;
  }
  let feature: string | null = null;
  if (payload.feature !== undefined && payload.feature !== null && payload.feature !== "") {
    if (typeof payload.feature !== "string" || payload.feature.length > 80) {
      return jsonResponse({ error: "feature filter is invalid" }, 400);
    }
    feature = payload.feature.trim() || null;
  }

  const { data, error } = await supabase.rpc("get_ai_recent_logs", {
    p_limit: limit,
    p_feature: feature,
    p_status: status,
  });
  if (error) return jsonResponse({ error: error.message }, 500);
  return jsonResponse({ logs: Array.isArray(data) ? data : [] });
}
