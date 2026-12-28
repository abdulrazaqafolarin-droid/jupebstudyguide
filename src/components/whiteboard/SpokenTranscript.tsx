import { Fragment, useEffect, useMemo, useRef } from "react";
import { Check } from "lucide-react";
import { narrationWordIndex, narrationWordTokens } from "@/lib/lesson-narration";
import { cn } from "@/lib/utils";

interface SpokenTranscriptProps {
  /** The exact spoken script of the turn, one paragraph per spoken beat. */
  text: string;
  /**
   * Which paragraph is the current voice beat. `null` means this message is a
   * single spoken answer and progress spans the whole text.
   */
  activeParagraph: number | null;
  /** True only while this message owns the active narration. */
  active: boolean;
  /** Audio progress 0..1 for the active beat. */
  progress: number | null;
  /**
   * The tutor is reading words on the whiteboard right now, so leave the
   * transcript unhighlighted while the board word takes the spotlight.
   */
  suppressHighlight?: boolean;
  /**
   * During a guided live lesson, hide paragraphs the tutor has not reached yet
   * so the transcript unfolds with the board and the voice instead of
   * spoiling every later step at once. `null` shows the whole script.
   */
  revealThroughParagraph?: number | null;
  /** Board labels for the guided paragraphs, matching their step order. */
  stepLabels?: ReadonlyArray<string>;
  className?: string;
}

interface InlineStyle {
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

interface TranscriptWord {
  text: string;
  style: InlineStyle;
  marker?: boolean;
  start: number;
  end: number;
}

type TranscriptLine =
  | { kind: "heading"; level: number; words: TranscriptWord[] }
  | { kind: "quote"; words: TranscriptWord[] }
  | { kind: "bullet"; marker: string; words: TranscriptWord[] }
  | { kind: "ordered"; marker: string; words: TranscriptWord[] }
  | { kind: "rule"; words: TranscriptWord[] }
  | { kind: "paragraph"; words: TranscriptWord[] };

interface ParsedInlineWord {
  text: string;
  style: InlineStyle;
}

interface ParagraphLayout {
  lines: TranscriptLine[];
  words: TranscriptWord[];
}

function splitParagraphs(text: string): string[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((paragraph) =>
      paragraph
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join("\n"),
    )
    .filter(Boolean);
}

/**
 * Parses light inline markdown into styled words without adding marker tokens,
 * so the rendered word sequence stays identical to what TTS speaks.
 */
function parseInlineWords(content: string): ParsedInlineWord[] {
  const source = content.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
  let bold = false;
  let italic = false;
  let code = false;
  const chars: Array<{ ch: string; style: InlineStyle }> = [];

  for (let index = 0; index < source.length; ) {
    const char = source[index];
    if (!code && char === "*" && source[index + 1] === "*") {
      bold = !bold;
      index += 2;
      continue;
    }
    if (!code && char === "*") {
      italic = !italic;
      index += 1;
      continue;
    }
    if (char === "`") {
      code = !code;
      index += 1;
      continue;
    }
    chars.push({
      ch: char,
      style: {
        ...(bold ? { bold: true } : {}),
        ...(italic ? { italic: true } : {}),
        ...(code ? { code: true } : {}),
      },
    });
    index += 1;
  }

  const words: ParsedInlineWord[] = [];
  let text = "";
  let style: InlineStyle = {};
  const flush = () => {
    if (!text) return;
    words.push({ text, style });
    text = "";
    style = {};
  };
  for (const entry of chars) {
    if (/\s/.test(entry.ch)) {
      flush();
      continue;
    }
    text += entry.ch;
    style = {
      ...(style.bold || entry.style.bold ? { bold: true } : {}),
      ...(style.italic || entry.style.italic ? { italic: true } : {}),
      ...(style.code || entry.style.code ? { code: true } : {}),
    };
  }
  flush();
  return words;
}

function toTranscriptWords(content: string): TranscriptWord[] {
  return parseInlineWords(content).map((word) => ({
    text: word.text,
    style: word.style,
    start: 0,
    end: 0,
  }));
}

function parseParagraphLayout(paragraph: string): ParagraphLayout {
  const lines: TranscriptLine[] = [];
  for (const rawLine of paragraph.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      lines.push({ kind: "rule", words: [] });
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      lines.push({
        kind: "heading",
        level: heading[1].length,
        words: toTranscriptWords(heading[2]),
      });
      continue;
    }
    const quote = line.match(/^>\s?(.*)$/);
    if (quote) {
      lines.push({ kind: "quote", words: toTranscriptWords(quote[1]) });
      continue;
    }
    const bullet = line.match(/^[-*+•]\s+(.*)$/);
    if (bullet) {
      lines.push({ kind: "bullet", marker: "•", words: toTranscriptWords(bullet[1]) });
      continue;
    }
    const ordered = line.match(/^(\d+[.)])\s+(.*)$/);
    if (ordered) {
      const markerWord = toTranscriptWords(ordered[1]).map((word) => ({
        ...word,
        marker: true,
      }));
      lines.push({
        kind: "ordered",
        marker: ordered[1],
        words: [...markerWord, ...toTranscriptWords(ordered[2])],
      });
      continue;
    }
    lines.push({ kind: "paragraph", words: toTranscriptWords(line) });
  }

  const words = lines.flatMap((line) => line.words);
  const timed = narrationWordTokens(words.map((word) => word.text).join(" "));
  const timedWords = words.map((word, index) => ({
    ...word,
    start: timed[index]?.start ?? 0,
    end: timed[index]?.end ?? 1,
  }));
  let cursor = 0;
  const timedLines = lines.map((line) => {
    const length = line.words.length;
    const lineWords = timedWords.slice(cursor, cursor + length);
    cursor += length;
    return { ...line, words: lineWords } as TranscriptLine;
  });
  return { lines: timedLines, words: timedWords };
}

