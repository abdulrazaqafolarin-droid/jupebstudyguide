import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { createApnsProviderToken, sendApnsAlert, type ApnsConfig } from "../_shared/apns.ts";
import { buildSharedQuizPushMessage } from "../_shared/shared-quiz-push.ts";

// push-shared-quiz — owner notification when an attendee submits (or times
// out on) a shared CBT practice. Invoked by the dispatch_shared_quiz_push
// trigger via pg_net. The body carries only the attempt id; everything else
// is re-read with the service role and claimed atomically so a replay cannot
// send duplicate notifications or reveal whether an attempt exists.

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_PATTERN = /^[a-f0-9]{64}$/i;
const STALE_MS = 30 * 60_000;
const PUSH_CHANNEL = "messages";

const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const APNS_BUNDLE_ID = Deno.env.get("APNS_BUNDLE_ID") || "com.jupeb.master";
const APNS_KEY_ID = Deno.env.get("APNS_KEY_ID") || "";
const APNS_TEAM_ID = Deno.env.get("APNS_TEAM_ID") || "";
const APNS_AUTH_KEY = Deno.env.get("APNS_AUTH_KEY") || "";
const APNS_ENVIRONMENT = (Deno.env.get("APNS_ENVIRONMENT") || "production").toLowerCase();

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

interface AttemptRow {
  id: string;
  quiz_id: string;
  attendee_id: string;
  status: string;
  result: { score?: number } | null;
  submitted_at: string | null;
  owner_notified_at: string | null;
}

interface QuizRow {
  id: string;
  owner_id: string;
  title: string;
  share_token: string;
}

let cachedAccessToken: { token: string; expiresAtMs: number } | null = null;
let cachedApnsToken: { token: string; expiresAtMs: number } | null = null;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function skip(reason: string): Response {
  console.log(`[push-shared-quiz] skipped: ${reason}`);
  return json({ ok: true });
}

function loadServiceAccount(): ServiceAccount {
  const raw = Deno.env.get("FCM_SERVICE_ACCOUNT");
  if (!raw) throw new Error("FCM_SERVICE_ACCOUNT secret is not set");
  const parsed = JSON.parse(raw) as ServiceAccount;
  if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
    throw new Error("FCM_SERVICE_ACCOUNT is missing required fields");
  }
  return parsed;
}

function pemToBytes(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function b64url(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function getAccessToken(sa: ServiceAccount): Promise<string> {
  const nowMs = Date.now();
  if (cachedAccessToken && cachedAccessToken.expiresAtMs > nowMs + 60_000) {
    return cachedAccessToken.token;
  }
  const iat = Math.floor(nowMs / 1000);
  const header = b64url(
    new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })),
  );
  const claims = b64url(
    new TextEncoder().encode(
      JSON.stringify({
        iss: sa.client_email,
        scope: FCM_SCOPE,
        aud: OAUTH_TOKEN_URL,
        iat,
        exp: iat + 3600,
      }),
    ),
  );
  const unsigned = `${header}.${claims}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToBytes(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsigned),
  );
  const assertion = `${unsigned}.${b64url(signature)}`;
  const res = await fetch(OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body:
      `grant_type=${encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")}` +
      `&assertion=${encodeURIComponent(assertion)}`,
  });
  if (!res.ok) {
    throw new Error(`OAuth token exchange failed: ${res.status} ${await res.text()}`);
  }
  const payload = (await res.json()) as { access_token: string; expires_in?: number };
  cachedAccessToken = {
    token: payload.access_token,
    expiresAtMs: nowMs + Number(payload.expires_in ?? 3600) * 1000,
  };
  return cachedAccessToken.token;
}

function loadApnsConfig(): ApnsConfig | null {
  if (!APNS_KEY_ID || !APNS_TEAM_ID || !APNS_AUTH_KEY) return null;
  if (!/^[A-Z0-9]{10}$/.test(APNS_KEY_ID) || !/^[A-Z0-9]{10}$/.test(APNS_TEAM_ID)) {
    throw new Error("APNs key ID or team ID has an invalid format");
  }
  if (!/^[A-Za-z0-9.-]+$/.test(APNS_BUNDLE_ID)) {
    throw new Error("APNs bundle ID has an invalid format");
  }
  return {
    keyId: APNS_KEY_ID,
    teamId: APNS_TEAM_ID,
    bundleId: APNS_BUNDLE_ID,
    privateKey: APNS_AUTH_KEY.replace(/\\n/g, "\n"),
    environment: APNS_ENVIRONMENT === "sandbox" ? "sandbox" : "production",
  };
}

