import { isTransientAuthVerificationError } from "./auth-session.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("transient Auth verification failures are not treated as revoked sessions", () => {
  assert(
    isTransientAuthVerificationError({ name: "AuthRetryableFetchError", status: 0 }),
    "network errors must be transient",
  );
  assert(
    isTransientAuthVerificationError({ name: "AuthApiError", status: 503 }),
    "5xx Auth responses must be transient",
  );
  assert(
    isTransientAuthVerificationError({ name: "AuthApiError", status: 429 }),
    "rate-limited Auth responses must be transient",
  );
  assert(
    !isTransientAuthVerificationError({ name: "AuthApiError", status: 401 }),
    "invalid tokens stay non-transient",
  );
  assert(
    !isTransientAuthVerificationError({ name: "AuthSessionMissingError", status: 400 }),
    "missing/revoked sessions stay non-transient",
  );
});
