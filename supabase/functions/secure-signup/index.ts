import { createClient } from "npm:@supabase/supabase-js@2";
import { canonicalEmail, emailDomain, isEmailLike, normalizeEmail } from "../_shared/email.ts";
import { clientIp, consumeRateLimit, keyedHash } from "../_shared/rate-limit.ts";

// secure-signup — IP/email rate-limited registration wrapper.
// Enforces disposable-domain blocking, canonical email de-duplication and
// per-IP signup throttling before calling Supabase Auth. The database trigger
// from migration 20261219140100 enforces the same rules for every other path
// (OAuth, legacy clients, direct GoTrue calls).

const ALLOWED_ORIGIN = Deno.env.get("APP_ORIGIN") ?? Deno.env.get("CORS_ORIGIN") ?? "*";
const corsHeaders = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

const json = (body: unknown, status = 200, extraHeaders: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });

const UPSTREAM_TIMEOUT_MS = 12_000;

function sanitizeRedirectTo(raw: unknown, req: Request): string | null {
  if (typeof raw !== "string" || !raw || raw.length > 2048) return null;
  try {
    const parsed = new URL(raw);
    // Registered native app callback (validated again inside the app).
    if (parsed.protocol === "com.jupeb.master:" && parsed.hostname === "auth") {
      return parsed.toString();
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;

    const allowedOrigins = new Set<string>([
      "https://localhost",
      "http://localhost",
      "capacitor://localhost",
    ]);
    const appOrigin = Deno.env.get("APP_ORIGIN");
    if (appOrigin) {
      try { allowedOrigins.add(new URL(appOrigin).origin); } catch { /* ignore */ }
    }
    const requestOrigin = req.headers.get("origin");
    if (requestOrigin) {
      try { allowedOrigins.add(new URL(requestOrigin).origin); } catch { /* ignore */ }
    }
    return allowedOrigins.has(parsed.origin) ? parsed.toString() : null;
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return json({ error: "Sign-up service is temporarily unavailable" }, 503);
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return json({ error: "Invalid request" }, 400);
  }
  const body = (rawBody && typeof rawBody === "object" ? rawBody : {}) as Record<string, unknown>;
  const emailInput = typeof body.email === "string" ? normalizeEmail(body.email) : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!emailInput || !isEmailLike(emailInput)) {
    return json({ error: "Please enter a valid email address" }, 400);
  }
  if (password.length < 6 || password.length > 100) {
    return json({ error: "Password must be between 6 and 100 characters" }, 400);
  }

  const canonical = canonicalEmail(emailInput);
  const domain = emailDomain(canonical);
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. Disposable domain blocklist (bundled from disposable-email-domains).
  const { data: disposable, error: disposableError } = await admin
    .from("disposable_email_domains")
    .select("domain")
    .eq("domain", domain)
    .maybeSingle();
  if (disposableError) {
    return json({ error: "Sign-up protection is temporarily unavailable" }, 503);
  }
  if (disposable) {
    return json({
      error: "Disposable email addresses are not allowed. Please sign up with a permanent email address.",
    }, 400);
  }

  // 2. One canonical mailbox = one account (blocks +tag and Gmail dot aliases).
  const { data: existing, error: existingError } = await admin
    .from("canonical_email_claims")
    .select("user_id")
    .eq("canonical_email", canonical)
    .maybeSingle();
  if (existingError) {
    return json({ error: "Sign-up protection is temporarily unavailable" }, 503);
  }
  if (existing) {
    return json({
      error: "An account with this email address already exists. Please sign in instead.",
    }, 409);
  }

  // 3. Per-IP and per-email rate limits (durable across edge isolates).
  const ip = clientIp(req);
  const [ipHash, emailHash] = await Promise.all([
    keyedHash(`ip:${ip}`, serviceKey),
    keyedHash(`email:${canonical}`, serviceKey),
  ]);

  const limits: Array<{ bucket: string; subject: string; max: number; window: number }> = [
    { bucket: "signup_ip_minute", subject: ipHash, max: 10, window: 60 },
    { bucket: "signup_ip_hour", subject: ipHash, max: 60, window: 3600 },
    { bucket: "signup_email_hour", subject: emailHash, max: 5, window: 3600 },
  ];
  let retryAfter = 60;
  for (const limit of limits) {
    const result = await consumeRateLimit(admin, limit.bucket, limit.subject, limit.max, limit.window);
    if (result.unavailable) {
      return json({ error: "Sign-up protection is temporarily unavailable" }, 503);
    }
    if (!result.allowed) {
      retryAfter = Math.max(retryAfter, result.retryAfter);
      return json(
        { error: "Too many sign-up attempts. Please try again later.", retryAfter },
        429,
        { "Retry-After": String(retryAfter) },
      );
    }
  }

  // 4. Call GoTrue signup with the canonical address.
  const redirectTo = sanitizeRedirectTo(body.redirectTo, req);
  const signupUrl = new URL(`${supabaseUrl.replace(/\/$/, "")}/auth/v1/signup`);
  if (redirectTo) signupUrl.searchParams.set("redirect_to", redirectTo);

  const localPart = canonical.slice(0, canonical.indexOf("@"));
  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(new DOMException("Signup request timed out", "TimeoutError")),
    UPSTREAM_TIMEOUT_MS,
  );

  try {
    const authResponse = await fetch(signupUrl.toString(), {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: canonical,
        password,
        data: {
          display_name: localPart || "Student",
          exam_program_flow: "multi-programme-v1",
        },
      }),
      signal: controller.signal,
    });

    const authBody = await authResponse.json().catch(() => ({}));
    if (!authResponse.ok) {
      const upstreamMessage = typeof (authBody as Record<string, unknown>)?.msg === "string"
        ? String((authBody as Record<string, unknown>).msg)
        : typeof (authBody as Record<string, unknown>)?.error_description === "string"
          ? String((authBody as Record<string, unknown>).error_description)
          : "";
      let message = "Could not create your account. Please try again.";
      if (authResponse.status === 429) message = "Too many sign-up attempts. Please try again later.";
      else if (authResponse.status === 422 && /password/i.test(upstreamMessage)) {
        message = "Please choose a stronger password.";
      } else if (authResponse.status === 400 || authResponse.status === 422) {
        message = "Please check your email address and password.";
      }
      return json({ error: message }, authResponse.status);
    }

    return json(authBody, 200);
  } catch {
    return json({ error: "Unable to reach the sign-up service. Please try again." }, 503);
  } finally {
    clearTimeout(timeoutId);
  }
});