async function getApnsProviderToken(config: ApnsConfig): Promise<string> {
  const nowMs = Date.now();
  if (cachedApnsToken && cachedApnsToken.expiresAtMs > nowMs + 60_000) {
    return cachedApnsToken.token;
  }
  const token = await createApnsProviderToken(config, nowMs);
  cachedApnsToken = { token, expiresAtMs: nowMs + 50 * 60_000 };
  return token;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  try {
    const payload = (await req.json()) as { attempt_id?: unknown };
    const attemptId =
      typeof payload.attempt_id === "string" && UUID_PATTERN.test(payload.attempt_id.trim())
        ? payload.attempt_id.trim()
        : null;
    if (!attemptId) return json({ error: "attempt_id required" }, 400);

    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: attemptData, error: attemptError } = await admin
      .from("shared_quiz_attempts")
      .select("id, quiz_id, attendee_id, status, result, submitted_at, owner_notified_at")
      .eq("id", attemptId)
      .maybeSingle();
    if (attemptError) {
      console.error("[push-shared-quiz] attempt lookup failed:", attemptError.message);
      return json({ error: "internal error" }, 500);
    }
    const attempt = attemptData as AttemptRow | null;
    if (!attempt) return skip("no-attempt");
    if (attempt.status !== "submitted" && attempt.status !== "expired") return skip("not-final");
    if (attempt.owner_notified_at) return skip("already-notified");
    const submittedAtMs = attempt.submitted_at ? Date.parse(attempt.submitted_at) : NaN;
    if (!Number.isFinite(submittedAtMs) || Date.now() - submittedAtMs > STALE_MS) {
      return skip("stale");
    }

    const [quizRes, attendeeProfileRes] = await Promise.all([
      admin
        .from("shared_quizzes")
        .select("id, owner_id, title, share_token")
        .eq("id", attempt.quiz_id)
        .maybeSingle(),
      admin
        .from("profiles")
        .select("display_name")
        .eq("user_id", attempt.attendee_id)
        .maybeSingle(),
    ]);
    const quiz = quizRes.data as QuizRow | null;
    if (quizRes.error || !quiz) {
      console.error("[push-shared-quiz] quiz lookup failed:", quizRes.error?.message);
      return skip("no-quiz");
    }
    if (!TOKEN_PATTERN.test(quiz.share_token)) return skip("bad-token");

    const [tokenRes, subsRes] = await Promise.all([
      admin
        .from("device_tokens")
        .select("token, platform")
        .eq("user_id", quiz.owner_id),
      admin
        .from("notification_subscriptions")
        .select("endpoint, p256dh, auth")
        .eq("user_id", quiz.owner_id),
    ]);
    if (tokenRes.error) console.warn("[push-shared-quiz] device tokens lookup failed:", tokenRes.error.message);
    if (subsRes.error) console.warn("[push-shared-quiz] web subscriptions lookup failed:", subsRes.error.message);
    const tokenRows = (tokenRes.data ?? []) as Array<{ token: string; platform: string }>;
    const webSubs = (subsRes.data ?? []) as Array<{ endpoint: string; p256dh: string; auth: string }>;
    if (tokenRows.length === 0 && webSubs.length === 0) return skip("no-targets");

    // Atomically claim the attempt before sending so a retried trigger or a
    // forged public call can never pop the owner's device twice.
    const { data: claimed, error: claimError } = await admin
      .from("shared_quiz_attempts")
      .update({ owner_notified_at: new Date().toISOString() })
      .eq("id", attempt.id)
      .is("owner_notified_at", null)
      .eq("status", attempt.status)
      .select("id")
      .maybeSingle();
    if (claimError) {
      console.error("[push-shared-quiz] claim failed:", claimError.message);
      return json({ error: "internal error" }, 500);
    }
    if (!claimed) return skip("claim-race");

    const attendeeName =
      typeof attendeeProfileRes.data?.display_name === "string"
        ? attendeeProfileRes.data.display_name
        : null;
    const score =
      attempt.result && typeof attempt.result.score === "number"
        ? attempt.result.score
        : null;
    const message = buildSharedQuizPushMessage({
      quizId: quiz.id,
      quizTitle: quiz.title,
      shareToken: quiz.share_token,
      attemptId: attempt.id,
      attendeeName,
      score,
      status: attempt.status === "expired" ? "expired" : "submitted",
    });

    const androidRows = tokenRows.filter((row) => row.platform !== "ios");
    const iosRows = tokenRows.filter((row) => row.platform === "ios");
    const deadTokens: string[] = [];
    let sent = 0;

    // FCM for Android. Notification + data keys so background delivery uses
    // the system tray and foreground delivery is rebuilt by the native
    // messaging service with the same title, body and tap routing.
    if (androidRows.length > 0) {
      try {
        const serviceAccount = loadServiceAccount();
        const accessToken = await getAccessToken(serviceAccount);
        const endpoint =
          `https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`;
        await Promise.all(
          androidRows.map(async (row) => {
            const res = await fetch(endpoint, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${accessToken}`,
              },
              body: JSON.stringify({
                message: {
                  token: row.token,
                  notification: { title: message.title, body: message.body },
                  data: message.data,
                  android: {
                    priority: "HIGH",
                    ttl: "86400s",
                    notification: {
                      channel_id: PUSH_CHANNEL,
                      sound: "default",
                      tag: `shared_quiz_${quiz.id}`,
                    },
                  },
                },
              }),
            });
            if (res.ok) {
              sent++;
              return;
            }
            const errText = await res.text();
            const lower = errText.toLowerCase();
            if (
              res.status === 404 ||
              lower.includes("unregistered") ||
              lower.includes("notregistered") ||
              lower.includes("registration token")
            ) {
              deadTokens.push(row.token);
            }
            console.warn(
              `[push-shared-quiz] FCM send failed (${res.status}): ${errText.split(row.token).join("***").slice(0, 200)}`,
            );
          }),
        );
      } catch (error) {
        console.error("[push-shared-quiz] FCM unavailable:", error);
      }
    }

    // APNs for iOS devices.
    if (iosRows.length > 0) {
      try {
        const apnsConfig = loadApnsConfig();
        if (!apnsConfig) {
          console.warn("[push-shared-quiz] APNs secrets are not configured; skipping iOS pushes");
        } else {
          const providerToken = await getApnsProviderToken(apnsConfig);
          await Promise.all(
            iosRows.map(async (row) => {
              try {
                const result = await sendApnsAlert(
                  row.token,
                  message.title,
                  message.body,
                  message.data,
                  apnsConfig,
                  providerToken,
                );
                if (result.ok) {
                  sent++;
                  return;
                }
                if (result.status === 410 && result.reason === "Unregistered") {
                  deadTokens.push(row.token);
                }
                console.warn(`[push-shared-quiz] APNs send failed (${result.status}): ${result.reason || "unknown"}`);
              } catch {
                console.warn("[push-shared-quiz] APNs request failed");
              }
            }),
          );
        }
      } catch (error) {
        console.error("[push-shared-quiz] APNs unavailable:", error);
      }
    }

    if (deadTokens.length > 0) {
      await admin.from("device_tokens").delete().in("token", [...new Set(deadTokens)]);
    }

    // Web Push for browser/PWA owners. The service worker handles click
    // routing to /shared-quiz/<token> from data.url.
    if (webSubs.length > 0) {
      const vapidPublic = Deno.env.get("VAPID_PUBLIC_KEY") || "";
      const vapidPrivate = Deno.env.get("VAPID_PRIVATE_KEY") || "";
      const vapidSubject = Deno.env.get("VAPID_SUBJECT") || "mailto:push@jupebmaster.app";
      if (!vapidPublic || !vapidPrivate) {
        console.warn("[push-shared-quiz] VAPID keys not set — skipping Web Push");
      } else {
        webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);
        const deadEndpoints: string[] = [];
        await Promise.all(
          webSubs.map(async (sub) => {
            try {
              await webpush.sendNotification(
                { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
                JSON.stringify({
                  title: message.title,
                  body: message.body,
                  data: message.data,
                  tag: `shared_quiz_${quiz.id}`,
                  requireInteraction: true,
                }),
              );
              sent++;
            } catch (err) {
              const status = (err as { statusCode?: number }).statusCode;
              if (status === 404 || status === 410) deadEndpoints.push(sub.endpoint);
              else console.warn(`[push-shared-quiz] web push failed (${status ?? "unknown"})`);
            }
          }),
        );
        if (deadEndpoints.length > 0) {
          await admin.from("notification_subscriptions").delete().in("endpoint", deadEndpoints);
        }
      }
    }

    console.log("[push-shared-quiz] dispatched", {
      attempt_id: attempt.id,
      sent,
      android_targets: androidRows.length,
      ios_targets: iosRows.length,
      web_targets: webSubs.length,
      dead_tokens: deadTokens.length,
    });
    return json({ ok: true });
  } catch (err) {
    console.error("[push-shared-quiz] error:", err);
    return json({ error: "internal error" }, 500);
  }
});
