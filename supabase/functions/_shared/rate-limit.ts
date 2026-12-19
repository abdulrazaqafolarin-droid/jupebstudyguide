// Shared durable rate limiting for edge functions, backed by the
// `consume_rate_limit` SQL RPC (migration 20261219140100).

export interface RateLimitRpcClient {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: unknown }>;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfter: number;
  unavailable?: boolean;
}

export function clientIp(req: Request): string {
  // Supabase's edge gateway supplies these headers; never trust a client
  // supplied X-Forwarded-For chain.
  return req.headers.get("cf-connecting-ip")?.trim()
    || req.headers.get("x-real-ip")?.trim()
    || "unknown";
}

export async function keyedHash(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function consumeRateLimit(
  admin: RateLimitRpcClient,
  bucket: string,
  subject: string,
  max: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const { data, error } = await admin.rpc("consume_rate_limit", {
    p_bucket: bucket,
    p_subject: subject,
    p_max: max,
    p_window_seconds: windowSeconds,
  });

  if (error) {
    return { allowed: false, remaining: 0, retryAfter: 60, unavailable: true };
  }

  // The RPC returns a single-row table (array in PostgREST) or an object.
  const row = (Array.isArray(data) ? data[0] : data) as
    | { allowed?: boolean; remaining?: number; retry_after?: number }
    | null
    | undefined;

  if (!row || typeof row.allowed !== "boolean") {
    return { allowed: false, remaining: 0, retryAfter: 60, unavailable: true };
  }

  return {
    allowed: row.allowed,
    remaining: Math.max(0, Number(row.remaining) || 0),
    retryAfter: Math.max(1, Number(row.retry_after) || 60),
  };
}
