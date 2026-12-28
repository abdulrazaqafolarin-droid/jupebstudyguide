/**
 * Whiteboard tutor narration — server-side Fish Audio speech.
 *
 * Keys never reach the client: the browser only sends the text it wants read
 * aloud and receives a short audio blob. This keeps the tutor's voice in sync
 * with the board without leaking the encrypted key vault.
 */

import { supabase } from "@/integrations/supabase/client";
import type { ExamProgramId } from "@/lib/exam-program";
import {
  blocksPlainText,
  parseBoardMarkdown,
  type BoardBlock,
  type BoardInline,
} from "@/lib/board-markdown";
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
  /** Use Fish's low-latency mode for short live voice-call sentences. */
  latency?: "low" | "balanced" | "normal";
  signal?: AbortSignal;
}

function cleanNarrationText(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_NARRATION_CHARS);
}

export type StepNarrationSource = "transcript" | "board";

export interface StepNarrationSegment {
  /** Where the student should look while this beat is spoken. */
  source: StepNarrationSource;
  /** Clean caption text for this beat. */
  text: string;
  /** Normalised start/end of this beat inside the whole step caption. */
  start: number;
  end: number;
  /**
   * Board-only: maps each spoken word in this segment to a flattened board
   * word index. Missing or unmatched words are -1 and simply skip highlight.
   */
  boardTokens?: number[];
}

export interface StepNarrationPlan {
  /** Exact text sent to the speech service (may carry delivery directions). */
  text: string;
  /** Exact visible transcript caption, directions removed. */
  caption: string;
  segments: StepNarrationSegment[];
}

export interface StepNarrationHighlight {
  source: StepNarrationSource;
  segmentIndex: number;
  wordIndex: number;
  /** Flattened board token index when the active beat is on the board. */
  boardTokenIndex: number | null;
}

export interface BoardNarrationUnit {
  /** Spoken words represented by one rendered board unit (usually one word). */
  tokens: string[];
}