/**
 * The tutor's spoken script, rendered word by word. The active word follows
 * the audio element's clock so a student can read along in the transcript
 * while listening to the voice. In guided live lessons it also reveals one
 * step at a time, matching the board and the voice so attention stays on the
 * idea being taught right now.
 */
export function SpokenTranscript({
  text,
  activeParagraph,
  active,
  progress,
  suppressHighlight = false,
  revealThroughParagraph = null,
  stepLabels,
  className,
}: SpokenTranscriptProps) {
  const activeWordRef = useRef<HTMLSpanElement | null>(null);
  const paragraphs = useMemo(() => splitParagraphs(text), [text]);
  const layouts = useMemo(
    () => paragraphs.map(parseParagraphLayout),
    [paragraphs],
  );
  const wordsByParagraph = useMemo(
    () => layouts.map((layout) => layout.words),
    [layouts],
  );
  const paragraphOffsets = useMemo(() => {
    let cursor = 0;
    return wordsByParagraph.map((words) => {
      const start = cursor;
      cursor += words.length;
      return start;
    });
  }, [wordsByParagraph]);
  const flatWords = useMemo(
    () =>
      activeParagraph == null
        ? narrationWordTokens(wordsByParagraph.flat().map((word) => word.text).join(" "))
        : [],
    [activeParagraph, wordsByParagraph],
  );

  let activeWord = -1;
  if (active && !suppressHighlight && progress != null) {
    if (activeParagraph == null) {
      activeWord = narrationWordIndex(flatWords, progress);
    } else if (activeParagraph >= 0 && activeParagraph < wordsByParagraph.length) {
      const local = narrationWordIndex(wordsByParagraph[activeParagraph], progress);
      if (local >= 0) activeWord = paragraphOffsets[activeParagraph] + local;
    }
  }

  const visibleThrough =
    revealThroughParagraph == null
      ? paragraphs.length - 1
      : Math.min(paragraphs.length - 1, Math.max(0, Math.floor(revealThroughParagraph)));
  const currentParagraph =
    activeParagraph != null
      ? activeParagraph
      : revealThroughParagraph != null
        ? visibleThrough
        : null;
  const upcomingCount = Math.max(0, paragraphs.length - 1 - visibleThrough);
  const hasStepHeaders = paragraphs.length > 1 && (stepLabels?.length ?? 0) > 0;

  useEffect(() => {
    if (!active || activeWord < 0) return;
    const follow = () => {
      const node = activeWordRef.current;
      if (!node) return;
      const scroller = node.closest("[data-avatar-transcript-scroll]") as HTMLElement | null;
      if (!scroller || typeof scroller.getBoundingClientRect !== "function") return;
      const box = scroller.getBoundingClientRect();
      if (box.height <= 0) return;
      const rect = node.getBoundingClientRect();
      const margin = 12;
      if (rect.top >= box.top + margin && rect.bottom <= box.bottom - margin) return;
      if (typeof scroller.scrollTo !== "function") return;
      const top = scroller.scrollTop + (rect.top - box.top) - box.height * 0.38;
      scroller.scrollTo({
        top: Math.max(0, top),
        behavior: "auto",
      });
    };
    // Wait for the transcript's own bottom-pin effect to settle first, then
    // follow the active word so the karaoke line never starts off-screen.
    if (typeof window.requestAnimationFrame === "function") {
      const frame = window.requestAnimationFrame(follow);
      return () => window.cancelAnimationFrame(frame);
    }
    follow();
  }, [active, activeWord, revealThroughParagraph, text]);

  if (!paragraphs.length) return null;

  return (
    <div
      data-spoken-transcript=""
      data-spoken-reveal={
        revealThroughParagraph != null ? String(visibleThrough) : undefined
      }
      className={cn("space-y-2.5 text-[13px] leading-[1.65] text-foreground/90", className)}
    >
      {paragraphs.map((paragraph, paragraphIndex) => {
        if (paragraphIndex > visibleThrough) return null;
        const layout = layouts[paragraphIndex] ?? { lines: [], words: [] };
        const base = paragraphOffsets[paragraphIndex] ?? 0;
        const paragraphTarget =
          active &&
          activeWord >= 0 &&
          (activeParagraph == null || activeParagraph === paragraphIndex);
        const isCurrent = currentParagraph === paragraphIndex;
        const isPast = currentParagraph != null && paragraphIndex < currentParagraph;
        const label = stepLabels?.[paragraphIndex]?.trim();
        let wordCursor = base;

        const renderWords = (words: TranscriptWord[], lineIndex: number) =>
          words.map((word, wordIndex) => {
            const globalIndex = wordCursor;
            wordCursor += 1;
            const isActive = Boolean(paragraphTarget && globalIndex === activeWord);
            const isSpoken = Boolean(paragraphTarget && globalIndex < activeWord);
            return (
              <Fragment key={`${lineIndex}-${wordIndex}-${word.text}`}>
                <span
                  ref={isActive ? activeWordRef : undefined}
                  data-narration-word=""
                  data-narration-active={isActive ? "true" : undefined}
                  className={cn(
                    "transition-none",
                    word.style.bold && "font-semibold",
                    word.style.italic && "italic",
                    word.style.code && "rounded bg-secondary/80 px-1 py-0.5 font-mono text-[12px]",
                    word.marker && "text-primary/80",
                    isActive
                      ? "rounded-[3px] bg-primary/25 text-foreground underline decoration-primary decoration-2 underline-offset-2"
                      : paragraphTarget
                        ? isSpoken
                          ? "text-foreground/80"
                          : "text-foreground/55"
                        : "text-foreground/90",
                  )}
                >
                  {word.text}
                </span>
                {wordIndex < words.length - 1 ? " " : null}
              </Fragment>
            );
          });

        return (
          <section
            key={`${paragraphIndex}-${paragraph.slice(0, 18)}`}
            data-narration-paragraph=""
            data-narration-paragraph-state={
              isCurrent ? "current" : isPast ? "past" : "upcoming"
            }
            className={cn(
              "rounded-xl transition-colors duration-300",
              hasStepHeaders && "border px-2.5 py-2",
              hasStepHeaders && isCurrent
                ? "border-primary/25 bg-primary/[0.045] shadow-[0_12px_28px_-24px_hsl(var(--primary)/0.65)]"
                : hasStepHeaders
                  ? "border-transparent"
                  : "",
              isPast && "opacity-65",
            )}
          >
            {hasStepHeaders && (
              <div className="mb-1.5 flex items-center gap-1.5">
                <span
                  className={cn(
                    "grid h-4 w-4 shrink-0 place-items-center rounded-full text-[8.5px] font-bold tabular-nums",
                    isCurrent
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary text-muted-foreground",
                  )}
                  aria-hidden="true"
                >
                  {isPast ? <Check className="h-2.5 w-2.5" strokeWidth={3} /> : paragraphIndex + 1}
                </span>
                <span className="min-w-0 truncate text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                  Step {paragraphIndex + 1} of {paragraphs.length}
                  {label ? ` · ${label}` : ""}
                </span>
                {isCurrent && (
                  <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-[0.12em] text-primary">
                    <span
                      className={cn(
                        "h-1 w-1 rounded-full bg-primary",
                        active && activeParagraph === paragraphIndex && "animate-pulse",
                      )}
                      aria-hidden="true"
                    />
                    {active && activeParagraph === paragraphIndex ? "Speaking" : "Current"}
                  </span>
                )}
              </div>
            )}
            <p>
              {layout.lines.map((line, lineIndex) => {
                if (line.kind === "rule") {
                  return (
                    <span
                      key={`rule-${lineIndex}`}
                      role="separator"
                      className="my-2 block h-px w-full bg-border/70"
                    />
                  );
                }
                if (line.kind === "bullet") {
                  return (
                    <span
                      key={`line-${lineIndex}`}
                      className="flex items-start gap-1.5"
                    >
                      <span
                        className="mt-[1px] shrink-0 font-semibold text-primary/80"
                        aria-hidden="true"
                      >
                        {line.marker}
                      </span>
                      <span className="min-w-0 flex-1">
                        {renderWords(line.words, lineIndex)}
                      </span>
                    </span>
                  );
                }
                const lineClass =
                  line.kind === "heading"
                    ? line.level <= 1
                      ? "block text-[15px] font-semibold leading-snug text-foreground"
                      : line.level === 2
                        ? "block text-[14px] font-semibold leading-snug text-foreground"
                        : "block text-[13px] font-semibold leading-snug text-foreground"
                    : line.kind === "quote"
                      ? "block border-l-2 border-primary/30 pl-2.5 italic text-foreground/80"
                      : "block";
                return (
                  <span key={`line-${lineIndex}`} className={lineClass}>
                    {renderWords(line.words, lineIndex)}
                  </span>
                );
              })}
            </p>
          </section>
        );
      })}

      {upcomingCount > 0 && (
        <div
          data-narration-upcoming=""
          className="flex items-center gap-2 rounded-xl border border-dashed border-border/70 bg-secondary/25 px-2.5 py-2 text-[10.5px] leading-snug text-muted-foreground"
        >
          <span className="inline-flex shrink-0 gap-0.5" aria-hidden="true">
            <span className="h-1 w-1 rounded-full bg-primary/55" />
            <span className="h-1 w-1 rounded-full bg-primary/40" />
            <span className="h-1 w-1 rounded-full bg-primary/25" />
          </span>
          <span>
            {upcomingCount === 1
              ? "1 more step will appear here when the tutor reaches it."
              : `${upcomingCount} more steps will appear here as the tutor reaches them.`}
          </span>
        </div>
      )}
    </div>
  );
}
