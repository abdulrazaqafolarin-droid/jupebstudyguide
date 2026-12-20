/**
 * Whiteboard tutor narration — server-side Fish Audio speech.
 *
 * Keys never reach the client: the browser only sends the text it wants read
 * aloud and receives a short audio blob. This keeps the tutor's voice in sync
 * with the board without leaking the encrypted key vault.
 */

import { supabase } from "@/integrations/supabase/client";
import type { ExamProgramId } from "@/lib/exam-program";
import type { BoardStep } from "@/lib/whiteboard-tutor";

const NARRATION_FUNCTION_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/lesson-narration`;
const MAX_NARRATION_CHARS = 1_200;
// The edge function may spend up to 30s across its Fish key pool; leave room
// for auth/guard/key-resolution overhead so this timeout only cuts truly hung
// requests and never aborts a valid server-side second-key attempt.
const REQUEST_TIMEOUT_MS = 35_000;

/** HTTP failure carrying the status so retries can tell permanent from transient. */
class NarrationHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "NarrationHttpError";
    this.status = status;
  }
}

function narrationErrorMessage(body: string, status: number): string {
  const trimmed = body.trim();
  if (trimmed) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: unknown };
      if (typeof parsed?.error === "string" && parsed.error.trim()) {
        return parsed.error.trim().slice(0, 400);
      }
    } catch {
      // Plain-text body.
    }
    return trimmed.slice(0, 400);
  }
  return `Narration request failed (${status}).`;
}

export type NarrationProgram = ExamProgramId;

export interface NarrationRequest {
  text: string;
  examProgramId?: NarrationProgram;
  /** Optional Fish voice-library id; defaults to the server's teaching voice. */
  voiceId?: string | null;
  signal?: AbortSignal;
}

function cleanNarrationText(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_NARRATION_CHARS);
}

/**
 * Turns one board step into spoken text. Direction tags keep the delivery
 * energetic for ideas and answers without shouting through every line.
 */
export function buildStepNarration(
  step: Pick<BoardStep, "kind" | "label" | "body" | "speak" | "latex" | "visual">,
  index: number,
  total: number,
): string {
  const opener = index === 0
    ? "Let's begin. "
    : index === total - 1 && total > 1
      ? "And that's the lesson. "
      : "";
  const tag = step.kind === "concept" || step.kind === "answer" ? "[excited] " : "";
  const label = step.label?.trim() || `Step ${index + 1}`;
  const spoken = step.speak?.trim()
    ? narrationTextFromLesson(step.speak)
    : narrationTextFromLesson(step.body?.trim() || step.latex?.trim() || "");
  const visual = step.visual
    ? step.visual.kind === "graph"
      ? " The graph is on the board. "
      : step.visual.kind === "geometry3d"
        ? " Look at the solid on the board. "
        : step.visual.kind === "diagram"
          ? " The diagram is on the board. "
          : " The board shows the figure. "
    : "";
  return cleanNarrationText(`${opener}${tag}${label}. ${spoken}${visual}`);
}

/** Removes markdown noise so the spoken narration sounds natural. */
export function narrationTextFromLesson(raw: string): string {
  const withoutBlocks = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/^[-*+]\s+/gm, "")
    .replace(/\$\$([\s\S]*?)\$\$/g, "$1")
    .replace(/\$([^$\n]+)\$/g, "$1")
    .replace(/\\\[([\s\S]*?)\\\]/g, "$1")
    .replace(/\\\((.+?)\\\)/g, "$1");
  return cleanNarrationText(withoutBlocks);
}

/**
 * Requests one block of speech from the server. The returned blob is ready to
 * hand to an HTMLAudioElement; callers own playback and cleanup.
 */
export async function synthesizeNarrationAudio({
  text,
  examProgramId = "jupeb",
  voiceId,
  signal,
}: NarrationRequest): Promise<Blob> {
  const spoken = cleanNarrationText(text);
  if (!spoken) throw new NarrationHttpError(400, "Narration text is empty.");

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new NarrationHttpError(401, "No active session.");

  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  // One controller owns both the caller's abort and the request timeout, so a
  // caller-supplied signal never disables the timeout (or vice versa).
  const controller = new AbortController();
  let timedOut = false;
  const abortFromCaller = () => controller.abort();
  signal?.addEventListener("abort", abortFromCaller, { once: true });
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(NARRATION_FUNCTION_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        text: spoken,
        examProgramId,
        ...(voiceId ? { voiceId } : {}),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new NarrationHttpError(response.status, narrationErrorMessage(detail, response.status));
    }

    const audio = await response.blob();
    if (!audio.size) throw new Error("Narration audio was empty.");
    return audio;
  } catch (error) {
    if (timedOut && !signal?.aborted) {
      throw new DOMException("Narration request timed out", "TimeoutError");
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener("abort", abortFromCaller);
  }
}

const RETRY_DELAYS_MS = [0, 900, 2_500];

/** Permanent failures must fail fast so the board never stalls on them. */
function isPermanentNarrationError(error: unknown): boolean {
  if (error instanceof NarrationHttpError) {
    if (error.status === 429 || error.status === 408 || error.status >= 500) return false;
    if (error.status >= 400 && error.status < 500) return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /no active session|narration text is empty|unauthori[sz]ed|forbidden|programme access/i.test(message);
}

/**
 * Synthesizes speech with a small retry/backoff so one Fish fair-use 429 or a
 * network blip does not break the lesson's voice. Permanent failures (no
 * session, rejected access) fail fast, and the caller's signal aborts
 * immediately.
 */
export async function synthesizeNarrationWithRetry(
  request: NarrationRequest,
  { attempts = RETRY_DELAYS_MS.length }: { attempts?: number } = {},
): Promise<Blob> {
  let lastError: unknown = null;
  for (let index = 0; index < Math.max(1, attempts); index += 1) {
    if (request.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (RETRY_DELAYS_MS[index] > 0) {
      await new Promise<void>((resolve) => {
        const onAbort = () => {
          window.clearTimeout(timer);
          cleanup();
          resolve();
        };
        const cleanup = () => {
          request.signal?.removeEventListener("abort", onAbort);
        };
        const timer = window.setTimeout(() => {
          cleanup();
          resolve();
        }, RETRY_DELAYS_MS[index]);
        request.signal?.addEventListener("abort", onAbort, { once: true });
      });
      if (request.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    }
    try {
      return await synthesizeNarrationAudio(request);
    } catch (error) {
      if (request.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (isPermanentNarrationError(error)) throw error;
      lastError = error;
    }
  }
  throw lastError ?? new Error("Narration request failed.");
}

/** Stable, dependency-free cache key so narration can be pre-buffered per step. */
export function narrationCacheKey(parts: ReadonlyArray<string | number>): string {
  const seed = parts.join("¦");
  let hash = 5381;
  for (let index = 0; index < seed.length; index += 1) {
    hash = ((hash << 5) + hash) ^ seed.charCodeAt(index);
  }
  return (hash >>> 0).toString(36);
}
