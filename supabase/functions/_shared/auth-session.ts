/**
 * True when Auth verification failed for a transport/upstream reason rather
 * than because the caller's token or session is invalid. Callers must return
 * 503 and let the client retry instead of signing the user out.
 */
export function isTransientAuthVerificationError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; status?: unknown };
  if (candidate.name === "AuthRetryableFetchError") return true;
  return typeof candidate.status === "number"
    && (candidate.status === 0 || candidate.status === 429 || candidate.status >= 500);
}

// Checks the caller's exact Supabase session against auth.sessions.
// Returns true when active, false when revoked, and null when verification fails.
export async function checkAuthSessionActive(
  supabaseUrl: string,
  anonKey: string,
  accessToken: string,
): Promise<boolean | null> {
  if (!supabaseUrl || !anonKey || !accessToken) return null;

  try {
    const response = await fetch(
      `${supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/current_auth_session_is_active`,
      {
        method: "POST",
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: "{}",
      },
    );
    if (!response.ok) return null;
    const result: unknown = await response.json();
    return result === true;
  } catch {
    return null;
  }
}
