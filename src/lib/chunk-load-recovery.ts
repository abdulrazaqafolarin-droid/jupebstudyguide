const RECOVERY_KEY = "rutex-chunk-recovery";
const RECOVERY_WINDOW_MS = 10 * 60_000;
const MAX_AUTO_RELOADS = 2;

const CHUNK_ERROR_PATTERN =
  /(failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|failed to load module script|chunkloaderror|loading chunk [\w-]+ failed|unable to preload css|failed to load resource.*\/assets\/)/i;

interface RecoveryState {
  t: number;
  reloads: number;
  resetAt?: number;
}

let recoveryScheduled: "reload" | "reset" | null = null;

/**
 * Chrome, Safari and Firefox each phrase missing lazy chunks differently.
 * Matching all of them lets the app recover after a deployment replaces old
 * hashed chunks while a tab is still running an earlier bundle.
 */
export function isChunkLoadError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === "string"
        ? error
        : "";
  return CHUNK_ERROR_PATTERN.test(message);
}

function readState(now: number): RecoveryState {
  try {
    const raw = window.sessionStorage.getItem(RECOVERY_KEY);
    if (!raw) return { t: now, reloads: 0 };
    const parsed = JSON.parse(raw) as Partial<RecoveryState>;
    if (typeof parsed.t !== "number" || typeof parsed.reloads !== "number") {
      return { t: now, reloads: 0 };
    }
    if (now - parsed.t > RECOVERY_WINDOW_MS) return { t: now, reloads: 0 };
    return {
      t: parsed.t,
      reloads: Math.max(0, parsed.reloads),
      resetAt: typeof parsed.resetAt === "number" ? parsed.resetAt : undefined,
    };
  } catch {
    return { t: now, reloads: 0 };
  }
}

function writeState(state: RecoveryState): void {
  try {
    window.sessionStorage.setItem(RECOVERY_KEY, JSON.stringify(state));
  } catch {
    // Storage blocked — the in-memory guard still prevents a reload loop.
  }
}

/** Adds the one-shot PWA shell recovery flag used by index.html. */
export function buildCacheResetUrl(href = window.location.href): string {
  try {
    const url = new URL(href);
    url.searchParams.set("swreset", "1");
    return url.toString();
  } catch {
    return "/?swreset=1";
  }
}

export function navigateToCacheReset(): void {
  if (typeof window === "undefined") return;
  window.location.replace(buildCacheResetUrl());
}

/**
 * Recover from a stale lazy chunk. First tries up to two normal reloads; if
 * the failure persists it clears the service worker and Cache Storage once,
 * then stops so a truly broken/offline connection cannot loop forever.
 */
export function recoverFromChunkLoadError(): "pending" | "reload" | "reset" | "none" {
  if (typeof window === "undefined") return "none";
  if (recoveryScheduled) return "pending";

  const now = Date.now();
  const state = readState(now);
  if (state.reloads < MAX_AUTO_RELOADS) {
    recoveryScheduled = "reload";
    writeState({ ...state, t: now, reloads: state.reloads + 1 });
    window.setTimeout(() => window.location.reload(), 50);
    return "reload";
  }

  if (!state.resetAt || now - state.resetAt > RECOVERY_WINDOW_MS) {
    recoveryScheduled = "reset";
    writeState({ t: now, reloads: MAX_AUTO_RELOADS, resetAt: now });
    window.setTimeout(() => window.location.replace(buildCacheResetUrl()), 50);
    return "reset";
  }

  return "none";
}

/** Vite emits this when a modulepreload or lazy import fails. */
export function installChunkLoadRecovery(): () => void {
  if (typeof window === "undefined") return () => {};
  const onPreloadError = (event: Event) => {
    event.preventDefault();
    recoverFromChunkLoadError();
  };
  window.addEventListener("vite:preloadError", onPreloadError);
  return () => window.removeEventListener("vite:preloadError", onPreloadError);
}
