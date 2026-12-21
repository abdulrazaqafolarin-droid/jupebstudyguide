/**
 * Board writing model.
 *
 * Solvely reveals a note at a human reading speed and keeps the reveal
 * monotonic: the text never jumps backwards when an audio segment arrives
 * late. These helpers are pure so the timing can be tested without a DOM.
 */

export const MIN_WRITING_MS = 700;
export const MAX_WRITING_MS = 8_000;
export const MS_PER_GRAPHEME = 58;

/** Splits text into user-perceived characters, not UTF-16 code units. */
export function splitGraphemes(text: string): string[] {
  if (!text) return [];
  const Segmenter = (Intl as unknown as { Segmenter?: new (locale?: string, options?: object) => { segment: (value: string) => Iterable<{ segment: string }> } }).Segmenter;
  if (Segmenter) {
    try {
      const segmenter = new Segmenter(undefined, { granularity: "grapheme" });
      return Array.from(segmenter.segment(text), (entry) => entry.segment);
    } catch {
      // Fall through to code points.
    }
  }
  return Array.from(text);
}

export function countGraphemes(text: string): number {
  return splitGraphemes(text).length;
}

/** `max(700, min(8000, graphemes * 58))`, matching the board's writing speed. */
export function writingDurationMs(
  text: string,
  {
    min = MIN_WRITING_MS,
    max = MAX_WRITING_MS,
    perGrapheme = MS_PER_GRAPHEME,
  }: { min?: number; max?: number; perGrapheme?: number } = {},
): number {
  const count = countGraphemes(text);
  return Math.max(min, Math.min(max, Math.round(count * perGrapheme)));
}

/** Progress at a point in time, clamped 0..1. */
export function progressForElapsed(elapsedMs: number, durationMs: number): number {
  if (!Number.isFinite(elapsedMs) || !Number.isFinite(durationMs) || durationMs <= 0) return 1;
  return Math.max(0, Math.min(1, elapsedMs / durationMs));
}

/** A monotonic reveal: once a character is on the board it never disappears. */
export function monotonicProgress(previous: number, next: number): number {
  const safePrevious = Number.isFinite(previous) ? Math.max(0, Math.min(1, previous)) : 0;
  const safeNext = Number.isFinite(next) ? Math.max(0, Math.min(1, next)) : 0;
  return Math.max(safePrevious, safeNext);
}

/** Number of graphemes visible at a progress value. */
export function revealedGraphemeCount(text: string, progress: number): number {
  const total = countGraphemes(text);
  if (total === 0) return 0;
  if (progress >= 1) return total;
  if (progress <= 0) return 0;
  return Math.min(total, Math.max(0, Math.ceil(total * progress)));
}

/** Returns the visible prefix without splitting a surrogate pair or emoji. */
export function revealText(text: string, progress: number): string {
  const graphemes = splitGraphemes(text);
  return graphemes.slice(0, revealedGraphemeCount(text, progress)).join("");
}

/**
 * Narration captions follow the spoken text. A caption is a sentence (or a
 * clause when a sentence is very long); the active one is chosen by audio
 * progress, so the caption and the voice stay on the same beat.
 */
export function splitCaptionChunks(text: string, maxChars = 96): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [clean];
  const chunks: string[] = [];
  for (const sentence of sentences) {
    const trimmed = sentence.trim();
    if (!trimmed) continue;
    if (trimmed.length <= maxChars) {
      chunks.push(trimmed);
      continue;
    }
    const words = trimmed.split(" ");
    let current = "";
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (next.length > maxChars && current) {
        chunks.push(current);
        current = word;
      } else {
        current = next;
      }
    }
    if (current) chunks.push(current);
  }
  return chunks;
}

/** Index of the caption that should be visible at a playback progress. */
export function captionIndexAtProgress(progress: number, chunkCount: number): number {
  if (chunkCount <= 0) return -1;
  if (!Number.isFinite(progress) || progress <= 0) return 0;
  if (progress >= 1) return chunkCount - 1;
  return Math.min(chunkCount - 1, Math.max(0, Math.floor(progress * chunkCount)));
}

/**
 * Caption index weighted by chunk length. Speech spends roughly the same time
 * per character, so a long sentence stays up longer than a short one and the
 * caption stays aligned with the voice instead of cutting long lines short.
 */
export function captionIndexForChunks(progress: number, chunks: string[]): number {
  if (!chunks.length) return -1;
  if (!Number.isFinite(progress) || progress <= 0) return 0;
  if (progress >= 1) return chunks.length - 1;
  const weights = chunks.map((chunk) => Math.max(1, chunk.trim().length));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let seen = 0;
  for (let index = 0; index < weights.length; index += 1) {
    seen += weights[index];
    if (progress * total < seen) return index;
  }
  return chunks.length - 1;
}

/** Audio duration is unknown until metadata arrives; this is the caption fallback. */
export function estimatedCaptionDurationSeconds(units: number): number {
  return Math.max(0.8, units * 0.075);
}
