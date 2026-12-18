/**
 * Defer bookkeeping work off the response hot path.
 *
 * In the Supabase edge runtime `EdgeRuntime.waitUntil` keeps the isolate alive
 * until the promise settles without delaying the response. In any other Deno
 * context (unit tests, local `deno run`) we fall back to a plain floating
 * promise with the same failure logging.
 */

declare const EdgeRuntime: { waitUntil?: (promise: Promise<unknown>) => void } | undefined;

export function runInBackground(task: Promise<unknown> | (() => Promise<unknown>)): void {
  const promise = typeof task === "function" ? Promise.resolve().then(task) : task;
  const watched = promise.catch((error) => {
    console.error("[background] task failed:", String(error).slice(0, 200));
  });
  try {
    if (typeof EdgeRuntime !== "undefined" && typeof EdgeRuntime?.waitUntil === "function") {
      EdgeRuntime.waitUntil(watched);
      return;
    }
  } catch {
    // Fall through to the floating fallback.
  }
  void watched;
}