const BOARD_MARKER_RE = /\[board\]([\s\S]*?)\[\/board\]/gi;
const BOARD_TAG_RE = /\[\s*\/?\s*board\b[^\]]*\]/gi;
const BOARD_DANGLING_TAG_RE = /\[\s*\/?\s*board\b/gi;

/**
 * Removes model-authored board narration markers from any text that will be
 * shown to the student. Malformed or misplaced markers inside body/label
 * fields are stripped too, so a stray tag can never leak onto the board.
 */
export function stripBoardNarrationMarkers(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(BOARD_TAG_RE, " ")
    .replace(BOARD_DANGLING_TAG_RE, " ")
    .replace(/[ \t]{2,}/g, " ");
}

function splitSpokenSentences(text: string): string[] {
  return (text.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) ?? [text])
    .map((sentence) => sentence.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function wordsOf(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

function visualCue(step: Pick<BoardStep, "visual">): string {
  if (!step.visual) return "";
  switch (step.visual.kind) {
    case "graph":
      return " The graph is on the board. ";
    case "geometry3d":
      return " Look at the solid on the board. ";
    case "diagram":
      return " The diagram is on the board. ";
    case "interactive":
      return " Try the simulation on the board. ";
    case "table":
      return " The table on the board compares them. ";
    case "chemistry":
      return " The balanced equation is on the board. ";
    case "timeline":
      return " Follow the stages on the board. ";
    default:
      return " The board shows the figure. ";
  }
}

function splitInlineUnits(tokens: BoardInline[], units: BoardNarrationUnit[]): void {
  for (const token of tokens) {
    if (token.type === "text" || token.type === "code") {
      for (const part of stripBoardNarrationMarkers(token.text).split(/\s+/)) {
        if (part) units.push({ tokens: [part] });
      }
      continue;
    }
    if (token.type === "math") {
      units.push({ tokens: wordsOf(narrationTextFromLesson(token.latex)) });
      continue;
    }
    if (token.type === "break") continue;
    splitInlineUnits(token.children, units);
  }
}

/**
 * Mirror of the rendered board text in reading order. BoardRichText wraps each
 * unit with the same id so a spoken board beat can light up the exact word (or
 * formula) the student is hearing.
 */
export function boardNarrationUnits(blocks: BoardBlock[]): BoardNarrationUnit[] {
  const units: BoardNarrationUnit[] = [];
  for (const block of blocks) {
    switch (block.type) {
      case "heading":
      case "paragraph":
      case "quote":
        splitInlineUnits(block.children, units);
        break;
      case "list":
        for (const item of block.items) splitInlineUnits(item, units);
        break;
      case "code":
        units.push({ tokens: wordsOf(narrationTextFromLesson(block.code)) });
        break;
      case "math":
        units.push({ tokens: wordsOf(narrationTextFromLesson(block.latex)) });
        break;
      case "table":
        for (const cell of block.headers) splitInlineUnits(cell, units);
        for (const row of block.rows) {
          for (const cell of row) splitInlineUnits(cell, units);
        }
        break;
      case "divider":
        break;
    }
  }
  return units;
}

export function boardNarrationUnitsForBody(body: string): BoardNarrationUnit[] {
  return boardNarrationUnits(parseBoardMarkdown(stripBoardNarrationMarkers(body ?? "")));
}

export function flattenBoardNarrationUnits(
  units: ReadonlyArray<BoardNarrationUnit>,
): Array<{ text: string; unitIndex: number }> {
  const output: Array<{ text: string; unitIndex: number }> = [];
  units.forEach((unit, unitIndex) => {
    for (const token of unit.tokens) output.push({ text: token, unitIndex });
  });
  return output;
}

/** Which rendered unit owns a flattened spoken token, if any. */
export function boardNarrationUnitForToken(
  units: ReadonlyArray<BoardNarrationUnit>,
  tokenIndex: number | null | undefined,
): number | null {
  if (tokenIndex == null || !Number.isFinite(tokenIndex) || tokenIndex < 0) return null;
  let cursor = 0;
  for (let unitIndex = 0; unitIndex < units.length; unitIndex += 1) {
    const length = units[unitIndex].tokens.length;
    if (tokenIndex < cursor + length) return length > 0 ? unitIndex : null;
    cursor += length;
  }
  return null;
}

function boardTokenKey(token: string): string {
  const normalized = token.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
  return normalized || token.toLowerCase();
}

function matchBoardSegment(
  segmentText: string,
  boardTokens: ReadonlyArray<{ text: string; unitIndex: number }>,
  cursor: number,
): { targets: number[]; nextCursor: number } {
  const spoken = wordsOf(segmentText);
  if (!spoken.length || !boardTokens.length) {
    return { targets: spoken.map(() => -1), nextCursor: cursor };
  }
  const spokenKeys = spoken.map(boardTokenKey);
  const boardKeys = boardTokens.map((token) => boardTokenKey(token.text));
  const starts = [
    Math.min(boardTokens.length, Math.max(0, cursor)),
    ...Array.from({ length: Math.min(boardTokens.length, Math.max(0, cursor)) }, (_, i) => i),
  ];
  for (const start of starts) {
    if (start + spokenKeys.length > boardKeys.length) continue;
    let matches = true;
    for (let index = 0; index < spokenKeys.length; index += 1) {
      if (boardKeys[start + index] !== spokenKeys[index]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      return {
        targets: spokenKeys.map((_, index) => start + index),
        nextCursor: start + spokenKeys.length,
      };
    }
  }
  // The model normally quotes the board exactly. If it paraphrases or joins
  // two phrases, keep the matching words in order and skip only the words that
  // are not on the board.
  const targets: number[] = [];
  let searchFrom = Math.max(0, cursor);
  let last = -1;
  for (const key of spokenKeys) {
    let found = -1;
    for (let index = searchFrom; index < boardKeys.length; index += 1) {
      if (boardKeys[index] === key) {
        found = index;
        break;
      }
    }
    if (found < 0 && searchFrom > 0) {
      for (let index = 0; index < searchFrom; index += 1) {
        if (boardKeys[index] === key) {
          found = index;
          break;
        }
      }
    }
    targets.push(found);
    if (found >= 0) {
      last = found;
      searchFrom = found + 1;
    }
  }
  return { targets, nextCursor: last >= 0 ? last + 1 : cursor };
}

function parseMarkedSpeak(
  raw: string,
  step: Pick<BoardStep, "body" | "latex">,
): Array<{ source: StepNarrationSource; text: string }> {
  const segments: Array<{ source: StepNarrationSource; text: string }> = [];
  const push = (source: StepNarrationSource, rawText: string) => {
    const text = captionTextFromNarration(narrationTextFromLesson(rawText));
    if (text) segments.push({ source, text });
  };
  let cursor = 0;
  let marked = false;
  for (const match of raw.matchAll(BOARD_MARKER_RE)) {
    const index = match.index ?? 0;
    if (index > cursor) push("transcript", raw.slice(cursor, index));
    marked = true;
    push("board", match[1] ?? "");
    cursor = index + match[0].length;
  }
  if (marked) {
    if (cursor < raw.length) push("transcript", raw.slice(cursor));
    return segments;
  }

  // Backward-compatible fallback for lessons generated before the model was
  // asked for [board] markers: weave the board's own words into the spoken
  // explanation instead of leaving the board silent.
  const spoken = captionTextFromNarration(narrationTextFromLesson(raw));
  if (!spoken) return [];
  const boardSource = step.body?.trim() || step.latex?.trim() || "";
  const board = captionTextFromNarration(narrationTextFromLesson(boardSource));
  if (!board) return [{ source: "transcript", text: spoken }];
  const sentences = splitSpokenSentences(spoken);
  if (sentences.length <= 1) {
    return [
      { source: "transcript", text: spoken },
      { source: "board", text: board },
    ];
  }
  const splitAt = Math.max(1, Math.floor(sentences.length / 2));
  return [
    { source: "transcript", text: sentences.slice(0, splitAt).join(" ") },
    { source: "board", text: board },
    { source: "transcript", text: sentences.slice(splitAt).join(" ") },
  ];
}

/**
 * Keep timed segments word-for-word aligned with the final (possibly
 * truncated) caption. The speech service caps narration text; the visible
 * caption and segment clock must stop at the same place so highlighting can
 * never run past what was actually spoken.
 */
function fitTimedSegmentsToCaption(
  segments: ReadonlyArray<{ source: StepNarrationSource; text: string }>,
  caption: string,
): Array<{ source: StepNarrationSource; text: string }> {
  const output: Array<{ source: StepNarrationSource; text: string }> = [];
  let remaining = caption;
  for (const segment of segments) {
    const piece = segment.text.trim();
    if (!piece) continue;
    const trimmed = remaining.trimStart();
    if (!trimmed) break;
    if (trimmed.startsWith(piece)) {
      output.push({ source: segment.source, text: piece });
      remaining = trimmed.slice(piece.length);
      continue;
    }
    if (piece.startsWith(trimmed)) {
      output.push({ source: segment.source, text: trimmed });
      remaining = "";
      break;
    }
    // Defensive fallback if cleaning changed token spacing at the cut point.
    let end = 0;
    while (end < piece.length && end < trimmed.length && piece[end] === trimmed[end]) end += 1;
    const partial = trimmed.slice(0, end).trim();
    if (partial) output.push({ source: segment.source, text: partial });
    remaining = "";
    break;
  }
  return output;
}

/**
 * Turns a board step into one spoken beat plus visibility metadata. In live
 * lessons the model can alternate transcript explanation with exact board
 * phrases using [board]...[/board]; older lessons fall back to a deterministic
 * explanation → board → explanation weave. Timing uses the same weighted word
 * clock as the transcript so the transcript word and the board word light up
 * in step with the voice.
 */
export function buildStepNarrationPlan(
  step: Pick<BoardStep, "kind" | "label" | "body" | "speak" | "latex" | "visual">,
  index: number,
  total: number,
): StepNarrationPlan {
  const hasCustomSpeak = Boolean(step.speak?.trim());
  const opener = index === 0
    ? "Let's begin. "
    : index === total - 1 && total > 1 && !hasCustomSpeak
      ? "And that's the lesson. "
      : "";
  const tag = step.kind === "concept" || step.kind === "answer" ? "[excited] " : "";
  const label =
    stripBoardNarrationMarkers(step.label ?? "")
      .replace(/\s+/g, " ")
      .trim() || `Step ${index + 1}`;
  const visual = visualCue(step);
  let prefixRaw: string;
  let rawSegments: Array<{ source: StepNarrationSource; text: string }>;

  if (hasCustomSpeak) {
    prefixRaw = `${opener}${tag}${label}.${visual}`;
    rawSegments = parseMarkedSpeak(step.speak!, step);
  } else {
    prefixRaw = `${opener}${tag}${label}.`;
    const bodyText = captionTextFromNarration(
      narrationTextFromLesson(step.body?.trim() || step.latex?.trim() || ""),
    );
    rawSegments = bodyText ? [{ source: "board", text: bodyText }] : [];
    const cue = captionTextFromNarration(narrationTextFromLesson(visual));
    if (cue) rawSegments.push({ source: "transcript", text: cue });
  }

  const prefixCaption = captionTextFromNarration(narrationTextFromLesson(prefixRaw));
  const text = cleanNarrationText(
    `${prefixRaw} ${rawSegments.map((segment) => segment.text).join(" ")}`,
  );
  // Caption is derived from the exact capped request text, so the server's
  // 1,200-character limit and the reading transcript can never diverge.
  const caption = captionTextFromNarration(text);

  // Include the spoken opener/label as its own timed transcript segment so a
  // board highlight never starts before the tutor has actually reached the
  // board words. Segment bounds are exact token positions in the full caption.
  const timedSources: Array<{ source: StepNarrationSource; text: string }> = [
    ...(prefixCaption ? [{ source: "transcript" as const, text: prefixCaption }] : []),
    ...rawSegments,
  ];
  const timedSegments = fitTimedSegmentsToCaption(timedSources, caption);
  const allWords = narrationWordTokens(caption);
  const boardTokens = flattenBoardNarrationUnits(
    boardNarrationUnitsForBody(step.body ?? ""),
  );
  let wordCursor = 0;
  let boardCursor = 0;
  const segments: StepNarrationSegment[] = timedSegments.map((segment) => {
    const words = wordsOf(segment.text);
    const count = words.length;
    const first = allWords[wordCursor];
    const last = allWords[wordCursor + count - 1];
    const start = first?.start ?? allWords[Math.max(0, wordCursor - 1)]?.end ?? 0;
    const end = last?.end ?? start;
    wordCursor += count;
    let boardTargets: number[] | undefined;
    if (segment.source === "board") {
      const matched = matchBoardSegment(segment.text, boardTokens, boardCursor);
      boardTargets = matched.targets;
      boardCursor = matched.nextCursor;
    }
    return {
      source: segment.source,
      text: segment.text,
      start,
      end,
      ...(boardTargets ? { boardTokens: boardTargets } : {}),
    };
  });
  if (segments.length) segments[segments.length - 1].end = 1;

  return { text, caption, segments };
}

export function buildStepNarration(
  step: Pick<BoardStep, "kind" | "label" | "body" | "speak" | "latex" | "visual">,
  index: number,
  total: number,
): string {
  return buildStepNarrationPlan(step, index, total).text;
}

/** Active source and word for a step at a 0..1 audio progress value. */
export function highlightStepNarration(
  plan: StepNarrationPlan,
  progress: number | null | undefined,
): StepNarrationHighlight | null {
  if (progress == null || !Number.isFinite(progress) || !plan.segments.length) return null;
  const clamped = Math.min(1, Math.max(0, progress));
  let segmentIndex = plan.segments.findIndex((segment) => clamped < segment.end);
  if (segmentIndex < 0) segmentIndex = plan.segments.length - 1;
  const segment = plan.segments[segmentIndex];
  const span = segment.end - segment.start;
  const local = span > 0
    ? Math.min(1, Math.max(0, (clamped - segment.start) / span))
    : 0;
  const words = narrationWordTokens(segment.text);
  const wordIndex = narrationWordIndex(words, local);
  const boardTokenIndex =
    segment.source === "board" && wordIndex >= 0
      ? segment.boardTokens?.[wordIndex] ?? null
      : null;
  const matchedBoardWord = boardTokenIndex != null && boardTokenIndex >= 0;
  return {
    // A [board] beat that paraphrased or invented words has no lit board unit.
    // Let those words highlight in the transcript instead of leaving the
    // avatar claiming a board match that does not exist.
    source: segment.source === "board" && !matchedBoardWord ? "transcript" : segment.source,
    segmentIndex,
    wordIndex,
    boardTokenIndex: matchedBoardWord ? boardTokenIndex : null,
  };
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
  const withoutBlocks = stripBoardNarrationMarkers(raw)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, " ")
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
 * Fish Audio takes longer on longer passages, and the narration function's
 * key budget can expire before a whole lesson-sized passage comes back. Keep
 * each speech request short enough to finish comfortably; sentences stay
 * whole where possible and split at word boundaries when one sentence is too
 * long. Playback prefetches the next chunk while the current one speaks, so
 * short chunks still sound continuous.
 */
export const MAX_NARRATION_SPEECH_CHUNK_CHARS = 240;

export function splitNarrationSpeechChunks(
  text: string,
  maxChars = MAX_NARRATION_SPEECH_CHUNK_CHARS,
): string[] {
  const limit = Number.isFinite(maxChars) ? Math.max(1, Math.floor(maxChars)) : MAX_NARRATION_SPEECH_CHUNK_CHARS;
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= limit) return [clean];

  const sentences: string[] = [];
  let start = 0;
  let cursor = 0;
  while (cursor < clean.length) {
    const char = clean[cursor];
    if (
      (char === "." || char === "!" || char === "?") &&
      (cursor + 1 === clean.length || clean[cursor + 1] === " ")
    ) {
      let end = cursor + 1;
      while (end < clean.length && /["')\]]/.test(clean[end])) end += 1;
      const sentence = clean.slice(start, end).trim();
      if (sentence) sentences.push(sentence);
      start = end;
      cursor = end;
      while (cursor < clean.length && clean[cursor] === " ") cursor += 1;
      start = cursor;
      continue;
    }
    cursor += 1;
  }
  const tail = clean.slice(start).trim();
  if (tail) sentences.push(tail);

  const chunks: string[] = [];
  let current = "";
  const flush = () => {
    if (current) chunks.push(current);
    current = "";
  };
  const append = (sentence: string) => {
    if (!sentence) return;
    if (current && current.length + 1 + sentence.length > limit) flush();
    if (sentence.length <= limit) {
      current = current ? `${current} ${sentence}` : sentence;
      return;
    }
    flush();
    let rest = sentence;
    while (rest.length > limit) {
      const window = rest.slice(0, limit + 1);
      let cut = window.lastIndexOf(" ");
      if (cut <= 0) cut = limit;
      const head = rest.slice(0, cut).trim();
      if (head) chunks.push(head);
      rest = rest.slice(cut).trim();
    }
    if (rest) current = rest;
  };

  sentences.forEach(append);
  flush();
  return chunks;
}

export interface CallSpeechSentenceBatch {
  sentences: string[];
  /** Next cursor into the same lesson text; prefixes stay stable while streaming. */
  cursor: number;
}

/**
 * Pulls complete sentences from a streaming `<lesson>` block so a voice call
 * can synthesize and speak the first sentence while the rest of the reply
 * (and the board JSON) is still arriving. `flush` releases the final tail once
 * the stream ends. The first chunk waits for a little substance so one-word
 * acknowledgements like "Yes." do not become a separate TTS request.
 */
export function extractCallSpeechSentences(
  text: string,
  cursor: number,
  options: {
    flush?: boolean;
    first?: boolean;
    minFirstChars?: number;
    /** Soft cap for the very first spoken clause so call audio starts quickly. */
    firstMaxChars?: number;
    /** Earliest natural clause break (comma/colon/dash) for the first sentence. */
    minFirstClauseChars?: number;
  } = {},
): CallSpeechSentenceBatch {
  const flush = options.flush === true;
  const first = options.first === true;
  const minFirst = Math.max(1, Math.floor(options.minFirstChars ?? 12));
  const minFirstClause = Math.max(minFirst, Math.floor(options.minFirstClauseChars ?? 24));
  const firstMax = Math.max(minFirstClause + 12, Math.floor(options.firstMaxChars ?? 84));
  const safeCursor = Math.max(0, Math.min(text.length, Math.floor(cursor)));
  const sentences: string[] = [];
  let segmentStart = safeCursor;
  let scan = safeCursor;

  const minimumFor = () => (first && sentences.length === 0 ? minFirst : 1);
  const pushCandidate = (end: number): number | null => {
    const candidate = text.slice(segmentStart, end).trim();
    if (!candidate) return null;
    if (candidate.length < minimumFor()) return null;
    sentences.push(candidate);
    let next = end;
    while (next < text.length && /\s/.test(text[next])) next += 1;
    segmentStart = next;
    return next;
  };

  while (scan < text.length) {
    const char = text[scan];
    if (char === "." || char === "!" || char === "?" || char === "…") {
      // Protect decimals (3.14) and ellipses (wait for the last dot).
      if (
        char === "." &&
        ((/\d/.test(text[scan - 1] ?? "") && /\d/.test(text[scan + 1] ?? "")) ||
          text[scan + 1] === ".")
      ) {
        scan += 1;
        continue;
      }
      let end = scan + 1;
      while (end < text.length && /["')\]*_`\]}]/.test(text[end])) end += 1;
      const followedBySpace = end < text.length && /\s/.test(text[end]);
      if (followedBySpace || (flush && end === text.length)) {
        const next = pushCandidate(end);
        if (next !== null) {
          scan = next;
          continue;
        }
      }
    } else if (char === "\n") {
      const candidate = text.slice(segmentStart, scan).trim();
      if (candidate && !/[,\-–—:]$/.test(candidate)) {
        const next = pushCandidate(scan);
        if (next !== null) {
          scan = next;
          continue;
        }
      }
    } else if (first && sentences.length === 0 && !flush) {
      // A long opening sentence would hold the entire voice call silent until
      // its final period arrives. Break once at a natural clause boundary (or
      // a safe word boundary near the cap) so Fish can start speaking sooner.
      const currentLength = scan - segmentStart;
      const clauseBoundary =
        char === "," ||
        char === ";" ||
        char === ":" ||
        char === "—" ||
        char === "–" ||
        (char === "-" &&
          /\s/.test(text[scan - 1] ?? "") &&
          /\s/.test(text[scan + 1] ?? ""));
      if (
        clauseBoundary &&
        /\s/.test(text[scan + 1] ?? "") &&
        text.slice(segmentStart, scan).trim().length >= minFirstClause
      ) {
        const next = pushCandidate(scan + 1);
        if (next !== null) {
          scan = next;
          continue;
        }
      }
      if (
        /\s/.test(char) &&
        currentLength >= firstMax &&
        text.slice(segmentStart, scan).trim().length >= minFirstClause
      ) {
        const next = pushCandidate(scan);
        if (next !== null) {
          scan = next;
          continue;
        }
      }
    }
    scan += 1;
  }

  if (flush) {
    const tail = text.slice(segmentStart).trim();
    if (tail) sentences.push(tail);
    return { sentences, cursor: text.length };
  }
  return { sentences, cursor: segmentStart };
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
  return buildStepNarrationPlan(step, index, total).caption;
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

/**
 * Readable spoken transcript for a lesson answer. Unlike the narration request
 * text (which is flattened to one spoken line), this keeps paragraphs, headings,
 * list lines and quotes so the Rutex transcript reads like the main tutor while
 * preserving the same spoken word sequence used for karaoke highlighting.
 */
export function spokenTranscriptFromLesson(rawLesson: string): string {
  const withoutBlocks = stripBoardNarrationMarkers(rawLesson)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, math: string) => speakableMath(math))
    .replace(/\$([^$\n]+)\$/g, (_, math: string) => speakableMath(math))
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, math: string) => speakableMath(math))
    .replace(/\\\((.+?)\\\)/g, (_, math: string) => speakableMath(math));
  const cleanInline = (text: string) =>
    captionTextFromNarration(
      text
        .replace(/`([^`]+)`/g, "$1")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/\*([^*]+)\*/g, "$1"),
    );
  const outputLines: string[] = [];
  for (const rawLine of withoutBlocks.split(/\r\n?|\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (outputLines.length > 0 && outputLines[outputLines.length - 1] !== "") {
        outputLines.push("");
      }
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      continue;
    }
    const heading = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      outputLines.push(`${heading[1]} ${cleanInline(heading[2])}`.trim());
      continue;
    }
    const quote = trimmed.match(/^>\s?(.*)$/);
    if (quote) {
      outputLines.push(`> ${cleanInline(quote[1])}`.trim());
      continue;
    }
    const bullet = trimmed.match(/^[-*+]\s+(.*)$/);
    if (bullet) {
      outputLines.push(`- ${cleanInline(bullet[1])}`.trim());
      continue;
    }
    const ordered = trimmed.match(/^(\d+[.)])\s+(.*)$/);
    if (ordered) {
      outputLines.push(`${ordered[1]} ${cleanInline(ordered[2])}`.trim());
      continue;
    }
    outputLines.push(cleanInline(trimmed));
  }
  while (outputLines.length > 0 && outputLines[outputLines.length - 1] === "") {
    outputLines.pop();
  }
  return outputLines.join("\n").slice(0, MAX_NARRATION_CHARS).trimEnd();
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
  latency,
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
        ...(latency ? { latency } : {}),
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
