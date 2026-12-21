import { Capacitor } from "@capacitor/core";

/**
 * Fire-and-forget client telemetry for understanding real-device usage and the
 * app/WebView lifecycle. It is deliberately independent of the Supabase client
 * so a slow/blocked auth fetch can never stall a telemetry write, and so the
 * write path has no type coupling to the generated Database schema.
 *
 * Contract:
 *  - No personal data: screen names only (dynamic ids collapsed), never message
 *    or question content.
 *  - The table is insert-only for the publishable key; rows are read with the
 *    service role for diagnostics.
 *  - Every failure is swallowed. Telemetry must never break the app.
 */

const TABLE = "client_telemetry";
const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, "");
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

const SESSION_KEY = "rutex.telemetry.session";
const OPT_OUT_KEY = "rutex.telemetry.opt-out";
const MAX_QUEUE = 40;
const FLUSH_INTERVAL_MS = 12_000;

export type TelemetryPayload = Record<string, unknown>;

type TelemetryRow = {
  session_id: string;
  event: string;
  screen: string | null;
  app_version: string | null;
  platform: string;
  payload: TelemetryPayload;
};

let sessionId = "";
let appVersion: string | null = null;
let queue: TelemetryRow[] = [];
let started = false;
let flushTimer: ReturnType<typeof setInterval> | null = null;

function telemetryEnabled(): boolean {
  try {
    return localStorage.getItem(OPT_OUT_KEY) !== "1";
  } catch {
    return true;
  }
}

function makeId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    // fall through to the manual generator
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function currentSession(): string {
  if (sessionId) return sessionId;
  try {
    const stored = sessionStorage.getItem(SESSION_KEY);
    if (stored) {
      sessionId = stored;
      return sessionId;
    }
  } catch {
    // sessionStorage can be unavailable in some WebView modes
  }
  sessionId = makeId();
  try {
    sessionStorage.setItem(SESSION_KEY, sessionId);
  } catch {
    // ignore
  }
  return sessionId;
}

function devicePayload(): TelemetryPayload {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const scr = typeof screen !== "undefined" ? screen : undefined;
  const navWithMemory = nav as (Navigator & { deviceMemory?: number }) | undefined;
  return {
    ua: nav?.userAgent ?? "",
    lang: nav?.language ?? "",
    dpr: typeof window !== "undefined" ? window.devicePixelRatio : 0,
    vw: typeof window !== "undefined" ? window.innerWidth : 0,
    vh: typeof window !== "undefined" ? window.innerHeight : 0,
    sw: scr?.width ?? 0,
    sh: scr?.height ?? 0,
    cores: nav?.hardwareConcurrency ?? 0,
    mem: navWithMemory?.deviceMemory ?? 0,
    online: nav?.onLine ?? true,
  };
}

/** Collapse dynamic ids so screens group cleanly and no identifiers leak. */
export function screenName(pathname: string): string {
  return pathname
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "/:id")
    // 64-hex share tokens are bearer capabilities: never send them verbatim.
    .replace(/\/[0-9a-f]{64}(?=[/?#]|$)/gi, "/:token")
    .replace(/\/\d{4,}/g, "/:n")
    .slice(0, 160);
}

/**
 * Keep just enough of a stack trace to locate a runtime failure without
 * retaining query strings, share tokens or unbounded error payloads.
 */
export function sanitizeTelemetryStack(raw: unknown, maxChars = 2400): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const lines = trimmed
    .split(/\r?\n/)
    .slice(0, 24)
    .map((line) =>
      line
        .replace(/(https?:\/\/[^\s)?#]+)[?#]([^\s)]*)/g, (_match, base: string, tail: string) => {
          const location = tail.match(/(:\d+:\d+)$/);
          return base + (location ? location[1] : "");
        })
        .replace(/[0-9a-f]{64}/gi, ":token")
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id")
        .trim()
        .slice(0, 320),
    );
  return lines.join("\n").slice(0, maxChars);
}

export function initTelemetry(version: string | null): void {
  if (started) return;
  started = true;
  appVersion = version;
  if (!telemetryEnabled()) return;
  currentSession();
  if (typeof window !== "undefined" && flushTimer == null) {
    flushTimer = setInterval(() => {
      void flush();
    }, FLUSH_INTERVAL_MS);
  }
}

export function isTelemetryOptedOut(): boolean {
  return !telemetryEnabled();
}

export function setTelemetryOptOut(optOut: boolean): void {
  try {
    localStorage.setItem(OPT_OUT_KEY, optOut ? "1" : "0");
  } catch {
    // ignore
  }
  if (optOut) queue = [];
}

export function track(
  event: string,
  payload: TelemetryPayload = {},
  screen: string | null = null,
): void {
  if (!telemetryEnabled()) return;
  queue.push({
    session_id: currentSession(),
    event: event.slice(0, 64),
    screen,
    app_version: appVersion,
    platform: Capacitor.getPlatform(),
    payload: { ts: Date.now(), ...devicePayload(), ...payload },
  });
  if (queue.length >= MAX_QUEUE) void flush();
}

export async function flush(keepalive = false): Promise<void> {
  if (!SUPABASE_URL || !SUPABASE_KEY || queue.length === 0) return;
  const batch = queue.splice(0, MAX_QUEUE);
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/${TABLE}`, {
      method: "POST",
      keepalive,
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(batch),
    });
  } catch {
    // Drop the batch. Diagnostics are best-effort; the app is the priority.
  }
}
