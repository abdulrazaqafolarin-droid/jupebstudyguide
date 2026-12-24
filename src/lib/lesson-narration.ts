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
 * Turns a board step into spoken text. Direction tags keep the delivery
 * energetic for ideas and answers without shouting through every line. A
 * model-written `speak` line is preferred because it carries the reasoning
 * the board text leaves out.
 */
export function buildStepNarration(
  step: Pick<BoardStep, "kind" | "label" | "body" | "speak" | "latex" | "visual">,
  index: number,
  total: number,
): string {
  const hasCustomSpeak = Boolean(step.speak?.trim());
  const opener = index === 0
    ? "Let's begin. "
    : index === total - 1 && total > 1 && !hasCustomSpeak
      ? "And that's the lesson. "
      : "";
  const tag = step.kind === "concept" || step.kind === "answer" ? "[excited] " : "";
  const label = step.label?.trim() || `Step ${index + 1}`;
  const spoken = hasCustomSpeak
    ? narrationTextFromLesson(step.speak!.trim())
    : narrationTextFromLesson(step.body?.trim() || step.latex?.trim() || "");
  const visual = step.visual
    ? step.visual.kind === "graph"
      ? " The graph is on the board. "
      : step.visual.kind === "geometry3d"
        ? " Look at the solid on the board. "
        : step.visual.kind === "diagram"
          ? " The diagram is on the board. "
          : step.visual.kind === "interactive"
            ? " Try the simulation on the board. "
            : step.visual.kind === "table"
              ? " The table on the board compares them. "
              : step.visual.kind === "chemistry"
                ? " The balanced equation is on the board. "
                : step.visual.kind === "timeline"
                  ? " Follow the stages on the board. "
                  : " The board shows the figure. "
    : "";
  if (hasCustomSpeak) {
    return cleanNarrationText(`${opener}${tag}${label}.${visual} ${spoken}`);
  }
  return cleanNarrationText(`${opener}${tag}${label}. ${spoken}${visual}`);
}

/** Converts common LaTeX commands into words a speech engine can read. */
export function speakableMath(raw: string): string {
  let text = raw;
  // Resolve fractions, roots and text wrappers first; loop for nesting.
  for (let pass = 0; pass < 3; pass += 1) {
    const next = text
      .replace(/\\[dt]?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, " $1 over $2 ")
      .replace(/\\sqrt\s*\{([^{}]+)\}/g, " square root of $1 ")
      .replace(/\\(?:text|mathrm|operatorname|mathbf|mathit)\s*\{([^{}]+)\}/g, " $1 ")
      .replace(/\\vec\s*\{([^{}]+)\}/g, " vector $1 ")
      .replace(/\\hat\s*\{([^{}]+)\}/g, " $1 hat ")
      .replace(/\\(?:overline|bar)\s*\{([^{}]+)\}/g, " $1 bar ");
    if (next === text) break;
    text = next;
  }
  return text
    .replace(/\\[,;:!]/g, " ")
    .replace(/\\(?:quad|qquad)\b/g, " ")
    .replace(/\^\{?2\}?/g, " squared ")
    .replace(/\^\{?3\}?/g, " cubed ")
    .replace(/\^\{?([^{}\s]+)\}?/g, " to the power of $1 ")
    .replace(/_\{?([^{}\s]+)\}?/g, " sub $1 ")
    .replace(/\\times|\\cdot/g, " times ")
    .replace(/\\div/g, " divided by ")
    .replace(/\\pm/g, " plus or minus ")
    .replace(/\\leq?|≤/g, " less than or equal to ")
    .replace(/\\geq?|≥/g, " greater than or equal to ")
    .replace(/\\neq?|≠/g, " not equal to ")
    .replace(/\\approx/g, " approximately ")
    .replace(/\\(?:rightarrow|to|Rightarrow)/g, " gives ")
    .replace(/\\Delta/g, " delta ")
    .replace(/\\theta/g, " theta ")
    .replace(/\\alpha/g, " alpha ")
    .replace(/\\beta/g, " beta ")
    .replace(/\\lambda/g, " lambda ")
    .replace(/\\mu/g, " mu ")
    .replace(/\\pi/g, " pi ")
    .replace(/\\infty/g, " infinity ")
    .replace(/\\propto/g, " proportional to ")
    .replace(/\\therefore/g, " therefore ")
    .replace(/\\because/g, " because ")
    .replace(/\\angle/g, " angle ")
    .replace(/\\perp/g, " perpendicular to ")
    .replace(/\\parallel/g, " parallel to ")
    .replace(/\\sin\b/g, " sine ")
    .replace(/\\cos\b/g, " cosine ")
    .replace(/\\tan\b/g, " tangent ")
    .replace(/\\ln\b/g, " natural log ")
    .replace(/\\log\b/g, " log ")
    .replace(/\\exp\b/g, " exponential ")
    .replace(/\\degree|\\circ/g, " degrees ")
    .replace(/\\%/g, " percent ")
    .replace(/\\[a-zA-Z]+/g, " ")
    .replace(/[{}]/g, " ");
}

