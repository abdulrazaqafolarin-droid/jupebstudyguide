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
const REQUEST_TIMEOUT_MS = 20_000;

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
  if (!spoken) throw new Error("Narration text is empty.");

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("No active session.");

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
    signal: signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(detail || `Narration request failed (${response.status}).`);
  }

  const audio = await response.blob();
  if (!audio.size) throw new Error("Narration audio was empty.");
  return audio;
}

const RETRY_DELAYS_MS = [0, 900, 2_500];

/** Permanent failures must fail fast so the board never stalls on them. */
function isPermanentNarrationError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /no active session|narration text is empty|401|403/i.test(message);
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
        const timer = window.setTimeout(resolve, RETRY_DELAYS_MS[index]);
        request.signal?.addEventListener("abort", () => {
          window.clearTimeout(timer);
          resolve();
        }, { once: true });
      });
      if (request.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    }
    try {
      return await synthesizeNarrationAudio(request);
    } catch (error) {
      if (request.signal?.aborted || isPermanentNarrationError(error)) throw error;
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