/** Removes markdown and maths notation so the narration sounds natural. */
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
  return cleanNarrationText(speakableMath(withoutBlocks));
}

/**
 * Removes delivery directions such as "[excited]" from on-screen captions.
 * The directions stay in the request sent to the voice service; only the
 * visible caption drops them so students never read raw tags.
 */
export function captionTextFromNarration(text: string): string {
  return text
    .replace(/\[[a-z]{2,}(?:[ _-][a-z]+){0,3}\]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The exact words a board step contributes to the transcript. This is the
 * same cleaned text sent to the speech service minus delivery directions, so
 * the transcript and the voice can never drift apart in a live lesson.
 */
export function stepTranscriptText(
  step: Pick<BoardStep, "kind" | "label" | "body" | "speak" | "latex" | "visual">,
  index: number,
  total: number,
): string {
  return captionTextFromNarration(narrationTextFromLesson(buildStepNarration(step, index, total)));
}

/** Builds the spoken transcript paragraphs for a board turn. */
export function buildBoardTranscript(
  steps: ReadonlyArray<BoardStep>,
  startIndex = 0,
  total = steps.length,
): string {
  const from = Math.min(steps.length, Math.max(0, Math.floor(startIndex)));
  return steps
    .slice(from)
    .map((step, offset) => stepTranscriptText(step, from + offset, total))
    .filter(Boolean)
    .join("\n\n");
}

/** The spoken version of a <lesson> reply, used for single-answer narration. */
export function spokenTranscriptFromLesson(rawLesson: string): string {
  return captionTextFromNarration(narrationTextFromLesson(rawLesson));
}

export interface NarrationWordToken {
  text: string;
  /** Normalised start of this word inside its beat, 0..1. */
  start: number;
  /** Normalised end of this word inside its beat, 0..1. */
  end: number;
}

function narrationWordWeight(text: string): number {
  const letters = text.replace(/[^A-Za-z0-9]/g, "").length;
  let weight = 1.8 + Math.max(1, letters) * 0.62;
  if (/[.!?]["')\]]?$/.test(text)) weight += 3.2;
  else if (/[,;:]["')\]]?$/.test(text)) weight += 1.4;
  else if (/[—–-]$/.test(text)) weight += 0.8;
  return weight;
}

/**
 * Splits spoken text into words with estimated relative speaking time. Speech
 * audio from the service has no word timestamps, so timing is weighted by
 * word length and punctuation; that keeps the highlight moving at a natural
 * reading pace and makes word-by-word progress deterministic and testable.
 */
export function narrationWordTokens(text: string): NarrationWordToken[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const weights = tokens.map(narrationWordWeight);
  const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  let cursor = 0;
  return tokens.map((token, index) => {
    const start = cursor / total;
    cursor += weights[index];
    return { text: token, start, end: cursor / total };
  });
}

/** Returns the 0-based active word for a beat's playback progress. */
export function narrationWordIndex(tokens: ReadonlyArray<NarrationWordToken>, progress: number): number {
  if (!tokens.length) return -1;
  if (!Number.isFinite(progress) || progress <= 0) return 0;
  if (progress >= 1) return tokens.length - 1;
  for (let index = 0; index < tokens.length; index += 1) {
    if (progress < tokens[index].end) return index;
  }
  return tokens.length - 1;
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

    let audio: Blob;
    try {
      audio = await response.blob();
    } catch {
      // The server succeeded but this device could not read the body (for
      // example, blob storage is out of memory). Retrying would burn another
      // synthesis request for the same failure; let the board move on muted.
      throw new NarrationHttpError(422, "Narration audio could not be read on this device.");
    }
    if (!audio.size) {
      throw new NarrationHttpError(422, "Narration audio was empty.");
    }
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
